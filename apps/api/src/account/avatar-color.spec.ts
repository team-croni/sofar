import { AVATAR_COLOR_COUNT, avatarColorIndex } from './avatar-color';

describe('avatarColorIndex', () => {
  it('is stable per account and within range', () => {
    const id = '3a22e300-80b7-4134-b1a8-127e4a91c6b2';
    expect(avatarColorIndex(id)).toBe(avatarColorIndex(id.toUpperCase()));
    expect(avatarColorIndex(id)).toBeGreaterThanOrEqual(0);
    expect(avatarColorIndex(id)).toBeLessThan(AVATAR_COLOR_COUNT);
    expect(avatarColorIndex(null)).toBeNull();
  });

  it('spreads accounts across all colors', () => {
    const seen = new Set<number | null>();
    for (let i = 0; i < 200; i++)
      seen.add(
        avatarColorIndex(
          `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        ),
      );
    expect(seen.size).toBe(AVATAR_COLOR_COUNT);
  });
});
