/**
 * Now Playing 테마 검증 (관리자가 저장하는 값).
 * 웹 앱의 normalizeTheme(packages/ui/src/playlist-theme/theme.js)과 같은 규칙으로 정리하고,
 * 배경 이미지는 https 주소만 받는다.
 */
export interface NowPlayingTheme {
  background: string;
  effect: 'none' | 'snow' | 'rain' | 'sakura' | 'fireflies';
  intensity: 'low' | 'medium' | 'high';
  dim: number;
  blur: number;
  grain: boolean;
  vignette: boolean;
  grayscale: boolean;
}

const EFFECTS = ['none', 'snow', 'rain', 'sakura', 'fireflies'] as const;
const INTENSITIES = ['low', 'medium', 'high'] as const;

const clamp = (v: unknown, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

function httpsUrl(v: unknown): string {
  if (typeof v !== 'string' || !v.trim() || v.length > 2000) return '';
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/** 기본값과 같은 테마인지 (저장할 필요 없음) */
export function isDefaultTheme(t: NowPlayingTheme): boolean {
  return !t.background && t.effect === 'none' && !t.grain;
}

/**
 * 요청 값 → 저장할 값. null/undefined는 "테마 없음"(null),
 * 객체가 아니면 undefined(바꾸지 않음)를 돌려준다.
 */
export function sanitizeNowPlayingTheme(
  raw: unknown,
): NowPlayingTheme | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const theme: NowPlayingTheme = {
    background: httpsUrl(r.background),
    effect: (EFFECTS as readonly string[]).includes(r.effect as string)
      ? (r.effect as NowPlayingTheme['effect'])
      : 'none',
    intensity: (INTENSITIES as readonly string[]).includes(
      r.intensity as string,
    )
      ? (r.intensity as NowPlayingTheme['intensity'])
      : 'medium',
    dim: clamp(r.dim, 0, 0.8, 0.35),
    blur: clamp(r.blur, 0, 1, 0),
    grain: r.grain === true,
    vignette: r.vignette !== false,
    grayscale: r.grayscale === true,
  };
  return isDefaultTheme(theme) ? null : theme;
}

/** 커버 이미지 주소: 빈 값(자동) 또는 https 주소만 */
export function sanitizeCoverUrl(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return '';
  return httpsUrl(raw);
}
