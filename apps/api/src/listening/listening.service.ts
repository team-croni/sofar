import { uploadedAvatarUrl } from '../account/avatar-storage';
import { avatarColorIndex } from '../account/avatar-color';
import { Injectable, Logger } from '@nestjs/common';
import { ChartService } from '../chart/chart.service';
import { activeOccasions } from '../chart/season';
import { similarByArtistRadio, tracksFromPlaylistSearch } from './deezer';
import { ARMS, Arm, ArmStats, hashSeed } from './bandit';
import { LtrWeights } from './ltr';
import { supabaseRest } from './supabase-rest';
import {
  ALGO_VERSION,
  CandidatePlaylist,
  CandidateTrack,
  EngineOutput,
  HistoryRow,
  NotInterested,
  PlaylistStats,
  Seed,
  SeasonalInput,
  SignalRow,
  SimilarGroup,
  artistKeyOf,
  pickSeeds,
  recommend,
  ALGO_LTR,
  RecommendationItem,
  trackKeyOf,
} from './recommend.engine';

export interface PlayEventInput {
  clientId?: string;
  sessionId?: string;
  title?: string;
  artist?: string;
  searchQuery?: string;
  videoId?: string;
  startedAt?: string;
  listenedSec?: number;
  durationSec?: number;
  endReason?: string;
  seekCount?: number;
  sourceType?: string;
  sourceId?: string;
  trigger?: string;
  recAlgo?: string;
  recRequestId?: string;
  tz?: string;
  localHour?: number;
  localDow?: number;
  device?: string;
  locale?: string;
}

export interface RecommendationEventInput {
  clientId?: string;
  requestId?: string;
  algo?: string;
  event?: string;
  items?: Array<{
    itemType?: string;
    itemId?: string;
    position?: number;
    reason?: string;
    arm?: string;
  }>;
}

const ANONYMOUS_AUTHOR = '익명의 리스너';
export interface VerifiedUser {
  id: string;
  createdAt: number;
  emailConfirmed: boolean;
}

const END_REASONS = new Set(['ended', 'switched', 'closed', 'error']);
const SOURCE_TYPES = new Set([
  'my',
  'shared',
  'curated',
  'chart',
  'queue',
  'recommend',
  'search',
  'unknown',
]);
const TRIGGERS = new Set(['search', 'click', 'skip_button', 'auto', 'resume']);
const DEVICES = new Set(['desktop', 'mobile', 'tablet']);
const REC_EVENTS = new Set(['impression', 'click', 'play']);
const ITEM_TYPES = new Set(['track', 'curated', 'shared']);

const str = (v: unknown, max = 300): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
};
const int = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(max, Math.max(min, Math.round(n)));
};

@Injectable()
export class ListeningService {
  private readonly logger = new Logger(ListeningService.name);

  // 토큰 → 사용자 ID 캐시 (재생할 때마다 Supabase Auth를 부르지 않도록)
  private readonly tokenCache = new Map<
    string,
    { user: VerifiedUser; at: number }
  >();
  private readonly TOKEN_TTL_MS = 10 * 60 * 1000;

  // 추천 결과 캐시 (같은 사용자가 홈을 오가도 매번 계산하지 않도록)
  private readonly recCache = new Map<
    string,
    {
      at: number;
      value: Omit<EngineOutput, 'shelfItems'> & { requestId: string };
    }
  >();
  private readonly REC_TTL_MS = 5 * 60 * 1000;

  // 공개 플레이리스트 캐시 (모든 사용자 공통)
  private sharedCache: { at: number; value: CandidatePlaylist[] } | null = null;
  private readonly SHARED_TTL_MS = 5 * 60 * 1000;

  // Last.fm 유사곡 캐시 (곡별 24시간)
  private readonly similarCache = new Map<
    string,
    { at: number; tracks: SimilarGroup['tracks'] }
  >();
  private readonly SIMILAR_TTL_MS = 24 * 3600 * 1000;
  // 계절·기념일 태그 인기곡 (Last.fm). 태그별로 반나절 동안 재사용한다
  private readonly tagCache = new Map<
    string,
    { at: number; tracks: CandidateTrack[] }
  >();
  private readonly TAG_TTL_MS = 12 * 3600 * 1000;

  // play_events.trigger 컬럼이 있는지 (SQL을 다시 실행하기 전에도 기록이 끊기지 않도록)
  private triggerColumn: { at: number; exists: boolean } | null = null;

  constructor(private readonly chartService: ChartService) {}

  // recommendation_events.arm 컬럼이 있는지 (supabase_rec_bandit.sql 실행 전에도 기록이 끊기지 않도록)
  private armColumn: { at: number; exists: boolean } | null = null;

  private async hasArmColumn(): Promise<boolean> {
    if (this.armColumn && Date.now() - this.armColumn.at < 10 * 60 * 1000) {
      return this.armColumn.exists;
    }
    const res = await supabaseRest('recommendation_events?select=arm&limit=0');
    this.armColumn = { at: Date.now(), exists: res.ok };
    return res.ok;
  }

  // 팔별 노출·보상 집계 캐시 (모든 사용자 공통, 10분)
  private armStatsCache: {
    at: number;
    value: Partial<Record<Arm, ArmStats>>;
  } | null = null;

  private async loadArmStats(): Promise<Partial<Record<Arm, ArmStats>>> {
    if (
      this.armStatsCache &&
      Date.now() - this.armStatsCache.at < 10 * 60 * 1000
    ) {
      return this.armStatsCache.value;
    }
    const res = await supabaseRest<Array<{ arm: string } & ArmStats>>(
      'rpc/get_rec_arm_stats',
      { method: 'POST', body: JSON.stringify({ window_days: 14 }) },
    );
    const value: Partial<Record<Arm, ArmStats>> = {};
    for (const row of res.data || []) {
      if ((ARMS as readonly string[]).includes(row.arm)) {
        value[row.arm as Arm] = {
          impressions: row.impressions || 0,
          rewards: row.rewards || 0,
        };
      }
    }
    // 집계 함수가 아직 없으면 빈 값(모든 팔 동일한 사전분포)으로 동작한다
    this.armStatsCache = { at: Date.now(), value };
    return value;
  }

  /**
   * A/B: 사용자(또는 브라우저)마다 해시로 고정 배정한다.
   * REC_AB_SPLIT="v1:20,v2:40,v3:40" (기본값) 형식. v1=고정 가중치, v2=밴딧, v3=밴딧+학습 가중치.
   * (예전 설정 REC_BANDIT_SHARE만 있으면 v1/v2 두 갈래로 나눈다)
   * 알고리즘 버전은 이벤트에 남아 버전별 성과를 비교할 수 있다.
   */
  private variantFor(cacheKey: string): 'v1' | 'v2' | 'v3' {
    let split: Array<['v1' | 'v2' | 'v3', number]>;
    const raw = process.env.REC_AB_SPLIT;
    if (raw) {
      split = raw
        .split(',')
        .map((part) => part.split(':').map((x) => x.trim()))
        .filter(([k, v]) => ['v1', 'v2', 'v3'].includes(k) && Number(v) >= 0)
        .map(([k, v]) => [k as 'v1' | 'v2' | 'v3', Number(v)]);
    } else if (process.env.REC_BANDIT_SHARE !== undefined) {
      const share = Math.min(
        100,
        Math.max(0, Number(process.env.REC_BANDIT_SHARE) || 0),
      );
      split = [
        ['v1', 100 - share],
        ['v2', share],
      ];
    } else {
      split = [
        ['v1', 20],
        ['v2', 40],
        ['v3', 40],
      ];
    }
    const total = split.reduce((sum, [, v]) => sum + v, 0);
    if (total <= 0) return 'v1';
    let bucket = hashSeed(`ab:${cacheKey}`) % total;
    for (const [variant, weight] of split) {
      if (bucket < weight) return variant;
      bucket -= weight;
    }
    return 'v1';
  }

  // 켜져 있는 학습 가중치 (10분 캐시). 없으면 v3도 v2(밴딧)로 동작한다.
  private modelCache: {
    at: number;
    value: { version: string; weights: LtrWeights } | null;
  } | null = null;

  async loadActiveModel(): Promise<{
    version: string;
    weights: LtrWeights;
  } | null> {
    if (this.modelCache && Date.now() - this.modelCache.at < 10 * 60 * 1000) {
      return this.modelCache.value;
    }
    const res = await supabaseRest<
      Array<{ version: string; weights: LtrWeights }>
    >('rec_model_weights?active=eq.true&select=version,weights&limit=1');
    const row = res.data?.[0];
    const value = row?.weights
      ? { version: row.version, weights: row.weights }
      : null;
    this.modelCache = { at: Date.now(), value };
    return value;
  }

  clearModelCache() {
    this.modelCache = null;
    this.recCache.clear();
  }

  // recommendation_serves 테이블이 있는지 (supabase_rec_ltr.sql 실행 전에는 기록하지 않음)
  private servesTable: { at: number; exists: boolean } | null = null;

  private async hasServesTable(): Promise<boolean> {
    if (this.servesTable && Date.now() - this.servesTable.at < 10 * 60 * 1000) {
      return this.servesTable.exists;
    }
    const res = await supabaseRest(
      'recommendation_serves?select=request_id&limit=0',
    );
    this.servesTable = { at: Date.now(), exists: res.ok };
    return res.ok;
  }

  /** 내보낸 곡과 점수 재료를 서버에서 남긴다 (학습 데이터. 클라이언트 값은 쓰지 않음) */
  private async logServes(
    requestId: string,
    viewerKey: string,
    algo: string,
    items: RecommendationItem[],
  ) {
    if (!(await this.hasServesTable())) return;
    const rows = items
      .filter((item) => item.type === 'track' && item.features)
      .map((item, position) => ({
        request_id: requestId,
        item_id: item.itemId.slice(0, 500),
        viewer_key: viewerKey,
        algo,
        arm: item.arm ?? null,
        position,
        features: item.features,
      }));
    if (rows.length === 0) return;
    await supabaseRest('recommendation_serves', {
      method: 'POST',
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    });
  }

  private async hasTriggerColumn(): Promise<boolean> {
    if (
      this.triggerColumn &&
      Date.now() - this.triggerColumn.at < 10 * 60 * 1000
    ) {
      return this.triggerColumn.exists;
    }
    const { url, key } = this.config();
    if (!url || !key) return false;
    try {
      const res = await fetch(
        `${url}/rest/v1/play_events?select=trigger&limit=0`,
        {
          headers: { apikey: key, Authorization: `Bearer ${key}` },
        },
      );
      this.triggerColumn = { at: Date.now(), exists: res.ok };
    } catch {
      this.triggerColumn = { at: Date.now(), exists: false };
    }
    return this.triggerColumn.exists;
  }

  /**
   * 좋아한 곡과 비슷한 곡: Deezer 아티스트 라디오 (Last.fm 키가 막혀 2026-12-02에 교체).
   * 같은 아티스트의 곡은 여러 번 부르지 않도록 아티스트 단위로 하루 동안 재사용한다.
   */
  private async fetchSimilar(seed: Seed): Promise<SimilarGroup['tracks']> {
    const cacheKey = `artist:${artistKeyOf(seed.artist)}`;
    const cached = this.similarCache.get(cacheKey);
    if (cached && Date.now() - cached.at < this.SIMILAR_TTL_MS) {
      return cached.tracks;
    }
    try {
      const tracks = await similarByArtistRadio(seed.artist);
      if (this.similarCache.size > 3000) this.similarCache.clear();
      this.similarCache.set(cacheKey, { at: Date.now(), tracks });
      return tracks;
    } catch (e: any) {
      this.logger.warn(
        `[Listening] Deezer radio failed for "${seed.artist}": ${e?.message || e}`,
      );
      return [];
    }
  }

  /**
   * 4단계(협업 필터링): 좋아한 곡마다 '같은 곡을 들은 리스너들이 함께 들은 곡'.
   * DB가 매일 계산해 둔 rec_item_neighbors에서 필요한 곡의 이웃만 읽는다. 테이블이 없으면 빈 값.
   */
  private async loadCfNeighbors(seeds: Seed[]): Promise<SimilarGroup[]> {
    if (seeds.length === 0) return [];
    const list = seeds.map((s) => `"${s.key.replace(/"/g, '')}"`).join(',');
    const res = await supabaseRest<
      Array<{
        item_key: string;
        neighbor_key: string;
        score: number;
        neighbor_title: string | null;
        neighbor_artist: string | null;
        neighbor_video_id: string | null;
      }>
    >(
      `rec_item_neighbors?item_key=in.(${encodeURIComponent(list)})` +
        `&select=item_key,neighbor_key,score,neighbor_title,neighbor_artist,neighbor_video_id` +
        `&order=score.desc&limit=400`,
    );
    const groups = new Map<string, SimilarGroup>();
    for (const row of res.data || []) {
      if (!row.neighbor_title || !row.neighbor_artist) continue;
      const group = groups.get(row.item_key) || {
        seedKey: row.item_key,
        tracks: [],
      };
      group.tracks.push({
        custom_title: row.neighbor_title,
        custom_artist: row.neighbor_artist,
        ...(row.neighbor_video_id
          ? { youtube_video_id: row.neighbor_video_id }
          : {}),
        searchQuery: `${row.neighbor_title} ${row.neighbor_artist}`,
        match: Number(row.score) || 0,
      });
      groups.set(row.item_key, group);
    }
    return Array.from(groups.values());
  }

  /** 관리자: 함께 들은 곡 이웃을 지금 다시 계산 */
  async rebuildCfNeighbors() {
    const res = await supabaseRest<number>('rpc/rebuild_item_neighbors', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    if (res.ok) this.recCache.clear();
    return res.ok
      ? { rebuilt: true, rows: Number(res.data) || 0 }
      : {
          rebuilt: false,
          error: '이웃 계산 함수가 없습니다 (supabase_rec_cf.sql 실행 필요)',
        };
  }

  /** 현재 A/B 비율 설정 (대시보드 표시용) */
  abSplitConfig(): string {
    if (process.env.REC_AB_SPLIT) return process.env.REC_AB_SPLIT;
    if (process.env.REC_BANDIT_SHARE !== undefined) {
      const share = Math.min(
        100,
        Math.max(0, Number(process.env.REC_BANDIT_SHARE) || 0),
      );
      return `v1:${100 - share},v2:${share}`;
    }
    return 'v1:20,v2:40,v3:40';
  }

  /** 관리자: 추천 성과 대시보드 집계 (supabase_rec_dashboard.sql) */
  async getDashboard(windowDays: number) {
    const days = Math.min(90, Math.max(1, Math.round(windowDays) || 14));
    const res = await supabaseRest<Record<string, unknown>>(
      'rpc/get_rec_dashboard',
      {
        method: 'POST',
        body: JSON.stringify({ window_days: days }),
      },
    );
    if (!res.ok) {
      return {
        available: false,
        error:
          '대시보드 집계 함수가 없습니다 (supabase_rec_dashboard.sql 실행 필요)',
      };
    }
    return { available: true, ...(res.data || {}) };
  }

  /** 관리자: 함께 들은 곡 이웃 상태 */
  async cfNeighborStatus() {
    const res = await supabaseRest<Array<{ updated_at: string }>>(
      'rec_item_neighbors?select=updated_at&order=updated_at.desc&limit=1',
      { headers: { Prefer: 'count=exact' } },
    );
    if (!res.ok) return { available: false };
    return { available: true, updatedAt: res.data?.[0]?.updated_at ?? null };
  }

  /** 검색어(예: '크리스마스 캐롤')로 찾은 Deezer 플레이리스트들에 함께 담긴 곡. 실패하면 빈 목록 */
  private async fetchSeasonTracks(query: string): Promise<CandidateTrack[]> {
    const cacheKey = `deezer:${query}`;
    const cached = this.tagCache.get(cacheKey);
    if (cached && Date.now() - cached.at < this.TAG_TTL_MS)
      return cached.tracks;
    try {
      const tracks = await tracksFromPlaylistSearch(query);
      this.tagCache.set(cacheKey, { at: Date.now(), tracks });
      return tracks;
    } catch (e: any) {
      this.logger.warn(
        `[Listening] Deezer playlist search "${query}" failed: ${e?.message || e}`,
      );
      return [];
    }
  }

  /**
   * sofar 리스너들이 최근 1년 동안 30초 이상 들은 곡 중 제목에 기념일 단어가 든 곡 (많이 들은 순).
   * 차트·플레이리스트에 없는 시즌 곡까지 넓히는 데 쓴다. 반나절 동안 재사용한다.
   */
  private async fetchPlayedOccasionTracks(occasion: {
    id: string;
    keywords: string[];
  }): Promise<CandidateTrack[]> {
    const cacheKey = `played:${occasion.id}`;
    const cached = this.tagCache.get(cacheKey);
    if (cached && Date.now() - cached.at < this.TAG_TTL_MS)
      return cached.tracks;
    const since = new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString();
    const or = occasion.keywords
      .map((k) => `title.ilike."*${k.replace(/["*,()]/g, '')}*"`)
      .join(',');
    const rows = await this.rest<Array<{ title?: string; artist?: string }>>(
      `play_events?select=title,artist&listened_sec=gte.30` +
        `&started_at=gte.${encodeURIComponent(since)}` +
        `&or=${encodeURIComponent(`(${or})`)}&order=started_at.desc&limit=800`,
    );
    const counts = new Map<string, { track: CandidateTrack; n: number }>();
    for (const row of rows || []) {
      if (!row.title || !row.artist) continue;
      const track = {
        custom_title: row.title,
        custom_artist: row.artist,
        searchQuery: `${row.title} ${row.artist}`,
      };
      const key = trackKeyOf(track);
      const hit = counts.get(key);
      if (hit) hit.n += 1;
      else counts.set(key, { track, n: 1 });
    }
    const tracks = Array.from(counts.values())
      .sort((a, b) => b.n - a.n)
      .slice(0, 40)
      .map((x) => x.track);
    this.tagCache.set(cacheKey, { at: Date.now(), tracks });
    return tracks;
  }

  /**
   * 오늘 해당하는 계절·기념일 (최대 2개)과 그 곡 후보.
   * 1) sofar 리스너들이 들은 곡 중 제목이 맞는 곡
   * 2) Deezer에서 시즌 검색어로 찾은 플레이리스트들에 함께 담긴 곡 (제목에 단어가 없는 'Let It Snow' 같은 곡까지)
   * sofar 차트·플레이리스트에서 제목이 맞는 곡은 엔진이 직접 찾는다.
   */
  private async loadOccasions(now: number): Promise<SeasonalInput[]> {
    return Promise.all(
      activeOccasions(now)
        .slice(0, 2)
        .map(async (o) => {
          const [played, searched] = await Promise.all([
            this.fetchPlayedOccasionTracks(o),
            Promise.all(o.queries.map((q) => this.fetchSeasonTracks(q))),
          ]);
          return {
            id: o.id,
            title: o.title,
            keywords: o.keywords,
            tracks: [...played, ...searched.flat()],
          };
        }),
    );
  }

  private async loadSimilar(seeds: Seed[]): Promise<SimilarGroup[]> {
    const groups = await Promise.all(
      seeds.map(async (seed) => ({
        seedKey: seed.key,
        tracks: await this.fetchSimilar(seed),
      })),
    );
    return groups.filter((g) => g.tracks.length > 0);
  }

  private config() {
    return {
      url: process.env.SUPABASE_URL || '',
      key: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    };
  }

  private async rest<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T | null> {
    const { url, key } = this.config();
    if (!url || !key) return null;
    try {
      const res = await fetch(`${url}/rest/v1/${path}`, {
        ...init,
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...(init.headers || {}),
        },
      });
      if (!res.ok) {
        this.logger.warn(
          `[Listening] ${path.split('?')[0]} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`,
        );
        return null;
      }
      if (res.status === 201 || res.status === 204) return null;
      return (await res.json()) as T;
    } catch (e: any) {
      this.logger.warn(
        `[Listening] ${path.split('?')[0]} failed: ${e?.message || e}`,
      );
      return null;
    }
  }

  /** Bearer 토큰이 있으면 검증해서 사용자 정보를 돌려준다. 없거나 틀리면 null (익명 처리). */
  async resolveUser(authHeader?: string): Promise<VerifiedUser | null> {
    const token = authHeader?.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (!token) return null;
    const cached = this.tokenCache.get(token);
    if (cached && Date.now() - cached.at < this.TOKEN_TTL_MS)
      return cached.user;

    const { url, key } = this.config();
    if (!url || !key) return null;
    try {
      const res = await fetch(`${url}/auth/v1/user`, {
        headers: { apikey: key, Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return null;
      const raw = (await res.json()) as {
        id?: string;
        created_at?: string;
        email_confirmed_at?: string | null;
        confirmed_at?: string | null;
      };
      if (!raw?.id) return null;
      const user: VerifiedUser = {
        id: raw.id,
        createdAt: Date.parse(raw.created_at || '') || Date.now(),
        emailConfirmed: Boolean(raw.email_confirmed_at || raw.confirmed_at),
      };
      if (this.tokenCache.size > 5000) this.tokenCache.clear();
      this.tokenCache.set(token, { user, at: Date.now() });
      return user;
    } catch {
      return null;
    }
  }

  async resolveUserId(authHeader?: string): Promise<string | null> {
    return (await this.resolveUser(authHeader))?.id ?? null;
  }

  /** 새 감상 기록·피드백이 들어오면 다음 홈 진입 때 추천을 다시 계산하게 한다. */
  invalidateRecommendations(userId: string | null, clientId: string | null) {
    if (userId) this.recCache.delete(this.recCacheKey(userId, null));
    if (clientId) this.recCache.delete(this.recCacheKey(null, clientId));
  }

  async recordPlayEvent(
    body: PlayEventInput,
    userId: string | null,
  ): Promise<boolean> {
    const clientId = str(body.clientId, 100);
    const title = str(body.title);
    const artist = str(body.artist);
    const trackKey = trackKeyOf({
      custom_title: title,
      custom_artist: artist,
      searchQuery: str(body.searchQuery),
    });
    if (!clientId || !trackKey) return false;

    const now = Date.now();
    const durationSec = int(body.durationSec, 0, 6 * 3600);
    // 실제 감상 시간은 곡 길이(+여유)와 경과 시간을 넘을 수 없다
    const startedMs = Date.parse(String(body.startedAt || ''));
    const startedAt =
      Number.isFinite(startedMs) &&
      startedMs <= now &&
      now - startedMs < 12 * 3600 * 1000
        ? new Date(startedMs)
        : new Date(now);
    const elapsedSec = Math.ceil((now - startedAt.getTime()) / 1000) + 5;
    let listenedSec = int(body.listenedSec, 0, 6 * 3600) ?? 0;
    listenedSec = Math.min(listenedSec, elapsedSec);
    if (durationSec) listenedSec = Math.min(listenedSec, durationSec + 30);
    if (listenedSec < 1) return false;

    const completion = durationSec
      ? Math.min(1, listenedSec / durationSec)
      : null;
    const endReason = END_REASONS.has(String(body.endReason))
      ? String(body.endReason)
      : 'switched';
    // 직접 다음 곡으로 넘긴 경우만 스킵으로 본다 (탭 닫기·오류 제외)
    const isSkip =
      endReason === 'switched' &&
      listenedSec < 30 &&
      (completion === null || completion < 0.5);
    const sourceType = SOURCE_TYPES.has(String(body.sourceType))
      ? String(body.sourceType)
      : 'unknown';
    const device = DEVICES.has(String(body.device))
      ? String(body.device)
      : null;

    const row = {
      user_id: userId,
      client_id: clientId,
      session_id: str(body.sessionId, 100),
      track_key: trackKey.slice(0, 500),
      title,
      artist,
      video_id: str(body.videoId, 20),
      started_at: startedAt.toISOString(),
      ended_at: new Date(now).toISOString(),
      listened_sec: listenedSec,
      duration_sec: durationSec,
      completion,
      end_reason: endReason,
      is_skip: isSkip,
      seek_count: int(body.seekCount, 0, 1000) ?? 0,
      source_type: sourceType,
      source_id: str(body.sourceId, 200),
      ...((await this.hasTriggerColumn())
        ? {
            trigger: TRIGGERS.has(String(body.trigger))
              ? String(body.trigger)
              : null,
          }
        : {}),
      rec_algo: str(body.recAlgo, 40),
      rec_request_id: str(body.recRequestId, 80),
      tz: str(body.tz, 64),
      local_hour: int(body.localHour, 0, 23),
      local_dow: int(body.localDow, 0, 6),
      device,
      locale: str(body.locale, 20),
    };

    await this.rest('play_events', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(row),
    });
    // 새 기록이 생겼으니 다음 홈 진입 때 추천을 다시 계산한다
    this.recCache.delete(this.recCacheKey(userId, clientId));
    return true;
  }

  async recordRecommendationEvents(
    body: RecommendationEventInput,
    userId: string | null,
  ): Promise<boolean> {
    const clientId = str(body.clientId, 100);
    const requestId = str(body.requestId, 80);
    const event = String(body.event);
    if (!clientId || !requestId || !REC_EVENTS.has(event)) return false;
    const rows = (Array.isArray(body.items) ? body.items : [])
      .slice(0, 60)
      .filter(
        (it) => ITEM_TYPES.has(String(it?.itemType)) && str(it?.itemId, 500),
      )
      .map((it) => ({
        user_id: userId,
        client_id: clientId,
        request_id: requestId,
        algo: str(body.algo, 40) || ALGO_VERSION,
        event,
        item_type: String(it.itemType),
        item_id: str(it.itemId, 500),
        position: int(it.position, 0, 1000),
        reason: str(it.reason, 200),
      }));
    if (rows.length === 0) return false;
    if (await this.hasArmColumn()) {
      const arms = Array.isArray(body.items) ? body.items : [];
      rows.forEach((row) => {
        const source = arms.find((it) => str(it?.itemId, 500) === row.item_id);
        const arm = String(source?.arm || '');
        (row as Record<string, unknown>).arm = (
          ARMS as readonly string[]
        ).includes(arm)
          ? arm
          : null;
      });
    }
    await this.rest('recommendation_events', {
      method: 'POST',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify(rows),
    });
    return true;
  }

  private recCacheKey(userId: string | null, clientId: string | null) {
    return userId ? `u:${userId}` : `c:${clientId || 'anon'}`;
  }

  private async loadHistory(
    userId: string | null,
    clientId: string | null,
  ): Promise<HistoryRow[]> {
    const since = new Date(Date.now() - 120 * 24 * 3600 * 1000).toISOString();
    const filter = userId
      ? `user_id=eq.${encodeURIComponent(userId)}`
      : clientId
        ? `client_id=eq.${encodeURIComponent(clientId)}`
        : null;
    if (!filter) return [];
    const triggerField = (await this.hasTriggerColumn()) ? ',trigger' : '';
    const rows = await this.rest<HistoryRow[]>(
      `play_events?${filter}&started_at=gte.${encodeURIComponent(since)}` +
        `&select=track_key,title,artist,listened_sec,completion,is_skip,end_reason${triggerField},started_at` +
        `&order=started_at.desc&limit=1500`,
    );
    return rows || [];
  }

  /** 즐겨찾기와 내 플레이리스트에 담은 곡도 취향 신호로 쓴다. */
  private async loadSignals(userId: string | null): Promise<SignalRow[]> {
    if (!userId) return [];
    const uid = encodeURIComponent(userId);
    const [favorites, ownPlaylists] = await Promise.all([
      this.rest<
        Array<{
          favorited_at?: string;
          tracks?: { custom_title?: string; custom_artist?: string };
        }>
      >(
        `favorites?user_id=eq.${uid}&select=favorited_at,tracks(custom_title,custom_artist)&limit=500`,
      ),
      this.rest<
        Array<{
          tracks?: Array<{
            custom_title?: string;
            custom_artist?: string;
            created_at?: string;
          }>;
        }>
      >(
        `playlists?user_id=eq.${uid}&select=tracks(custom_title,custom_artist,created_at)&limit=50`,
      ),
    ]);
    const signals: SignalRow[] = [];
    for (const f of favorites || []) {
      if (f.tracks) {
        signals.push({
          title: f.tracks.custom_title,
          artist: f.tracks.custom_artist,
          at: f.favorited_at,
          weight: 1.2,
        });
      }
    }
    for (const pl of ownPlaylists || []) {
      for (const t of (pl.tracks || []).slice(0, 300)) {
        signals.push({
          title: t.custom_title,
          artist: t.custom_artist,
          at: t.created_at,
          weight: 0.5,
        });
      }
    }
    return signals;
  }

  /** 사용자가 '관심 없음'으로 표시한 추천 (회원·브라우저 기준 모두) */
  private async loadNotInterested(
    userId: string | null,
    clientId: string | null,
  ): Promise<NotInterested> {
    const keys = [userId && `u:${userId}`, clientId && `c:${clientId}`].filter(
      Boolean,
    ) as string[];
    const empty: NotInterested = { tracks: [], playlists: [], artists: [] };
    if (keys.length === 0) return empty;
    const list = keys.map((k) => `"${k.replace(/"/g, '')}"`).join(',');
    const rows = await this.rest<
      Array<{ item_type: string; item_id: string; artist?: string | null }>
    >(
      `recommendation_feedback?viewer_key=in.(${encodeURIComponent(list)})&select=item_type,item_id,artist&limit=2000`,
    );
    for (const row of rows || []) {
      if (row.item_type === 'track') {
        empty.tracks.push(row.item_id);
        if (row.artist) empty.artists.push(row.artist);
      } else {
        empty.playlists.push(row.item_id);
      }
    }
    return empty;
  }

  // 공개 플레이리스트 반응 집계 캐시 (모든 사용자 공통)
  private statsCache: {
    at: number;
    value: Record<string, PlaylistStats>;
  } | null = null;

  private async loadPlaylistStats(): Promise<Record<string, PlaylistStats>> {
    if (this.statsCache && Date.now() - this.statsCache.at < 10 * 60 * 1000) {
      return this.statsCache.value;
    }
    const rows = await this.rest<
      Array<PlaylistStats & { playlist_id: string }>
    >('rpc/get_playlist_signal_stats', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    const value: Record<string, PlaylistStats> = {};
    for (const row of rows || []) value[String(row.playlist_id)] = row;
    if (rows || !this.statsCache) this.statsCache = { at: Date.now(), value };
    return this.statsCache.value;
  }

  /**
   * 내가 팔로우하는 채널(사용자 ID). 추천 탭에서 그 채널의 플레이리스트를 앞쪽에 둔다.
   * 팔로우가 바뀌면 채널 모듈이 invalidateRecommendations로 이 사용자의 추천 캐시를 지운다.
   * 테이블이 없는 DB(SQL 실행 전)에서는 빈 목록.
   */
  private async loadFollowedOwners(userId: string | null): Promise<string[]> {
    if (!userId) return [];
    const rows = await this.rest<Array<{ followee_id: string }>>(
      `channel_follows?follower_id=eq.${encodeURIComponent(userId)}&select=followee_id&order=created_at.desc&limit=2000`,
    );
    return (rows || []).map((r) => r.followee_id);
  }

  private async loadSharedPlaylists(): Promise<CandidatePlaylist[]> {
    if (
      this.sharedCache &&
      Date.now() - this.sharedCache.at < this.SHARED_TTL_MS
    ) {
      return this.sharedCache.value;
    }
    type Row = {
      id: string;
      title?: string;
      author?: string;
      cover_url?: string;
      user_id?: string;
      created_at?: string;
      tracks?: Array<{
        id: string;
        youtube_video_id?: string;
        custom_title?: string;
        custom_artist?: string;
        sequence?: number;
      }>;
    };
    const rows = await this.rest<Row[]>(
      `playlists?is_public=eq.true&select=id,title,author,cover_url,user_id,created_at,` +
        `tracks(id,youtube_video_id,custom_title,custom_artist,sequence)&order=created_at.desc&limit=200`,
    );
    const authors = await this.loadAuthorProfiles(
      (rows || []).map((pl) => pl.user_id).filter((id): id is string => !!id),
    );
    const value: CandidatePlaylist[] = (rows || [])
      .map((pl) => {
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
          // 익명으로 공유한 경우에는 프로필 이미지·핸들(채널 링크)을 내보내지 않는다
          authorAvatar:
            pl.author === ANONYMOUS_AUTHOR
              ? null
              : authors.get(pl.user_id || '')?.avatar || null,
          authorHandle:
            pl.author === ANONYMOUS_AUTHOR
              ? null
              : authors.get(pl.user_id || '')?.handle || null,
          // 기본 아바타 색 (계정마다 고정). 익명이면 작성자를 짐작할 수 없게 보내지 않는다
          authorColor:
            pl.author === ANONYMOUS_AUTHOR
              ? null
              : avatarColorIndex(pl.user_id),
          cover: pl.cover_url || null,
          ownerId: pl.user_id || null,
          anonymous: pl.author === ANONYMOUS_AUTHOR,
          createdAt: pl.created_at || null,
          trackCount: tracks.length,
          tracks,
        };
      })
      .filter((pl) => pl.tracks.length > 0);
    // 실패해서 비었을 때는 이전 캐시를 유지한다
    if (value.length > 0 || !this.sharedCache) {
      this.sharedCache = { at: Date.now(), value };
    }
    return this.sharedCache.value;
  }

  /**
   * 작성자의 공개 프로필: 직접 올린 프로필 이미지와 핸들.
   * profiles.avatar_url에는 Google 프로필 사진이 들어 있을 수 있는데, 앱은 직접 올린 이미지만
   * 보여 주므로 Supabase avatars 버킷 주소만 사용한다.
   */
  private async loadAuthorProfiles(
    userIds: string[],
  ): Promise<Map<string, { avatar: string | null; handle: string | null }>> {
    const ids = Array.from(new Set(userIds)).slice(0, 200);
    const map = new Map<
      string,
      { avatar: string | null; handle: string | null }
    >();
    if (ids.length === 0) return map;
    const query = `profiles?id=in.(${ids.map(encodeURIComponent).join(',')})`;
    // handle 컬럼이 없는 DB(핸들 SQL 실행 전)에서는 이미지만 읽는다
    const rows =
      (await this.rest<
        Array<{ id: string; avatar_url?: string; handle?: string | null }>
      >(`${query}&select=id,avatar_url,handle`)) ??
      (await this.rest<Array<{ id: string; avatar_url?: string }>>(
        `${query}&select=id,avatar_url`,
      ));
    for (const row of rows || []) {
      map.set(row.id, {
        avatar: uploadedAvatarUrl(row.avatar_url),
        handle: (row as { handle?: string | null }).handle || null,
      });
    }
    return map;
  }

  private async loadCuratedPlaylists(): Promise<CandidatePlaylist[]> {
    const [categories, themes] = await Promise.all([
      this.chartService.getCuratedCategoryPlaylists().catch(() => []),
      this.chartService.getCuratedYoutubePlaylists().catch(() => []),
    ]);
    const seen = new Set<string>();
    return [...categories, ...themes]
      .filter(
        (pl) =>
          pl?.tracks?.length > 0 &&
          !seen.has(String(pl.id)) &&
          seen.add(String(pl.id)),
      )
      .map((pl) => ({
        ...pl,
        id: String(pl.id),
        kind: 'curated' as const,
        // 홈 '추천' 탭에 들어갈 sofar 플레이리스트: 추천 분류, '추천 탭에도 노출', 외부 피드
        recommendTab:
          pl.category === 'recommend' ||
          pl.showInRecommend === true ||
          pl.source === 'curation_feed',
        tracks: pl.tracks as unknown as CandidateTrack[],
      }));
  }

  /**
   * 응답에 담긴 곡(단일 곡·플레이리스트 수록곡)에 저장된 영상 매칭을 반영한다.
   * 관리자 수동 매칭·외부 재생 차단 대체가 큐레이션 플레이리스트에 복사된 예전 영상 ID보다 우선하도록,
   * 캐시된 추천 결과에도 매번 적용한다.
   */
  async withMappedVideos<
    V extends {
      items: Array<{
        track?: CandidateTrack;
        playlist?: { tracks?: CandidateTrack[] };
      }>;
    },
  >(value: V): Promise<V> {
    const slots: CandidateTrack[] = [];
    value.items.forEach((it) => {
      if (it.track) slots.push(it.track);
      it.playlist?.tracks?.forEach((t) => slots.push(t));
    });
    if (slots.length === 0) return value;
    const mapped = await this.chartService.applyVideoMappings(slots);
    let i = 0;
    const next = () => mapped[i++];
    const items = value.items.map((it) => {
      const track = it.track ? next() : undefined;
      const tracks = it.playlist?.tracks?.map(() => next());
      return {
        ...it,
        ...(it.track ? { track } : {}),
        ...(it.playlist && tracks
          ? { playlist: { ...it.playlist, tracks } }
          : {}),
      };
    });
    return { ...value, items };
  }

  async getHomeRecommendations(userId: string | null, clientId: string | null) {
    const cacheKey = this.recCacheKey(userId, clientId);
    const cached = this.recCache.get(cacheKey);
    if (cached && Date.now() - cached.at < this.REC_TTL_MS) return cached.value;

    const [
      history,
      signals,
      shared,
      curated,
      popular,
      top,
      notInterested,
      playlistStats,
      followedOwners,
    ] = await Promise.all([
      this.loadHistory(userId, clientId),
      this.loadSignals(userId),
      this.loadSharedPlaylists(),
      this.loadCuratedPlaylists(),
      this.chartService.getPopularRankings(100).catch(() => []),
      this.chartService.getTopCharts(50).catch(() => []),
      this.loadNotInterested(userId, clientId),
      this.loadPlaylistStats(),
      this.loadFollowedOwners(userId),
    ]);

    const occasions = await this.loadOccasions(Date.now());

    const similar = await this.loadSimilar(
      pickSeeds({ now: Date.now(), history, signals }, 5),
    );

    const day = new Date().toISOString().slice(0, 10);
    const variant = this.variantFor(cacheKey);
    const armStats = variant === 'v1' ? null : await this.loadArmStats();
    const model = variant === 'v3' ? await this.loadActiveModel() : null;
    // 협업 필터링 후보는 비교 기준(v1)에는 넣지 않는다
    const cf =
      variant === 'v1'
        ? []
        : await this.loadCfNeighbors(
            pickSeeds({ now: Date.now(), history, signals }, 10),
          );

    const output = recommend({
      now: Date.now(),
      seed: `${cacheKey}:${day}`,
      userId,
      history,
      signals,
      playlists: [...curated, ...shared],
      popular: [...popular, ...top] as unknown as CandidateTrack[],
      similar,
      notInterested,
      playlistStats,
      followedOwners,
      occasions,
      ...(armStats ? { bandit: { stats: armStats } } : {}),
      ...(model ? { learnedWeights: model.weights } : {}),
      ...(cf.length > 0 ? { cf } : {}),
      trackLimit: 24,
      playlistLimit: 12,
    });

    // 학습 가중치를 썼다면 어느 버전인지까지 남긴다 (예: hybrid-v3-ltr:ltr-2026-11-24T03-00)
    const algo =
      output.algo === ALGO_LTR && model
        ? `${ALGO_LTR}:${model.version}`.slice(0, 40)
        : output.algo;
    const requestId = `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    this.logServes(requestId, cacheKey, algo, output.items).catch(() => {});

    // 카드에 좋아요 수를 보여 주기 위해 공유 플레이리스트에 붙인다 (사람 수 기준 집계)
    // 점수 재료(features)는 서버에만 남기고 응답에서는 뺀다
    // 홈 목록(shelves)에만 쓰인 항목도 함께 보내, 화면이 id로 찾을 수 있게 한다
    const { shelfItems, ...rest } = output;
    const items = [...output.items, ...shelfItems].map(
      ({ features: _features, ...item }) =>
        item.type === 'playlist' &&
        item.playlistKind === 'shared' &&
        item.playlist
          ? {
              ...item,
              playlist: {
                ...item.playlist,
                likeCount: playlistStats[item.itemId]?.likes ?? 0,
              },
            }
          : item,
    );
    const value = {
      ...rest,
      algo,
      items,
      requestId,
    };
    if (this.recCache.size > 2000) this.recCache.clear();
    this.recCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }
}
