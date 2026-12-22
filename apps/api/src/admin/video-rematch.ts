import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ChartService } from '../chart/chart.service';
import { scoreAudioCandidate } from '../chart/youtube-match';
import { supabaseRest } from '../listening/supabase-rest';
import { findKoreanName, KoreanName } from './korean-metadata';

/**
 * 공유 플레이리스트(운영 계정·sofar) 수록곡의 유튜브 영상을 현재 매칭 규칙으로 다시 고른다.
 * 미리보기(바뀔 곡 목록)와 적용을 나눠, 관리자가 목록을 확인한 변경만 저장한다.
 */

/** 새 영상으로 바꾸려면 지금 영상보다 이만큼 점수가 높아야 한다 (비슷한 후보끼리 흔들리지 않도록) */
export const REMATCH_MIN_SCORE_GAIN = 1500;

export type RematchStatus =
  | 'change' // 더 나은 영상이 있어 바꿀 것을 제안
  | 'keep' // 지금 영상이 가장 낫거나 차이가 작음
  | 'mapped' // 수동·저장 매칭이 있어 건드리지 않음
  | 'unknown' // 지금 영상이 검색 결과에 없어 비교할 수 없음 (관리자가 직접 고른 영상일 수 있음)
  | 'no_result'; // 검색 결과 없음

export interface RematchCandidate {
  youtube_video_id: string;
  score: number;
  rawTitle?: string;
  rawChannel?: string;
  durationSec?: number;
}

/**
 * 지금 영상과 새 1순위 후보를 비교해 바꿀지 정한다.
 * - 지금 영상이 재생 차단됐거나 비어 있으면 새 후보로 바꾼다
 * - 지금 영상이 검색 결과에 없으면 관리자가 직접 고른 영상일 수 있어 바꾸지 않는다
 * - 검색 결과에 있으면 점수 차이가 REMATCH_MIN_SCORE_GAIN 이상일 때만 바꾼다
 */
export function decideRematch(input: {
  currentVideoId?: string;
  currentBlocked?: boolean;
  best: RematchCandidate | null;
  results: RematchCandidate[];
}): { status: RematchStatus; currentScore: number | null } {
  const { currentVideoId, currentBlocked, best, results } = input;
  if (!best) return { status: 'no_result', currentScore: null };
  if (best.youtube_video_id === currentVideoId)
    return { status: 'keep', currentScore: best.score };
  if (!currentVideoId || currentBlocked)
    return { status: 'change', currentScore: null };

  const current = results.find((r) => r.youtube_video_id === currentVideoId);
  if (!current) return { status: 'unknown', currentScore: null };
  return {
    status:
      best.score - current.score >= REMATCH_MIN_SCORE_GAIN ? 'change' : 'keep',
    currentScore: current.score,
  };
}

export interface RematchItem {
  index: number;
  trackId: string | null;
  title: string;
  artist: string;
  status: RematchStatus;
  /** 영어 이름으로 저장된 한국 곡이면 한국어 정식 이름 제안 */
  rename?: KoreanName;
  from: { youtube_video_id: string; title?: string; score: number | null };
  to?: {
    youtube_video_id: string;
    title?: string;
    channel?: string;
    durationSec?: number;
    score: number;
  };
}

export interface RematchChange {
  index: number;
  /** 영상 교체: 지금 영상(from)과 새 영상(to) */
  from?: string;
  to?: string;
  /** 이름 변경: 지금 이름(fromTitle·fromArtist)과 새 이름(title·artist) */
  fromTitle?: string;
  fromArtist?: string;
  title?: string;
  artist?: string;
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const norm = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/[^0-9a-z가-힣]/g, '');

/** 저장된 수록곡 (tracks) */
interface SavedTrack {
  id: string;
  custom_title: string | null;
  custom_artist: string | null;
  youtube_video_id: string;
}

@Injectable()
export class VideoRematchService {
  private readonly logger = new Logger(VideoRematchService.name);

  constructor(private readonly chartService: ChartService) {}

  private async loadPlaylist(
    id: string,
  ): Promise<{ id: string; title: string; tracks: SavedTrack[] }> {
    const res = await supabaseRest<
      Array<{
        id: string;
        title: string | null;
        tracks: Array<SavedTrack & { sequence: number | null }>;
      }>
    >(
      `playlists?id=eq.${encodeURIComponent(id)}&select=id,title,tracks(id,custom_title,custom_artist,youtube_video_id,sequence)`,
    );
    if (!res.ok)
      throw new BadRequestException('플레이리스트를 불러오지 못했습니다.');
    const row = res.data?.[0];
    if (!row) throw new BadRequestException('플레이리스트가 없습니다.');
    return {
      id: row.id,
      title: row.title || '',
      tracks: (row.tracks || [])
        .slice()
        .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)),
    };
  }

  /** 국내 음원 검색에서 곡명·가수가 맞는 곡의 원곡 재생시간 (모르면 0) */
  private async originalDuration(
    title: string,
    artist: string,
  ): Promise<number> {
    const wantTitle = norm(title);
    const wantArtist = norm(artist);
    if (!wantTitle) return 0;
    try {
      const list = await this.chartService.searchDomestic(
        `${artist} ${title}`.trim(),
        10,
      );
      const hit = list.find((t: any) => {
        if (!(t.durationSec > 0) || norm(t.custom_title) !== wantTitle)
          return false;
        const a = norm(t.custom_artist);
        return !wantArtist || a.includes(wantArtist) || wantArtist.includes(a);
      });
      return hit ? hit.durationSec : 0;
    } catch {
      return 0;
    }
  }

  private async rematchTrack(
    track: SavedTrack,
    index: number,
  ): Promise<RematchItem> {
    const title = (track.custom_title || '').trim();
    const artist = (track.custom_artist || '').trim();
    const currentVideoId = track.youtube_video_id || '';
    const base: RematchItem = {
      index,
      trackId: track.id,
      title,
      artist,
      status: 'no_result',
      from: { youtube_video_id: currentVideoId, score: null },
    };
    if (!title) return base;

    // 영어 이름으로 저장된 한국 곡은 한국어 정식 이름을 찾아 제안하고, 영상도 그 이름으로 찾는다
    const rename = await findKoreanName(title, artist, (q, limit) =>
      this.chartService.searchDomestic(q, limit),
    ).catch(() => null);
    const withRename: RematchItem = rename ? { ...base, rename } : base;
    const searchTitle = rename?.title || title;
    const searchArtist = rename?.artist || artist;

    // 수동 매칭(또는 저장된 매칭)이 있으면 재생 시 그 영상이 쓰이므로 영상은 건드리지 않는다
    const mapping = await this.chartService.getSongMapping(
      `${artist} ${title}`.trim(),
      base.trackId || undefined,
    );
    if (mapping?.youtube_video_id) return { ...withRename, status: 'mapped' };

    const durationSec =
      rename?.durationSec ||
      (await this.originalDuration(searchTitle, searchArtist));
    const query = `${searchTitle} ${searchArtist}`.trim();
    const results: any[] = await this.chartService.searchYoutubeKeyless(
      query,
      durationSec,
    );
    // 1순위부터 외부 재생이 되는 영상을 고른다
    const best = results.length
      ? await this.chartService.pickPlayable(results.slice(0, 5))
      : null;

    // 이름을 바꿨으면 지금 영상이 한국어 검색 결과에 없을 수 있다.
    // 예전(영어) 검색 결과에서 찾아 같은 기준(한국어 검색어·원곡 길이)으로 다시 채점해 비교한다.
    let compared = results;
    let current = results.find((r) => r.youtube_video_id === currentVideoId);
    if (!current && rename && currentVideoId) {
      const oldResults: any[] = await this.chartService.searchYoutubeKeyless(
        `${title} ${artist}`.trim(),
        durationSec,
      );
      const old = oldResults.find((r) => r.youtube_video_id === currentVideoId);
      if (old) {
        current = {
          ...old,
          score: scoreAudioCandidate({
            title: old.rawTitle,
            channel: old.rawChannel,
            badge: old.channelBadge,
            targetDurationSec: durationSec,
            candidateDurationSec: old.durationSec,
            searchQuery: query,
          }),
        };
        compared = [...results, current];
      }
    }

    const decision = decideRematch({
      currentVideoId,
      currentBlocked: this.chartService.isVideoBlocked(currentVideoId),
      best,
      results: compared,
    });
    return {
      ...withRename,
      status: decision.status,
      from: {
        youtube_video_id: currentVideoId,
        title: current?.rawTitle,
        score: decision.currentScore,
      },
      ...(best
        ? {
            to: {
              youtube_video_id: best.youtube_video_id,
              title: best.rawTitle,
              channel: best.rawChannel,
              durationSec: best.durationSec,
              score: best.score,
            },
          }
        : {}),
    };
  }

  /** 미리보기: 한 플레이리스트의 수록곡을 다시 매칭해 결과만 돌려준다 (저장하지 않음) */
  async preview(playlistId: string) {
    const playlist = await this.loadPlaylist(playlistId);
    const items: RematchItem[] = [];
    // 유튜브 검색 부담을 줄이려고 두 곡씩 처리
    for (let i = 0; i < playlist.tracks.length; i += 2) {
      const batch = playlist.tracks.slice(i, i + 2);
      items.push(
        ...(await Promise.all(
          batch.map((t, j) => this.rematchTrack(t, i + j)),
        )),
      );
    }
    return { playlistId: playlist.id, title: playlist.title, items };
  }

  /**
   * 적용: 미리보기에서 고른 변경(영상 교체·한국어 이름)만 저장한다.
   * 그사이 수록곡이 바뀌었으면(같은 자리의 영상·이름이 미리보기 때와 다르면) 그 곡은 건너뛴다.
   */
  async apply(playlistId: string, changes: RematchChange[]) {
    if (!Array.isArray(changes) || changes.length === 0) {
      throw new BadRequestException('적용할 변경이 없습니다.');
    }
    const playlist = await this.loadPlaylist(playlistId);
    let applied = 0;
    let skipped = 0;

    for (const c of changes) {
      const t = playlist.tracks[c?.index];
      if (!t) {
        skipped++;
        continue;
      }
      const curTitle = (t.custom_title || '').trim();
      const curArtist = (t.custom_artist || '').trim();
      const wantsVideo = Boolean(c.to);
      const wantsRename = Boolean(c.title && c.artist);
      // 미리보기 뒤에 그 곡이 바뀌었으면(영상·이름이 미리보기 때와 다르면) 건너뛴다
      const videoOk =
        !wantsVideo ||
        (VIDEO_ID.test(String(c.to)) &&
          (t.youtube_video_id || '') === String(c.from || ''));
      const renameOk =
        !wantsRename ||
        (curTitle === String(c.fromTitle || '').trim() &&
          curArtist === String(c.fromArtist || '').trim());
      if ((!wantsVideo && !wantsRename) || !videoOk || !renameOk) {
        skipped++;
        continue;
      }

      const patch: Record<string, unknown> = {};
      // 가사 싱크는 영상마다 다르므로 영상을 바꾸면 처음으로 되돌린다
      if (wantsVideo)
        Object.assign(patch, { youtube_video_id: c.to, lyric_offset: 0 });
      if (wantsRename) {
        const title = String(c.title).trim();
        const artist = String(c.artist).trim();
        // 수동 매칭은 "가수 곡명"으로 저장돼 있어, 이름이 바뀌어도 그대로 쓰이도록 새 이름으로 옮겨 둔다
        const mapping = await this.chartService.getSongMapping(
          `${curArtist} ${curTitle}`.trim(),
        );
        if (mapping?.youtube_video_id) {
          await this.chartService.saveSongMapping({
            query: `${artist} ${title}`,
            youtube_video_id: mapping.youtube_video_id,
            durationSec: mapping.durationSec || 0,
          });
        }
        Object.assign(patch, { custom_title: title, custom_artist: artist });
      }
      const res = await supabaseRest(
        `tracks?id=eq.${encodeURIComponent(t.id)}`,
        {
          method: 'PATCH',
          headers: { Prefer: 'return=minimal' },
          body: JSON.stringify(patch),
        },
      );
      if (!res.ok) {
        this.logger.error(`[Rematch] Save failed: ${res.status} ${res.error}`);
        throw new BadRequestException(
          applied > 0
            ? `${applied}곡을 바꾼 뒤 저장하지 못했습니다. 다시 매칭해 주세요.`
            : '변경을 저장하지 못했습니다.',
        );
      }
      applied++;
    }

    if (applied > 0)
      this.logger.log(
        `[Rematch] ${playlist.id}: ${applied}곡 변경, ${skipped}곡 건너뜀`,
      );
    return { playlistId: playlist.id, applied, skipped };
  }
}
