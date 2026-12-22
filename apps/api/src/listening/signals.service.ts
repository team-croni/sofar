import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import { avatarColorIndex } from '../account/avatar-color';
import { ListeningService, VerifiedUser } from './listening.service';
import { RateLimiter, RestResult, supabaseRest } from './supabase-rest';

/** 저장 실패를 성공처럼 보이지 않게 한다 */
function ensureSaved(res: RestResult<unknown>) {
  if (!res.ok) {
    throw new ServiceUnavailableException(
      '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    );
  }
}

/**
 * 플레이리스트 좋아요·조회·공유 유입, 추천 '관심 없음'.
 *
 * 어뷰징 방지
 * - 좋아요는 서버가 검증한 로그인 계정만 (집계에는 가입 3일 이상 계정만 반영).
 * - 본인 플레이리스트에 대한 반응·조회는 받지 않는다. 비공개 플레이리스트도 받지 않는다.
 * - 조회는 사람당 하루 1회, 공유 유입은 공유 링크당 사람 1회, 공유한 본인 유입은 제외 (DB 기본키로 중복 차단).
 * - IP·계정·브라우저별 요청 수 제한.
 * - 순위·추천에는 원본 횟수가 아니라 DB 집계 함수의 '사람 수'만 쓴다.
 */

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const VIEW_SOURCES = new Set([
  'home',
  'recommend',
  'share_link',
  'search',
  'my_info',
  'unknown',
]);
/** 보관함에 보여 줄 좋아요한 플레이리스트 수 (최근에 누른 것부터) */
const LIKED_LIMIT = 200;
const ANONYMOUS_AUTHOR = '익명의 리스너';
/** curated: 추천 탭을 채우는 장르별 인기곡 목록, shared: 공유 플레이리스트 */
const FEEDBACK_ITEM_TYPES = new Set(['track', 'curated', 'shared']);

const clean = (v: unknown, max = 200): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};

function todayKst(now = Date.now()): string {
  return new Date(now + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

@Injectable()
export class SignalsService {
  // IP 기준 전체 요청 제한(학교·회사처럼 여러 명이 한 IP를 쓰는 경우를 고려해 넉넉히),
  // 계정·브라우저 기준 쓰기 제한(한 사람이 반복해서 누르는 것을 막음)
  private readonly ipLimiter = new RateLimiter(300, 60 * 1000);
  private readonly writeLimiter = new RateLimiter(30, 60 * 1000);

  constructor(private readonly listening: ListeningService) {}

  guardRate(ip: string, actorKey: string | null) {
    if (!this.ipLimiter.allow(`ip:${ip}`)) {
      throw new HttpException(
        '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (actorKey && !this.writeLimiter.allow(actorKey)) {
      throw new HttpException(
        '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private requireUser(user: VerifiedUser | null): VerifiedUser {
    if (!user) throw new UnauthorizedException('로그인이 필요합니다.');
    return user;
  }

  private async loadPublicPlaylist(playlistId: string) {
    if (!UUID_RE.test(playlistId))
      throw new NotFoundException('플레이리스트를 찾을 수 없습니다.');
    const res = await supabaseRest<
      Array<{ id: string; user_id: string | null; is_public: boolean }>
    >(`playlists?id=eq.${playlistId}&select=id,user_id,is_public&limit=1`);
    const pl = res.data?.[0];
    if (!pl || !pl.is_public)
      throw new NotFoundException('플레이리스트를 찾을 수 없습니다.');
    return pl;
  }

  // ── 조회 ──────────────────────────────────────────────

  /** 여러 플레이리스트의 좋아요 수 (카드 표시용). 비공개·없는 ID와 장르별 인기곡 목록은 빠진다 */
  async getLikeCounts(idsParam: string | undefined) {
    const ids = Array.from(
      new Set(
        String(idsParam || '')
          .split(',')
          .map((id) => id.trim())
          .filter((id) => UUID_RE.test(id)),
      ),
    ).slice(0, 100);
    const counts: Record<string, number> = {};
    if (ids.length === 0) return counts;
    const res = await supabaseRest<
      Array<{ playlist_id: string; likes: number }>
    >('rpc/get_playlist_signal_stats', {
      method: 'POST',
      body: JSON.stringify({ playlist_ids: ids }),
    });
    for (const row of res.data || []) counts[row.playlist_id] = row.likes ?? 0;
    return counts;
  }

  async getSignals(playlistId: string, user: VerifiedUser | null) {
    const pl = await this.loadPublicPlaylist(playlistId);
    const [stats, liked] = await Promise.all([
      supabaseRest<Array<{ likes: number; viewers_30d: number }>>(
        'rpc/get_playlist_signal_stats',
        {
          method: 'POST',
          body: JSON.stringify({ playlist_ids: [playlistId] }),
        },
      ),
      user
        ? supabaseRest<unknown[]>(
            `playlist_likes?user_id=eq.${user.id}&playlist_id=eq.${playlistId}&select=playlist_id`,
          )
        : Promise.resolve(null),
    ]);
    const row = stats.data?.[0];
    return {
      likeCount: row?.likes ?? 0,
      viewerCount: row?.viewers_30d ?? 0,
      liked: Boolean(liked?.data?.length),
      isOwner: Boolean(user && pl.user_id === user.id),
    };
  }

  // ── 좋아요 ────────────────────────────────────────────

  async setLike(
    playlistId: string,
    userIn: VerifiedUser | null,
    liked: boolean,
  ) {
    const user = this.requireUser(userIn);
    const pl = await this.loadPublicPlaylist(playlistId);
    if (pl.user_id === user.id)
      throw new ForbiddenException(
        '내 플레이리스트에는 좋아요를 누를 수 없습니다.',
      );
    if (liked) {
      const saved = await supabaseRest(
        'playlist_likes?on_conflict=user_id,playlist_id',
        {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({ user_id: user.id, playlist_id: playlistId }),
        },
      );
      ensureSaved(saved);
    } else {
      const removed = await supabaseRest(
        `playlist_likes?user_id=eq.${user.id}&playlist_id=eq.${playlistId}`,
        {
          method: 'DELETE',
          headers: { Prefer: 'return=minimal' },
        },
      );
      ensureSaved(removed);
    }
    return this.getSignals(playlistId, user);
  }

  // ── 좋아요한 플레이리스트 (보관함) ─────────────────────

  /**
   * 내가 좋아요한 플레이리스트 (최근에 누른 것부터). 홈 추천의 플레이리스트 항목과 같은 모양으로 곡까지 준다.
   * 지금도 공개 중이고 곡이 있는 것만 준다. 익명 공유면 작성자 프로필·채널은 뺀다.
   * likedAt은 좋아요를 누른 시각, likeCount는 다른 화면과 같은 집계 함수의 수다.
   */
  async getLikedPlaylists(userIn: VerifiedUser | null) {
    const user = this.requireUser(userIn);
    const likes = await supabaseRest<
      Array<{ playlist_id: string; created_at: string }>
    >(
      `playlist_likes?user_id=eq.${user.id}&select=playlist_id,created_at&order=created_at.desc&limit=${LIKED_LIMIT}`,
    );
    // 읽지 못했으면 빈 목록 대신 오류를 내서 앱이 이전 목록을 지우지 않게 한다
    if (!likes.ok) {
      throw new ServiceUnavailableException(
        '좋아요한 플레이리스트를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      );
    }
    const likedAt = new Map(
      (likes.data || []).map((r) => [String(r.playlist_id), r.created_at]),
    );
    const playlists = (await this.loadLikedShared([...likedAt.keys()]))
      .map((pl) => ({ ...pl, likedAt: likedAt.get(pl.id) ?? null }))
      .sort((a, b) => (b.likedAt || '').localeCompare(a.likedAt || ''));

    const counts: Record<string, number> = await this.getLikeCounts(
      playlists.map((pl) => pl.id).join(','),
    ).catch(() => ({}));
    // 관리자 영상 매칭을 홈 추천과 똑같이 반영한다
    const mapped = await this.listening.withMappedVideos({
      items: playlists.map((pl) => ({ playlist: pl })),
    });
    return mapped.items.map((it) => ({
      ...it.playlist,
      likeCount: counts[it.playlist.id] ?? 0,
    }));
  }

  private async loadLikedShared(ids: string[]) {
    const valid = ids.filter((id) => UUID_RE.test(id));
    if (valid.length === 0) return [];
    type Row = {
      id: string;
      title?: string;
      author?: string;
      cover_url?: string;
      user_id?: string;
      created_at?: string;
      now_playing_theme?: Record<string, unknown> | null;
      tracks?: Array<{
        id: string;
        youtube_video_id?: string;
        custom_title?: string;
        custom_artist?: string;
        sequence?: number;
      }>;
    };
    const load = (columns: string) =>
      supabaseRest<Row[]>(
        `playlists?id=in.(${valid.join(',')})&is_public=eq.true` +
          `&select=${columns},tracks(id,youtube_video_id,custom_title,custom_artist,sequence)`,
      );
    const columns = 'id,title,author,cover_url,user_id,created_at';
    let res = await load(`${columns},now_playing_theme`);
    // now_playing_theme 열이 없는 DB(SQL 실행 전)에서는 그 열만 빼고 읽는다
    if (!res.ok) res = await load(columns);
    const rows = res.data || [];
    const authors = await this.listening.loadAuthorProfiles(
      rows.map((pl) => pl.user_id).filter((id): id is string => !!id),
    );
    return rows
      .map((pl) => {
        const anonymous = pl.author === ANONYMOUS_AUTHOR;
        const tracks = (pl.tracks || [])
          .slice()
          .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
          .map((t) => ({
            id: t.id,
            youtube_video_id: t.youtube_video_id,
            custom_title: t.custom_title,
            custom_artist: t.custom_artist,
            searchQuery:
              `${t.custom_title || ''} ${t.custom_artist || ''}`.trim(),
          }));
        return {
          id: String(pl.id),
          kind: 'shared' as const,
          title: pl.title || '공유 플레이리스트',
          author: pl.author || '공유 리스너',
          authorAvatar: anonymous
            ? null
            : authors.get(pl.user_id || '')?.avatar || null,
          authorHandle: anonymous
            ? null
            : authors.get(pl.user_id || '')?.handle || null,
          authorColor: anonymous ? null : avatarColorIndex(pl.user_id),
          cover: pl.cover_url || null,
          createdAt: pl.created_at || null,
          trackCount: tracks.length,
          tracks,
          ...(pl.now_playing_theme
            ? { now_playing_theme: pl.now_playing_theme }
            : {}),
        };
      })
      .filter((pl) => pl.tracks.length > 0);
  }

  // ── 조회 기록 ──────────────────────────────────────────

  async recordView(
    body: { playlistId?: string; clientId?: string; source?: string },
    user: VerifiedUser | null,
  ) {
    const playlistId = clean(body.playlistId, 64);
    const clientId = clean(body.clientId, 100);
    if (!playlistId || !UUID_RE.test(playlistId) || (!user && !clientId))
      return false;
    const pl = await this.loadPublicPlaylist(playlistId).catch(() => null);
    if (!pl || (user && pl.user_id === user.id)) return false;
    const source = VIEW_SOURCES.has(String(body.source))
      ? String(body.source)
      : 'unknown';
    await supabaseRest(
      'playlist_views?on_conflict=viewer_key,playlist_id,day',
      {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify({
          viewer_key: user ? `u:${user.id}` : `c:${clientId}`,
          playlist_id: playlistId,
          day: todayKst(),
          user_id: user?.id ?? null,
          source,
        }),
      },
    );
    return true;
  }

  // ── 공유 ──────────────────────────────────────────────

  async createShare(
    playlistId: string,
    clientIdIn: unknown,
    user: VerifiedUser | null,
  ) {
    const clientId = clean(clientIdIn, 100);
    if (!user && !clientId) throw new BadRequestException('잘못된 요청입니다.');
    await this.loadPublicPlaylist(playlistId);
    const id = randomBytes(6).toString('base64url');
    const res = await supabaseRest('playlist_shares', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({
        id,
        playlist_id: playlistId,
        sharer_key: user ? `u:${user.id}` : `c:${clientId}`,
        sharer_user_id: user?.id ?? null,
      }),
    });
    if (!res.ok)
      throw new BadRequestException('공유 링크를 만들지 못했습니다.');
    return { shareId: id };
  }

  async recordShareVisit(
    body: { shareId?: string; playlistId?: string; clientId?: string },
    user: VerifiedUser | null,
  ) {
    const shareId = clean(body.shareId, 32);
    const clientId = clean(body.clientId, 100);
    if (!shareId || (!user && !clientId)) return false;
    const share = await supabaseRest<
      Array<{
        playlist_id: string;
        sharer_key: string;
        sharer_user_id: string | null;
      }>
    >(
      `playlist_shares?id=eq.${encodeURIComponent(shareId)}&select=playlist_id,sharer_key,sharer_user_id&limit=1`,
    );
    const row = share.data?.[0];
    if (!row || (body.playlistId && row.playlist_id !== body.playlistId))
      return false;
    const visitorKey = user ? `u:${user.id}` : `c:${clientId}`;
    // 공유한 본인이 자기 링크로 들어온 것은 세지 않는다
    if (
      visitorKey === row.sharer_key ||
      (user && user.id === row.sharer_user_id)
    )
      return false;
    const pl = await this.loadPublicPlaylist(row.playlist_id).catch(() => null);
    if (!pl || (user && pl.user_id === user.id)) return false;
    await supabaseRest(
      'playlist_share_visits?on_conflict=share_id,visitor_key',
      {
        method: 'POST',
        headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
        body: JSON.stringify({
          share_id: shareId,
          visitor_key: visitorKey,
          playlist_id: row.playlist_id,
        }),
      },
    );
    return true;
  }

  // ── 추천 '관심 없음' ───────────────────────────────────

  async recordNotInterested(
    body: {
      itemType?: string;
      itemId?: string;
      artist?: string;
      clientId?: string;
    },
    user: VerifiedUser | null,
  ) {
    const itemType = String(body.itemType);
    const itemId = clean(body.itemId, 500);
    const clientId = clean(body.clientId, 100);
    if (!FEEDBACK_ITEM_TYPES.has(itemType) || !itemId || (!user && !clientId)) {
      throw new BadRequestException('잘못된 요청입니다.');
    }
    const saved = await supabaseRest(
      'recommendation_feedback?on_conflict=viewer_key,item_type,item_id',
      {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          viewer_key: user ? `u:${user.id}` : `c:${clientId}`,
          user_id: user?.id ?? null,
          item_type: itemType,
          item_id: itemId,
          artist: itemType === 'track' ? clean(body.artist, 200) : null,
          feedback: 'not_interested',
        }),
      },
    );
    ensureSaved(saved);
    this.listening.invalidateRecommendations(user?.id ?? null, clientId);
    return true;
  }
}
