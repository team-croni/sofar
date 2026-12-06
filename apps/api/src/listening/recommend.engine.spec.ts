import {
  CandidatePlaylist,
  EngineInput,
  engagementOf,
  recommend,
  socialScoreOf,
  trackKeyOf,
  withJosa,
} from './recommend.engine';

const NOW = Date.parse('2026-11-20T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86400000).toISOString();
const t = (title: string, artist: string) => ({
  custom_title: title,
  custom_artist: artist,
});

const playlists: CandidatePlaylist[] = [
  {
    id: 'indie',
    kind: 'curated',
    title: '인디 감성',
    tracks: [
      t('Seed', 'A'),
      t('Neighbor1', 'B'),
      t('Neighbor2', 'C'),
      t('Neighbor3', 'B'),
      t('Neighbor4', 'B'),
    ],
  },
  {
    id: 'kpop',
    kind: 'curated',
    title: '댄스',
    tracks: [t('Hit1', 'X'), t('Hit2', 'Y'), t('Hit3', 'Z')],
  },
  {
    id: 'mine',
    kind: 'shared',
    title: '내가 만든 것',
    ownerId: 'user-1',
    createdAt: daysAgo(1),
    tracks: [t('Seed', 'A')],
  },
  {
    id: 'fresh',
    kind: 'shared',
    title: '새 공유',
    createdAt: daysAgo(0),
    tracks: [t('Fresh1', 'F')],
  },
];

const base = (over: Partial<EngineInput> = {}): EngineInput => ({
  now: NOW,
  seed: 'test',
  userId: 'user-1',
  history: [],
  signals: [],
  playlists,
  popular: [t('Hit1', 'X'), t('Hit2', 'Y'), t('Hit3', 'Z')],
  ...over,
});

describe('recommend.engine', () => {
  it('uses chart popularity when there is no history (cold start)', () => {
    const out = recommend(base());
    expect(out.coldStart).toBe(true);
    // 새 방문자는 A/B 갈래와 상관없이 따로 표시해 버전 비교에 섞이지 않게 한다
    expect(out.algo).toBe('cold-start');
    const firstTrack = out.items.find((i) => i.type === 'track');
    expect(firstTrack?.reason).toBe('지금 sofar에서 인기');
  });

  it('recommends tracks that share playlists with what the user loves', () => {
    const history = Array.from({ length: 4 }, (_, i) => ({
      track_key: trackKeyOf(t('Seed', 'A')),
      title: 'Seed',
      artist: 'A',
      listened_sec: 200,
      completion: 1,
      end_reason: 'ended',
      started_at: daysAgo(20 + i),
    }));
    const out = recommend(base({ history }));
    expect(out.coldStart).toBe(false);
    const tracks = out.items
      .filter((i) => i.type === 'track')
      .map((i) => i.itemId);
    expect(tracks[0]).toMatch(/^neighbor/);
    // 같은 아티스트(B)는 2곡까지만
    const bCount = out.items.filter(
      (i) => i.type === 'track' && i.track?.custom_artist === 'B',
    ).length;
    expect(bCount).toBeLessThanOrEqual(2);
    // 자기가 만든 플레이리스트는 추천하지 않고, 새 공유 플레이리스트는 섞는다
    const plIds = out.items
      .filter((i) => i.type === 'playlist')
      .map((i) => i.itemId);
    expect(plIds).not.toContain('mine');
    expect(plIds).toContain('fresh');
    expect(plIds[0]).toBe('indie');
  });

  it('does not recommend recently heard or skipped tracks', () => {
    const history = [
      {
        track_key: trackKeyOf(t('Seed', 'A')),
        title: 'Seed',
        artist: 'A',
        listened_sec: 200,
        completion: 1,
        started_at: daysAgo(1),
      },
      {
        track_key: trackKeyOf(t('Seed', 'A')),
        title: 'Seed',
        artist: 'A',
        listened_sec: 200,
        completion: 1,
        started_at: daysAgo(2),
      },
      {
        track_key: trackKeyOf(t('Hit1', 'X')),
        title: 'Hit1',
        artist: 'X',
        listened_sec: 5,
        is_skip: true,
        started_at: daysAgo(30),
      },
    ];
    const out = recommend(base({ history }));
    const ids = out.items
      .filter((i) => i.type === 'track')
      .map((i) => i.itemId);
    expect(ids).not.toContain(trackKeyOf(t('Seed', 'A')));
    expect(ids).not.toContain(trackKeyOf(t('Hit1', 'X')));
  });

  it('weights completed plays above skips', () => {
    expect(
      engagementOf({ track_key: 'a', started_at: '', is_skip: true }),
    ).toBeLessThan(0);
    expect(
      engagementOf({
        track_key: 'a',
        started_at: '',
        listened_sec: 200,
        completion: 1,
        end_reason: 'ended',
      }),
    ).toBeGreaterThan(1);
  });

  it('ignores tab closes and playback errors instead of penalizing', () => {
    expect(
      engagementOf({
        track_key: 'a',
        started_at: '',
        listened_sec: 11,
        is_skip: true,
        end_reason: 'closed',
      }),
    ).toBeGreaterThanOrEqual(0);
    expect(
      engagementOf({
        track_key: 'a',
        started_at: '',
        listened_sec: 1,
        is_skip: true,
        end_reason: 'error',
      }),
    ).toBe(0);
  });

  it('weights plays by how they started', () => {
    const row = {
      track_key: 'a',
      started_at: '',
      listened_sec: 200,
      completion: 1,
      end_reason: 'ended',
    };
    const search = engagementOf({ ...row, trigger: 'search' });
    const click = engagementOf({ ...row, trigger: 'click' });
    const auto = engagementOf({ ...row, trigger: 'auto' });
    const legacy = engagementOf(row);
    expect(search).toBeGreaterThan(click);
    expect(click).toBeGreaterThan(auto);
    expect(legacy).toBe(click);
    const skip = {
      track_key: 'a',
      started_at: '',
      listened_sec: 5,
      is_skip: true,
      end_reason: 'switched',
    };
    expect(engagementOf({ ...skip, trigger: 'auto' })).toBeGreaterThan(
      engagementOf({ ...skip, trigger: 'click' }),
    );
  });

  it('personalizes from a single meaningful play using similar tracks', () => {
    const seedKey = trackKeyOf(t('TiK ToK', 'Kesha'));
    const history = [
      {
        track_key: seedKey,
        title: 'TiK ToK',
        artist: 'Kesha',
        listened_sec: 57,
        completion: 0.29,
        end_reason: 'switched',
        started_at: daysAgo(0),
      },
    ];
    const out = recommend(
      base({
        history,
        similar: [
          {
            seedKey,
            tracks: [
              { ...t('Die Young', 'Ke$ha'), match: 1 },
              { ...t('Poker Face', 'Lady Gaga'), match: 0.6 },
            ],
          },
        ],
      }),
    );
    expect(out.coldStart).toBe(false);
    const first = out.items.find((i) => i.type === 'track');
    expect(first?.itemId).toBe(trackKeyOf(t('Die Young', 'Ke$ha')));
    expect(first?.reason).toBe("'TiK ToK'과 비슷한 곡");
  });

  it('picks Korean particles by final consonant', () => {
    expect(withJosa("'좋은 날'", '이', '가')).toBe("'좋은 날'이");
    expect(withJosa("'밤편지'", '이', '가')).toBe("'밤편지'가");
    expect(withJosa("'Butter'", '과', '와')).toBe("'Butter'와");
    expect(withJosa("'Spring'", '과', '와')).toBe("'Spring'과");
  });
});

describe('recommend.engine signals', () => {
  const history = Array.from({ length: 4 }, (_, i) => ({
    track_key: trackKeyOf(t('Seed', 'A')),
    title: 'Seed',
    artist: 'A',
    listened_sec: 200,
    completion: 1,
    end_reason: 'ended',
    started_at: daysAgo(20 + i),
  }));

  it('hides tracks and playlists marked as not interested', () => {
    const out = recommend(
      base({
        history,
        notInterested: {
          tracks: [trackKeyOf(t('Neighbor2', 'C'))],
          playlists: ['indie'],
          artists: ['C'],
        },
      }),
    );
    const ids = out.items.map((i) => i.itemId);
    expect(ids).not.toContain(trackKeyOf(t('Neighbor2', 'C')));
    expect(ids).not.toContain('indie');
  });

  it('ranks liked shared playlists higher', () => {
    const extra: CandidatePlaylist[] = [
      ...playlists,
      {
        id: 'quiet',
        kind: 'shared',
        title: '조용',
        createdAt: daysAgo(3),
        tracks: [t('Q1', 'Q')],
      },
      {
        id: 'loved',
        kind: 'shared',
        title: '인기',
        createdAt: daysAgo(30),
        tracks: [t('L1', 'L')],
      },
    ];
    const stats = {
      loved: {
        likes: 20,
        likes_14d: 6,
        viewers_30d: 80,
        listeners_30d: 30,
        share_visitors_30d: 5,
      },
    };
    const out = recommend(base({ playlists: extra, playlistStats: stats }));
    const order = out.items
      .filter((i) => i.type === 'playlist')
      .map((i) => i.itemId);
    expect(order.indexOf('loved')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('loved')).toBeLessThan(order.indexOf('quiet'));
    expect(socialScoreOf(stats.loved)).toBeGreaterThan(
      socialScoreOf(undefined),
    );
  });
});

describe('recommend.engine shelves', () => {
  const iu = ['좋은 날', '밤편지', '라일락', 'Blueming', '에잇', 'celebrity'];
  const seedKey = trackKeyOf(t('좋은 날', 'IU'));
  const shelfInput = (over: Partial<EngineInput> = {}) =>
    base({
      playlists: [
        {
          id: 'iu-best',
          kind: 'curated',
          title: 'IU 베스트',
          tracks: iu.map((title) => t(title, 'IU')),
        },
        ...playlists,
      ],
      popular: ['P1', 'P2', 'P3', 'P4', 'P5'].map((title, i) =>
        t(title, `Pop${i}`),
      ),
      ...over,
    });
  const history = [
    {
      track_key: seedKey,
      title: '좋은 날',
      artist: 'IU',
      listened_sec: 230,
      completion: 1,
      end_reason: 'ended',
      trigger: 'search',
      started_at: daysAgo(0),
    },
  ];
  const similar = [
    {
      seedKey,
      tracks: ['S1', 'S2', 'S3', 'S4', 'S5'].map((title, i) => ({
        ...t(title, `Sim${i}`),
        match: 1 - i * 0.1,
      })),
    },
  ];

  it('orders artist, similar, then the rest for listeners with history', () => {
    const out = recommend(shelfInput({ history, similar }));
    const titles = out.shelves.map((s) => s.title);
    expect(titles[0]).toBe('자주 듣는 IU의 곡');
    expect(titles[1]).toBe("'좋은 날'과 비슷한 곡");
    expect(titles).toContain('지금 sofar에서 인기');

    // 모든 목록 항목은 items에 있고, 곡은 목록끼리 겹치지 않는다
    const ids = new Set([...out.items, ...out.shelfItems].map((i) => i.id));
    const seen = new Set<string>();
    for (const shelf of out.shelves) {
      expect(shelf.itemIds.length).toBeGreaterThan(0);
      for (const id of shelf.itemIds) {
        expect(ids.has(id)).toBe(true);
        if (shelf.type === 'track') {
          expect(seen.has(id)).toBe(false);
          seen.add(id);
        }
      }
    }
    // 이미 들은 곡은 아티스트 목록 뒤쪽으로
    const artistShelf = out.shelves[0].itemIds;
    expect(artistShelf[artistShelf.length - 1]).toBe(`track:${seedKey}`);
  });

  it('starts with popular tracks when there is no history', () => {
    const out = recommend(shelfInput());
    expect(out.shelves[0]).toMatchObject({ id: 'popular', type: 'track' });
    expect(out.shelves.some((s) => s.id.startsWith('artist:'))).toBe(false);
  });

  it('puts listener-shared and curation_feed playlists first in the listeners shelf, then fills with sofar playlists', () => {
    const feedPl: CandidatePlaylist = {
      id: 'cf:genre:indie',
      kind: 'curated',
      source: 'curation_feed',
      title: '인디 피드',
      tracks: [t('밤편지', 'IU'), t('좋은 날', 'IU')],
    };
    const input = shelfInput({ history, similar });
    const out = recommend({
      ...input,
      playlists: [feedPl, ...input.playlists],
    });
    const listeners = out.shelves.find((s) => s.id === 'listeners');
    expect(listeners).toMatchObject({ type: 'playlist' });
    // shared + curation_feed가 먼저, 내 플레이리스트는 빠진다
    expect(listeners?.itemIds.slice(0, 2)).toEqual([
      'curated:cf:genre:indie',
      'shared:fresh',
    ]);
    expect(listeners?.itemIds).not.toContain('shared:mine');
    // 12개보다 적으므로 sofar 플레이리스트가 뒤에 채워진다
    const rest = listeners?.itemIds.slice(2) || [];
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((id) => id.startsWith('curated:'))).toBe(true);
    expect(out.shelves.filter((s) => s.type === 'playlist')).toHaveLength(1);
  });

  it('treats admin playlists marked for the recommend tab like shared ones', () => {
    const pick: CandidatePlaylist = {
      id: 'sofar-pick',
      kind: 'curated',
      source: 'admin',
      recommendTab: true,
      title: '추천 전용',
      tracks: [t('라일락', 'IU'), t('에잇', 'IU')],
    };
    const input = shelfInput({ history, similar });
    const out = recommend({ ...input, playlists: [pick, ...input.playlists] });
    const listeners = out.shelves.find((s) => s.id === 'listeners');
    const ids = listeners?.itemIds || [];
    // 추천 탭용으로 표시한 sofar 플레이리스트는 채우기(맨 뒤)가 아니라 앞쪽 후보에 들어간다
    expect(ids.indexOf('curated:sofar-pick')).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf('curated:sofar-pick')).toBeLessThan(
      ids.indexOf('curated:iu-best'),
    );
  });

  it('puts an in-season playlist right after the top artist', () => {
    const xmas: CandidatePlaylist = {
      id: 'xmas',
      kind: 'curated',
      title: '크리스마스 분위기',
      season: { start: '12-01', end: '12-26' },
      tracks: [
        t('Last Christmas', 'Wham!'),
        t('All I Want', 'Mariah'),
        t('Snowman', 'Sia'),
        t('Santa Tell Me', 'Ariana'),
        t('겨울 캐럴', 'IU'),
      ],
    };
    const input = shelfInput({ history, similar });
    const out = recommend({ ...input, playlists: [xmas, ...input.playlists] });
    expect(out.shelves[1]).toMatchObject({
      id: 'season:xmas',
      title: '크리스마스 분위기',
      type: 'track',
    });
    const season = out.shelves[1].itemIds;
    // 자주 듣는 IU가 부른 곡은 아티스트 목록에 먼저 들어가 계절 목록에서는 빠진다
    expect(season).not.toContain(`track:${trackKeyOf(t('겨울 캐럴', 'IU'))}`);
    expect(season).toHaveLength(4);
  });

  it('builds an automatic occasion shelf from catalog titles and tag tracks', () => {
    const input = shelfInput({ history, similar });
    const out = recommend({
      ...input,
      playlists: [
        {
          id: 'winter-kr',
          kind: 'curated',
          title: '국내 겨울',
          tracks: [t('크리스마스니까', '성시경'), t('징글벨', '키즈')],
        },
        ...input.playlists,
      ],
      occasions: [
        {
          id: 'christmas',
          title: '크리스마스 곡',
          keywords: ['christmas', '크리스마스'],
          tracks: [
            t('Last Christmas', 'Wham!'),
            t('All I Want for Christmas Is You', 'Mariah Carey'),
            t('Santa Tell Me', 'Ariana Grande'),
          ],
        },
      ],
    });
    const shelf = out.shelves.find((s) => s.id === 'season:christmas');
    expect(shelf).toMatchObject({ title: '크리스마스 곡', type: 'track' });
    expect(out.shelves.indexOf(shelf!)).toBe(1);
    // sofar에 있는 국내 곡(제목 일치)이 태그 인기곡보다 먼저
    expect(shelf!.itemIds[0]).toBe(
      `track:${trackKeyOf(t('크리스마스니까', '성시경'))}`,
    );
    expect(shelf!.itemIds).toHaveLength(4);
  });

  it('fills the similar shelf from shared playlists when there is no external data', () => {
    const out = recommend(
      shelfInput({
        history,
        playlists: [
          {
            id: 'mix-with-seed',
            kind: 'shared',
            title: '감성 모음',
            tracks: [
              t('좋은 날', 'IU'),
              t('A1', 'Band1'),
              t('A2', 'Band2'),
              t('A3', 'Band3'),
              t('A4', 'Band4'),
            ],
          },
          ...playlists,
        ],
      }),
    );
    const shelf = out.shelves.find((s) => s.id === `similar:${seedKey}`);
    expect(shelf?.title).toBe("'좋은 날'과 비슷한 곡");
    expect(shelf?.itemIds).toContain(`track:${trackKeyOf(t('A1', 'Band1'))}`);
  });

  it('shows at most five song shelves', () => {
    const out = recommend(shelfInput({ history, similar }));
    expect(
      out.shelves.filter((s) => s.type === 'track').length,
    ).toBeLessThanOrEqual(5);
  });

  it('skips shelves that would be too short', () => {
    const out = recommend(
      shelfInput({
        history,
        similar: [{ seedKey, tracks: similar[0].tracks.slice(0, 2) }],
      }),
    );
    expect(out.shelves.some((s) => s.id.startsWith('similar:'))).toBe(false);
  });
});

describe('recommend.engine follows', () => {
  const liked = {
    likes: 20,
    likes_14d: 6,
    viewers_30d: 80,
    listeners_30d: 30,
    share_visitors_30d: 5,
  };
  const shared = (
    id: string,
    ownerId: string,
    over: Partial<CandidatePlaylist> = {},
  ): CandidatePlaylist => ({
    id,
    kind: 'shared',
    title: id,
    author: `작성자-${ownerId}`,
    ownerId,
    createdAt: daysAgo(40),
    tracks: [t(`${id}-1`, id)],
    ...over,
  });
  const input = (over: Partial<EngineInput> = {}) =>
    base({
      playlists: [
        ...playlists,
        shared('popularPl', 'other', {}),
        shared('followedPl', 'creator'),
        shared('followedPl2', 'creator'),
        shared('followedPl3', 'creator'),
        shared('anonPl', 'creator', {
          anonymous: true,
          author: '익명의 리스너',
        }),
      ],
      playlistStats: { popularPl: liked },
      ...over,
    });
  const listenerOrder = (out: ReturnType<typeof recommend>) =>
    out.shelves.find((s) => s.id === 'listeners')?.itemIds || [];
  const reasonOf = (out: ReturnType<typeof recommend>, id: string) =>
    [...out.items, ...out.shelfItems].find((i) => i.id === id)?.reason;

  it('puts playlists from followed channels ahead of popular ones', () => {
    const without = listenerOrder(recommend(input()));
    expect(without.indexOf('shared:popularPl')).toBeLessThan(
      without.indexOf('shared:followedPl'),
    );

    const out = recommend(input({ followedOwners: ['creator'] }));
    const order = listenerOrder(out);
    const followedIds = ['followedPl', 'followedPl2', 'followedPl3'].map(
      (id) => `shared:${id}`,
    );
    const firstFollowed = order.find((id) => followedIds.includes(id));
    expect(firstFollowed).toBeDefined();
    expect(order.indexOf(firstFollowed as string)).toBeLessThan(
      order.indexOf('shared:popularPl'),
    );
    expect(reasonOf(out, firstFollowed as string)).toBe(
      '팔로우하는 작성자-creator님의 플레이리스트',
    );
  });

  it('gives smaller boosts to later playlists of the same channel', () => {
    const out = recommend(input({ followedOwners: ['creator'] }));
    const scores = ['followedPl', 'followedPl2', 'followedPl3']
      .map((id) => out.items.find((i) => i.itemId === id)?.score)
      .filter((v): v is number => typeof v === 'number')
      .sort((a, b) => b - a);
    expect(scores.length).toBeGreaterThanOrEqual(2);
    // 첫 번째와 마지막 사이 가산점 차이 (FOLLOW_BOOST × (1 - 1/n)) 만큼 벌어진다
    expect(scores[0] - scores[scores.length - 1]).toBeGreaterThan(0.1);
  });

  it('does not link anonymous playlists to the followed channel', () => {
    const out = recommend(input({ followedOwners: ['creator'] }));
    const reason = reasonOf(out, 'shared:anonPl');
    if (reason) expect(reason).not.toContain('팔로우');
  });

  it('shows new playlists from followed channels first among fresh picks', () => {
    const out = recommend(
      input({
        followedOwners: ['newbie'],
        playlists: [
          ...playlists,
          ...Array.from({ length: 14 }, (_, i) =>
            shared(`filler${i}`, `o${i}`, { createdAt: daysAgo(1) }),
          ),
          shared('newFromFollowed', 'newbie', { createdAt: daysAgo(2) }),
        ],
      }),
    );
    const order = listenerOrder(out);
    expect(order.indexOf('shared:newFromFollowed')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('shared:newFromFollowed')).toBeLessThan(8);
    expect(reasonOf(out, 'shared:newFromFollowed')).toMatch(
      /팔로우하는 작성자-newbie님의/,
    );
  });
});
