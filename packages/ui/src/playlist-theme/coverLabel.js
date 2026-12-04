/**
 * 플레이리스트 커버 위에 얹는 "PLAYLIST" 문구.
 *
 * DB 컬럼을 새로 만들지 않고 cover_url 끝의 해시(#sofar-label=스타일.색)에 담는다.
 * 해시는 이미지를 불러올 때 서버로 가지 않으므로, 이 값을 모르는 곳(관리자, 공유 링크 미리보기 등)에서는
 * 그냥 문구 없는 커버 이미지로 보인다.
 */

export const COVER_LABEL_STYLES = [
  { value: 'serif', label: '세리프', text: 'Playlist' },
  { value: 'spaced', label: '자간', text: 'PLAYLIST' },
  { value: 'script', label: '필기체', text: 'playlist' },
  { value: 'stack', label: '굵게', text: 'PLAY\nLIST' },
];

export const COVER_LABEL_TONES = [
  { value: 'light', label: '밝게' },
  { value: 'dark', label: '어둡게' },
];

const HASH_KEY = 'sofar-label';
const STYLE_VALUES = COVER_LABEL_STYLES.map((s) => s.value);
const TONE_VALUES = COVER_LABEL_TONES.map((t) => t.value);

/** cover_url → { src: 실제 이미지 주소, label: { style, tone } | null } */
export function parseCoverUrl(url) {
  if (typeof url !== 'string' || !url) return { src: url || '', label: null };
  const hashAt = url.indexOf(`#${HASH_KEY}=`);
  if (hashAt === -1) return { src: url, label: null };

  const src = url.slice(0, hashAt);
  const [style, tone] = url.slice(hashAt + HASH_KEY.length + 2).split('.');
  if (!STYLE_VALUES.includes(style)) return { src, label: null };
  return { src, label: { style, tone: TONE_VALUES.includes(tone) ? tone : 'light' } };
}

/** 이미지 주소 + 문구 설정 → 저장할 cover_url (주소가 없으면 문구도 저장하지 않는다) */
export function buildCoverUrl(src, label) {
  const clean = parseCoverUrl((src || '').trim()).src;
  if (!clean || !label?.style) return clean;
  return `${clean}#${HASH_KEY}=${label.style}.${label.tone || 'light'}`;
}

/** 이미지로 쓸 주소만 (해시를 뗀 것) */
export function coverImageSrc(url) {
  return parseCoverUrl(url).src;
}
