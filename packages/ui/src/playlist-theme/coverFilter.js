/**
 * 플레이리스트 커버 사진의 필터. 사진 위에 색을 얇게 겹치는 방식만 쓴다:
 * 모바일 앱(iOS)은 CSS filter를 다 지원하지 않아, 겹치는 색이어야 웹과 앱이 똑같이 보인다.
 *
 * 값은 cover_url 끝의 해시(#sofar-filter=밝기.색온도.그늘)에 담는다 (읽고 쓰기는 coverLabel.js).
 * 숫자나 순서를 바꾸면 모바일 앱의 coverUrl.ts · CoverFilter.tsx에도 똑같이 넣는다.
 */

/** light: 음수면 어둡게, 양수면 뿌옇게 밝게 · warm: 음수면 푸르게, 양수면 노랗게 · shade: 글자가 놓인 쪽에만 드리우는 그늘 */
export const COVER_FILTER_RANGES = {
  light: { min: -60, max: 40 },
  warm: { min: -50, max: 50 },
  shade: { min: 0, max: 80 },
};

export const COVER_FILTER_PRESETS = [
  { value: 'none', label: '원본', filter: null },
  { value: 'dim', label: '어둑하게', filter: { light: -24, warm: 0, shade: 30 } },
  { value: 'dawn', label: '새벽', filter: { light: -18, warm: -30, shade: 20 } },
  { value: 'sunset', label: '노을', filter: { light: -10, warm: 32, shade: 20 } },
  { value: 'faded', label: '바랜 필름', filter: { light: 14, warm: 18, shade: 0 } },
];

const KEYS = Object.keys(COVER_FILTER_RANGES);

/** 범위를 벗어난 값을 다듬는다. 바꾼 것이 없으면 null */
export function normalizeCoverFilter(filter) {
  if (!filter) return null;
  const out = {};
  for (const key of KEYS) {
    const { min, max } = COVER_FILTER_RANGES[key];
    out[key] = Math.min(max, Math.max(min, Math.round(Number(filter[key]) || 0)));
  }
  return KEYS.some((key) => out[key] !== 0) ? out : null;
}

export const readCoverFilter = (text) => {
  const [light, warm, shade] = (text || '').split('.');
  return normalizeCoverFilter({ light, warm, shade });
};

export const writeCoverFilter = (filter) => {
  const clean = normalizeCoverFilter(filter);
  return clean ? KEYS.map((key) => clean[key]).join('.') : '';
};

/** 문구가 사진의 어느 쪽에 놓이는지. 문구가 없거나 종이 위에 적는 모양이면 그늘이 필요 없다 */
export function coverShadeSide(label) {
  switch (label?.style) {
    case undefined:
    case 'frame':
    case 'side':
      return null;
    case 'stack':
      return 'top';
    case 'spaced':
    case 'script':
    case 'split':
      return 'middle';
    default:
      return 'bottom';
  }
}

// 그늘의 경계가 줄처럼 보이지 않게 끝으로 갈수록 천천히 옅어진다: [위치, 세기]
const SHADE_EDGE = [[0, 1], [0.18, 0.78], [0.36, 0.46], [0.54, 0.18], [0.72, 0]];
const SHADE_MIDDLE = [[0.08, 0], [0.28, 0.5], [0.5, 1], [0.72, 0.5], [0.92, 0]];

const flat = (rgb, alpha) => `linear-gradient(rgba(${rgb}, ${alpha}), rgba(${rgb}, ${alpha}))`;

/** 사진 위에 겹칠 CSS 배경들. 앞에 있는 것이 위에 그려진다 */
export function coverFilterLayers(filter, label) {
  const clean = normalizeCoverFilter(filter);
  if (!clean) return [];
  const layers = [];
  const side = clean.shade ? coverShadeSide(label) : null;
  if (side) {
    // 어두운 글씨 뒤에는 어두운 그늘 대신 밝은 빛을 깐다
    const rgb = label.tone === 'dark' ? '255, 250, 240' : '0, 0, 0';
    const stops = (side === 'middle' ? SHADE_MIDDLE : SHADE_EDGE)
      .map(([at, power]) => `rgba(${rgb}, ${+((clean.shade / 100) * power).toFixed(3)}) ${at * 100}%`);
    layers.push(`linear-gradient(to ${side === 'bottom' ? 'top' : 'bottom'}, ${stops.join(', ')})`);
  }
  if (clean.warm) layers.push(flat(clean.warm > 0 ? '255, 150, 70' : '70, 120, 210', Math.abs(clean.warm) / 200));
  if (clean.light) layers.push(flat(clean.light < 0 ? '0, 0, 0' : '255, 255, 255', Math.abs(clean.light) / 100));
  return layers;
}
