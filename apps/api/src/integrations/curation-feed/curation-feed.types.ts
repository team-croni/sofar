/**
 * 외부 큐레이션 피드(curation feed) 연동: 요청·설정 타입과 형식 검증.
 * 형식 검증은 외부 라이브러리 없이 직접 한다 (틀리면 400).
 */

export type FeedCategory = 'genre' | 'theme' | 'situation';

export interface FeedCategoryEntry {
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
  categories: FeedCategoryEntry[];
}

/** 설정 행이 아직 없을 때 수신 측이 쓰는 값 (발신자 기본값과 같다) */
export const DEFAULT_FEED_SETTINGS: FeedSettings = {
  enabled: true,
  autoPublish: false,
  trackCount: 20,
  minTracks: 10,
  maxPerArtist: 2,
  requireVerified: true,
  categories: [],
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
const MAX_CATEGORY_TITLE = 60;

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
  reason: 'not_matched' | 'duplicate';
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

// ───────────────────────── 검증 도우미 ─────────────────────────

const MAX_PLAYLISTS = 100;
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
  const category = raw.category;
  if (category !== 'genre' && category !== 'theme' && category !== 'situation')
    throw new Error(`${f}.category is invalid`);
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
  };
}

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
export function isValidCategoryKey(key: string): boolean {
  const [type, value, ...rest] = key.split(':');
  if (rest.length > 0 || !type || !value) return false;
  return (CATEGORY_VALUES[type] || []).includes(value);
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
      const key = c.key.trim();
      if (!isValidCategoryKey(key))
        throw new Error(`알 수 없는 카테고리입니다: ${key}`);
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
      },
    };
  } catch (e: any) {
    return { error: e?.message || '설정 형식이 올바르지 않습니다.' };
  }
}
