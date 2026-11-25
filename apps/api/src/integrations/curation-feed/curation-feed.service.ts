import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import { ChartService } from '../../chart/chart.service';
import { CuratedTrackDto } from '../../admin/admin.service';
import {
  CurationFeedRepository,
  FeedPlaylistRow,
} from './curation-feed.repository';
import {
  DEFAULT_FEED_SETTINGS,
  FeedAccepted,
  FeedPayload,
  FeedPlaylist,
  FeedRejected,
  FeedResult,
  FeedSkippedTrack,
  FeedSettings,
  FeedTrack,
} from './curation-feed.types';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 1000;
/** 한 플레이리스트 안에서 동시에 매칭하는 곡 수 (검색 부하 제한) */
const MATCH_CONCURRENCY = 3;

const CATEGORY_LABELS: Record<FeedPlaylist['category'], string> = {
  genre: '장르별',
  theme: '테마별',
  situation: '상황별',
};

/** externalId → curated_playlists.id (읽기 쉬운 앞부분 + 충돌 방지용 해시) */
export function feedPlaylistId(externalId: string): string {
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

    if (!settings.enabled) {
      for (const p of payload.playlists) {
        result.rejected.push({
          externalId: p.externalId,
          reason: 'curation feed is disabled',
        });
      }
      return result;
    }

    // 플레이리스트는 차례로 처리한다 (곡 매칭 검색 부하를 한꺼번에 몰지 않도록)
    for (const playlist of payload.playlists) {
      try {
        const outcome = await this.upsertPlaylist(playlist, settings);
        if ('status' in outcome) result.accepted.push(outcome);
        else result.rejected.push(outcome);
      } catch (e: any) {
        this.logger.error(
          `[CurationFeed] ${playlist.externalId} failed: ${e?.message || e}`,
        );
        result.rejected.push({
          externalId: playlist.externalId,
          reason: 'internal error',
        });
      }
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
  ): Promise<FeedAccepted | FeedRejected> {
    const existing = await this.repo.findByExternalId(playlist.externalId);
    if (existing && existing.external_revision === playlist.revision) {
      return {
        externalId: playlist.externalId,
        id: existing.id,
        status: 'unchanged' as const,
      };
    }

    const { tracks, skipped } = await this.matchTracks(playlist.tracks);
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
    const common = {
      category: playlist.category,
      category_label: CATEGORY_LABELS[playlist.category],
      // 'N곡' 형태의 부제는 매칭에서 빠진 곡을 반영해 실제 곡 수로 맞춘다
      subtitle:
        !playlist.subtitle || /^\d+곡$/.test(playlist.subtitle)
          ? `${tracks.length}곡`
          : playlist.subtitle,
      tag: playlist.categoryKey || playlist.tags[0] || '',
      tracks,
      source: 'curation_feed',
      external_revision: playlist.revision,
      // 빠진 곡은 관리자 화면에서 볼 수 있게 남긴다
      external_meta: { title: playlist.title, cover: feedCover, skipped },
      updated_at: now,
    };

    if (existing) {
      await this.repo.updatePlaylist(existing.id, {
        ...common,
        ...this.keepAdminEdits(existing, playlist.title, feedCover),
        // 게시 상태(is_active)는 건드리지 않는다: 관리자가 내린 것을 다시 올리지 않는다
      });
      return {
        externalId: playlist.externalId,
        id: existing.id,
        status: 'updated' as const,
      };
    }

    // 수신 측 설정과 요청이 모두 자동 게시일 때만 바로 게시한다
    const publish = settings.autoPublish && playlist.autoPublish !== false;
    const id = await this.repo.insertPlaylist({
      id: feedPlaylistId(playlist.externalId),
      ...common,
      title: playlist.title,
      cover: feedCover,
      author: 'sofar',
      display_order: 1000,
      is_active: publish,
      external_id: playlist.externalId,
      created_at: now,
    });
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
    existing: FeedPlaylistRow,
    feedTitle: string,
    feedCover: string,
  ): { title?: string; cover?: string } {
    const meta = existing.external_meta || {};
    const out: { title?: string; cover?: string } = {};
    const titleEdited =
      meta.title !== undefined && existing.title !== meta.title;
    const coverEdited =
      meta.cover !== undefined && (existing.cover || '') !== (meta.cover || '');
    if (!titleEdited) out.title = feedTitle;
    if (!coverEdited) out.cover = feedCover;
    return out;
  }

  /** 곡마다 원곡 영상을 찾는다. 찾지 못한 곡과 같은 영상이 겹친 곡은 뺀다 */
  private async matchTracks(
    tracks: FeedTrack[],
  ): Promise<{ tracks: CuratedTrackDto[]; skipped: FeedSkippedTrack[] }> {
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
        this.logger.warn(
          `[CurationFeed] Match failed for "${t.searchQuery}": ${e?.message || e}`,
        );
        return null;
      }
    });

    const seen = new Set<string>();
    const out: CuratedTrackDto[] = [];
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
      if (!m) return skip('not_matched');
      if (seen.has(m.hit.youtube_video_id)) return skip('duplicate');
      seen.add(m.hit.youtube_video_id);
      out.push({
        id: `cf-${m.hit.youtube_video_id}`,
        custom_title: m.track.title,
        custom_artist: m.track.artist,
        artwork: m.track.artworkUrl,
        youtube_video_id: m.hit.youtube_video_id,
        durationSec: m.track.durationSec || m.hit.durationSec || undefined,
        searchQuery: m.track.searchQuery,
      });
    });
    return { tracks: out, skipped };
  }
}
