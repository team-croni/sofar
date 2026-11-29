import { Injectable, Logger } from '@nestjs/common';
import { ChartService } from '../chart/chart.service';

/** 한 번에 고를 수 있는 가수 수와 가수당 곡 수 */
export const ARTIST_MAX = 10;
export const PER_ARTIST_MAX = 30;
/** 카탈로그 요청이 몰리지 않게 가수는 둘씩 처리한다 */
const ARTIST_CONCURRENCY = 2;
/** 이보다 짧은 곡(스킷·인트로 등)은 뺀다 */
const MIN_TRACK_SEC = 90;
/**
 * 곡 하나의 영상 매칭 시간 제한. 서버의 YouTube 검색은 막히지 않도록 하나씩·간격을 두고 보내므로
 * 곡마다 몇 초씩 걸린다. 그래서 곡 목록은 먼저 돌려주고, 매칭은 화면이 몇 곡씩 따로 요청한다.
 */
const MATCH_TIMEOUT_MS = 40_000;
/** 매칭 요청 한 번에 받는 곡 수 */
export const MATCH_BATCH_MAX = 5;

class MatchTimeoutError extends Error {}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  return Promise.race([
    p,
    new Promise<T>((_, reject) => {
      timer = setTimeout(() => reject(new MatchTimeoutError('timeout')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}
const ITUNES_TIMEOUT_MS = 8000;

/** 원곡이 아닌 버전(반주·리믹스·라이브 등)으로 보이는 곡명 */
const VARIANT_PATTERN =
  /\b(inst\.?|instrumental|mr|karaoke|remix|remastered?|live|sped\s*up|slowed|acapella|a\s*cappella|demo|radio\s*edit|8d|3d|skit|intro|outro|interlude)\b|반주|라이브|리믹스/i;

export interface ArtistResolution {
  /** 관리자가 입력한 이름 */
  query: string;
  /** 카탈로그에서 찾은 가수 이름 (못 찾으면 null) */
  name: string | null;
  artistId: number | null;
  /** 이 가수로 가져온 곡 수 */
  trackCount: number;
}

export type ArtistTrackStatus =
  'matched' | 'pending' | 'not_found' | 'search_unavailable' | 'timeout';

export interface MatchRequestItem {
  searchQuery: string;
  durationSec?: number;
}

export interface MatchResultItem {
  searchQuery: string;
  status: Exclude<ArtistTrackStatus, 'pending'>;
  youtube_video_id: string;
  durationSec: number;
}

export interface ArtistTrack {
  custom_title: string;
  custom_artist: string;
  artwork: string;
  thumbnail: string;
  durationSec: number;
  searchQuery: string;
  releaseYear?: number;
  youtube_video_id: string;
  /**
   * matched: 영상 있음 · pending: 아직 찾지 않음(매칭 요청 필요)
   * not_found: 찾아봤지만 없음 · search_unavailable: YouTube 검색이 막혀 찾지 못함 · timeout: 너무 오래 걸려 건너뜀
   */
  status: ArtistTrackStatus;
  /** 어느 입력 가수에서 왔는지 (ArtistResolution.query) */
  sourceArtist: string;
}

interface ItunesArtist {
  artistId: number;
  artistName: string;
}

interface ItunesSong {
  trackId?: number;
  wrapperType?: string;
  kind?: string;
  artistId?: number;
  artistName?: string;
  trackName?: string;
  trackTimeMillis?: number;
  artworkUrl100?: string;
  releaseDate?: string;
}

const norm = (s: string) =>
  (s || '')
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\s()[\]\-_.,'"!?·&]/g, '');

/** 곡명에서 괄호 속 부제(feat., 드라마 OST 표기 등)를 뺀 비교용 키 */
const titleKey = (title: string) =>
  norm(title.replace(/\s*[([][^)\]]*[)\]]/g, '')) || norm(title);

/** 입력 이름과 가장 잘 맞는 가수를 고른다 (정확히 같으면 우선, 아니면 카탈로그 첫 결과) */
export function pickArtist(
  query: string,
  candidates: ItunesArtist[],
): ItunesArtist | null {
  if (candidates.length === 0) return null;
  const q = norm(query);
  return (
    candidates.find((c) => norm(c.artistName) === q) ||
    candidates.find((c) => {
      // "아이유 (IU)" 처럼 두 표기를 함께 쓰는 이름
      const parts = c.artistName.split(/[()]/).map(norm).filter(Boolean);
      return parts.includes(q);
    }) ||
    candidates[0]
  );
}

/** 가수의 곡 목록에서 원곡만 남기고 같은 곡은 한 번만, 카탈로그 순서(대표곡 먼저)를 지킨다 */
export function pickArtistSongs(
  artistId: number,
  songs: ItunesSong[],
  limit: number,
): ItunesSong[] {
  const seen = new Set<string>();
  const out: ItunesSong[] = [];
  for (const s of songs) {
    if (out.length >= limit) break;
    if (s.wrapperType !== 'track' || s.kind !== 'song') continue;
    if (s.artistId !== artistId || !s.trackName) continue;
    if (VARIANT_PATTERN.test(s.trackName)) continue;
    if (s.trackTimeMillis && s.trackTimeMillis < MIN_TRACK_SEC * 1000) continue;
    const key = titleKey(s.trackName);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/**
 * popular의 순서를 따르되 같은 trackId가 local에 있으면 local 표기(곡명·가수명·표지)로 바꾸고,
 * popular에 없는 local 곡은 뒤에 잇는다.
 */
export function mergeByTrackId(
  popular: ItunesSong[],
  local: ItunesSong[],
): ItunesSong[] {
  const localById = new Map<number, ItunesSong>();
  for (const s of local) if (s.trackId) localById.set(s.trackId, s);
  const used = new Set<number>();
  const out: ItunesSong[] = [];
  for (const s of popular) {
    const l = s.trackId ? localById.get(s.trackId) : undefined;
    if (s.trackId) used.add(s.trackId);
    out.push(l ? { ...s, ...l } : s);
  }
  for (const s of local) if (!s.trackId || !used.has(s.trackId)) out.push(s);
  return out;
}

/** 가수마다 한 곡씩 번갈아 섞는다 (한 가수 곡이 몰리지 않게) */
export function interleave<T>(groups: T[][]): T[] {
  const out: T[] = [];
  const longest = Math.max(0, ...groups.map((g) => g.length));
  for (let i = 0; i < longest; i++) {
    for (const g of groups) if (i < g.length) out.push(g[i]);
  }
  return out;
}

/**
 * 가수 이름으로 플레이리스트 곡 후보를 만든다 (관리자 편집 화면용).
 * 음원 카탈로그(iTunes)에서 가수를 찾고 대표곡 순서로 원곡을 고른 뒤, 기존 원곡 매칭으로 영상을 붙인다.
 */
@Injectable()
export class ArtistPlaylistService {
  private readonly logger = new Logger(ArtistPlaylistService.name);
  /** 곡 하나의 매칭 시간 제한 (테스트에서 줄일 수 있게 필드로 둔다) */
  matchTimeoutMs = MATCH_TIMEOUT_MS;

  constructor(private readonly chartService: ChartService) {}

  private async itunes<T>(path: string): Promise<T[]> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ITUNES_TIMEOUT_MS);
    try {
      const res = await fetch(`https://itunes.apple.com/${path}`, {
        signal: ctrl.signal,
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return [];
      const json = (await res.json()) as { results?: T[] };
      return Array.isArray(json.results) ? json.results : [];
    } catch (e: any) {
      this.logger.warn(`[ArtistPlaylist] iTunes ${path}: ${e?.message || e}`);
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  private async resolveArtist(query: string): Promise<ItunesArtist | null> {
    const results = await this.itunes<ItunesArtist>(
      `search?term=${encodeURIComponent(query)}&entity=musicArtist&country=KR&limit=10`,
    );
    return pickArtist(
      query,
      results.filter((r) => r.artistId && r.artistName),
    );
  }

  /**
   * 대표곡 순서는 카탈로그 곡 검색(기본 스토어)의 순서를, 곡명은 한국 스토어 표기를 쓴다.
   * 한국 스토어의 가수 곡 목록은 표기는 맞지만 순서가 대표곡 순이 아니고,
   * 기본 스토어 검색은 순서는 맞지만 한국 곡명이 영어로 나오기 때문이다 (같은 곡은 trackId가 같다).
   */
  private async artistSongs(
    artist: ItunesArtist,
    limit: number,
  ): Promise<ItunesSong[]> {
    const [popular, local] = await Promise.all([
      this.itunes<ItunesSong>(
        `search?term=${encodeURIComponent(artist.artistName)}&entity=song&limit=200`,
      ),
      this.itunes<ItunesSong>(
        `lookup?id=${artist.artistId}&entity=song&country=KR&limit=200`,
      ),
    ]);
    return pickArtistSongs(
      artist.artistId,
      mergeByTrackId(popular, local),
      limit,
    );
  }

  async buildTracks(
    artists: string[],
    perArtist: number,
  ): Promise<{ artists: ArtistResolution[]; tracks: ArtistTrack[] }> {
    const groups = new Array<{
      query: string;
      artist: ItunesArtist | null;
      songs: ItunesSong[];
    }>(artists.length);
    let nextArtist = 0;
    const artistWorker = async () => {
      while (nextArtist < artists.length) {
        const i = nextArtist++;
        const query = artists[i];
        const artist = await this.resolveArtist(query);
        const songs = artist ? await this.artistSongs(artist, perArtist) : [];
        groups[i] = { query, artist, songs };
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(ARTIST_CONCURRENCY, artists.length) },
        artistWorker,
      ),
    );

    const resolutions: ArtistResolution[] = groups.map((g) => ({
      query: g.query,
      name: g.artist?.artistName ?? null,
      artistId: g.artist?.artistId ?? null,
      trackCount: g.songs.length,
    }));

    // 같은 가수를 두 번 입력해도 곡은 한 번만
    const seen = new Set<string>();
    const ordered = interleave(
      groups.map((g) =>
        g.songs.map((s) => ({ song: s, sourceArtist: g.query })),
      ),
    ).filter(({ song }) => {
      const key = `${song.artistId}:${titleKey(song.trackName || '')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // 이미 저장된 매칭(관리자 수동 매칭 포함)만 바로 붙이고, 나머지는 화면이 matchTracks로 찾는다
    const tracks = await Promise.all(
      ordered.map(async ({ song, sourceArtist }): Promise<ArtistTrack> => {
        const title = song.trackName || '';
        const artist = song.artistName || '';
        const durationSec = song.trackTimeMillis
          ? Math.round(song.trackTimeMillis / 1000)
          : 0;
        const searchQuery = `${artist} ${title}`;
        const art = song.artworkUrl100
          ? song.artworkUrl100.replace('100x100bb', '600x600bb')
          : '';
        const saved = await this.chartService
          .getSongMapping(searchQuery)
          .catch(() => null);
        return {
          custom_title: title,
          custom_artist: artist,
          artwork: art,
          thumbnail: art,
          durationSec: durationSec || saved?.durationSec || 0,
          searchQuery,
          ...(song.releaseDate
            ? { releaseYear: new Date(song.releaseDate).getFullYear() }
            : {}),
          youtube_video_id: saved?.youtube_video_id || '',
          status: saved?.youtube_video_id ? 'matched' : 'pending',
          sourceArtist,
        };
      }),
    );

    return { artists: resolutions, tracks };
  }

  /** 곡 몇 개의 원곡 영상을 찾는다 (화면이 목록을 받은 뒤 몇 곡씩 요청한다) */
  async matchTracks(items: MatchRequestItem[]): Promise<MatchResultItem[]> {
    const out: MatchResultItem[] = [];
    // 검색이 막혔거나 너무 늦으면 남은 곡은 시도하지 않고 같은 상태로 돌려준다 (기다리지 않게)
    let stopped: 'search_unavailable' | 'timeout' | null = null;
    // 서버 검색은 어차피 하나씩 나가므로 차례로 처리한다
    for (const item of items) {
      const target =
        item.durationSec && item.durationSec > 0 ? item.durationSec : 0;
      if (stopped) {
        out.push({
          searchQuery: item.searchQuery,
          status: stopped,
          youtube_video_id: '',
          durationSec: target,
        });
        continue;
      }
      try {
        const hit = await withTimeout(
          this.chartService.matchOriginalTrack({
            searchQuery: item.searchQuery,
            durationSec: target,
          }),
          this.matchTimeoutMs,
        );
        out.push({
          searchQuery: item.searchQuery,
          status: hit?.youtube_video_id ? 'matched' : 'not_found',
          youtube_video_id: hit?.youtube_video_id || '',
          durationSec: target || hit?.durationSec || 0,
        });
      } catch (e: any) {
        const status =
          e instanceof MatchTimeoutError
            ? 'timeout'
            : e?.constructor?.name === 'SearchUnavailableError'
              ? 'search_unavailable'
              : 'not_found';
        this.logger.warn(
          `[ArtistPlaylist] Match ${status} for "${item.searchQuery}": ${e?.message || e}`,
        );
        if (status !== 'not_found') stopped = status;
        out.push({
          searchQuery: item.searchQuery,
          status,
          youtube_video_id: '',
          durationSec: target,
        });
      }
    }
    return out;
  }
}

/** 요청 본문 검증: 가수 이름 1–10개(중복·빈 값 제거), 가수당 곡 수 1–30 */
export function parseArtistRequest(
  body: unknown,
): { artists: string[]; perArtist: number } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<
    string,
    unknown
  >;
  if (!Array.isArray(b.artists)) return { error: '가수 이름을 입력해 주세요.' };
  const seen = new Set<string>();
  const artists: string[] = [];
  for (const a of b.artists) {
    if (typeof a !== 'string') continue;
    const name = a.trim().slice(0, 100);
    if (!name || seen.has(norm(name))) continue;
    seen.add(norm(name));
    artists.push(name);
  }
  if (artists.length === 0) return { error: '가수 이름을 입력해 주세요.' };
  if (artists.length > ARTIST_MAX)
    return { error: `가수는 한 번에 ${ARTIST_MAX}명까지 고를 수 있습니다.` };
  const per = b.perArtist === undefined ? 10 : b.perArtist;
  if (
    typeof per !== 'number' ||
    !Number.isInteger(per) ||
    per < 1 ||
    per > PER_ARTIST_MAX
  )
    return { error: `가수당 곡 수는 1–${PER_ARTIST_MAX} 사이여야 합니다.` };
  return { artists, perArtist: per };
}

/** 매칭 요청 검증: 곡 1–5개, 검색어 필수 */
export function parseMatchRequest(
  body: unknown,
): { items: MatchRequestItem[] } | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<
    string,
    unknown
  >;
  if (!Array.isArray(b.tracks) || b.tracks.length === 0)
    return { error: '찾을 곡이 없습니다.' };
  if (b.tracks.length > MATCH_BATCH_MAX)
    return { error: `한 번에 ${MATCH_BATCH_MAX}곡까지 찾을 수 있습니다.` };
  const items: MatchRequestItem[] = [];
  for (const t of b.tracks) {
    if (!t || typeof t !== 'object') continue;
    const r = t as Record<string, unknown>;
    const q = typeof r.searchQuery === 'string' ? r.searchQuery.trim() : '';
    if (!q) continue;
    const d = Number(r.durationSec);
    items.push({
      searchQuery: q.slice(0, 300),
      durationSec: Number.isFinite(d) && d > 0 && d < 7200 ? Math.round(d) : 0,
    });
  }
  if (items.length === 0) return { error: '찾을 곡이 없습니다.' };
  return { items };
}
