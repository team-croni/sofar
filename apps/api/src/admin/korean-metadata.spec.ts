import {
  isAlreadyKorean,
  pickDomesticTrack,
  pickOriginalItunesTrack,
} from './korean-metadata';

describe('korean-metadata', () => {
  it('곡명·가수명이 모두 한글이면 이미 한국어 이름이다', () => {
    expect(isAlreadyKorean('넘쳐흘러', '엠씨더맥스')).toBe(true);
    expect(isAlreadyKorean('Love wins all', '아이유')).toBe(false);
    expect(isAlreadyKorean("After You've Gone", 'M.C the MAX')).toBe(false);
  });

  describe('pickOriginalItunesTrack', () => {
    const results = [
      {
        trackId: 1,
        trackName: "After You've Gone (Instrumental)",
        artistName: 'M.C the MAX',
        kind: 'song',
      },
      {
        trackId: 2,
        trackName: 'After You’ve Gone',
        artistName: 'M.C the MAX',
        kind: 'song',
      },
      {
        trackId: 3,
        trackName: "After You've Gone",
        artistName: 'Someone Else',
        kind: 'song',
      },
    ];

    it('Inst. 같은 다른 버전과 다른 가수는 빼고 원곡을 고른다', () => {
      expect(
        pickOriginalItunesTrack(results, "After You've Gone", 'M.C the MAX')
          ?.trackId,
      ).toBe(2);
    });

    it('곡명이 다르면 고르지 않는다', () => {
      expect(
        pickOriginalItunesTrack(results, 'Through the Night', 'M.C the MAX'),
      ).toBeNull();
    });

    it('괄호(feat.)까지 같은 곡을 먼저 고른다', () => {
      const list = [
        {
          trackId: 10,
          trackName: 'Meaning of You',
          artistName: 'IU',
          kind: 'song',
        },
        {
          trackId: 11,
          trackName: 'Meaning of You (feat. Kim Chang Wan)',
          artistName: 'IU',
          kind: 'song',
        },
      ];
      expect(
        pickOriginalItunesTrack(
          list,
          'Meaning of You (feat. Kim Chang Wan)',
          'IU',
        )?.trackId,
      ).toBe(11);
    });
  });

  describe('pickDomesticTrack', () => {
    it('띄어쓰기가 달라도 같은 가수로 보고, MR·Inst. 버전은 뺀다', () => {
      const list = [
        {
          custom_title: '넘쳐흘러 (Inst.)',
          custom_artist: '엠씨더맥스',
          durationSec: 246,
        },
        {
          custom_title: '넘쳐흘러',
          custom_artist: '엠씨더맥스',
          durationSec: 246,
        },
      ];
      expect(
        pickDomesticTrack(list, '넘쳐흘러', '엠씨 더 맥스')?.custom_title,
      ).toBe('넘쳐흘러');
    });

    it('MR 업로더의 같은 제목 곡은 고르지 않는다', () => {
      const list = [
        { custom_title: '너의 의미 (아이유) (MR)', custom_artist: '리얼엠알' },
      ];
      expect(
        pickDomesticTrack(list, '너의 의미 (feat. 김창완)', '아이유'),
      ).toBeNull();
    });
  });
});
