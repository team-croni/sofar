/**
 * 플레이리스트 커버 위에 얹는 "playlist" 문구. 사진이 주인공이라 글자는 가늘고 작게, 사진 한쪽에 조용히 둔다.
 *
 * DB 컬럼을 새로 만들지 않고 cover_url 끝의 해시(#sofar-label=스타일.색)에 담는다.
 * 해시는 이미지를 불러올 때 서버로 가지 않으므로, 이 값을 모르는 곳(관리자, 공유 링크 미리보기 등)에서는
 * 그냥 문구 없는 커버 이미지로 보인다.
 * 모양을 더하거나 바꾸면 모바일 앱의 CoverLabel에도 똑같이 넣는다 (모르는 모양은 문구 없이 그려진다).
 */

/** parts: 화면에 놓이는 글자 덩어리 (양끝 모양만 둘로 나뉜다) */
export const COVER_LABEL_STYLES = [
  { value: 'serif', label: '세리프', parts: ['playlist'] },
  { value: 'spaced', label: '자간', parts: ['PLAYLIST'] },
  { value: 'script', label: '필기체', parts: ['playlist'] },
  { value: 'stack', label: '두 줄', parts: ['play\nlist'] },
  { value: 'hand', label: '손글씨', parts: ['playlist'] },
  { value: 'type', label: '타자기', parts: ['playlist.'] },
  { value: 'split', label: '양끝', parts: ['play', 'list'] },
  { value: 'line', label: '선', parts: ['playlist'] },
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
