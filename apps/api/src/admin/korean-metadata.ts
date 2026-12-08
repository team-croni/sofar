import { isNonOriginalVersion } from '../chart/youtube-match';

/**
 * 영어 이름으로 저장된 한국 곡(예: "After You've Gone · M.C the MAX")을
 * 한국어 정식 이름("넘쳐흘러 · 엠씨더맥스")으로 바꾸기 위한 조회.
 *
 * 1) 미국 iTunes에서 영어 이름으로 같은 곡을 찾는다 (원곡만, Inst.·MR·리믹스 등 제외)
 * 2) 그 곡 ID를 한국 스토어에서 조회하면 한국어 곡명·가수명이 나온다
 * 3) 국내 음원 검색(FLO 등)에서 같은 곡을 찾아 검색 결과와 같은 표기로 맞춘다
 * 해외 곡은 한국 스토어에서도 이름이 같으므로 바뀌지 않는다.
 */

const HANGUL = /[가-힣]/;
const ITUNES_TIMEOUT_MS = 6000;

export const normName = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, '')
    .replace(/[^0-9a-z가-힣]/g, '');

/** 괄호 안(feat. 등)까지 포함해 비교할 때 */
const normFull = (s: string) =>
  (s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');

const artistMatches = (a: string, b: string) => {
  const x = normName(a);
  const y = normName(b);
  return Boolean(x && y && (x === y || x.includes(y) || y.includes(x)));
};

/** 곡명·가수명이 모두 한글이면 이미 한국어 이름이다 */
export function isAlreadyKorean(title: string, artist: string): boolean {
  return HANGUL.test(title || '') && HANGUL.test(artist || '');
}

export interface ItunesTrack {
  trackId: number;
  trackName: string;
  artistName: string;
  trackTimeMillis?: number;
  kind?: string;
}

/**
 * 미국 iTunes 검색 결과에서 저장된 곡과 같은 원곡을 고른다.
 * 곡명(괄호 제외)과 가수가 맞아야 하고, Inst.·MR·리믹스·라이브 같은 다른 버전은 뺀다.
 * 괄호까지 똑같은 곡을 먼저 고른다.
 */
export function pickOriginalItunesTrack(
  results: ItunesTrack[],
  title: string,
  artist: string,
): ItunesTrack | null {
  const wantTitle = normName(title);
  if (!wantTitle) return null;
  const titleIsVersion = isNonOriginalVersion(title.toLowerCase(), '', '');
  const candidates = (results || []).filter(
    (r) =>
      r &&
      r.trackId &&
      (r.kind === undefined || r.kind === 'song') &&
      normName(r.trackName) === wantTitle &&
      artistMatches(r.artistName, artist) &&
      (titleIsVersion ||
        !isNonOriginalVersion((r.trackName || '').toLowerCase(), '', '')),
  );
  return (
    candidates.find((r) => normFull(r.trackName) === normFull(title)) ||
    candidates[0] ||
    null
  );
}

export interface DomesticTrack {
  custom_title: string;
  custom_artist: string;
  durationSec?: number;
}

/** 국내 음원 검색 결과에서 한국 스토어 이름과 같은 곡을 골라 그 표기를 쓴다 (다른 버전 제외) */
export function pickDomesticTrack(
  list: DomesticTrack[],
  koTitle: string,
  koArtist: string,
): DomesticTrack | null {
  const wantTitle = normName(koTitle);
  return (
    (list || []).find(
      (t) =>
        normName(t.custom_title) === wantTitle &&
        artistMatches(t.custom_artist, koArtist) &&
        !isNonOriginalVersion((t.custom_title || '').toLowerCase(), '', ''),
    ) || null
  );
}

export interface KoreanName {
  title: string;
  artist: string;
  durationSec?: number;
}

async function fetchItunes(path: string): Promise<ItunesTrack[]> {
  try {
    const res = await fetch(`https://itunes.apple.com/${path}`, {
      signal: AbortSignal.timeout(ITUNES_TIMEOUT_MS),
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { results?: ItunesTrack[] };
    return Array.isArray(json.results) ? json.results : [];
  } catch {
    return [];
  }
}

/**
 * 영어 이름 곡의 한국어 정식 이름. 이미 한국어이거나, 해외 곡이거나, 찾지 못하면 null.
 * @param searchDomestic 국내 음원 검색 (표기를 검색 결과와 맞추는 데 씀)
 */
export async function findKoreanName(
  title: string,
  artist: string,
  searchDomestic: (q: string, limit: number) => Promise<DomesticTrack[]>,
): Promise<KoreanName | null> {
  if (!title || isAlreadyKorean(title, artist)) return null;

  const us = await fetchItunes(
    `search?term=${encodeURIComponent(`${title} ${artist}`.trim())}&media=music&entity=song&limit=15`,
  );
  const hit = pickOriginalItunesTrack(us, title, artist);
  if (!hit) return null;

  const kr = (
    await fetchItunes(`lookup?id=${hit.trackId}&country=KR&lang=ko_kr`)
  )[0];
  if (!kr?.trackName || !kr?.artistName) return null;
  // 한국 스토어에도 한글이 없으면 해외 곡 (바꾸지 않음)
  if (!HANGUL.test(`${kr.trackName} ${kr.artistName}`)) return null;

  let name: KoreanName = {
    title: kr.trackName.trim(),
    artist: kr.artistName.trim(),
    durationSec: kr.trackTimeMillis
      ? Math.round(kr.trackTimeMillis / 1000)
      : undefined,
  };

  // 국내 음원 검색 표기로 맞춤 (예: "엠씨 더 맥스" → "엠씨더맥스")
  try {
    const list = await searchDomestic(`${name.artist} ${name.title}`, 10);
    const dom = pickDomesticTrack(list, name.title, name.artist);
    if (dom) {
      name = {
        // 글자는 같고 대소문자·띄어쓰기만 다르면 한국 스토어 표기를 쓴다 (예: "(FEAT.김창완)" → "(feat. 김창완)")
        title:
          normFull(dom.custom_title) === normFull(name.title)
            ? name.title
            : dom.custom_title.trim(),
        artist: dom.custom_artist.trim(),
        durationSec: dom.durationSec || name.durationSec,
      };
    }
  } catch {
    // 국내 검색이 안 되면 한국 스토어 이름을 그대로 쓴다
  }

  if (name.title === title.trim() && name.artist === artist.trim()) return null;
  return name;
}
