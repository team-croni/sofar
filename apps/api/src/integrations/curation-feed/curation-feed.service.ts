import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import {
  ChartService,
  SearchUnavailableError,
} from '../../chart/chart.service';
import { PlaylistTrackInput } from '../../playlists/playlist-store';
import {
  CurationFeedRepository,
  FeedRecordMeta,
} from './curation-feed.repository';
import {
  DEFAULT_FEED_SETTINGS,
  FeedAccepted,
  FeedCatalog,
  FeedPayload,
  FeedPlaylist,
  FeedRejected,
  FeedRequest,
  FeedResult,
  FeedRunStatus,
  FeedSkippedTrack,
  FeedSettings,
  FeedTrack,
  normalizeCategoryKey,
  normalizeRequestOptions,
} from './curation-feed.types';

/** "만들기" 한 번에 넣을 수 있는 요청 수 */
export const MAX_REQUESTS_PER_CALL = 10;

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 1000;
/**
 * 한 플레이리스트 안에서 동시에 매칭하는 곡 수. 실제 검색은 ChartService가 하나씩 간격을 두고
 * 보내므로, 여기서는 저장된 매칭을 확인하는 동안만 겹친다.
 */
const MATCH_CONCURRENCY = 3;
/**
 * 한 번에 새로 만드는 플레이리스트 수. 새 플레이리스트는 곡마다 원곡을 검색하므로,
 * 조합이 한꺼번에 많이 들어와도 나머지는 다음 전송으로 미룬다 (발신자가 매번 다시 보낸다).
 */
export const MAX_NEW_PLAYLISTS_PER_RUN = 8;

export type FeedBulkAction = 'publish' | 'remove';

/** externalId → 장부(curated_playlists) id (읽기 쉬운 앞부분 + 충돌 방지용 해시) */
export function feedRecordId(externalId: string): string {
  const slug = externalId
    .toLowerCase()
    .replace(/^cf:/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const hash = crypto
    .createHash('sha256')
    .update(externalId)
    .digest('hex')
    .slice(0, 8);
  return `feed-${slug ? `${slug}-` : ''}${hash}`;
}

/** 카탈로그 썸네일(작은 크기)을 표지용 큰 크기로 바꾼다 */
function coverFromArtwork(url: string | null): string {
  if (!url) return '';
  return url.replace(/\/(\d{2,4})x(\d{2,4})bb\./, '/600x600bb.');
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    },
  );
  await Promise.all(workers);
  return out;
}

@Injectable()
export class CurationFeedService {
  private readonly logger = new Logger(CurationFeedService.name);
  private readonly idempotency = new Map<
    string,
    { at: number; result: Promise<FeedResult> }
  >();
  /** 받은 묶음은 한 번에 하나씩 처리한다 (곡 검색 부하를 겹치지 않게) */
  private queueTail: Promise<void> = Promise.resolve();
  /** 줄을 서 있거나 처리 중인 Idempotency-Key (같은 요청이 또 오면 다시 넣지 않는다) */
  private readonly queuedKeys = new Set<string>();
  private pending = 0;
  private lastRun: FeedRunStatus['last'] = null;

  constructor(
    private readonly repo: CurationFeedRepository,
    private readonly matcher: ChartService,
  ) {}

  /** 저장된 설정 (없으면 null → GET /config는 404) */
  getSettings(): Promise<FeedSettings | null> {
    return this.repo.getSettings();
  }

  saveSettings(settings: FeedSettings): Promise<FeedSettings> {
    return this.repo.saveSettings(settings);
  }

  // ───────── 관리자 "만들기" 요청 ─────────

  /** 태그(또는 조합)마다 요청을 하나씩 만든다. 피드 발신자가 1분 안팎으로 가져가 새 플레이리스트를 보낸다 */
  async createRequests(
    rawKeys: unknown[],
    rawOptions?: unknown,
  ): Promise<FeedRequest[]> {
    const keys = [
      ...new Set(rawKeys.map((k) => normalizeCategoryKey(k)).filter(Boolean)),
    ] as string[];
    if (keys.length === 0 || keys.length > MAX_REQUESTS_PER_CALL)
      throw new Error(
        `만들 카테고리를 1–${MAX_REQUESTS_PER_CALL}개 골라 주세요.`,
      );
    const options = normalizeRequestOptions(rawOptions);
    return Object.keys(options).length
      ? this.repo.createRequests(keys, options)
      : this.repo.createRequests(keys);
  }

  listRequests(): Promise<FeedRequest[]> {
    return this.repo.listRequests();
  }

  /** 피드 발신자가 처리할 요청을 가져간다 */
  claimRequests(): Promise<FeedRequest[]> {
    return this.repo.claimRequests();
  }

  /** 피드 발신자가 만들 수 없었던 요청 */
  async failRequest(id: string, reason: string): Promise<void> {
    await this.repo.updateRequest(id, {
      status: 'failed',
      reason: reason.slice(0, 300),
    });
  }

  /** 받은 플레이리스트의 처리 결과를 요청에 남긴다. 미룬 것은 다시 대기열로 돌린다 */
  private async settleRequest(
    id: string,
    outcome: FeedAccepted | FeedRejected,
  ): Promise<void> {
    try {
      if ('status' in outcome) {
        await this.repo.updateRequest(id, {
          status: 'done',
          playlistId: outcome.id,
          reason: null,
        });
      } else if (outcome.reason.startsWith('deferred')) {
        await this.repo.updateRequest(id, {
          status: 'pending',
          reason: outcome.reason,
        });
      } else {
        await this.repo.updateRequest(id, {
          status: 'failed',
          reason: outcome.reason,
        });
      }
    } catch (e: any) {
      this.logger.warn(
        `[CurationFeed] Request ${id} update failed: ${e?.message || e}`,
      );
    }
  }

  /**
   * 외부 피드로 받은 공유 플레이리스트 일괄 처리 (관리자). ids는 playlists.id이고, 피드로 받은 것만 바꾼다.
   * - publish: 공개
   * - remove: 지우고, 자동화 설정에서 그 카테고리도 뺀다 (남겨 두면 다음 전송 때 다시 만들어지므로)
   */
  async bulkUpdate(
    action: FeedBulkAction,
    ids: string[],
  ): Promise<{ updated: string[]; removedCategories: string[] }> {
    const records = await this.repo.findRecordsByPlaylist(ids);
    const playlistIds = records
      .map((r) => r.external_meta?.playlistId)
      .filter((id): id is string => Boolean(id));
    if (action === 'publish') {
      const updated = await this.repo.publishPlaylists(playlistIds);
      return { updated, removedCategories: [] };
    }

    const updated = await this.repo.deletePlaylists(playlistIds);
    await this.repo.deleteRecords(records.map((r) => r.id));
    const keys = new Set(
      records
        .map((r) => (r.external_id || '').replace(/^cf:/, ''))
        .filter(Boolean),
    );
    const settings = keys.size ? await this.repo.getSettings() : null;
    const removedCategories: string[] = [];
    if (settings) {
      const kept = settings.categories.filter((c) => {
        if (!keys.has(c.key)) return true;
        removedCategories.push(c.key);
        return false;
      });
      if (removedCategories.length)
        await this.repo.saveSettings({ ...settings, categories: kept });
    }
    return { updated, removedCategories };
  }

  /** 발신자가 보낸 "지금 만들 수 있는 추천 조합" 목록 (관리자 자동화 설정에서 보여 준다) */
  getCatalog(): Promise<FeedCatalog | null> {
    return this.repo.getCatalog();
  }

  async saveCatalog(catalog: FeedCatalog): Promise<{ received: number }> {
    await this.repo.saveCatalog(catalog);
    this.logger.log(
      `[CurationFeed] Catalog: ${catalog.entries.filter((e) => e.ready).length} ready of ${catalog.entries.length}`,
    );
    return { received: catalog.entries.length };
  }

  /**
   * 받은 묶음을 줄 세우고 바로 돌아온다. 곡 매칭은 새 플레이리스트마다 원곡 검색이 필요해
   * 몇 분씩 걸릴 수 있으므로, 발신자를 기다리게 하지 않고 뒤에서 차례로 처리한다.
   * 같은 Idempotency-Key가 줄에 있거나 24시간 안에 처리했으면 다시 넣지 않는다.
   */
  enqueue(
    key: string | null,
    payload: FeedPayload,
    now = Date.now(),
  ): { queued: number; duplicate: boolean; done: Promise<void> } {
    if (key) {
      const hit = this.idempotency.get(key);
      if (
        this.queuedKeys.has(key) ||
        (hit && now - hit.at <= IDEMPOTENCY_TTL_MS)
      )
        return { queued: 0, duplicate: true, done: Promise.resolve() };
      this.queuedKeys.add(key);
    }

    this.pending += 1;
    const run: NonNullable<FeedRunStatus['last']> = {
      receivedAt: new Date(now).toISOString(),
      startedAt: null,
      finishedAt: null,
      playlists: payload.playlists.length,
      result: null,
      error: null,
    };
    const done = this.queueTail.then(async () => {
      run.startedAt = new Date().toISOString();
      this.lastRun = run;
      try {
        run.result = await this.receiveIdempotent(key, payload, now);
      } catch (e: any) {
        run.error = e?.message || String(e);
        this.logger.error(`[CurationFeed] Background run failed: ${run.error}`);
      } finally {
        run.finishedAt = new Date().toISOString();
        this.pending -= 1;
        if (key) this.queuedKeys.delete(key);
      }
    });
    this.queueTail = done;
    if (!this.lastRun || this.lastRun.finishedAt) this.lastRun = run;
    return { queued: payload.playlists.length, duplicate: false, done };
  }

  /** 백그라운드 처리 상태 */
  getRunStatus(): FeedRunStatus {
    return { pending: this.pending, last: this.lastRun };
  }

  /**
   * 같은 Idempotency-Key로 24시간 안에 다시 오면 처음 결과를 그대로 돌려준다.
   * 처리 중에 같은 키가 또 오면 진행 중인 처리를 함께 기다린다. 실패한 처리는 남기지 않는다.
   */
  receiveIdempotent(
    key: string | null,
    payload: FeedPayload,
    now = Date.now(),
  ): Promise<FeedResult> {
    if (!key) return this.receive(payload);

    for (const [k, v] of this.idempotency) {
      if (now - v.at > IDEMPOTENCY_TTL_MS) this.idempotency.delete(k);
    }
    const hit = this.idempotency.get(key);
    if (hit) return hit.result;

    if (this.idempotency.size >= IDEMPOTENCY_MAX_ENTRIES) {
      const oldest = this.idempotency.keys().next().value;
      if (oldest) this.idempotency.delete(oldest);
    }
    const result = this.receive(payload);
    this.idempotency.set(key, { at: now, result });
    result.catch(() => this.idempotency.delete(key));
    return result;
  }

  /** 플레이리스트 묶음을 받아 하나씩 생성·갱신한다. 일부 실패는 rejected로 모은다 */
  async receive(payload: FeedPayload): Promise<FeedResult> {
    const settings = (await this.repo.getSettings()) ?? DEFAULT_FEED_SETTINGS;
    const result: FeedResult = { accepted: [], rejected: [] };

    // 플레이리스트는 차례로 처리한다 (곡 매칭 검색 부하를 한꺼번에 몰지 않도록)
    const budget = { newPlaylists: MAX_NEW_PLAYLISTS_PER_RUN };
    for (const playlist of payload.playlists) {
      let outcome: FeedAccepted | FeedRejected;
      if (!settings.enabled) {
        outcome = {
          externalId: playlist.externalId,
          reason: 'curation feed is disabled',
        };
      } else {
        try {
          outcome = await this.upsertPlaylist(playlist, settings, budget);
        } catch (e: any) {
          this.logger.error(
            `[CurationFeed] ${playlist.externalId} failed: ${e?.message || e}`,
          );
          outcome = {
            externalId: playlist.externalId,
            reason: 'internal error',
          };
        }
      }
      if ('status' in outcome) result.accepted.push(outcome);
      else result.rejected.push(outcome);
      if (playlist.requestId)
        await this.settleRequest(playlist.requestId, outcome);
    }

    this.logger.log(
      `[CurationFeed] Received ${payload.playlists.length} playlists: ` +
        `${result.accepted.map((a) => a.status).join(',') || '-'} / rejected ${result.rejected.length}`,
    );
    return result;
  }

  private async upsertPlaylist(
    playlist: FeedPlaylist,
    settings: FeedSettings,
    budget: { newPlaylists: number },
  ): Promise<FeedAccepted | FeedRejected> {
    const record = await this.repo.findRecord(playlist.externalId);
    const playlistId = record?.external_meta?.playlistId ?? null;
    if (!playlistId) {
      if (budget.newPlaylists <= 0) {
        return {
          externalId: playlist.externalId,
          reason: `deferred: at most ${MAX_NEW_PLAYLISTS_PER_RUN} new playlists per run`,
        };
      }
      // 매칭에 실패해도 검색은 했으므로 이번 회차 몫에서 뺀다
      budget.newPlaylists -= 1;
    }
    const unchanged = (id: string) => ({
      externalId: playlist.externalId,
      id,
      status: 'unchanged' as const,
    });
    if (playlistId && record?.external_revision === playlist.revision)
      return unchanged(playlistId);
    const current = playlistId
      ? await this.repo.readPlaylist(playlistId)
      : null;
    // 관리자가 지운 플레이리스트는 다시 만들지 않는다
    if (playlistId && !current) return unchanged(playlistId);

    const { tracks, skipped } = await this.matchTracks(playlist.tracks);
    // 검색이 막혀 찾아보지 못한 곡이 있으면 저장하지 않고 미룬다.
    // 일부만 저장하면 다음 전송 때 리비전이 같아 'unchanged'로 넘어가 빠진 곡을 다시 찾지 않는다.
    const unsearched = skipped.filter(
      (s) => s.reason === 'search_unavailable',
    ).length;
    if (unsearched > 0) {
      return {
        externalId: playlist.externalId,
        reason: `deferred: youtube search unavailable (${unsearched} of ${playlist.tracks.length} tracks not searched)`,
      };
    }
    const unmatched = skipped.length;
    if (tracks.length < settings.minTracks) {
      const reason =
        unmatched > 0
          ? `tracks: ${unmatched} of ${playlist.tracks.length} could not be matched (minimum ${settings.minTracks})`
          : `tracks: ${tracks.length} received (minimum ${settings.minTracks})`;
      return { externalId: playlist.externalId, reason };
    }

    const feedCover = coverFromArtwork(
      playlist.tracks.find((t) => t.artworkUrl)?.artworkUrl ?? null,
    );
    const now = new Date().toISOString();
    const recordOf = (id: string) => ({
      title: playlist.title,
      cover: feedCover,
      tag: playlist.categoryKey || playlist.tags[0] || '',
      external_revision: playlist.revision,
      external_meta: {
        playlistId: id,
        title: playlist.title,
        cover: feedCover,
        // 빠진 곡은 관리자 화면에서 볼 수 있게 남긴다
        skipped,
        origin: playlist.origin ?? 'category',
        ...(playlist.requestId ? { requestId: playlist.requestId } : {}),
        ...(playlist.concept ? { concept: playlist.concept } : {}),
        titleSuggestions: playlist.titleSuggestions ?? [],
      } satisfies FeedRecordMeta,
      updated_at: now,
    });

    if (playlistId && current && record) {
      // 공개 여부는 건드리지 않는다: 관리자가 내린 것을 다시 올리지 않는다
      await this.repo.updatePlaylist(playlistId, {
        ...this.keepAdminEdits(
          record.external_meta || {},
          current,
          playlist.title,
          feedCover,
        ),
        tracks,
      });
      await this.repo.updateRecord(record.id, recordOf(playlistId));
      return {
        externalId: playlist.externalId,
        id: playlistId,
        status: 'updated' as const,
      };
    }

    // 수신 측 설정과 요청이 모두 자동 게시일 때만 바로 공개한다. 아니면 비공개로 두고 검토 대기에 보인다
    const id = await this.repo.createPlaylist({
      title: playlist.title,
      cover: feedCover,
      isPublic: settings.autoPublish && playlist.autoPublish !== false,
      tracks,
    });
    try {
      if (record) {
        await this.repo.updateRecord(record.id, recordOf(id));
      } else {
        await this.repo.insertRecord({
          id: feedRecordId(playlist.externalId),
          source: 'curation_feed',
          external_id: playlist.externalId,
          category: playlist.category,
          category_label: '외부 피드',
          author: 'sofar',
          // 곡과 공개 여부는 playlists·tracks에 있다
          tracks: [],
          is_active: false,
          created_at: now,
          ...recordOf(id),
        });
      }
    } catch (e) {
      // 장부에 없는 플레이리스트가 남으면 다음 전송 때 같은 것이 또 생긴다
      await this.repo.deletePlaylists([id]).catch(() => undefined);
      throw e;
    }
    return {
      externalId: playlist.externalId,
      id,
      status: 'created' as const,
    };
  }

  /**
   * 관리자가 제목·표지를 바꿨으면(피드가 마지막으로 보낸 값과 다르면) 그대로 두고,
   * 바꾸지 않았으면 피드의 새 값으로 맞춘다.
   */
  private keepAdminEdits(
    sent: FeedRecordMeta,
    current: { title: string; cover: string },
    feedTitle: string,
    feedCover: string,
  ): { title?: string; cover?: string } {
    const out: { title?: string; cover?: string } = {};
    const titleEdited =
      sent.title !== undefined && current.title !== sent.title;
    const coverEdited =
      sent.cover !== undefined && current.cover !== (sent.cover || '');
    if (!titleEdited) out.title = feedTitle;
    if (!coverEdited) out.cover = feedCover;
    return out;
  }

  /** 곡마다 원곡 영상을 찾는다. 찾지 못한 곡과 같은 영상이 겹친 곡은 뺀다 */
  private async matchTracks(
    tracks: FeedTrack[],
  ): Promise<{ tracks: PlaylistTrackInput[]; skipped: FeedSkippedTrack[] }> {
    const matched = await mapLimit(tracks, MATCH_CONCURRENCY, async (t) => {
      try {
        const altQuery = t.catalog
          ? `${t.catalog.artist} ${t.catalog.title}`
          : undefined;
        const hit = await this.matcher.matchOriginalTrack({
          searchQuery: t.searchQuery,
          durationSec: t.durationSec,
          altQuery,
        });
        return hit ? { track: t, hit } : null;
      } catch (e: any) {
        if (e instanceof SearchUnavailableError) return 'unavailable' as const;
        this.logger.warn(
          `[CurationFeed] Match failed for "${t.searchQuery}": ${e?.message || e}`,
        );
        return null;
      }
    });

    const seen = new Set<string>();
    const out: PlaylistTrackInput[] = [];
    const skipped: FeedSkippedTrack[] = [];
    matched.forEach((m, i) => {
      const t = tracks[i];
      const skip = (reason: FeedSkippedTrack['reason']) =>
        skipped.push({
          position: t.position,
          artist: t.artist,
          title: t.title,
          searchQuery: t.searchQuery,
          reason,
        });
      if (m === 'unavailable') return skip('search_unavailable');
      if (!m) return skip('not_matched');
      if (seen.has(m.hit.youtube_video_id)) return skip('duplicate');
      seen.add(m.hit.youtube_video_id);
      out.push({
        custom_title: m.track.title,
        custom_artist: m.track.artist,
        youtube_video_id: m.hit.youtube_video_id,
      });
    });
    return { tracks: out, skipped };
  }
}
