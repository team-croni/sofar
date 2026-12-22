import { readCoverFilter, writeCoverFilter } from './coverFilter.js';

/**
 * 플레이리스트 커버 위에 얹는 "playlist" 문구. 사진이 주인공이라 글자는 가늘고 작게, 사진 한쪽에 조용히 둔다.
 *
 * DB 컬럼을 새로 만들지 않고 cover_url 끝의 해시(#sofar-label=스타일.색.글자)에 담는다. 글자는 직접 쓴 문구가 있을 때만 붙는다.
 * 사진 필터(coverFilter.js)도 같은 해시에 문구보다 앞서 담는다: #sofar-filter=밝기.색온도.그늘#sofar-label=…
 * 해시는 이미지를 불러올 때 서버로 가지 않으므로, 이 값을 모르는 곳(관리자, 공유 링크 미리보기 등)에서는
 * 그냥 문구 없는 커버 이미지로 보인다.
 * 모양을 더하거나 바꾸면 모바일 앱의 CoverLabel에도 똑같이 넣는다 (모르는 모양은 문구 없이 그려진다).
 */

/**
 * parts: 화면에 놓이는 글자 덩어리 (양끝 모양만 둘로 나뉜다)
 * custom: 문구를 직접 쓸 수 있는 모양의 최대 길이 (영문 1, 한글 2로 센다. 넘으면 커버 밖으로 나간다)
 * plain: 밝게/어둡게를 고르지 않는 모양
 */
export const COVER_LABEL_STYLES = [
  { value: 'serif', label: '세리프', parts: ['playlist'] },
  { value: 'spaced', label: '자간', parts: ['PLAYLIST'] },
  { value: 'script', label: '필기체', parts: ['playlist'] },
  { value: 'stack', label: '두 줄', parts: ['play\nlist'] },
  { value: 'hand', label: '손글씨', parts: ['playlist'], custom: 10 },
  { value: 'type', label: '타자기', parts: ['playlist.'], custom: 20 },
  { value: 'split', label: '양끝', parts: ['play', 'list'] },
  { value: 'line', label: '선', parts: ['playlist'], custom: 14 },
  { value: 'date', label: '날짜', parts: ["'26 12 22"], custom: 10, plain: true },
  { value: 'frame', label: '폴라로이드', parts: ['playlist'], custom: 20 },
  { value: 'side', label: '옆 종이', parts: ['mix'], custom: 7 },
];

export const COVER_LABEL_TONES = [
  { value: 'light', label: '밝게' },
  { value: 'dark', label: '어둡게' },
];

const HASH_KEY = 'sofar-label';
const FILTER_KEY = 'sofar-filter';
const STYLE_VALUES = COVER_LABEL_STYLES.map((s) => s.value);
const TONE_VALUES = COVER_LABEL_TONES.map((t) => t.value);

/** 한글·한자·가나·이모지는 영문보다 두 배쯤 넓다 */
function charWidth(char) {
  const code = char.codePointAt(0);
  return code < 0x1100 || (code >= 0x1e00 && code < 0x2e80) ? 1 : 2;
}

/** 직접 쓴 문구 다듬기: 줄바꿈·겹친 공백을 없애고 모양마다 정한 길이로 자른다. 직접 쓸 수 없는 모양이면 빈 글자 */
export function cleanCoverText(style, text) {
  const max = COVER_LABEL_STYLES.find((s) => s.value === style)?.custom;
  if (!max || typeof text !== 'string') return '';
  let width = 0;
  let out = '';
  for (const char of text.replace(/\s+/g, ' ').trimStart()) {
    width += charWidth(char);
    if (width > max) break;
    out += char;
  }
  return out;
}

/** cover_url → { src: 실제 이미지 주소, label: { style, tone, text? } | null, filter: { light, warm, shade } | null } */
export function parseCoverUrl(url) {
  if (typeof url !== 'string' || !url) return { src: url || '', label: null, filter: null };
  const [src, ...settings] = url.split(/#(?=sofar-(?:label|filter)=)/);
  const read = (key) => settings.find((part) => part.startsWith(`${key}=`))?.slice(key.length + 1);
  return { src, label: readLabel(read(HASH_KEY)), filter: readCoverFilter(read(FILTER_KEY)) };
}

function readLabel(value) {
  const [style, tone, ...rest] = (value || '').split('.');
  if (!STYLE_VALUES.includes(style)) return null;
  const label = { style, tone: TONE_VALUES.includes(tone) ? tone : 'light' };
  const text = cleanCoverText(style, decodeText(rest.join('.')));
  return text ? { ...label, text } : label;
}

function decodeText(encoded) {
  try {
    return decodeURIComponent(encoded);
  } catch {
    return '';
  }
}

/** 이미지 주소 + 문구 · 필터 설정 → 저장할 cover_url (주소가 없으면 설정도 저장하지 않는다) */
export function buildCoverUrl(src, label, filter) {
  const clean = parseCoverUrl((src || '').trim()).src;
  if (!clean) return clean;
  const filterText = writeCoverFilter(filter);
  const withFilter = filterText ? `${clean}#${FILTER_KEY}=${filterText}` : clean;
  if (!label?.style) return withFilter;
  // 끝 공백은 남긴다: 관리자 화면은 이 주소를 다시 읽어 입력칸을 채우므로, 지우면 띄어쓰기를 칠 수 없다
  const text = cleanCoverText(label.style, label.text);
  return `${withFilter}#${HASH_KEY}=${label.style}.${label.tone || 'light'}${text ? `.${encodeURIComponent(text)}` : ''}`;
}

/** 이미지로 쓸 주소만 (해시를 뗀 것) */
export function coverImageSrc(url) {
  return parseCoverUrl(url).src;
}
