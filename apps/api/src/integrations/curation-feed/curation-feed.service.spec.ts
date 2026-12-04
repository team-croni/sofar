import { SearchUnavailableError } from '../../chart/chart.service';
import {
  CurationFeedService,
  feedPlaylistId,
  MAX_NEW_PLAYLISTS_PER_RUN,
} from './curation-feed.service';
import { FeedPlaylistRow } from './curation-feed.repository';
import {
  DEFAULT_FEED_SETTINGS,
  FeedPayload,
  FeedSettings,
  parseFeedCatalog,
  parseFeedPayload,
  parseFeedSettings,
} from './curation-feed.types';

function makeRepo(opts: {
  settings?: FeedSettings | null;
  existing?: FeedPlaylistRow | null;
}) {
  return {
    getSettings: jest.fn().mockResolvedValue(opts.settings ?? null),
    saveSettings: jest.fn(),
    findByExternalId: jest.fn().mockResolvedValue(opts.existing ?? null),
    insertPlaylist: jest.fn(async (row: { id: string }) => row.id),
    updatePlaylist: jest.fn().mockResolvedValue(undefined),
    getCatalog: jest.fn().mockResolvedValue(null),
    saveCatalog: jest.fn().mockResolvedValue(undefined),
    updateFeedPlaylists: jest.fn(async (ids: string[]) => ids),
    deleteFeedPlaylists: jest.fn(async () => []),
    createRequests: jest.fn(async (keys: string[], options = {}) =>
      keys.map((key, i) => ({
        id: `r${i}`,
        key,
        options,
        status: 'pending' as const,
        playlistId: null,
        reason: null,
        createdAt: '',
        claimedAt: null,
        finishedAt: null,
      })),
    ),
    listRequests: jest.fn(async () => []),
    claimRequests: jest.fn(async () => []),
    updateRequest: jest.fn(async () => undefined),
  };
}

/** 검색어에 'nomatch'가 들어간 곡은 매칭 실패로 처리한다 */
function makeMatcher() {
  return {
    matchOriginalTrack: jest.fn(
      async ({ searchQuery }: { searchQuery: string }) =>
        searchQuery.includes('nomatch')
          ? null
          : { youtube_video_id: `vid-${searchQuery}`, durationSec: 200 },
    ),
  };
}

function payload(
  trackCount: number,
  unmatched = 0,
  revision = 'rev-2',
): FeedPayload {
  const tracks = Array.from({ length: trackCount }, (_, i) => ({
    position: i + 1,
    artist: `Artist ${i}`,
    title: `Song ${i}`,
    catalog: { artist: `Artist ${i}`, title: `Song ${i}` },
    durationSec: 200,
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/a/100x100bb.jpg',
    searchQuery: i < unmatched ? `nomatch ${i}` : `q ${i}`,
  }));
  const parsed = parseFeedPayload({
    version: 1,
    generatedAt: '2026-11-26T07:00:00.000Z',
    playlists: [
      {
        externalId: 'cf:genre:hiphop',
        revision,
        category: 'genre',
        categoryKey: 'genre:hiphop',
        title: '힙합 / 랩 에센셜',
        subtitle: `${trackCount}곡`,
        tags: ['genre:hiphop'],
        autoPublish: false,
        tracks,
      },
    ],
  });
  if ('error' in parsed) throw new Error(parsed.error);
  return parsed.value;
}

const existingRow = (over: Partial<FeedPlaylistRow> = {}): FeedPlaylistRow => ({
  id: 'feed-genre-hiphop-1234',
  title: '힙합 / 랩 에센셜',
  cover: 'https://is1-ssl.mzstatic.com/image/a/600x600bb.jpg',
  is_active: true,
  external_revision: 'rev-1',
  external_meta: {
    title: '힙합 / 랩 에센셜',
    cover: 'https://is1-ssl.mzstatic.com/image/a/600x600bb.jpg',
  },
  ...over,
});

const settings = (over: Partial<FeedSettings> = {}): FeedSettings => ({
  ...DEFAULT_FEED_SETTINGS,
  minTracks: 10,
  categories: [{ key: 'genre:hiphop' }],
  ...over,
});

describe('CurationFeedService.receive', () => {
  it('revision이 저장된 값과 같으면 매칭·저장 없이 unchanged', async () => {
    const repo = makeRepo({
      settings: settings(),
      existing: existingRow({ external_revision: 'rev-2' }),
    });
    const matcher = makeMatcher();
    const service = new CurationFeedService(repo, matcher as any);

    const result = await service.receive(payload(12, 0, 'rev-2'));

    expect(result).toEqual({
      accepted: [
        {
          externalId: 'cf:genre:hiphop',
          id: 'feed-genre-hiphop-1234',
          status: 'unchanged',
        },
      ],
      rejected: [],
    });
    expect(matcher.matchOriginalTrack).not.toHaveBeenCalled();
    expect(repo.updatePlaylist).not.toHaveBeenCalled();
    expect(repo.insertPlaylist).not.toHaveBeenCalled();
  });

  it('매칭 후 남은 곡이 minTracks보다 적으면 rejected', async () => {
    const repo = makeRepo({ settings: settings({ minTracks: 10 }) });
    const service = new CurationFeedService(repo, makeMatcher() as any);

    const result = await service.receive(payload(12, 3));

    expect(result.accepted).toEqual([]);
    expect(result.rejected).toEqual([
      {
        externalId: 'cf:genre:hiphop',
        reason: 'tracks: 3 of 12 could not be matched (minimum 10)',
      },
    ]);
    expect(repo.insertPlaylist).not.toHaveBeenCalled();
  });

  it('매칭 안 된 곡은 빼고 만든다. autoPublish=false면 비활성 초안', async () => {
    const repo = makeRepo({ settings: settings({ autoPublish: true }) });
    const service = new CurationFeedService(repo, makeMatcher() as any);

    const result = await service.receive(payload(12, 2));

    expect(result.accepted).toEqual([
      {
        externalId: 'cf:genre:hiphop',
        id: feedPlaylistId('cf:genre:hiphop'),
        status: 'created',
      },
    ]);
    const row = repo.insertPlaylist.mock.calls[0][0] as any;
    expect(row.tracks).toHaveLength(10);
    expect(row.tracks[0]).toMatchObject({
      custom_title: 'Song 2',
      custom_artist: 'Artist 2',
      youtube_video_id: 'vid-q 2',
      searchQuery: 'q 2',
    });
    // 수집기가 준 100x100 앨범아트는 600x600으로 올려 저장한다
    expect(row.tracks[0].artwork).toContain('600x600bb');
    // 요청의 autoPublish=false가 우선 → 관리자 승인 대기
    expect(row.is_active).toBe(false);
    expect(row.source).toBe('curation_feed');
    expect(row.external_id).toBe('cf:genre:hiphop');
    expect(row.cover).toContain('600x600bb');
    // 부제 '12곡'은 매칭된 곡 수(10곡)로 맞춘다
    expect(row.subtitle).toBe('10곡');
    // 빠진 곡은 관리자 화면용으로 남긴다
    expect(row.external_meta.skipped).toEqual([
      {
        position: 1,
        artist: 'Artist 0',
        title: 'Song 0',
        searchQuery: 'nomatch 0',
        reason: 'not_matched',
      },
      {
        position: 2,
        artist: 'Artist 1',
        title: 'Song 1',
        searchQuery: 'nomatch 1',
        reason: 'not_matched',
      },
    ]);
  });

  it('수신 측 autoPublish=true이고 요청도 막지 않으면 바로 게시한다', async () => {
    const repo = makeRepo({ settings: settings({ autoPublish: true }) });
    const service = new CurationFeedService(repo, makeMatcher() as any);
    const p = payload(10);
    p.playlists[0].autoPublish = true;

    await service.receive(p);

    expect((repo.insertPlaylist.mock.calls[0][0] as any).is_active).toBe(true);
  });

  it('갱신 때 게시 상태와 관리자가 바꾼 제목은 유지하고 곡만 바꾼다', async () => {
    const repo = makeRepo({
      settings: settings(),
      existing: existingRow({ title: '관리자가 고친 제목' }),
    });
    const service = new CurationFeedService(repo, makeMatcher() as any);

    const result = await service.receive(payload(12));

    expect(result.accepted[0].status).toBe('updated');
    const [id, patch] = repo.updatePlaylist.mock.calls[0] as [string, any];
    expect(id).toBe('feed-genre-hiphop-1234');
    expect(patch).not.toHaveProperty('is_active');
    expect(patch).not.toHaveProperty('title');
    expect(patch.cover).toContain('600x600bb'); // 표지는 손대지 않았으므로 피드 값
    expect(patch.tracks).toHaveLength(12);
    expect(patch.external_revision).toBe('rev-2');
  });

  it('설정에서 꺼져 있으면 모두 rejected', async () => {
    const repo = makeRepo({ settings: settings({ enabled: false }) });
    const matcher = makeMatcher();
    const service = new CurationFeedService(repo, matcher as any);

    const result = await service.receive(payload(12));

    expect(result.rejected[0].reason).toBe('curation feed is disabled');
    expect(matcher.matchOriginalTrack).not.toHaveBeenCalled();
  });
});

describe('CurationFeedService.receiveIdempotent', () => {
  it('같은 키로 24시간 안에 다시 오면 처음 결과를 돌려준다', async () => {
    const repo = makeRepo({ settings: settings() });
    const service = new CurationFeedService(repo, makeMatcher() as any);
    const key = 'a'.repeat(64);
    const t0 = 1_000_000;

    const first = await service.receiveIdempotent(key, payload(12), t0);
    const second = await service.receiveIdempotent(
      key,
      payload(12),
      t0 + 60_000,
    );
    expect(second).toBe(first);
    expect(repo.findByExternalId).toHaveBeenCalledTimes(1);

    await service.receiveIdempotent(key, payload(12), t0 + 25 * 3600 * 1000);
    expect(repo.findByExternalId).toHaveBeenCalledTimes(2);
  });
});

describe('parseFeedPayload', () => {
  it('형식이 틀리면 error', () => {
    expect(parseFeedPayload({ version: 2, playlists: [] })).toHaveProperty(
      'error',
    );
    expect(
      parseFeedPayload({ version: 1, playlists: [{ externalId: 'x' }] }),
    ).toHaveProperty('error');
  });

  it('https가 아닌 이미지 주소는 버린다', () => {
    const parsed = parseFeedPayload({
      version: 1,
      playlists: [
        {
          externalId: 'cf:x',
          revision: 'r',
          category: 'theme',
          title: 't',
          tracks: [
            { artist: 'a', title: 'b', artworkUrl: 'javascript:alert(1)' },
          ],
        },
      ],
    });
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.value.playlists[0].tracks[0].artworkUrl).toBeNull();
    expect(parsed.value.playlists[0].tracks[0].searchQuery).toBe('a b');
  });
});

describe('curation feed catalog', () => {
  it('형식이 맞는 줄만 남기고, 조합 키는 표준 순서로 바꾼다', () => {
    const now = new Date('2026-11-27T00:00:00.000Z');
    const parsed = parseFeedCatalog(
      {
        version: 1,
        generatedAt: '2026-11-26T22:00:00.000Z',
        basis: {
          trackCount: 20,
          requireVerified: true,
          'bad key': 1,
          nested: {},
        },
        entries: [
          {
            key: 'situation:work',
            title: '업무용',
            support: 5,
            sendableTracks: 20,
            ready: true,
            reason: 'x',
          },
          {
            key: 'genre:electronic',
            label: '일렉트로닉',
            title: '일렉트로닉 믹스',
            support: 0,
            sendableTracks: 0,
            ready: false,
            reason: '부족',
            taggedTracks: 726,
          },
          {
            key: 'era:2000s+genre:hiphop',
            label: '힙합 · 2000년대',
            title: '힙합 · 2000년대 믹스',
            support: 9,
            sendableTracks: 20,
            ready: true,
          },
          { key: 'global:all', ready: true },
          { key: 'genre:hiphop+genre:rnb', ready: true },
          { key: 'situation:work', ready: false },
          'nope',
        ],
      },
      now,
    );
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.value.receivedAt).toBe(now.toISOString());
    expect(parsed.value.basis).toEqual({
      trackCount: 20,
      requireVerified: true,
    });
    expect(parsed.value.entries).toEqual([
      {
        key: 'situation:work',
        label: 'situation:work',
        title: '업무용',
        category: 'theme',
        support: 5,
        sendableTracks: 20,
        ready: true,
        reason: null,
        taggedTracks: 0,
      },
      {
        key: 'genre:electronic',
        label: '일렉트로닉',
        title: '일렉트로닉 믹스',
        category: 'genre',
        support: 0,
        sendableTracks: 0,
        ready: false,
        reason: '부족',
        taggedTracks: 726,
      },
      {
        key: 'genre:hiphop+era:2000s',
        label: '힙합 · 2000년대',
        title: '힙합 · 2000년대 믹스',
        category: 'theme',
        support: 9,
        sendableTracks: 20,
        ready: true,
        reason: null,
      },
    ]);
  });

  it('설정의 조합 키를 표준 순서로 저장하고, 같은 조합의 중복은 막는다', () => {
    const base = { ...DEFAULT_FEED_SETTINGS };
    const ok = parseFeedSettings({
      ...base,
      categories: [{ key: 'era:2000s+genre:hiphop' }, { key: 'mood:chill' }],
    });
    if ('error' in ok) throw new Error(ok.error);
    expect(ok.value.categories.map((c) => c.key)).toEqual([
      'genre:hiphop+era:2000s',
      'mood:chill',
    ]);
    expect(
      'error' in
        parseFeedSettings({
          ...base,
          categories: [
            { key: 'genre:hiphop+era:2000s' },
            { key: 'era:2000s+genre:hiphop' },
          ],
        }),
    ).toBe(true);
    expect(
      'error' in
        parseFeedSettings({
          ...base,
          categories: [{ key: 'genre:hiphop+genre:rnb' }],
        }),
    ).toBe(true);
  });

  it('rejects a body that is not a catalog', () => {
    expect('error' in parseFeedCatalog({ version: 2, entries: [] })).toBe(true);
    expect('error' in parseFeedCatalog({ version: 1 })).toBe(true);
  });
});

describe('외부 피드 카테고리 선택·생성 상한·일괄 처리', () => {
  it('요청으로 만든 플레이리스트는 결과를 요청에 남긴다: 만들면 done, 미루면 다시 대기, 곡 부족은 failed', async () => {
    const REQ = '11111111-2222-3333-4444-555555555555';
    const withRequest = (p: FeedPayload): FeedPayload => ({
      ...p,
      playlists: p.playlists.map((pl) => ({
        ...pl,
        origin: 'request' as const,
        requestId: REQ,
        titleSuggestions: ['제목 A', '제목 B'],
      })),
    });

    const repo = makeRepo({ settings: settings() });
    const service = new CurationFeedService(repo, makeMatcher() as any);
    await service.receive(withRequest(payload(12)));
    expect(repo.updateRequest).toHaveBeenLastCalledWith(REQ, {
      status: 'done',
      playlistId: expect.any(String),
      reason: null,
    });
    expect(repo.insertPlaylist).toHaveBeenCalledWith(
      expect.objectContaining({
        external_meta: expect.objectContaining({
          origin: 'request',
          titleSuggestions: ['제목 A', '제목 B'],
        }),
      }),
    );

    const short = makeRepo({ settings: settings({ minTracks: 10 }) });
    await new CurationFeedService(short, makeMatcher() as any).receive(
      withRequest(payload(12, 5)),
    );
    expect(short.updateRequest).toHaveBeenLastCalledWith(REQ, {
      status: 'failed',
      reason: expect.stringMatching(/^tracks:/),
    });

    const blocked = makeRepo({ settings: settings() });
    const matcher = {
      matchOriginalTrack: jest.fn(async () => {
        throw new SearchUnavailableError('paused');
      }),
    };
    await new CurationFeedService(blocked, matcher as any).receive(
      withRequest(payload(12)),
    );
    expect(blocked.updateRequest).toHaveBeenLastCalledWith(REQ, {
      status: 'pending',
      reason: expect.stringMatching(/^deferred:/),
    });
  });

  it('만들기 요청은 키를 표준화하고 중복을 없앤다', async () => {
    const repo = makeRepo({});
    const service = new CurationFeedService(repo, makeMatcher() as any);
    await service.createRequests([
      'era:2000s+genre:hiphop',
      'genre:hiphop+era:2000s',
      'genre:ballad',
      'bad key',
    ]);
    expect(repo.createRequests).toHaveBeenCalledWith([
      'genre:hiphop+era:2000s',
      'genre:ballad',
    ]);
    await expect(service.createRequests([])).rejects.toThrow();
  });

  it('세부 조건은 표준화해서 모든 요청에 붙인다', async () => {
    const repo = makeRepo({});
    const service = new CurationFeedService(repo, makeMatcher() as any);
    await service.createRequests(['genre:ballad', 'genre:rnb'], {
      yearFrom: 2012,
      yearTo: 2005,
      recentMonths: '120',
      region: 'domestic',
      popularity: 'unknown',
      trackCount: 999,
      excludeTags: ['genre:ost', 'bad', 'genre:ost'],
      onlyArtists: ['  아이유 ', ''],
      extra: 'drop',
    });
    expect(repo.createRequests).toHaveBeenCalledWith(
      ['genre:ballad', 'genre:rnb'],
      {
        yearFrom: 2005,
        yearTo: 2012,
        recentMonths: 36,
        region: 'domestic',
        trackCount: 50,
        excludeTags: ['genre:ost'],
        onlyArtists: ['아이유'],
      },
    );
  });

  it('조건이 비어 있으면 키만 넘긴다', async () => {
    const repo = makeRepo({});
    const service = new CurationFeedService(repo, makeMatcher() as any);
    await service.createRequests(['genre:ballad'], { region: 'mars' });
    expect(repo.createRequests).toHaveBeenCalledWith(['genre:ballad']);
  });

  it('한 번에 새로 만드는 수를 넘으면 다음 전송으로 미룬다', async () => {
    const repo = makeRepo({ settings: settings() });
    const service = new CurationFeedService(repo, makeMatcher() as any);
    const one = payload(12).playlists[0];
    const many = {
      ...payload(12),
      playlists: Array.from(
        { length: MAX_NEW_PLAYLISTS_PER_RUN + 2 },
        (_, i) => ({
          ...one,
          externalId: `cf:genre:x${i}`,
        }),
      ),
    };

    const result = await service.receive(many);

    expect(result.accepted).toHaveLength(MAX_NEW_PLAYLISTS_PER_RUN);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected[0].reason).toMatch(/^deferred:/);
  });

  it('일괄 처리: 게시는 is_active만 켜고, 삭제는 카테고리도 설정에서 뺀다', async () => {
    const repo = {
      ...makeRepo({
        settings: settings({
          categories: [{ key: 'genre:hiphop' }, { key: 'genre:pop' }],
        }),
      }),
      updateFeedPlaylists: jest.fn(async (ids: string[]) => ids),
      deleteFeedPlaylists: jest.fn(async () => [
        { id: 'feed-genre-hiphop-1', external_id: 'cf:genre:hiphop' },
      ]),
    };
    const service = new CurationFeedService(repo, makeMatcher() as any);

    await service.bulkUpdate('publish', ['a']);
    expect(repo.updateFeedPlaylists).toHaveBeenLastCalledWith(
      ['a'],
      expect.objectContaining({ is_active: true }),
    );

    const removed = await service.bulkUpdate('remove', ['feed-genre-hiphop-1']);
    expect(removed).toEqual({
      updated: ['feed-genre-hiphop-1'],
      removedCategories: ['genre:hiphop'],
    });
    expect(repo.saveSettings).toHaveBeenCalledWith(
      expect.objectContaining({ categories: [{ key: 'genre:pop' }] }),
    );
  });
});

describe('CurationFeedService.enqueue (백그라운드 처리)', () => {
  it('바로 돌아오고, 같은 키는 다시 넣지 않으며, 묶음은 하나씩 처리한다', async () => {
    const repo = makeRepo({ settings: settings() });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let active = 0;
    let maxActive = 0;
    const matcher = {
      matchOriginalTrack: jest.fn(
        async ({ searchQuery }: { searchQuery: string }) => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          await gate;
          active -= 1;
          return { youtube_video_id: `vid-${searchQuery}`, durationSec: 200 };
        },
      ),
    };
    const service = new CurationFeedService(repo, matcher as any);

    const first = service.enqueue('key-1', payload(12));
    expect(first).toMatchObject({ queued: 1, duplicate: false });
    expect(service.enqueue('key-1', payload(12)).duplicate).toBe(true);
    const second = service.enqueue('key-2', payload(12, 0, 'rev-3'));
    expect(service.getRunStatus().pending).toBe(2);

    release();
    await first.done;
    await second.done;

    // 같은 묶음 안의 곡 검색만 동시에 돈다 (MATCH_CONCURRENCY), 묶음끼리는 겹치지 않는다
    expect(maxActive).toBeLessThanOrEqual(3);
    const status = service.getRunStatus();
    expect(status.pending).toBe(0);
    expect(status.last?.finishedAt).toEqual(expect.any(String));
    expect(status.last?.result?.accepted).toHaveLength(1);
    // 처리를 마친 키도 24시간 동안은 다시 넣지 않는다
    expect(service.enqueue('key-1', payload(12)).duplicate).toBe(true);
  });
});

describe('YouTube 검색이 막혔을 때', () => {
  it('찾아보지 못한 곡이 있으면 저장하지 않고 다음 전송으로 미룬다', async () => {
    const repo = makeRepo({ settings: settings(), existing: existingRow() });
    let n = 0;
    const matcher = {
      matchOriginalTrack: jest.fn(
        async ({ searchQuery }: { searchQuery: string }) => {
          n += 1;
          if (n > 5) throw new SearchUnavailableError('paused');
          return { youtube_video_id: `vid-${searchQuery}`, durationSec: 200 };
        },
      ),
    };
    const service = new CurationFeedService(repo, matcher as any);

    const result = await service.receive(payload(12));

    expect(result.accepted).toEqual([]);
    expect(result.rejected[0].reason).toBe(
      'deferred: youtube search unavailable (7 of 12 tracks not searched)',
    );
    expect(repo.updatePlaylist).not.toHaveBeenCalled();
    expect(repo.insertPlaylist).not.toHaveBeenCalled();
  });
});
