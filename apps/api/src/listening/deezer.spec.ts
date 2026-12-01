import { artistNameVariants } from './deezer';

describe('deezer artist names', () => {
  it('tries the name outside and inside parentheses, main artist only', () => {
    expect(artistNameVariants('Mariah Carey(머라이어 캐리)')).toEqual([
      'Mariah Carey',
      '머라이어 캐리',
    ]);
    expect(artistNameVariants('DAY6 (데이식스)')).toEqual(['DAY6', '데이식스']);
    expect(artistNameVariants('IU, Crush')).toEqual(['IU']);
    expect(artistNameVariants('적재 feat. 샘킴')).toEqual(['적재']);
  });
});
