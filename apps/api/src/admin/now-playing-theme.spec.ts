import { sanitizeCoverUrl, sanitizeNowPlayingTheme } from './now-playing-theme';

describe('sanitizeNowPlayingTheme', () => {
  it('알 수 없는 값은 기본값으로, 범위 밖 숫자는 잘라서 받는다', () => {
    expect(
      sanitizeNowPlayingTheme({
        background: 'https://images.example.com/a.jpg',
        effect: 'lava',
        intensity: 'extreme',
        dim: 3,
        blur: -1,
        grain: 'yes',
        vignette: false,
        grayscale: true,
        extra: 'ignored',
      }),
    ).toEqual({
      background: 'https://images.example.com/a.jpg',
      effect: 'none',
      intensity: 'medium',
      dim: 0.8,
      blur: 0,
      grain: false,
      vignette: false,
      grayscale: true,
    });
  });

  it('https가 아닌 배경 주소는 버린다', () => {
    expect(
      sanitizeNowPlayingTheme({
        background: 'javascript:alert(1)',
        effect: 'snow',
      }),
    ).toMatchObject({ background: '', effect: 'snow' });
    expect(
      sanitizeNowPlayingTheme({
        background: 'http://x.com/a.jpg',
        effect: 'rain',
      }),
    ).toMatchObject({ background: '' });
  });

  it('기본 테마는 null(저장 안 함), null은 지우기, 객체가 아니면 undefined(그대로 둠)', () => {
    expect(sanitizeNowPlayingTheme({ effect: 'none', dim: 0.5 })).toBeNull();
    expect(sanitizeNowPlayingTheme(null)).toBeNull();
    expect(sanitizeNowPlayingTheme(undefined)).toBeUndefined();
    expect(sanitizeNowPlayingTheme('snow')).toBeUndefined();
  });
});

describe('sanitizeCoverUrl', () => {
  it('빈 값은 자동(빈 문자열), https만 받는다', () => {
    expect(sanitizeCoverUrl(undefined)).toBeUndefined();
    expect(sanitizeCoverUrl(null)).toBe('');
    expect(sanitizeCoverUrl('https://a.com/c.jpg')).toBe('https://a.com/c.jpg');
    expect(sanitizeCoverUrl('data:image/png;base64,xx')).toBe('');
  });
});
