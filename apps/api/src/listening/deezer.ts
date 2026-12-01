/**
 * Deezer 공개 API (키 없이 무료, 요청 제한: 5초에 50회).
 * Last.fm 키가 막힌 뒤 '비슷한 곡'과 계절 곡 후보를 여기서 받는다.
 * - 비슷한 곡: 기준 곡의 아티스트를 이름으로 정확히 찾고(팬 수가 가장 많은 동명 아티스트) → 아티스트 라디오
 * - 계절 곡: 플레이리스트 검색 결과 여러 개에 함께 들어 있는 곡 (사람들이 고른 시즌 곡)
 * 실패하면 빈 목록을 돌려주고, 추천은 sofar 데이터만으로 계속한다.
 */

import { CandidateTrack } from './recommend.engine';

const BASE = 'https://api.deezer.com';
const TIMEOUT_MS = 4000;

interface DeezerTrack {
  title?: string;
  duration?: number;
  artist?: { id?: number; name?: string };
  album?: { cover_medium?: string; cover_big?: string };
}

async function get<T>(path: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}/${path}`, { signal: controller.signal });
    if (!res.ok) return null;
    const json = (await res.json()) as T & { error?: unknown };
    return json && !json.error ? json : null;
  } finally {
    clearTimeout(timer);
  }
}

function toCandidate(t: DeezerTrack): CandidateTrack | null {
  if (!t?.title || !t.artist?.name) return null;
  return {
    custom_title: t.title,
    custom_artist: t.artist.name,
    searchQuery: `${t.title} ${t.artist.name}`,
    durationSec: t.duration || undefined,
    artwork: t.album?.cover_big || t.album?.cover_medium || undefined,
  };
}

/** 이름 비교용: 대소문자·공백·기호를 무시한다 */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/[\s\-_.'’!()]/g, '');
}

/**
 * sofar 표기("Mariah Carey(머라이어 캐리)", "DAY6 (데이식스)", "IU, Crush")에서 검색할 이름 후보.
 * 피처링·공동 아티스트는 떼고 주 아티스트만, 괄호 안팎을 각각 시도한다.
 */
export function artistNameVariants(artist: string): string[] {
  const main = artist.split(/,|&| x | feat\.?| ft\.?|\//i)[0].trim();
  const inner = /\(([^)]+)\)/.exec(main)?.[1]?.trim();
  const outer = main.replace(/\(.*?\)/g, '').trim();
  return Array.from(
    new Set([outer, inner].filter((v): v is string => Boolean(v))),
  );
}

/** 이름이 정확히 같은 아티스트 중 팬이 가장 많은 쪽의 ID */
export async function findArtistId(artist: string): Promise<number | null> {
  for (const name of artistNameVariants(artist)) {
    const res = await get<{
      data?: Array<{ id: number; name: string; nb_fan?: number }>;
    }>(`search/artist?q=${encodeURIComponent(name)}&limit=10`);
    const exact = (res?.data || [])
      .filter((a) => nameKey(a.name) === nameKey(name))
      .sort((a, b) => (b.nb_fan || 0) - (a.nb_fan || 0));
    if (exact[0]) return exact[0].id;
  }
  return null;
}

/**
 * 기준 곡과 비슷한 곡: 아티스트 라디오 (그 아티스트와 비슷한 음악들).
 * match는 라디오 순서대로 1 → 0.5로 줄어든다.
 */
export async function similarByArtistRadio(
  artist: string,
): Promise<Array<CandidateTrack & { match: number }>> {
  const id = await findArtistId(artist);
  if (!id) return [];
  const res = await get<{ data?: DeezerTrack[] }>(
    `artist/${id}/radio?limit=40`,
  );
  const tracks = (res?.data || [])
    .map(toCandidate)
    .filter((t): t is CandidateTrack => Boolean(t));
  return tracks.map((t, i) => ({
    ...t,
    match: Number((1 - (0.5 * i) / Math.max(1, tracks.length)).toFixed(3)),
  }));
}

/**
 * 검색어(예: '크리스마스 캐롤')로 찾은 플레이리스트 여러 개에 함께 들어 있는 곡.
 * 한 사람의 취향에 치우치지 않도록 두 개 이상에 들어 있는 곡을 먼저, 많이 겹친 순으로.
 */
export async function tracksFromPlaylistSearch(
  query: string,
  playlistCount = 4,
): Promise<CandidateTrack[]> {
  const res = await get<{
    data?: Array<{ id: number; nb_tracks?: number }>;
  }>(`search/playlist?q=${encodeURIComponent(query)}&limit=10`);
  const playlists = (res?.data || [])
    .filter((p) => (p.nb_tracks || 0) >= 15 && (p.nb_tracks || 0) <= 400)
    .slice(0, playlistCount);
  const lists = await Promise.all(
    playlists.map((p) =>
      get<{ data?: DeezerTrack[] }>(`playlist/${p.id}/tracks?limit=100`),
    ),
  );
  const counts = new Map<
    string,
    { track: CandidateTrack; n: number; first: number }
  >();
  let order = 0;
  for (const list of lists) {
    const seenInList = new Set<string>();
    for (const raw of list?.data || []) {
      const track = toCandidate(raw);
      if (!track) continue;
      const key = `${nameKey(String(track.custom_title))}_${nameKey(String(track.custom_artist))}`;
      if (seenInList.has(key)) continue;
      seenInList.add(key);
      const hit = counts.get(key);
      if (hit) hit.n += 1;
      else counts.set(key, { track, n: 1, first: order++ });
    }
  }
  const all = Array.from(counts.values()).sort(
    (a, b) => b.n - a.n || a.first - b.first,
  );
  const shared = all.filter((x) => x.n >= 2);
  // 겹치는 곡이 너무 적으면 첫 플레이리스트 순서로 채운다
  return (shared.length >= 8 ? shared : all).slice(0, 40).map((x) => x.track);
}
