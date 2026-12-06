/**
 * 채널 머리 배경색: 프로필 이미지의 대표 색을 어두운 한 가지 톤으로 바꾼다.
 *
 * - 대표 색: 이미지를 작게 줄여, 채도가 있는 픽셀에 더 무게를 둔 평균 (너무 어둡거나 밝은 픽셀은 뺀다)
 * - 톤: OKLCH 밝기를 TONE_L로 고정하고 채도를 MAX_C까지로 눌러, 어떤 이미지여도
 *   흰 글자(이름)와 회색 글자(핸들·통계)가 잘 읽히는 어두운 색이 되게 한다
 * - 이미지를 읽지 못하면(CORS 등) null → 화면이 대체 색을 쓴다
 */

const TONE_L = 0.36;
const MAX_C = 0.075;
const SAMPLE = 24;
const cache = new Map();

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** sRGB(0~255) → OKLCH { l, c, h } */
export function rgbToOklch(r, g, b) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.sqrt(A * A + B * B);
  const h = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}

/** 대표 색 → 배경 톤 (밝기 고정, 채도 제한) */
export function toneFromRgb(r, g, b) {
  const { c, h } = rgbToOklch(r, g, b);
  const chroma = Math.min(MAX_C, c * 0.7);
  return `oklch(${TONE_L} ${chroma.toFixed(3)} ${h.toFixed(1)})`;
}

export function toneFromHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return toneFromRgb((n >> 16) & 255, (n >> 8) & 255, n & 255);
}

/** 이미지 주소 → 배경 톤 (같은 주소는 캐시). 읽지 못하면 null */
export function toneFromImage(url) {
  if (!url) return Promise.resolve(null);
  if (cache.has(url)) return cache.get(url);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = SAMPLE;
        canvas.height = SAMPLE;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, SAMPLE, SAMPLE);
        const { data } = ctx.getImageData(0, 0, SAMPLE, SAMPLE);
        let r = 0;
        let g = 0;
        let b = 0;
        let total = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 128) continue;
          const pr = data[i];
          const pg = data[i + 1];
          const pb = data[i + 2];
          const max = Math.max(pr, pg, pb);
          const min = Math.min(pr, pg, pb);
          // 거의 검정·흰색 픽셀은 색을 정하는 데 쓰지 않는다
          if (max < 24 || min > 236) continue;
          // 채도가 있는 픽셀일수록 무게를 더 준다 (배경의 회색이 색을 묽게 만들지 않게)
          const weight = 0.15 + (max - min) / 255;
          r += pr * weight;
          g += pg * weight;
          b += pb * weight;
          total += weight;
        }
        resolve(total > 0 ? toneFromRgb(r / total, g / total, b / total) : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
  cache.set(url, promise);
  return promise;
}
