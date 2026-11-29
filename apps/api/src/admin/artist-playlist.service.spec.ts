import {
  ArtistPlaylistService,
  interleave,
  mergeByTrackId,
  parseArtistRequest,
  parseMatchRequest,
  pickArtist,
  pickArtistSongs,
} from './artist-playlist.service';

const song = (artistId: number, trackName: string, extra = {}) => ({
  wrapperType: 'track',
  kind: 'song',
  artistId,
  artistName: `A${artistId}`,
  trackName,
  trackTimeMillis: 200_000,
  ...extra,
});

describe('pickArtist', () => {
  const cands = [
    { artistId: 1, artistName: '아이유 (IU)' },
    { artistId: 2, artistName: 'IU' },
    { artistId: 3, artistName: '아이유와 친구들' },
  ];

  it('이름이 정확히 같은 가수를 먼저 고른다 (대소문자·공백 무시)', () => {
    expect(pickArtist(' iu ', cands)?.artistId).toBe(2);
  });

  it('"아이유 (IU)"처럼 두 표기를 쓰는 이름도 맞춘다', () => {
    expect(pickArtist('아이유', cands)?.artistId).toBe(1);
  });

  it('맞는 이름이 없으면 카탈로그 첫 결과, 결과가 없으면 null', () => {
    expect(pickArtist('없는가수', cands)?.artistId).toBe(1);
    expect(pickArtist('x', [])).toBeNull();
  });
});

describe('pickArtistSongs', () => {
  it('그 가수의 원곡만, 같은 곡은 한 번만, 순서를 지켜 limit개까지', () => {
    const songs = [
      { wrapperType: 'artist', artistId: 7 },
      song(7, '밤편지'),
      song(7, '밤편지 (Inst.)'),
      song(7, 'Love wins all (Remix)'),
      song(8, '다른 가수 곡'),
      song(7, '밤편지'), // 다른 앨범에 다시 실린 같은 곡
      song(7, 'Blueming (Live)'),
      song(7, '좋은 날'),
      song(7, '팔레트 (feat. G-DRAGON)'),
      song(7, '너랑 나'),
    ];
    expect(pickArtistSongs(7, songs, 3).map((s) => s.trackName)).toEqual([
      '밤편지',
      '좋은 날',
      '팔레트 (feat. G-DRAGON)',
    ]);
  });
});

describe('mergeByTrackId', () => {
  it('순서는 popular, 표기는 local(같은 trackId), local에만 있는 곡은 뒤에', () => {
    const popular = [
      song(1, 'Good Day', { trackId: 10 }),
      song(1, 'Lilac', { trackId: 11 }),
    ];
    const local = [
      song(1, '꽃', { trackId: 12 }),
      song(1, '좋은 날', { trackId: 10 }),
    ];
    expect(mergeByTrackId(popular, local).map((s) => s.trackName)).toEqual([
      '좋은 날',
      'Lilac',
      '꽃',
    ]);
  });
});

describe('짧은 곡', () => {
  it('90초보다 짧은 곡과 skit·intro는 뺀다', () => {
    const songs = [
      song(1, '짧은 곡', { trackTimeMillis: 30_000 }),
      song(1, 'Album Skit'),
      song(1, '본곡'),
    ];
    expect(pickArtistSongs(1, songs, 5).map((s) => s.trackName)).toEqual([
      '본곡',
    ]);
  });
});

describe('interleave', () => {
  it('가수마다 한 곡씩 번갈아 섞고, 짧은 쪽이 끝나면 남은 곡을 잇는다', () => {
    expect(interleave<number | string>([[1, 2, 3], ['a'], [10, 20]])).toEqual([
      1,
      'a',
      10,
      2,
      20,
      3,
    ]);
  });
});

describe('parseArtistRequest', () => {
  it('빈 값·중복 이름을 빼고 기본 10곡', () => {
    expect(
      parseArtistRequest({ artists: ['아이유', ' ', '아이유 ', '잔나비'] }),
    ).toEqual({
      artists: ['아이유', '잔나비'],
      perArtist: 10,
    });
  });

  it('가수가 없거나 너무 많거나, 곡 수가 범위 밖이면 오류', () => {
    expect(parseArtistRequest({ artists: [] })).toHaveProperty('error');
    expect(
      parseArtistRequest({
        artists: Array.from({ length: 11 }, (_, i) => `a${i}`),
      }),
    ).toHaveProperty('error');
    expect(parseArtistRequest({ artists: ['a'], perArtist: 0 })).toHaveProperty(
      'error',
    );
    expect(
      parseArtistRequest({ artists: ['a'], perArtist: 31 }),
    ).toHaveProperty('error');
  });
});

describe('ArtistPlaylistService.buildTracks', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  it('여러 가수를 번갈아 섞고, 검색 없이 저장된 매칭만 붙여 바로 돌려준다', async () => {
    const catalog: Record<string, unknown[]> = {
      'term=A': [{ artistId: 1, artistName: 'A' }],
      'term=B': [{ artistId: 2, artistName: 'B' }],
      'term=C': [],
      'id=1': [song(1, 'a1', { trackId: 1 }), song(1, 'a2', { trackId: 2 })],
      'id=2': [song(2, 'b1', { trackId: 3 })],
    };
    global.fetch = jest.fn(async (url: string) => {
      const key = Object.keys(catalog).find((k) => url.includes(`${k}&`));
      return new Response(JSON.stringify({ results: key ? catalog[key] : [] }));
    }) as any;
    const chart = {
      getSongMapping: jest.fn(async (q: string) =>
        q === 'A1 a1'
          ? { query: q, youtube_video_id: 'saved', durationSec: 200 }
          : null,
      ),
      matchOriginalTrack: jest.fn(),
    };
    const service = new ArtistPlaylistService(chart as any);

    const { artists, tracks } = await service.buildTracks(['A', 'B', 'C'], 5);

    expect(artists).toEqual([
      { query: 'A', name: 'A', artistId: 1, trackCount: 2 },
      { query: 'B', name: 'B', artistId: 2, trackCount: 1 },
      { query: 'C', name: null, artistId: null, trackCount: 0 },
    ]);
    expect(
      tracks.map((t) => [t.custom_title, t.status, t.youtube_video_id]),
    ).toEqual([
      ['a1', 'matched', 'saved'],
      ['b1', 'pending', ''],
      ['a2', 'pending', ''],
    ]);
    // 목록 단계에서는 YouTube 검색을 하지 않는다
    expect(chart.matchOriginalTrack).not.toHaveBeenCalled();
  });
});

describe('ArtistPlaylistService.matchTracks', () => {
  it('곡마다 찾음 · 없음 · 검색 막힘을 구분한다', async () => {
    class SearchUnavailableError extends Error {}
    const chart = {
      matchOriginalTrack: jest.fn(
        async ({ searchQuery }: { searchQuery: string }) => {
          if (searchQuery === 'blocked')
            throw new SearchUnavailableError('paused');
          return searchQuery === 'none'
            ? null
            : { youtube_video_id: `v-${searchQuery}`, durationSec: 210 };
        },
      ),
    };
    const service = new ArtistPlaylistService(chart as any);

    const out = await service.matchTracks([
      { searchQuery: 'ok', durationSec: 200 },
      { searchQuery: 'none' },
      { searchQuery: 'blocked' },
      { searchQuery: 'after' },
    ]);

    expect(
      out.map((o) => [o.searchQuery, o.status, o.youtube_video_id]),
    ).toEqual([
      ['ok', 'matched', 'v-ok'],
      ['none', 'not_found', ''],
      ['blocked', 'search_unavailable', ''],
      // 막힌 뒤의 곡은 시도하지 않고 같은 상태로 돌려준다
      ['after', 'search_unavailable', ''],
    ]);
    expect(chart.matchOriginalTrack).toHaveBeenCalledTimes(3);
  });
});

describe('ArtistPlaylistService.matchTracks 시간 제한', () => {
  it('응답이 없는 곡은 시간 제한 뒤 timeout, 남은 곡은 시도하지 않는다', async () => {
    const chart = { matchOriginalTrack: jest.fn(() => new Promise(() => {})) };
    const service = new ArtistPlaylistService(chart as any);
    service.matchTimeoutMs = 30;

    const started = Date.now();
    const out = await service.matchTracks([
      { searchQuery: 'slow' },
      { searchQuery: 'next' },
    ]);

    expect(Date.now() - started).toBeLessThan(1000);
    expect(out.map((o) => o.status)).toEqual(['timeout', 'timeout']);
    expect(chart.matchOriginalTrack).toHaveBeenCalledTimes(1);
  });
});

describe('parseMatchRequest', () => {
  it('1–5곡만, 검색어가 없는 곡은 뺀다', () => {
    expect(parseMatchRequest({ tracks: [] })).toHaveProperty('error');
    expect(
      parseMatchRequest({
        tracks: Array.from({ length: 6 }, () => ({ searchQuery: 'a' })),
      }),
    ).toHaveProperty('error');
    expect(
      parseMatchRequest({
        tracks: [
          { searchQuery: ' a ', durationSec: 201.4 },
          { searchQuery: '' },
        ],
      }),
    ).toEqual({ items: [{ searchQuery: 'a', durationSec: 201 }] });
  });
});
