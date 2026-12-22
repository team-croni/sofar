/**
 * 외부 큐레이션 피드(curation feed) 연동: 요청·설정 타입과 형식 검증.
 * 형식 검증은 외부 라이브러리 없이 직접 한다 (틀리면 400).
 */

/**
 * 발신자가 보내는 분류. 장부에만 남기고 앱의 노출 위치에는 쓰지 않는다 (모두 공유 플레이리스트가 된다).
 * 예전 'situation'(상황)은 'theme'으로 합쳤다
 */
export type FeedCategory = 'genre' | 'theme';

export interface FeedCategoryEntry {
  /** 태그 하나("genre:hiphop") 또는 종류가 다른 태그 최대 3개의 조합("genre:hiphop+era:2000s") */
  key: string;
  title?: string;
}

export interface FeedSettings {
  enabled: boolean;
  autoPublish: boolean;
  trackCount: number;
  minTracks: number;
  maxPerArtist: number;
  requireVerified: boolean;
  /** 자동 발행 후보 (태그 하나 또는 조합). 자동 발행 때 이 중에서 고른다 */
  categories: FeedCategoryEntry[];
  /** 자동 발행: 매일 정해진 시각에 새 플레이리스트를 만들어 보낸다 (검토 대기로 들어온다) */
  publishEnabled: boolean;
  /** 자동 발행 때 하루에 만드는 편 수 */
  publishPerDay: number;
  /** 후보 밖에서도 곡이 충분한 태그 조합을 피드 발신자가 골라 섞는다 */
  publishExplore: boolean;
}

export const PUBLISH_PER_DAY_MAX = 10;

/** 설정 행이 아직 없을 때 수신 측이 쓰는 값 (발신자 기본값과 같다) */
export const DEFAULT_FEED_SETTINGS: FeedSettings = {
  enabled: true,
  autoPublish: false,
  trackCount: 20,
  minTracks: 10,
  maxPerArtist: 2,
  requireVerified: true,
  categories: [],
  publishEnabled: false,
  publishPerDay: 2,
  publishExplore: true,
};

export const CATEGORY_VALUES: Record<string, readonly string[]> = {
  genre: [
    'pop',
    'hiphop',
    'rnb',
    'indie',
    'ballad',
    'jazz',
    'lofi',
    'ost',
    'dance',
  ],
  era: ['1990s', '2000s', '2010s', '2020s'],
  mood: ['late_night', 'chill', 'upbeat', 'rainy'],
  situation: ['drive', 'study', 'work', 'workout'],
};

export const MAX_CATEGORIES = 40;
/** 조합 하나에 넣을 수 있는 태그 수 (종류마다 하나) */
export const MAX_COMBO_TAGS = 3;
const TAG_TYPE_ORDER = ['genre', 'era', 'mood', 'situation'];
const MAX_CATEGORY_TITLE = 60;

/** 발신자가 보내는 카테고리 상태 한 줄 (태그 하나, 또는 관리자가 고른 조합) */
export interface FeedCatalogEntry {
  key: string;
  /** 짧은 이름 ("힙합", "힙합 · 2000년대") */
  label: string;
  title: string;
  category: FeedCategory;
  /** 이 태그(조합)로 만들 수 있는 여유. 클수록 다양한 플레이리스트를 만들 수 있다 */
  support: number;
  /** 모든 기준을 통과해 보낼 수 있는 곡 수 */
  sendableTracks: number;
  ready: boolean;
  reason: string | null;
  /** 태그 하나일 때만: 발신자 쪽에서 이 태그가 붙은 곡 수 (조합에 쓸 수 있는지 판단용) */
  taggedTracks?: number;
}

export interface FeedCatalog {
  generatedAt: string;
  receivedAt: string;
  /** 발신자가 평가에 쓴 기준 */
  basis: Record<string, number | boolean>;
  entries: FeedCatalogEntry[];
}

export interface FeedCatalogInfo {
  artist: string;
  title: string;
  itunesTrackId?: number;
  releaseYear?: number;
}

export interface FeedTrack {
  position: number;
  artist: string;
  title: string;
  catalog: FeedCatalogInfo | null;
  durationSec: number;
  artworkUrl: string | null;
  searchQuery: string;
}

export interface FeedPlaylist {
  externalId: string;
  revision: string;
  category: FeedCategory;
  categoryKey: string;
  title: string;
  subtitle: string;
  tags: string[];
  autoPublish?: boolean;
  tracks: FeedTrack[];
  /** request: 관리자 "만들기" 요청 · auto: 자동 발행 · category: 예전 고정 카테고리 */
  origin?: 'request' | 'auto' | 'category';
  /** origin=request일 때 curation_feed_requests.id */
  requestId?: string;
  /** 컨셉 이름 ("힙합 · 2000년대") */
  concept?: string;
  /** 제목 추천 (관리자가 게시할 때 고른다) */
  titleSuggestions?: string[];
}

/** 관리자 "만들기" 요청 */
/**
 * "만들기" 요청의 세부 조건. 모두 선택 사항이고, 비어 있으면 태그만으로 만든다.
 * 피드 발신자도 같은 규칙으로 다시 검증한다.
 */
export interface FeedRequestOptions {
  /** 곡 수 (5–50) */
  trackCount?: number;
  /** 아티스트당 최대 곡 수 (1–5) */
  maxPerArtist?: number;
  /** 발매 연도 범위 (포함). 하나만 정해도 된다 */
  yearFrom?: number;
  yearTo?: number;
  /** 요청을 처리하는 시점부터 거슬러 N개월 안에 발표된 곡만 (1–36). 발매일을 모르는 곡은 빠진다 */
  recentMonths?: number;
  /** 국내 곡만 / 해외 곡만 */
  region?: 'domestic' | 'foreign';
  /** 잘 알려진 곡 위주 / 덜 알려진 곡 위주 */
  popularity?: 'hits' | 'deep';
  /** 이 태그가 붙은 곡은 빼기 (태그 하나씩, 최대 10개) */
  excludeTags?: string[];
  /** 이 아티스트들의 곡만 (최대 20팀) */
  onlyArtists?: string[];
  /** 이 아티스트들의 곡은 빼기 (최대 50팀) */
  excludeArtists?: string[];
}

export const REQUEST_MIN_YEAR = 1950;
export const REQUEST_MAX_RECENT_MONTHS = 36;

const cleanNames = (v: unknown, max: number): string[] =>
  Array.isArray(v)
    ? [
        ...new Set(
          v
            .filter((x): x is string => typeof x === 'string')
            .map((x) => x.trim().slice(0, 80))
            .filter(Boolean),
        ),
      ].slice(0, max)
    : [];

const intWithin = (v: unknown, lo: number, hi: number): number | undefined => {
  const n =
    typeof v === 'number'
      ? v
      : typeof v === 'string' && v.trim()
        ? Number(v)
        : NaN;
  return Number.isFinite(n)
    ? Math.min(hi, Math.max(lo, Math.round(n)))
    : undefined;
};

/**
 * 세부 조건을 표준 형태로 바꾼다. 모르는 항목은 버리고, 숫자는 범위 안으로 맞추고,
 * 뒤바뀐 연도 범위는 바로잡는다. 오류를 던지지 않는다.
 */
export function normalizeRequestOptions(
  raw: unknown,
  now = new Date(),
): FeedRequestOptions {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: FeedRequestOptions = {};
  const trackCount = intWithin(r.trackCount, 5, 50);
  if (trackCount !== undefined) out.trackCount = trackCount;
  const maxPerArtist = intWithin(r.maxPerArtist, 1, 5);
  if (maxPerArtist !== undefined) out.maxPerArtist = maxPerArtist;
  let yearFrom = intWithin(r.yearFrom, REQUEST_MIN_YEAR, now.getFullYear());
  let yearTo = intWithin(r.yearTo, REQUEST_MIN_YEAR, now.getFullYear());
  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo)
    [yearFrom, yearTo] = [yearTo, yearFrom];
  if (yearFrom !== undefined) out.yearFrom = yearFrom;
  if (yearTo !== undefined) out.yearTo = yearTo;
  const recentMonths = intWithin(r.recentMonths, 1, REQUEST_MAX_RECENT_MONTHS);
  if (recentMonths !== undefined) out.recentMonths = recentMonths;
  if (r.region === 'domestic' || r.region === 'foreign') out.region = r.region;
  if (r.popularity === 'hits' || r.popularity === 'deep')
    out.popularity = r.popularity;
  const excludeTags = [
    ...new Set(
      cleanNames(r.excludeTags, 10)
        .map((k) => normalizeCategoryKey(k))
        .filter((k): k is string => !!k && !k.includes('+')),
    ),
  ];
  if (excludeTags.length) out.excludeTags = excludeTags;
  const onlyArtists = cleanNames(r.onlyArtists, 20);
  if (onlyArtists.length) out.onlyArtists = onlyArtists;
  const excludeArtists = cleanNames(r.excludeArtists, 50);
  if (excludeArtists.length) out.excludeArtists = excludeArtists;
  return out;
}

export interface FeedRequest {
  id: string;
  key: string;
  /** 세부 조건 (없으면 빈 객체) */
  options: FeedRequestOptions;
  status: 'pending' | 'claimed' | 'done' | 'failed';
  playlistId: string | null;
  reason: string | null;
  createdAt: string;
  claimedAt: string | null;
  finishedAt: string | null;
}

export interface FeedPayload {
  version: 1;
  generatedAt: string;
  playlists: FeedPlaylist[];
}

/** 원곡 영상을 찾지 못했거나(not_matched) 다른 곡과 같은 영상이라(duplicate) 빠진 곡 */
export interface FeedSkippedTrack {
  position: number;
  artist: string;
  title: string;
  searchQuery: string;
  /** search_unavailable: YouTube 검색이 막혀 찾아보지 못함 (곡 문제가 아님) */
  reason: 'not_matched' | 'duplicate' | 'search_unavailable';
}

/** 피드로 받은 공유 플레이리스트에 붙는 정보 (관리자 목록에 보여 준다) */
export interface PlaylistFeedInfo {
  /** 카테고리 키 (externalId에서 'cf:'를 뗀 것) */
  key: string;
  origin: NonNullable<FeedPlaylist['origin']>;
  concept: string | null;
  titleSuggestions: string[];
  /** 영상을 찾지 못해 빠진 곡 */
  skipped: FeedSkippedTrack[];
}

export interface FeedAccepted {
  externalId: string;
  id: string;
  status: 'created' | 'updated' | 'unchanged';
}

export interface FeedRejected {
  externalId: string;
  reason: string;
}

export interface FeedResult {
  accepted: FeedAccepted[];
  rejected: FeedRejected[];
}

/** 백그라운드 처리 상태 (관리자 화면 표시용, 서버 메모리에만 둔다) */
export interface FeedRunStatus {
  /** 지금 처리 중이거나 기다리는 묶음 수 */
  pending: number;
  last: {
    receivedAt: string;
    startedAt: string | null;
    finishedAt: string | null;
    playlists: number;
    result: FeedResult | null;
    error: string | null;
  } | null;
}

// ───────────────────────── 검증 도우미 ─────────────────────────

const MAX_PLAYLISTS = 100;
const MAX_CATALOG_ENTRIES = 200;
const MAX_TRACKS = 200;

type Parsed<T> = { value: T } | { error: string };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function str(
  v: unknown,
  field: string,
  { max = 300, optional = false } = {},
): string {
  if (v === undefined || v === null) {
    if (optional) return '';
    throw new Error(`${field} is required`);
  }
  if (typeof v !== 'string') throw new Error(`${field} must be a string`);
  const s = v.trim();
  if (!optional && !s) throw new Error(`${field} is required`);
  if (s.length > max) throw new Error(`${field} is too long`);
  return s;
}

/** https 이미지 주소만 받는다 (그 밖에는 null) */
function safeImageUrl(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 1000) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function parseTrack(raw: unknown, i: number, field: string): FeedTrack {
  if (!isObj(raw)) throw new Error(`${field}.tracks[${i}] must be an object`);
  const f = `${field}.tracks[${i}]`;
  const artist = str(raw.artist, `${f}.artist`, { max: 200 });
  const title = str(raw.title, `${f}.title`, { max: 200 });

  let catalog: FeedCatalogInfo | null = null;
  if (raw.catalog !== undefined && raw.catalog !== null) {
    if (!isObj(raw.catalog)) throw new Error(`${f}.catalog must be an object`);
    catalog = {
      artist: str(raw.catalog.artist, `${f}.catalog.artist`, { max: 200 }),
      title: str(raw.catalog.title, `${f}.catalog.title`, { max: 200 }),
    };
    if (Number.isInteger(raw.catalog.itunesTrackId))
      catalog.itunesTrackId = raw.catalog.itunesTrackId as number;
    if (Number.isInteger(raw.catalog.releaseYear))
      catalog.releaseYear = raw.catalog.releaseYear as number;
  }

  const duration = raw.durationSec;
  if (
    duration !== undefined &&
    duration !== null &&
    (typeof duration !== 'number' ||
      !Number.isFinite(duration) ||
      duration < 0 ||
      duration > 7200)
  ) {
    throw new Error(`${f}.durationSec is invalid`);
  }

  const searchQuery =
    str(raw.searchQuery, `${f}.searchQuery`, { max: 300, optional: true }) ||
    `${artist} ${title}`;

  return {
    position:
      typeof raw.position === 'number' && Number.isFinite(raw.position)
        ? raw.position
        : i + 1,
    artist,
    title,
    catalog,
    durationSec: typeof duration === 'number' ? Math.round(duration) : 0,
    artworkUrl: safeImageUrl(raw.artworkUrl),
    searchQuery,
  };
}

function parsePlaylist(raw: unknown, i: number): FeedPlaylist {
  const f = `playlists[${i}]`;
  if (!isObj(raw)) throw new Error(`${f} must be an object`);
  // 상황은 테마로 합쳤다. 보내는 쪽이 예전 값('situation')을 보내도 테마로 받는다
  const category: FeedCategory | null =
    raw.category === 'genre'
      ? 'genre'
      : raw.category === 'theme' || raw.category === 'situation'
        ? 'theme'
        : null;
  if (!category) throw new Error(`${f}.category is invalid`);
  if (!Array.isArray(raw.tracks))
    throw new Error(`${f}.tracks must be an array`);
  if (raw.tracks.length > MAX_TRACKS)
    throw new Error(`${f}.tracks is too long`);
  if (raw.tags !== undefined && !Array.isArray(raw.tags))
    throw new Error(`${f}.tags must be an array`);
  if (raw.autoPublish !== undefined && typeof raw.autoPublish !== 'boolean')
    throw new Error(`${f}.autoPublish must be a boolean`);

  const tracks = raw.tracks.map((t, k) => parseTrack(t, k, f));
  tracks.sort((a, b) => a.position - b.position);

  return {
    externalId: str(raw.externalId, `${f}.externalId`, { max: 200 }),
    revision: str(raw.revision, `${f}.revision`, { max: 200 }),
    category,
    categoryKey: str(raw.categoryKey, `${f}.categoryKey`, {
      max: 100,
      optional: true,
    }),
    title: str(raw.title, `${f}.title`, { max: 200 }),
    subtitle: str(raw.subtitle, `${f}.subtitle`, { max: 200, optional: true }),
    tags: ((raw.tags as unknown[]) || [])
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim().slice(0, 100))
      .filter(Boolean)
      .slice(0, 20),
    autoPublish: raw.autoPublish,
    tracks,
    ...(raw.origin === 'request' ||
    raw.origin === 'auto' ||
    raw.origin === 'category'
      ? { origin: raw.origin }
      : {}),
    ...(typeof raw.requestId === 'string' && UUID_RE.test(raw.requestId)
      ? { requestId: raw.requestId.toLowerCase() }
      : {}),
    ...(typeof raw.concept === 'string' && raw.concept.trim()
      ? { concept: raw.concept.trim().slice(0, 100) }
      : {}),
    ...(Array.isArray(raw.titleSuggestions)
      ? {
          titleSuggestions: [
            ...new Set(
              raw.titleSuggestions
                .filter((t): t is string => typeof t === 'string')
                .map((t) => t.trim().slice(0, 100))
                .filter(Boolean),
            ),
          ].slice(0, 10),
        }
      : {}),
  };
}

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /playlists 요청 본문 검증 */
export function parseFeedPayload(body: unknown): Parsed<FeedPayload> {
  try {
    if (!isObj(body)) throw new Error('body must be a JSON object');
    if (body.version !== 1) throw new Error('unsupported version');
    if (!Array.isArray(body.playlists))
      throw new Error('playlists must be an array');
    if (body.playlists.length > MAX_PLAYLISTS)
      throw new Error('too many playlists');
    const playlists = body.playlists.map((p, i) => parsePlaylist(p, i));
    const ids = new Set<string>();
    for (const p of playlists) {
      if (ids.has(p.externalId))
        throw new Error(`duplicate externalId: ${p.externalId}`);
      ids.add(p.externalId);
    }
    return {
      value: {
        version: 1,
        generatedAt:
          typeof body.generatedAt === 'string' ? body.generatedAt : '',
        playlists,
      },
    };
  } catch (e: any) {
    return { error: e?.message || 'invalid request' };
  }
}

/** POST /catalog 요청 본문 검증. 형식이 맞지 않는 줄은 버린다 */
export function parseFeedCatalog(
  body: unknown,
  now = new Date(),
): Parsed<FeedCatalog> {
  try {
    if (!isObj(body)) throw new Error('body must be a JSON object');
    if (body.version !== 1) throw new Error('unsupported version');
    if (!Array.isArray(body.entries))
      throw new Error('entries must be an array');
    if (body.entries.length > MAX_CATALOG_ENTRIES)
      throw new Error('too many entries');

    const count = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v)
        ? Math.max(0, Math.min(100000, Math.round(v)))
        : 0;
    const seen = new Set<string>();
    const entries: FeedCatalogEntry[] = [];
    for (const raw of body.entries) {
      if (!isObj(raw) || typeof raw.key !== 'string') continue;
      const key = normalizeCategoryKey(raw.key);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const types = key.split('+').map((t) => t.split(':')[0]);
      const ready = raw.ready === true;
      const label =
        typeof raw.label === 'string' && raw.label.trim()
          ? raw.label.trim().slice(0, 100)
          : key;
      entries.push({
        key,
        label,
        title:
          typeof raw.title === 'string' && raw.title.trim()
            ? raw.title.trim().slice(0, 200)
            : key,
        // 상황 태그(situation:*)가 들어간 조합도 테마로 분류한다
        category: types.every((t) => t === 'genre') ? 'genre' : 'theme',
        support: count(raw.support),
        sendableTracks: count(raw.sendableTracks),
        ready,
        reason:
          !ready && typeof raw.reason === 'string'
            ? raw.reason.slice(0, 300)
            : null,
        ...(key.includes('+') ? {} : { taggedTracks: count(raw.taggedTracks) }),
      });
    }

    const basis: Record<string, number | boolean> = {};
    if (isObj(body.basis)) {
      for (const [k, v] of Object.entries(body.basis).slice(0, 20)) {
        if (
          /^[a-zA-Z]{1,40}$/.test(k) &&
          (typeof v === 'boolean' ||
            (typeof v === 'number' && Number.isFinite(v)))
        )
          basis[k] = v;
      }
    }

    return {
      value: {
        generatedAt:
          typeof body.generatedAt === 'string' &&
          !Number.isNaN(Date.parse(body.generatedAt))
            ? body.generatedAt
            : now.toISOString(),
        receivedAt: now.toISOString(),
        basis,
        entries,
      },
    };
  } catch (e: any) {
    return { error: e?.message || 'invalid request' };
  }
}

function intInRange(
  v: unknown,
  field: string,
  min: number,
  max: number,
): number {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
    throw new Error(`${field}는 ${min}–${max} 사이의 정수여야 합니다.`);
  return v;
}

/** 카테고리 키 형식: genre:<v> · era:<v> · mood:<v> · situation:<v> */
/**
 * 카테고리 키를 표준 형태로 바꾼다. 태그 하나("genre:hiphop") 또는 종류가 다른 태그 최대 3개의
 * 조합("era:2000s+genre:hiphop" → "genre:hiphop+era:2000s"). 형식이 틀리면 null.
 * 태그 값은 발신자가 보내는 목록을 따르므로 형식만 검사한다.
 */
export function normalizeCategoryKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const parts = raw.split('+').map((p) => p.trim());
  if (parts.length === 0 || parts.length > MAX_COMBO_TAGS) return null;
  const types = new Set<string>();
  for (const p of parts) {
    const m = /^(genre|era|mood|situation):([a-z0-9_]{1,40})$/.exec(p);
    if (!m || types.has(m[1])) return null;
    types.add(m[1]);
  }
  return parts
    .sort(
      (a, b) =>
        TAG_TYPE_ORDER.indexOf(a.split(':')[0]) -
        TAG_TYPE_ORDER.indexOf(b.split(':')[0]),
    )
    .join('+');
}

export function isValidCategoryKey(key: string): boolean {
  return normalizeCategoryKey(key) !== null;
}

/** 관리자 설정 저장 요청 검증 */
export function parseFeedSettings(body: unknown): Parsed<FeedSettings> {
  try {
    if (!isObj(body)) throw new Error('설정 형식이 올바르지 않습니다.');
    const bool = (v: unknown, field: string) => {
      if (typeof v !== 'boolean')
        throw new Error(`${field} 값이 올바르지 않습니다.`);
      return v;
    };
    const trackCount = intInRange(body.trackCount, 'trackCount', 5, 50);
    const minTracks = intInRange(body.minTracks, 'minTracks', 5, 50);
    if (minTracks > trackCount)
      throw new Error('minTracks는 trackCount보다 클 수 없습니다.');
    if (!Array.isArray(body.categories))
      throw new Error('categories는 배열이어야 합니다.');
    if (body.categories.length > MAX_CATEGORIES)
      throw new Error(`카테고리는 최대 ${MAX_CATEGORIES}개입니다.`);

    const seen = new Set<string>();
    const categories = body.categories.map((c: unknown) => {
      if (!isObj(c) || typeof c.key !== 'string')
        throw new Error('카테고리 형식이 올바르지 않습니다.');
      const key = normalizeCategoryKey(c.key);
      if (!key)
        throw new Error(
          `카테고리 형식이 올바르지 않습니다: ${c.key} (종류마다 태그 하나, 최대 ${MAX_COMBO_TAGS}개)`,
        );
      if (seen.has(key)) throw new Error(`카테고리가 중복되었습니다: ${key}`);
      seen.add(key);
      const entry: FeedCategoryEntry = { key };
      if (c.title !== undefined && c.title !== null) {
        if (typeof c.title !== 'string')
          throw new Error('카테고리 제목은 문자열이어야 합니다.');
        const title = c.title.trim();
        if (title.length > MAX_CATEGORY_TITLE)
          throw new Error(
            `카테고리 제목은 ${MAX_CATEGORY_TITLE}자 이하여야 합니다.`,
          );
        if (title) entry.title = title;
      }
      return entry;
    });

    return {
      value: {
        enabled: bool(body.enabled, 'enabled'),
        autoPublish: bool(body.autoPublish, 'autoPublish'),
        trackCount,
        minTracks,
        maxPerArtist: intInRange(body.maxPerArtist, 'maxPerArtist', 1, 5),
        requireVerified: bool(body.requireVerified, 'requireVerified'),
        categories,
        publishEnabled:
          body.publishEnabled === undefined
            ? DEFAULT_FEED_SETTINGS.publishEnabled
            : bool(body.publishEnabled, 'publishEnabled'),
        publishPerDay:
          body.publishPerDay === undefined
            ? DEFAULT_FEED_SETTINGS.publishPerDay
            : intInRange(
                body.publishPerDay,
                'publishPerDay',
                1,
                PUBLISH_PER_DAY_MAX,
              ),
        publishExplore:
          body.publishExplore === undefined
            ? DEFAULT_FEED_SETTINGS.publishExplore
            : bool(body.publishExplore, 'publishExplore'),
      },
    };
  } catch (e: any) {
    return { error: e?.message || '설정 형식이 올바르지 않습니다.' };
  }
}
