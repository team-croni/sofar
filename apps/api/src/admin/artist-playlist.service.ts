import { Injectable, Logger } from '@nestjs/common';
import { ChartService } from '../chart/chart.service';

/** 한 번에 고를 수 있는 가수 수와 가수당 곡 수 */
export const ARTIST_MAX = 10;
export const PER_ARTIST_MAX = 30;
const MATCH_CONCURRENCY = 3;
/** 카탈로그 요청이 몰리지 않게 가수는 둘씩 처리한다 */
const ARTIST_CONCURRENCY = 2;
/** 이보다 짧은 곡(스킷·인트로 등)은 뺀다 */
const MIN_TRACK_SEC = 90;
/** 영상 매칭 시간 제한: 곡 하나, 전체. 넘으면 그 곡은 '검색이 잠시 막힘'으로 돌려준다 */
const MATCH_TIMEOUT_MS = 20_000;
const MATCH_BUDGET_MS = 75_000;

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

export interface ArtistTrack {
  custom_title: string;
  custom_artist: string;
  artwork: string;
  thumbnail: string;
  durationSec: number;
  searchQuery: string;
  releaseYear?: number;
  youtube_video_id: string;
  /** 원곡 영상을 찾았는지 */
  matched: boolean;
  /** 못 찾은 이유: not_found(찾아봤지만 없음) · search_unavailable(검색이 잠시 막혀 찾아보지 못함) */
  unmatchedReason?: 'not_found' | 'search_unavailable';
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
    budgetMs = MATCH_BUDGET_MS,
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

    const tracks = new Array<ArtistTrack>(ordered.length);
    const deadline = Date.now() + budgetMs;
    let next = 0;
    const worker = async () => {
      while (next < ordered.length) {
        const i = next++;
        const { song, sourceArtist } = ordered[i];
        const title = song.trackName || '';
        const artist = song.artistName || '';
        const durationSec = song.trackTimeMillis
          ? Math.round(song.trackTimeMillis / 1000)
          : 0;
        const searchQuery = `${artist} ${title}`;
        const art = song.artworkUrl100
          ? song.artworkUrl100.replace('100x100bb', '600x600bb')
          : '';
        let hit: { youtube_video_id: string; durationSec: number } | null =
          null;
        let searchUnavailable = false;
        const remaining = deadline - Date.now();
        try {
          if (remaining <= 0) throw new MatchTimeoutError('budget exceeded');
          hit = await withTimeout(
            this.chartService.matchOriginalTrack({ searchQuery, durationSec }),
            Math.min(MATCH_TIMEOUT_MS, remaining),
          );
        } catch (e: any) {
          searchUnavailable =
            e instanceof MatchTimeoutError ||
            e?.constructor?.name === 'SearchUnavailableError';
          this.logger.warn(
            `[ArtistPlaylist] Match failed for "${searchQuery}": ${e?.message || e}`,
          );
        }
        tracks[i] = {
          custom_title: title,
          custom_artist: artist,
          artwork: art,
          thumbnail: art,
          durationSec: durationSec || hit?.durationSec || 0,
          searchQuery,
          ...(song.releaseDate
            ? { releaseYear: new Date(song.releaseDate).getFullYear() }
            : {}),
          youtube_video_id: hit?.youtube_video_id || '',
          matched: Boolean(hit?.youtube_video_id),
          ...(hit?.youtube_video_id
            ? {}
            : {
                unmatchedReason: searchUnavailable
                  ? ('search_unavailable' as const)
                  : ('not_found' as const),
              }),
          sourceArtist,
        };
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(MATCH_CONCURRENCY, ordered.length) },
        worker,
      ),
    );

    return { artists: resolutions, tracks };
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
