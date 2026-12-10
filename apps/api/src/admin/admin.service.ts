import { seasonOf } from '../chart/season';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { supabaseRest } from '../listening/supabase-rest';
import {
  removeUserAvatarFiles,
  uploadedAvatarUrl,
} from '../account/avatar-storage';
import { ChartService, MismatchReport } from '../chart/chart.service';
import { SearchService } from '../search/search.service';
import { sanitizeNowPlayingTheme } from './now-playing-theme';

export class CuratedTrackDto {
  id?: string;
  custom_title: string;
  custom_artist: string;
  artwork?: string | null;
  youtube_video_id?: string;
  durationSec?: number;
  searchQuery?: string;
}

/**
 * 분류: 장르, 테마, 추천('추천' 탭에만 보임).
 * 상황 분류는 테마로 합쳤다. 그 밖의 값은 모두 테마로 저장한다 (예전 'situation' 요청 포함)
 */
type CuratedCategory = 'theme' | 'genre' | 'recommend';
function normalizeCategory(category?: string): CuratedCategory {
  return category === 'genre' || category === 'recommend' ? category : 'theme';
}

export class CuratedPlaylistDto {
  id?: string;
  category: CuratedCategory;
  /** 장르·테마 플레이리스트를 홈 '추천' 탭에도 보여 줄지 (분류가 추천이면 의미 없음) */
  show_in_recommend?: boolean;
  category_label?: string;
  title: string;
  subtitle?: string;
  cover?: string;
  tag?: string;
  author?: string;
  display_order?: number;
  is_active?: boolean;
  is_system?: boolean;
  tracks?: CuratedTrackDto[];
  /** 'admin' | 'curation_feed' (외부 큐레이션 피드로 받은 플레이리스트) */
  source?: string;
  /** 계절·기념일 노출 기간 (매년 반복, 'MM-DD'). 둘 다 있어야 기간으로 본다. 빈 값이면 항상 노출 */
  season_start?: string | null;
  season_end?: string | null;
  external_id?: string | null;
  external_revision?: string | null;
  /** Now Playing 테마 (배경·효과). null이면 기본 화면 */
  now_playing_theme?: Record<string, unknown> | null;
}

/**
 * 사용자 표시 이름: 앱과 같은 우선순위 (사용자가 정한 닉네임 → 계정 이름 → 이메일 앞부분).
 * profiles.username은 사용자가 정한 닉네임, user_metadata.display_name도 같은 값이다.
 */
function displayNameOf(
  profile: { username?: string | null } | undefined,
  authUser: { email?: string; user_metadata?: Record<string, any> } | undefined,
  fallback = '사용자',
): string {
  const meta = authUser?.user_metadata || {};
  const email = authUser?.email || (profile as any)?.email;
  return (
    profile?.username ||
    meta.display_name ||
    meta.full_name ||
    meta.name ||
    (email ? String(email).split('@')[0] : '') ||
    fallback
  );
}

interface UserIdentity {
  nickname: string;
  handle: string | null;
  /** 운영 계정: 관리자가 운영하는 계정 (auth app_metadata.managed). 비공개 플레이리스트도 검토 대기로 보인다 */
  managed: boolean;
}

/** auth 사용자(app_metadata는 본인이 바꿀 수 없다)가 운영 계정인지 */
const isManagedAccount = (u: any): boolean => u?.app_metadata?.managed === true;

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private readonly chartService: ChartService,
    private readonly searchService: SearchService,
  ) {}

  private getSupabaseConfig() {
    const url = process.env.SUPABASE_URL || '';
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
    return { url, key };
  }

  private getHeaders() {
    const { key } = this.getSupabaseConfig();
    return {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Prefer: 'return=representation',
    };
  }

  /** 시스템 기본 8대 장르 큐레이션 목록 추출 */
  private async getSystemGenrePlaylists(): Promise<CuratedPlaylistDto[]> {
    try {
      const allCategories =
        await this.chartService.getCuratedCategoryPlaylists();
      return allCategories
        .filter((cat) => cat.id && cat.id.startsWith('cat-'))
        .map((cat, idx) => ({
          id: cat.id,
          category: 'genre' as const,
          category_label: cat.categoryLabel || '장르별',
          title: cat.title,
          subtitle: cat.subtitle || '실시간 음원 차트 자동 연동 (50곡)',
          cover: cat.cover || cat.tracks?.[0]?.artwork || '',
          tag: cat.tag || cat.title,
          author: cat.author || 'sofar',
          display_order: idx - 100, // 시스템 기본 큐레이션은 상단 배치
          is_active: true,
          is_system: true,
          tracks: (cat.tracks || []).map((t) => ({
            id: t.id,
            custom_title: t.custom_title,
            custom_artist: t.custom_artist,
            artwork: t.artwork,
            youtube_video_id: t.youtube_video_id,
            durationSec: t.durationSec,
            searchQuery: t.searchQuery,
          })),
        }));
    } catch (err: any) {
      this.logger.warn(
        `[Admin] Failed to load system genre playlists: ${err?.message || err}`,
      );
      return [];
    }
  }

  /** 전체 큐레이션 플레이리스트 목록 조회 (시스템 기본 장르 + 커스텀 DB 큐레이션 병합) */
  async listPlaylists(): Promise<CuratedPlaylistDto[]> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    let dbPlaylists: CuratedPlaylistDto[] = [];

    if (url && headers.apikey) {
      try {
        const response = await fetch(
          `${url}/rest/v1/curated_playlists?order=display_order.asc,created_at.desc&select=*`,
          { headers },
        );

        if (response.ok) {
          dbPlaylists = await response.json();
        } else {
          const errText = await response.text();
          this.logger.warn(
            `[Admin] List playlists failed: ${response.status} ${errText}`,
          );
        }
      } catch (error: any) {
        this.logger.error(
          `[Admin] List playlists error: ${error?.message || error}`,
        );
      }
    }

    const systemGenrePlaylists = await this.getSystemGenrePlaylists();
    return [
      ...systemGenrePlaylists,
      ...dbPlaylists.map((row) => ({
        ...row,
        category: normalizeCategory(row.category),
      })),
    ];
  }

  /** 단일 플레이리스트 상세 조회 */
  async getPlaylist(id: string): Promise<CuratedPlaylistDto | null> {
    if (id && id.startsWith('cat-')) {
      const systemGenres = await this.getSystemGenrePlaylists();
      const found = systemGenres.find((g) => g.id === id);
      if (found) return found;
    }

    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      const response = await fetch(
        `${url}/rest/v1/curated_playlists?id=eq.${encodeURIComponent(id)}&select=*`,
        { headers },
      );

      if (!response.ok) {
        this.logger.warn(`[Admin] Get playlist failed: ${response.status}`);
        return null;
      }

      const rows = await response.json();
      if (!rows || rows.length === 0) return null;
      return { ...rows[0], category: normalizeCategory(rows[0].category) };
    } catch (error: any) {
      this.logger.error(
        `[Admin] Get playlist error: ${error?.message || error}`,
      );
      return null;
    }
  }

  /** 신규 플레이리스트 생성 */
  async createPlaylist(
    data: CuratedPlaylistDto,
  ): Promise<CuratedPlaylistDto | null> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    // ID가 없으면 자동 생성
    const rawId = data.id && data.id.trim() ? data.id.trim() : '';
    const category = normalizeCategory(data.category);
    const id = rawId || `sofar-${category}-${Date.now()}`;
    const now = new Date().toISOString();

    const body = {
      id,
      category,
      category_label: data.category_label || 'sofar',
      title: data.title,
      subtitle: data.subtitle || '',
      cover: data.cover || '',
      tag: data.tag || '',
      author: data.author || 'sofar',
      display_order: data.display_order ?? 0,
      is_active: data.is_active ?? false,
      tracks: data.tracks || [],
      created_at: now,
      updated_at: now,
    };
    // 기본 테마면 열을 보내지 않는다 (마이그레이션 전 DB에서도 만들 수 있게)
    const theme = sanitizeNowPlayingTheme(data.now_playing_theme);
    if (theme) (body as Record<string, unknown>).now_playing_theme = theme;
    // '추천 탭에도 노출'도 켰을 때만 보낸다 (열을 추가하기 전 DB에서도 만들 수 있게)
    if (data.show_in_recommend && category !== 'recommend') {
      (body as Record<string, unknown>).show_in_recommend = true;
    }
    // 노출 기간도 정했을 때만 보낸다 (기간 열을 추가하기 전 DB에서도 만들 수 있게)
    const season = seasonOf(data.season_start, data.season_end);
    if (season) {
      Object.assign(body, {
        season_start: season.start,
        season_end: season.end,
      });
    }

    try {
      this.logger.log(
        `[Admin] Sending create request to Supabase: ${id} (${data.title})`,
      );
      const response = await fetch(`${url}/rest/v1/curated_playlists`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errText = await response.text();
        this.logger.error(
          `[Admin] Create playlist failed: HTTP ${response.status} - ${errText}`,
        );
        throw new Error(`Supabase HTTP ${response.status}: ${errText}`);
      }

      const rows = await response.json();
      return rows?.[0] || null;
    } catch (error: any) {
      this.logger.error(
        `[Admin] Create playlist exception: ${error?.message || error}`,
      );
      throw error;
    }
  }

  /** 플레이리스트 수정 */
  async updatePlaylist(
    id: string,
    data: Partial<CuratedPlaylistDto>,
  ): Promise<CuratedPlaylistDto | null> {
    if (id && id.startsWith('cat-')) {
      throw new Error(
        '시스템 기본 장르 큐레이션은 실시간 차트와 연동되어 직접 수정할 수 없습니다.',
      );
    }

    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    const body: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    if (data.category !== undefined)
      body.category = normalizeCategory(data.category);
    // 분류가 추천이면 이미 추천 탭에만 보이므로 끈다
    if (data.show_in_recommend !== undefined)
      body.show_in_recommend =
        data.show_in_recommend === true && body.category !== 'recommend';
    // 노출 기간: 둘 다 맞는 형식이면 저장, 하나라도 비었거나 틀리면 기간을 지운다 (항상 노출)
    if (data.season_start !== undefined || data.season_end !== undefined) {
      const season = seasonOf(data.season_start, data.season_end);
      body.season_start = season?.start ?? null;
      body.season_end = season?.end ?? null;
    }
    if (data.category_label !== undefined)
      body.category_label = data.category_label;
    if (data.title !== undefined) body.title = data.title;
    if (data.subtitle !== undefined) body.subtitle = data.subtitle;
    if (data.cover !== undefined) body.cover = data.cover;
    if (data.tag !== undefined) body.tag = data.tag;
    if (data.author !== undefined) body.author = data.author;
    if (data.display_order !== undefined)
      body.display_order = data.display_order;
    if (data.is_active !== undefined) body.is_active = data.is_active;
    if (data.tracks !== undefined) body.tracks = data.tracks;
    if (data.now_playing_theme !== undefined) {
      const theme = sanitizeNowPlayingTheme(data.now_playing_theme);
      if (theme !== undefined) body.now_playing_theme = theme;
    }

    try {
      const response = await fetch(
        `${url}/rest/v1/curated_playlists?id=eq.${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify(body),
        },
      );

      if (!response.ok) {
        const errText = await response.text();
        this.logger.warn(
          `[Admin] Update playlist failed: ${response.status} ${errText}`,
        );
        return null;
      }

      const rows = await response.json();
      if (!rows || rows.length === 0) {
        throw new NotFoundException(`Playlist not found: ${id}`);
      }
      return rows[0];
    } catch (error: any) {
      if (error instanceof NotFoundException) throw error;
      this.logger.error(
        `[Admin] Update playlist error: ${error?.message || error}`,
      );
      return null;
    }
  }

  /** 플레이리스트 삭제 */
  async deletePlaylist(id: string): Promise<boolean> {
    if (id && id.startsWith('cat-')) {
      throw new Error('시스템 기본 장르 큐레이션은 삭제할 수 없습니다.');
    }

    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      const response = await fetch(
        `${url}/rest/v1/curated_playlists?id=eq.${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          headers,
        },
      );

      if (!response.ok) {
        const errText = await response.text();
        this.logger.warn(
          `[Admin] Delete playlist failed: ${response.status} ${errText}`,
        );
        return false;
      }

      this.logger.log(`[Admin] Deleted playlist: ${id}`);
      return true;
    } catch (error: any) {
      this.logger.error(
        `[Admin] Delete playlist error: ${error?.message || error}`,
      );
      return false;
    }
  }

  /** 플레이리스트 노출 순서 일괄 변경 */
  async reorderPlaylists(orderedIds: string[]): Promise<boolean> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      // 각 ID에 대해 display_order를 인덱스 순서로 업데이트
      const updates = orderedIds.map((id, index) =>
        fetch(
          `${url}/rest/v1/curated_playlists?id=eq.${encodeURIComponent(id)}`,
          {
            method: 'PATCH',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify({
              display_order: index,
              updated_at: new Date().toISOString(),
            }),
          },
        ),
      );

      const results = await Promise.all(updates);
      const allOk = results.every((r) => r.ok);

      if (!allOk) {
        this.logger.warn('[Admin] Some reorder updates failed.');
      }

      return allOk;
    } catch (error: any) {
      this.logger.error(
        `[Admin] Reorder playlists error: ${error?.message || error}`,
      );
      return false;
    }
  }

  /** 사용자 ID → 닉네임·핸들 */
  private async getUsersMap(): Promise<Map<string, UserIdentity>> {
    const userMap = new Map<string, UserIdentity>();
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      const authById = new Map<string, any>();
      const authRes = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, {
        headers,
      });
      if (authRes.ok) {
        const json = await authRes.json();
        const users = json.users || json || [];
        if (Array.isArray(users)) {
          users.forEach((u: any) => {
            if (!u.id) return;
            authById.set(u.id, u);
            userMap.set(u.id, {
              nickname: displayNameOf(undefined, u),
              handle: null,
              managed: isManagedAccount(u),
            });
          });
        }
      }

      // handle 컬럼이 없는 DB(핸들 SQL 실행 전)에서도 닉네임은 보이도록 한 번 더 시도
      let profileRes = await fetch(
        `${url}/rest/v1/profiles?select=id,username,email,handle`,
        { headers },
      );
      if (!profileRes.ok) {
        profileRes = await fetch(
          `${url}/rest/v1/profiles?select=id,username,email`,
          { headers },
        );
      }
      if (profileRes.ok) {
        const profiles = await profileRes.json();
        if (Array.isArray(profiles)) {
          profiles.forEach((p: any) => {
            if (!p.id) return;
            userMap.set(p.id, {
              nickname: displayNameOf(p, authById.get(p.id)),
              handle: p.handle || null,
              managed: isManagedAccount(authById.get(p.id)),
            });
          });
        }
      }
    } catch (err: any) {
      this.logger.warn(`[Admin] Fetch users map error: ${err?.message || err}`);
    }

    return userMap;
  }

  /**
   * 공유 플레이리스트 목록 조회: 공개된 유저 플레이리스트 + 운영 계정의 비공개 플레이리스트(검토 대기).
   * 일반 유저의 비공개 플레이리스트는 내려 주지 않는다.
   */
  async listUserPlaylists(): Promise<any[]> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();
    const usersMap = await this.getUsersMap();

    try {
      let rawPlaylists: any[] = [];
      const select =
        'id,user_id,title,cover_url,is_public,created_at,author,tracks(id,custom_title,custom_artist,youtube_video_id,sequence)';
      const managedIds = [...usersMap.entries()]
        .filter(([, u]) => u.managed)
        .map(([id]) => id);
      const filter = managedIds.length
        ? `or=(is_public.eq.true,and(is_public.eq.false,user_id.in.(${managedIds.join(',')})))`
        : 'is_public=eq.true';
      const response = await fetch(
        `${url}/rest/v1/playlists?${filter}&order=created_at.desc&select=${select}`,
        { headers },
      );

      if (response.ok) {
        rawPlaylists = await response.json();
      }

      return rawPlaylists.map((pl: any) => {
        const owner = pl.user_id ? usersMap.get(pl.user_id) : undefined;
        const userNickname = owner?.nickname || null;
        const author =
          pl.author ||
          userNickname ||
          (pl.user_id ? `유저 (${pl.user_id.substring(0, 6)})` : '공유 사용자');
        const cover = pl.cover || pl.cover_url || null;
        return {
          ...pl,
          cover,
          cover_url: cover,
          is_public: pl.is_public !== false,
          // 유저 플레이리스트의 노출은 is_public이 정한다 (is_active 열은 기본값 true라 비공개여도 true일 수 있다)
          is_active: pl.is_public !== false && pl.is_active !== false,
          author,
          user_nickname: userNickname || author,
          owner_nickname: userNickname || author,
          owner_handle: owner?.handle || null,
          owner_managed: owner?.managed === true,
        };
      });
    } catch (error: any) {
      this.logger.error(
        `[Admin] List user playlists error: ${error?.message || error}`,
      );
      return [];
    }
  }

  /** 단일 유저 플레이리스트 상세 조회 */
  async getUserPlaylist(id: string): Promise<any | null> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();
    const usersMap = await this.getUsersMap();

    try {
      let pl: any = null;
      // now_playing_theme 열이 없는 DB에서도 읽히도록 실패하면 그 열을 빼고 다시 읽는다
      const base =
        'id,user_id,title,cover_url,is_public,created_at,author,tracks(id,custom_title,custom_artist,youtube_video_id,sequence)';
      for (const select of [`${base},now_playing_theme`, base]) {
        const response = await fetch(
          `${url}/rest/v1/playlists?id=eq.${encodeURIComponent(id)}&select=${select}`,
          { headers },
        );
        if (response.ok) {
          const rows = await response.json();
          if (rows && rows.length > 0) pl = rows[0];
          break;
        }
      }

      if (!pl) return null;

      const owner = pl.user_id ? usersMap.get(pl.user_id) : undefined;
      const userNickname = owner?.nickname || null;
      const author =
        pl.author ||
        userNickname ||
        (pl.user_id ? `유저 (${pl.user_id.substring(0, 6)})` : '공유 사용자');
      const cover = pl.cover || pl.cover_url || null;
      return {
        ...pl,
        cover,
        cover_url: cover,
        is_public: pl.is_public !== false,
        // 유저 플레이리스트의 노출은 is_public이 정한다 (is_active 열은 기본값 true라 비공개여도 true일 수 있다)
        is_active: pl.is_public !== false && pl.is_active !== false,
        author,
        user_nickname: userNickname || author,
        owner_nickname: userNickname || author,
        owner_handle: owner?.handle || null,
        owner_managed: owner?.managed === true,
      };
    } catch (error: any) {
      this.logger.error(
        `[Admin] Get user playlist error: ${error?.message || error}`,
      );
      return null;
    }
  }

  /** 유저 플레이리스트 수정 (노출 여부, 공개 여부, 제목 등) */
  async updateUserPlaylist(
    id: string,
    data: Partial<{
      title: string;
      is_public: boolean;
      is_active: boolean;
      cover_url: string;
      now_playing_theme: Record<string, unknown> | null;
    }>,
  ): Promise<any | null> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      const updatePayload: Record<string, any> = {};
      if (data.title !== undefined) updatePayload.title = data.title;
      if (data.cover_url !== undefined)
        updatePayload.cover_url = data.cover_url;
      if (data.now_playing_theme !== undefined) {
        const theme = sanitizeNowPlayingTheme(data.now_playing_theme);
        if (theme !== undefined) updatePayload.now_playing_theme = theme;
      }

      // 유저 플레이리스트 노출 상태의 DB 컬럼은 is_public 이 기본값
      if (data.is_public !== undefined) {
        updatePayload.is_public = data.is_public;
      } else if (data.is_active !== undefined) {
        updatePayload.is_public = data.is_active;
      }

      const response = await fetch(
        `${url}/rest/v1/playlists?id=eq.${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify(updatePayload),
        },
      );

      if (!response.ok) {
        const errText = await response.text();
        this.logger.warn(
          `[Admin] Update user playlist failed: ${response.status} ${errText}`,
        );
        return null;
      }

      const rows = await response.json();
      return rows && rows.length > 0 ? rows[0] : null;
    } catch (error: any) {
      this.logger.error(
        `[Admin] Update user playlist error: ${error?.message || error}`,
      );
      return null;
    }
  }

  /** 유저 플레이리스트 삭제 */
  async deleteUserPlaylist(id: string): Promise<boolean> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      await fetch(
        `${url}/rest/v1/tracks?playlist_id=eq.${encodeURIComponent(id)}`,
        { method: 'DELETE', headers },
      );
      const response = await fetch(
        `${url}/rest/v1/playlists?id=eq.${encodeURIComponent(id)}`,
        { method: 'DELETE', headers },
      );

      return response.ok;
    } catch (error: any) {
      this.logger.error(
        `[Admin] Delete user playlist error: ${error?.message || error}`,
      );
      return false;
    }
  }

  /** 대시보드 리스너 인사이트 (불일치 리포트, 일일 인기 노래, 일일 인기 플레이리스트, 실무 마케팅 지표) */
  async getDashboardInsights(): Promise<{
    mismatchTracks: MismatchReport[];
    dailyTopSongs: any[];
    dailyTopPlaylists: any[];
    marketingMetrics: any;
  }> {
    try {
      const [
        curatedPlaylists,
        userPlaylists,
        users,
        mismatchTracks,
        dailyTopSongs,
      ] = await Promise.all([
        this.listPlaylists(),
        this.listUserPlaylists(),
        this.listUsers(),
        this.chartService.getMismatchReports(20),
        this.chartService.getDailyTopSongs(10),
      ]);

      const totalUsers = users.length;
      const activeUsersCount = users.filter((u) => !u.is_banned).length;
      const usersWithPlaylists = users.filter(
        (u) => (u.playlist_count || 0) > 0,
      ).length;

      const [dailyTopPlaylists, marketingMetrics] = await Promise.all([
        this.chartService.getDailyTopPlaylists(
          curatedPlaylists,
          userPlaylists,
          5,
        ),
        this.chartService.getMarketingMetrics(
          totalUsers,
          activeUsersCount,
          usersWithPlaylists,
        ),
      ]);

      return {
        mismatchTracks,
        dailyTopSongs,
        dailyTopPlaylists,
        marketingMetrics,
      };
    } catch (error: any) {
      this.logger.error(
        `[Admin] getDashboardInsights error: ${error?.message || error}`,
      );
      return {
        mismatchTracks: [],
        dailyTopSongs: [],
        dailyTopPlaylists: [],
        marketingMetrics: null,
      };
    }
  }

  /** 불일치 리포트 건 상태 처리 (해결 또는 미해결 복원) */
  async resolveMismatch(
    searchQuery?: string,
    youtube_video_id?: string,
    targetStatus: 'resolved' | 'pending' = 'resolved',
  ): Promise<{ success: boolean }> {
    return this.chartService.resolveMismatchFeedback(
      searchQuery,
      youtube_video_id,
      targetStatus,
    );
  }

  /** 전체 사용자 목록 조회 */
  async listUsers(): Promise<any[]> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      let authUsers: any[] = [];
      const profilesMap = new Map<string, any>();
      const playlistsCountMap = new Map<
        string,
        { playlistCount: number; trackCount: number }
      >();

      // 1. Supabase Auth 사용자 목록 가져오기
      if (url && headers.apikey) {
        try {
          const authRes = await fetch(
            `${url}/auth/v1/admin/users?per_page=1000`,
            { headers },
          );
          if (authRes.ok) {
            const authJson = await authRes.json();
            authUsers =
              authJson.users || (Array.isArray(authJson) ? authJson : []);
          }
        } catch (e) {
          this.logger.warn(`[Admin] Auth users fetch failed: ${e}`);
        }

        // 2. profiles 테이블 조회
        try {
          const profileRes = await fetch(`${url}/rest/v1/profiles?select=*`, {
            headers,
          });
          if (profileRes.ok) {
            const profiles = await profileRes.json();
            if (Array.isArray(profiles)) {
              profiles.forEach((p: any) => {
                if (p.id) profilesMap.set(p.id, p);
              });
            }
          }
        } catch (e) {
          this.logger.warn(`[Admin] Profiles fetch failed: ${e}`);
        }

        // 3. 사용자별 플레이리스트 및 트랙 집계
        try {
          const plRes = await fetch(
            `${url}/rest/v1/playlists?select=id,user_id,tracks(id)`,
            { headers },
          );
          if (plRes.ok) {
            const pls = await plRes.json();
            if (Array.isArray(pls)) {
              pls.forEach((pl: any) => {
                if (pl.user_id) {
                  const current = playlistsCountMap.get(pl.user_id) || {
                    playlistCount: 0,
                    trackCount: 0,
                  };
                  const trCount = Array.isArray(pl.tracks)
                    ? pl.tracks.length
                    : 0;
                  playlistsCountMap.set(pl.user_id, {
                    playlistCount: current.playlistCount + 1,
                    trackCount: current.trackCount + trCount,
                  });
                }
              });
            }
          }
        } catch (e) {
          this.logger.warn(`[Admin] Playlists count fetch failed: ${e}`);
        }
      }

      // Supabase 데이터가 있거나 profiles가 있는 경우 조합
      const userList: any[] = [];
      const handledUserIds = new Set<string>();

      // Auth users 처리
      authUsers.forEach((u: any) => {
        handledUserIds.add(u.id);
        const profile = profilesMap.get(u.id) || {};
        const stats = playlistsCountMap.get(u.id) || {
          playlistCount: 0,
          trackCount: 0,
        };

        const nickname = displayNameOf(profile, u);

        // 앱과 같은 기준: 직접 올린 이미지만 (Google 사진은 앱에 보이지 않음)
        const avatar =
          uploadedAvatarUrl(u.user_metadata?.custom_avatar_url) ||
          uploadedAvatarUrl(profile.avatar_url);

        const provider =
          u.app_metadata?.provider ||
          (u.identities && u.identities.length > 0
            ? u.identities[0]?.provider
            : null) ||
          (u.email?.includes('google') ? 'google' : 'email');

        const isBanned = !!(
          u.banned_until ||
          u.user_metadata?.is_banned ||
          profile.is_banned
        );

        userList.push({
          id: u.id,
          email: u.email || profile.email || '이메일 없음',
          nickname,
          handle: profile.handle || null,
          avatar_url: avatar,
          provider: provider === 'google' ? 'google' : 'email',
          created_at:
            u.created_at || profile.created_at || new Date().toISOString(),
          last_sign_in_at:
            u.last_sign_in_at || u.updated_at || profile.updated_at || null,
          playlist_count: stats.playlistCount,
          track_count: stats.trackCount,
          is_banned: isBanned,
          status: isBanned ? 'banned' : 'active',
          role: u.role || 'user',
        });
      });

      // profiles 테이블에만 있고 authUsers에 누락된 경우 처리
      profilesMap.forEach((profile, id) => {
        if (!handledUserIds.has(id)) {
          handledUserIds.add(id);
          const stats = playlistsCountMap.get(id) || {
            playlistCount: 0,
            trackCount: 0,
          };
          const nickname = displayNameOf(profile, undefined);
          const isBanned = !!profile.is_banned;

          userList.push({
            id,
            email: profile.email || '이메일 없음',
            nickname,
            handle: profile.handle || null,
            avatar_url: uploadedAvatarUrl(profile.avatar_url),
            provider: profile.email?.includes('gmail') ? 'google' : 'email',
            created_at: profile.created_at || new Date().toISOString(),
            last_sign_in_at: profile.updated_at || null,
            playlist_count: stats.playlistCount,
            track_count: stats.trackCount,
            is_banned: isBanned,
            status: isBanned ? 'banned' : 'active',
            role: 'user',
          });
        }
      });

      // 만약 조회된 사용자가 없다면, 관리자 콘솔 시연 및 로컬 개발용 샘플 데이터 생성
      if (userList.length === 0) {
        return this.getMockUsers();
      }

      // 최신 가입순 정렬
      return userList.sort(
        (a, b) =>
          new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
    } catch (error: any) {
      this.logger.error(`[Admin] List users error: ${error?.message || error}`);
      return this.getMockUsers();
    }
  }

  /** 단일 사용자 상세 조회 */
  async getUser(id: string): Promise<any | null> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      let user: any = null;
      const users = await this.listUsers();
      user = users.find((u) => u.id === id);

      if (!user) {
        return null;
      }

      // 사용자의 플레이리스트 목록 조회
      let userPlaylists: any[] = [];
      if (url && headers.apikey) {
        const plRes = await fetch(
          `${url}/rest/v1/playlists?user_id=eq.${encodeURIComponent(id)}&order=created_at.desc&select=id,title,cover_url,is_public,created_at,tracks(id,custom_title,custom_artist,youtube_video_id)`,
          { headers },
        );
        if (plRes.ok) {
          userPlaylists = await plRes.json();
        }
      }

      return {
        ...user,
        playlists: userPlaylists,
      };
    } catch (error: any) {
      this.logger.error(`[Admin] Get user error: ${error?.message || error}`);
      return null;
    }
  }

  /** 사용자 정보 및 상태 수정 */
  async updateUser(
    id: string,
    data: Partial<{ nickname: string; is_banned: boolean; status: string }>,
  ): Promise<any | null> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      // 정지 여부를 보내지 않은 요청(닉네임만 변경)은 정지 상태를 건드리지 않는다
      const banChanged =
        data.is_banned !== undefined || data.status !== undefined;
      const isBanned =
        data.is_banned !== undefined
          ? data.is_banned
          : data.status === 'banned';

      // 1. profiles 테이블 업데이트
      if (url && headers.apikey) {
        // profiles에는 닉네임(username)만 있다. 정지 여부는 Auth 계정에 둔다
        const nickname =
          typeof data.nickname === 'string' ? data.nickname.trim() : undefined;
        if (nickname) {
          const res = await fetch(
            `${url}/rest/v1/profiles?id=eq.${encodeURIComponent(id)}`,
            {
              method: 'PATCH',
              headers,
              body: JSON.stringify({
                username: nickname,
                updated_at: new Date().toISOString(),
              }),
            },
          );
          if (!res.ok) {
            this.logger.warn(
              `[Admin] profile nickname update failed (${res.status}): ${await res.text().catch(() => '')}`,
            );
          }
          // 공유 플레이리스트 작성자 이름도 맞춘다 (익명으로 표시 중인 것은 그대로)
          await fetch(
            `${url}/rest/v1/playlists?user_id=eq.${encodeURIComponent(id)}&or=(author.is.null,author.neq.${encodeURIComponent('"익명의 리스너"')})`,
            {
              method: 'PATCH',
              headers,
              body: JSON.stringify({ author: nickname }),
            },
          ).catch(() => undefined);
        }

        // 2. Supabase Auth 사용자 메타데이터 업데이트 (선택적)
        try {
          await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers,
            body: JSON.stringify({
              // 앱은 display_name을 닉네임으로 쓴다 (full_name은 Google 로그인 때 덮어써짐)
              user_metadata: {
                ...(data.nickname
                  ? { display_name: data.nickname.trim() }
                  : {}),
                ...(banChanged ? { is_banned: isBanned } : {}),
              },
              ...(banChanged
                ? { ban_duration: isBanned ? '876000h' : 'none' } // 100년 정지 or 해제
                : {}),
            }),
          });
        } catch (e) {
          // auth api 권한 없어도 진행
        }
      }

      return {
        id,
        success: true,
        ...data,
        ...(banChanged
          ? { is_banned: isBanned, status: isBanned ? 'banned' : 'active' }
          : {}),
      };
    } catch (error: any) {
      this.logger.error(
        `[Admin] Update user error: ${error?.message || error}`,
      );
      return null;
    }
  }

  /** 핸들 초기화 (supabase_profile_handles.sql의 admin_reset_handle) */
  async resetHandle(
    id: string,
  ): Promise<{ handle: string; previous: string | null }> {
    const res = await supabaseRest<{
      ok: boolean;
      reason?: string;
      handle?: string;
      previous?: string | null;
    }>('rpc/admin_reset_handle', {
      method: 'POST',
      body: JSON.stringify({ p_user: id }),
    });
    if (!res.ok || !res.data) {
      this.logger.error(`[Admin] reset handle failed: ${res.error}`);
      throw new ServiceUnavailableException(
        res.status === 404
          ? '핸들 초기화 함수가 없습니다 (supabase_profile_handles.sql 다시 실행 필요).'
          : '핸들을 초기화하지 못했습니다.',
      );
    }
    if (!res.data.ok || !res.data.handle) {
      throw new BadRequestException(
        res.data.reason === 'no_profile'
          ? '프로필이 없는 사용자입니다. 사용자가 처음 로그인하면 핸들이 만들어집니다.'
          : '핸들을 초기화하지 못했습니다.',
      );
    }
    this.logger.log(
      `[Admin] handle reset ${id}: @${res.data.previous} → @${res.data.handle}`,
    );
    return { handle: res.data.handle, previous: res.data.previous ?? null };
  }

  /** 프로필 이미지 삭제 (부적절한 이미지) → 기본 아바타로 */
  async resetAvatar(id: string): Promise<{ removedFiles: number }> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();
    const uid = encodeURIComponent(id);

    const removedFiles = await removeUserAvatarFiles(url, headers, id);
    const profileRes = await fetch(`${url}/rest/v1/profiles?id=eq.${uid}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        avatar_url: '',
        updated_at: new Date().toISOString(),
      }),
    });
    const authRes = await fetch(`${url}/auth/v1/admin/users/${uid}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ user_metadata: { custom_avatar_url: null } }),
    });
    if (!profileRes.ok || !authRes.ok) {
      this.logger.error(
        `[Admin] reset avatar failed (profile ${profileRes.status}, auth ${authRes.status})`,
      );
      throw new ServiceUnavailableException(
        '프로필 이미지를 지우지 못했습니다. 잠시 후 다시 시도해 주세요.',
      );
    }
    this.logger.log(`[Admin] avatar reset ${id} (${removedFiles} files)`);
    return { removedFiles };
  }

  /** 사용자 삭제 */
  async deleteUser(id: string): Promise<boolean> {
    const { url } = this.getSupabaseConfig();
    const headers = this.getHeaders();

    try {
      if (url && headers.apikey) {
        // 연관 트랙 및 플레이리스트 정리
        const plRes = await fetch(
          `${url}/rest/v1/playlists?user_id=eq.${encodeURIComponent(id)}&select=id`,
          { headers },
        );
        if (plRes.ok) {
          const pls = await plRes.json();
          if (Array.isArray(pls)) {
            for (const pl of pls) {
              await fetch(
                `${url}/rest/v1/tracks?playlist_id=eq.${encodeURIComponent(pl.id)}`,
                { method: 'DELETE', headers },
              );
            }
          }
        }
        await fetch(
          `${url}/rest/v1/playlists?user_id=eq.${encodeURIComponent(id)}`,
          { method: 'DELETE', headers },
        );
        await fetch(`${url}/rest/v1/profiles?id=eq.${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers,
        });

        // Supabase Auth 유저 삭제
        await fetch(`${url}/auth/v1/admin/users/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          headers,
        });
      }

      return true;
    } catch (error: any) {
      this.logger.error(
        `[Admin] Delete user error: ${error?.message || error}`,
      );
      return false;
    }
  }

  /** 사용자 통계 요약 지표 */
  async getUserStats(): Promise<{
    totalUsers: number;
    activeUsers: number;
    bannedUsers: number;
    newUsersThisWeek: number;
    googleUsersCount: number;
    emailUsersCount: number;
    totalUserPlaylists: number;
    totalUserTracks: number;
  }> {
    const users = await this.listUsers();
    const oneWeekAgo = new Date();
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);

    const totalUsers = users.length;
    const activeUsers = users.filter((u) => !u.is_banned).length;
    const bannedUsers = users.filter((u) => u.is_banned).length;
    const newUsersThisWeek = users.filter(
      (u) => new Date(u.created_at) >= oneWeekAgo,
    ).length;
    const googleUsersCount = users.filter(
      (u) => u.provider === 'google',
    ).length;
    const emailUsersCount = users.filter((u) => u.provider === 'email').length;
    const totalUserPlaylists = users.reduce(
      (sum, u) => sum + (u.playlist_count || 0),
      0,
    );
    const totalUserTracks = users.reduce(
      (sum, u) => sum + (u.track_count || 0),
      0,
    );

    return {
      totalUsers,
      activeUsers,
      bannedUsers,
      newUsersThisWeek,
      googleUsersCount,
      emailUsersCount,
      totalUserPlaylists,
      totalUserTracks,
    };
  }

  /** 데모 및 로컬 환경용 Mock Users */
  private getMockUsers(): any[] {
    const now = new Date();
    return [
      {
        id: 'usr_mock_001',
        email: 'minji.kim@sofar.music',
        nickname: '민지 (Minji)',
        avatar_url:
          'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
        provider: 'google',
        created_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 24 * 3,
        ).toISOString(),
        last_sign_in_at: new Date(now.getTime() - 1000 * 60 * 30).toISOString(),
        playlist_count: 5,
        track_count: 42,
        is_banned: false,
        status: 'active',
        role: 'user',
      },
      {
        id: 'usr_mock_002',
        email: 'jazzlover99@gmail.com',
        nickname: '심야 재즈 카페',
        avatar_url:
          'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=150&auto=format&fit=crop&q=80',
        provider: 'google',
        created_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 24 * 12,
        ).toISOString(),
        last_sign_in_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 2,
        ).toISOString(),
        playlist_count: 8,
        track_count: 76,
        is_banned: false,
        status: 'active',
        role: 'user',
      },
      {
        id: 'usr_mock_003',
        email: 'citypop_vibes@naver.com',
        nickname: '시티팝 드라이버',
        avatar_url:
          'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=150&auto=format&fit=crop&q=80',
        provider: 'email',
        created_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 24 * 25,
        ).toISOString(),
        last_sign_in_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 24 * 1,
        ).toISOString(),
        playlist_count: 3,
        track_count: 28,
        is_banned: false,
        status: 'active',
        role: 'user',
      },
      {
        id: 'usr_mock_004',
        email: 'lofi.focus@sofar.app',
        nickname: '집중 로파이',
        avatar_url:
          'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=150&auto=format&fit=crop&q=80',
        provider: 'google',
        created_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 24 * 40,
        ).toISOString(),
        last_sign_in_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 5,
        ).toISOString(),
        playlist_count: 12,
        track_count: 110,
        is_banned: false,
        status: 'active',
        role: 'user',
      },
      {
        id: 'usr_mock_005',
        email: 'spammer_alert@baduser.com',
        nickname: '비인가 홍보계정',
        avatar_url: null,
        provider: 'email',
        created_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 24 * 50,
        ).toISOString(),
        last_sign_in_at: new Date(
          now.getTime() - 1000 * 60 * 60 * 24 * 15,
        ).toISOString(),
        playlist_count: 1,
        track_count: 2,
        is_banned: true,
        status: 'banned',
        role: 'user',
      },
    ];
  }

  // ══════════════════════════════════════════════════════════════
  // 검색어 순위 관리 위임 메소드 (Search Ranking Management)
  // ══════════════════════════════════════════════════════════════

  async getSearchRankingData() {
    return this.searchService.getSearchRankingAdminData();
  }

  async pinSearchKeyword(keyword: string, rank?: number) {
    return this.searchService.pinKeyword(keyword, rank);
  }

  async unpinSearchKeyword(keyword: string) {
    return this.searchService.unpinKeyword(keyword);
  }

  async addBlacklistSearchKeyword(keyword: string, reason?: string) {
    return this.searchService.addBlacklistKeyword(keyword, reason);
  }

  async removeBlacklistSearchKeyword(keyword: string) {
    return this.searchService.removeBlacklistKeyword(keyword);
  }

  async addOrUpdateSearchKeyword(keyword: string, count: number) {
    return this.searchService.addOrUpdateKeyword(keyword, count);
  }

  async deleteSearchKeyword(keyword: string) {
    return this.searchService.deleteKeyword(keyword);
  }

  async clearSearchLogs() {
    return this.searchService.clearSearchLogs();
  }

  async recalculateSearchRankings() {
    return this.searchService.recalculateTrending(true);
  }
}
