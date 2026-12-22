import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { RateLimiter, supabaseRest } from '../listening/supabase-rest';
import { ListeningService, VerifiedUser } from '../listening/listening.service';
import { uploadedAvatarUrl } from '../account/avatar-storage';
import { handleFormatProblem, normalizeHandle } from '../account/handle';
import { avatarColorIndex } from '../account/avatar-color';

const ANONYMOUS_AUTHOR = '익명의 리스너';
const CACHE_TTL_MS = 60_000;
/** 한 사람이 팔로우할 수 있는 채널 수 (스팸 계정이 무더기로 팔로우하는 것을 막는다) */
const MAX_FOLLOWING = 2000;
/** 팔로워·팔로잉 목록 한 번에 보여 주는 수 */
const FOLLOW_LIST_LIMIT = 100;

export interface ChannelPlaylist {
  id: string;
  title: string;
  author: string;
  cover: string | null;
  createdAt: string | null;
  trackCount: number;
  likeCount: number;
  /** 만든 사람이 정한 재생 화면 꾸미기 (없으면 기본 화면) */
  now_playing_theme?: Record<string, unknown>;
  tracks: Array<{
    id: string;
    youtube_video_id?: string;
    custom_title?: string;
    custom_artist?: string;
    searchQuery: string;
  }>;
}

export interface Channel {
  handle: string;
  nickname: string;
  avatarUrl: string | null;
  /** 프로필 이미지가 없을 때 기본 아바타 색 번호 (계정마다 고정) */
  avatarColor: number | null;
  joinedAt: string | null;
  stats: {
    playlists: number;
    tracks: number;
    likes: number;
    followers: number;
    following: number;
  };
  playlists: ChannelPlaylist[];
}

/** 팔로워·팔로잉 목록의 한 사람 (공개 프로필 정보만) */
export interface ChannelUser {
  handle: string;
  nickname: string;
  avatarUrl: string | null;
  avatarColor: number | null;
}

export interface FollowState {
  following: boolean;
}

type ProfileRow = {
  id: string;
  username?: string | null;
  handle: string;
  avatar_url?: string | null;
  preferences?: { showNicknameOnShared?: boolean } | null;
  created_at?: string | null;
};

type PlaylistRow = {
  id: string;
  title?: string;
  author?: string | null;
  cover_url?: string | null;
  created_at?: string | null;
  now_playing_theme?: Record<string, unknown> | null;
  tracks?: Array<{
    id: string;
    youtube_video_id?: string;
    custom_title?: string;
    custom_artist?: string;
    sequence?: number;
  }>;
};

/**
 * 채널(공개 프로필) = sofar.app/@handle
 * 공개해도 되는 것만 내보낸다: 닉네임, 핸들, 직접 올린 프로필 이미지, 가입 시기,
 * 공개 플레이리스트(익명으로 공유한 것은 제외)와 받은 좋아요 수.
 * 이메일·연령·성별·감상 기록은 내보내지 않는다.
 */
@Injectable()
export class ChannelService {
  private readonly logger = new Logger(ChannelService.name);
  private readonly cache = new Map<
    string,
    { at: number; value: Channel; userId: string }
  >();
  // 팔로우·언팔로우를 반복해 숫자를 흔들거나 알림을 남발하지 못하게 (계정당 분당 30회)
  private readonly followLimiter = new RateLimiter(30, 60_000);

  constructor(private readonly listening: ListeningService) {}

  /**
   * viewerId가 채널 주인이면 캐시를 건너뛴다. 프로필(이미지·닉네임)은 웹이 Supabase에 바로 저장해
   * 서버가 바뀐 줄 모르므로, 본인은 방금 바꾼 내용을 곧바로 봐야 한다. 다른 사람은 최대 60초 늦게 본다.
   */
  async getChannel(input: string, viewerId?: string | null): Promise<Channel> {
    const handle = normalizeHandle(input);
    if (handleFormatProblem(handle)) throw this.notFound();

    const cached = this.cache.get(handle);
    if (
      cached &&
      Date.now() - cached.at < CACHE_TTL_MS &&
      !(viewerId && cached.userId === viewerId)
    )
      return cached.value;

    const profile = await this.loadProfile(handle);

    // '공유 플레이리스트에 닉네임 표시'를 끈 사람의 플레이리스트는 채널에 묶어 보여 주지 않는다
    const showOnChannel = profile.preferences?.showNicknameOnShared !== false;
    const playlistRows = showOnChannel
      ? await this.loadPublicPlaylists(profile.id)
      : [];

    const visible = playlistRows.filter(
      (pl) => pl.author !== ANONYMOUS_AUTHOR && (pl.tracks?.length ?? 0) > 0,
    );
    const [likeCounts, follow] = await Promise.all([
      this.loadLikeCounts(visible.map((pl) => pl.id)),
      this.loadFollowStats(profile.id),
    ]);
    const nickname = profile.username || '리스너';

    const playlists: ChannelPlaylist[] = visible.map((pl) => {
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
        title: pl.title || '플레이리스트',
        author: nickname,
        cover: pl.cover_url || null,
        createdAt: pl.created_at || null,
        trackCount: tracks.length,
        likeCount: likeCounts.get(String(pl.id)) ?? 0,
        ...(pl.now_playing_theme
          ? { now_playing_theme: pl.now_playing_theme }
          : {}),
        tracks,
      };
    });

    const value: Channel = {
      handle: profile.handle,
      nickname,
      avatarUrl: uploadedAvatarUrl(profile.avatar_url),
      avatarColor: avatarColorIndex(profile.id),
      joinedAt: profile.created_at || null,
      stats: {
        playlists: playlists.length,
        tracks: playlists.reduce((sum, pl) => sum + pl.trackCount, 0),
        likes: playlists.reduce((sum, pl) => sum + pl.likeCount, 0),
        followers: follow.followers,
        following: follow.following,
      },
      playlists,
    };
    if (this.cache.size > 2000) this.cache.clear();
    this.cache.set(handle, { at: Date.now(), value, userId: profile.id });
    return value;
  }

  private async loadPublicPlaylists(userId: string): Promise<PlaylistRow[]> {
    const load = (columns: string) =>
      supabaseRest<PlaylistRow[]>(
        `playlists?user_id=eq.${encodeURIComponent(userId)}&is_public=eq.true` +
          `&select=${columns},tracks(id,youtube_video_id,custom_title,custom_artist,sequence)` +
          `&order=created_at.desc&limit=100`,
      );
    const columns = 'id,title,author,cover_url,created_at';
    let res = await load(`${columns},now_playing_theme`);
    // now_playing_theme 열이 없는 DB(SQL 실행 전)에서는 그 열만 빼고 읽는다
    if (!res.ok) res = await load(columns);
    return res.data ?? [];
  }

  /** 보는 사람 기준 상태: 이 채널을 팔로우하고 있는지, 내 채널인지 */
  async getViewerState(
    input: string,
    user: VerifiedUser | null,
  ): Promise<{ following: boolean; isSelf: boolean } | null> {
    if (!user) return null;
    const handle = normalizeHandle(input);
    // 바로 앞에서 getChannel이 캐시에 넣어 둔 주인 ID를 쓰면 프로필·정지 확인을 다시 하지 않아도 된다
    const ownerId =
      this.cache.get(handle)?.userId ?? (await this.loadProfile(handle)).id;
    if (ownerId === user.id) return { following: false, isSelf: true };
    return {
      following: await this.isFollowing(user.id, ownerId),
      isSelf: false,
    };
  }

  // ── 팔로우 ──────────────────────────────────────────────

  async setFollow(
    input: string,
    user: VerifiedUser,
    follow: boolean,
  ): Promise<FollowState> {
    if (!this.followLimiter.allow(user.id)) {
      throw new HttpException(
        '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const handle = normalizeHandle(input);
    if (handleFormatProblem(handle)) throw this.notFound();
    const target = await this.loadProfile(handle);
    if (target.id === user.id) {
      throw new BadRequestException('내 채널은 팔로우할 수 없습니다.');
    }

    const pair = `follower_id=eq.${encodeURIComponent(user.id)}&followee_id=eq.${encodeURIComponent(target.id)}`;
    if (follow) {
      if (!(await this.isFollowing(user.id, target.id))) {
        const mine = await this.loadFollowStats(user.id);
        if (mine.following >= MAX_FOLLOWING) {
          throw new BadRequestException(
            `채널은 ${MAX_FOLLOWING.toLocaleString()}개까지 팔로우할 수 있습니다.`,
          );
        }
        const res = await supabaseRest('channel_follows', {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify({
            follower_id: user.id,
            followee_id: target.id,
          }),
        });
        if (!res.ok) this.saveFailed(res.error);
      }
    } else {
      const res = await supabaseRest(`channel_follows?${pair}`, {
        method: 'DELETE',
        headers: { Prefer: 'return=minimal' },
      });
      if (!res.ok) this.saveFailed(res.error);
    }

    // 두 채널의 숫자가 바뀌었고, 내 추천(팔로우한 채널 우선)도 다시 계산해야 한다
    this.forgetUser(target.id);
    this.forgetUser(user.id);
    this.listening.invalidateRecommendations(user.id, null);

    return { following: follow };
  }

  /**
   * 팔로워·팔로잉 목록은 채널 주인만 볼 수 있다.
   * 다른 사람에게는 있는지조차 알리지 않도록 없는 채널과 같은 404로 답한다.
   */
  private async loadOwnProfile(input: string, user: VerifiedUser) {
    const profile = await this.loadProfile(normalizeHandle(input));
    if (profile.id !== user.id) throw this.notFound();
    return profile;
  }

  /** 내 채널을 팔로우하는 사람 (최근 순, 본인만) */
  async getFollowers(
    input: string,
    user: VerifiedUser,
  ): Promise<ChannelUser[]> {
    const profile = await this.loadOwnProfile(input, user);
    const rows = await supabaseRest<Array<{ follower_id: string }>>(
      `channel_follows?followee_id=eq.${encodeURIComponent(profile.id)}` +
        `&select=follower_id&order=created_at.desc&limit=${FOLLOW_LIST_LIMIT}`,
    );
    return this.loadUsers((rows.data || []).map((r) => r.follower_id));
  }

  /** 내가 팔로우하는 채널 (최근 순, 본인만) */
  async getFollowing(
    input: string,
    user: VerifiedUser,
  ): Promise<ChannelUser[]> {
    const profile = await this.loadOwnProfile(input, user);
    const rows = await supabaseRest<Array<{ followee_id: string }>>(
      `channel_follows?follower_id=eq.${encodeURIComponent(profile.id)}` +
        `&select=followee_id&order=created_at.desc&limit=${FOLLOW_LIST_LIMIT}`,
    );
    return this.loadUsers((rows.data || []).map((r) => r.followee_id));
  }

  private async loadProfile(handle: string): Promise<ProfileRow> {
    if (handleFormatProblem(handle)) throw this.notFound();
    const profileRes = await supabaseRest<ProfileRow[]>(
      `profiles?handle=eq.${encodeURIComponent(handle)}&select=id,username,handle,avatar_url,preferences,created_at&limit=1`,
    );
    const profile = profileRes.data?.[0];
    if (!profile) throw this.notFound();
    if (await this.isBanned(profile.id)) throw this.notFound();
    return profile;
  }

  private async isFollowing(followerId: string, followeeId: string) {
    const res = await supabaseRest<Array<{ follower_id: string }>>(
      `channel_follows?follower_id=eq.${encodeURIComponent(followerId)}` +
        `&followee_id=eq.${encodeURIComponent(followeeId)}&select=follower_id&limit=1`,
    );
    return (res.data?.length ?? 0) > 0;
  }

  /** 팔로워·팔로잉 수. 테이블이 아직 없는 DB(SQL 실행 전)에서는 0 */
  private async loadFollowStats(
    userId: string,
  ): Promise<{ followers: number; following: number }> {
    const res = await supabaseRest<
      Array<{ followers: number | string; following: number | string }>
    >('rpc/get_channel_follow_stats', {
      method: 'POST',
      body: JSON.stringify({ target: userId }),
    });
    const row = res.data?.[0];
    return {
      followers: Number(row?.followers ?? 0) || 0,
      following: Number(row?.following ?? 0) || 0,
    };
  }

  /** 목록에 보여 줄 공개 프로필. 핸들이 없는 계정은 채널이 없으므로 뺀다. 순서는 ids 순서 그대로 */
  private async loadUsers(ids: string[]): Promise<ChannelUser[]> {
    if (ids.length === 0) return [];
    const res = await supabaseRest<
      Array<{
        id: string;
        username?: string | null;
        handle?: string | null;
        avatar_url?: string | null;
      }>
    >(
      `profiles?id=in.(${ids.map(encodeURIComponent).join(',')})&select=id,username,handle,avatar_url`,
    );
    const byId = new Map((res.data || []).map((p) => [p.id, p]));
    const users: ChannelUser[] = [];
    for (const id of ids) {
      const p = byId.get(id);
      if (!p?.handle) continue;
      users.push({
        handle: p.handle,
        nickname: p.username || '리스너',
        avatarUrl: uploadedAvatarUrl(p.avatar_url),
        avatarColor: avatarColorIndex(p.id),
      });
    }
    return users;
  }

  private forgetUser(userId: string) {
    for (const [key, entry] of this.cache) {
      if (entry.userId === userId) this.cache.delete(key);
    }
  }

  private saveFailed(error?: string): never {
    this.logger.warn(`[Channel] follow save failed: ${error || 'unknown'}`);
    throw new ServiceUnavailableException(
      '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    );
  }

  private notFound() {
    return new NotFoundException('채널을 찾을 수 없습니다.');
  }

  /** 정지된 계정의 채널은 없는 것처럼 다룬다 */
  private async isBanned(userId: string): Promise<boolean> {
    const url = process.env.SUPABASE_URL || '';
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    try {
      const res = await fetch(
        `${url}/auth/v1/admin/users/${encodeURIComponent(userId)}`,
        { headers: { apikey: key, Authorization: `Bearer ${key}` } },
      );
      if (!res.ok) return false;
      const user = (await res.json()) as {
        banned_until?: string | null;
        user_metadata?: { is_banned?: boolean };
      };
      const bannedUntil = user.banned_until
        ? Date.parse(user.banned_until)
        : NaN;
      return (
        Boolean(user.user_metadata?.is_banned) ||
        (Number.isFinite(bannedUntil) && bannedUntil > Date.now())
      );
    } catch (e: any) {
      this.logger.warn(`[Channel] ban check skipped: ${e?.message || e}`);
      return false;
    }
  }

  /** 받은 좋아요 수 (좋아요 집계와 같은 기준: get_playlist_signal_stats) */
  private async loadLikeCounts(ids: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (ids.length === 0) return map;
    const res = await supabaseRest<
      Array<{ playlist_id: string; likes: number }>
    >('rpc/get_playlist_signal_stats', {
      method: 'POST',
      body: JSON.stringify({ playlist_ids: ids }),
    });
    for (const row of res.data || [])
      map.set(String(row.playlist_id), row.likes ?? 0);
    return map;
  }
}
