import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { SignalsService } from './signals.service';
import { supabaseRest } from './supabase-rest';

jest.mock('./supabase-rest', () => ({
  ...jest.requireActual('./supabase-rest'),
  supabaseRest: jest.fn(),
}));

const rest = supabaseRest as jest.MockedFunction<typeof supabaseRest>;
const ok = (data: unknown) => ({ ok: true, status: 200, data });

const USER = { id: '11111111-1111-4111-8111-111111111111' };
const SHARED_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SHARED_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function service(curated: Array<Record<string, unknown>> = []) {
  const listening = {
    loadAuthorProfiles: jest.fn(
      async () => new Map([['owner-a', { avatar: 'a.png', handle: 'alice' }]]),
    ),
    loadCuratedPlaylists: jest.fn(async () => curated),
    withMappedVideos: jest.fn(async (v: unknown) => v),
  };
  return new SignalsService(listening as never);
}

describe('SignalsService.getLikedPlaylists', () => {
  beforeEach(() => rest.mockReset());

  it('로그인이 필요하다', async () => {
    await expect(service().getLikedPlaylists(null)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('리스너 · sofar 플레이리스트를 좋아요한 순서로 합치고, 비공개 · 내려간 것은 뺀다', async () => {
    rest.mockImplementation(async (path: string) => {
      if (path.startsWith('playlist_likes?'))
        return ok([
          { playlist_id: SHARED_A, created_at: '2026-12-18T10:00:00Z' },
          { playlist_id: SHARED_B, created_at: '2026-12-17T10:00:00Z' },
        ]);
      if (path.startsWith('curated_playlist_likes?'))
        return ok([
          { playlist_id: 'feed-winter', created_at: '2026-12-19T10:00:00Z' },
          { playlist_id: 'feed-gone', created_at: '2026-12-16T10:00:00Z' },
        ]);
      // SHARED_B는 비공개로 바뀌어 is_public 필터에 걸려 오지 않는다
      if (path.startsWith('playlists?'))
        return ok([
          {
            id: SHARED_A,
            title: '새벽 감성',
            author: '앨리스',
            user_id: 'owner-a',
            tracks: [
              { id: 't2', custom_title: 'B', custom_artist: 'b', sequence: 2 },
              { id: 't1', custom_title: 'A', custom_artist: 'a', sequence: 1 },
            ],
          },
        ]);
      if (path.startsWith('rpc/get_curated_playlist_like_counts'))
        return ok([{ playlist_id: 'feed-winter', likes: 7 }]);
      if (path.startsWith('rpc/get_playlist_signal_stats'))
        return ok([{ playlist_id: SHARED_A, likes: 3 }]);
      return ok([]);
    });

    const result = await service([
      {
        id: 'feed-winter',
        kind: 'curated',
        title: '겨울',
        ownerId: null,
        recommendTab: true,
        season: null,
        tracks: [{ id: 'c1' }],
      },
      {
        id: 'feed-other',
        kind: 'curated',
        title: '다른 것',
        tracks: [{ id: 'c2' }],
      },
    ]).getLikedPlaylists(USER as never);

    expect(result.map((pl) => pl.id)).toEqual(['feed-winter', SHARED_A]);
    const [winter, shared] = result as Array<Record<string, any>>;
    expect(winter).toMatchObject({
      kind: 'curated',
      likeCount: 7,
      trackCount: 1,
      likedAt: '2026-12-19T10:00:00Z',
    });
    expect(winter).not.toHaveProperty('ownerId');
    expect(winter).not.toHaveProperty('recommendTab');
    expect(shared).toMatchObject({
      kind: 'shared',
      likeCount: 3,
      authorHandle: 'alice',
      authorAvatar: 'a.png',
      trackCount: 2,
    });
    expect(shared.tracks.map((t: { id: string }) => t.id)).toEqual([
      't1',
      't2',
    ]);
  });

  it('익명 공유면 작성자 프로필 · 채널을 내보내지 않는다', async () => {
    rest.mockImplementation(async (path: string) => {
      if (path.startsWith('playlist_likes?'))
        return ok([
          { playlist_id: SHARED_A, created_at: '2026-12-18T10:00:00Z' },
        ]);
      if (path.startsWith('playlists?'))
        return ok([
          {
            id: SHARED_A,
            title: 'x',
            author: '익명의 리스너',
            user_id: 'owner-a',
            tracks: [{ id: 't1' }],
          },
        ]);
      return ok([]);
    });
    const [pl] = (await service().getLikedPlaylists(USER as never)) as Array<
      Record<string, unknown>
    >;
    expect(pl).toMatchObject({
      authorAvatar: null,
      authorHandle: null,
      authorColor: null,
    });
  });

  it('좋아요 기록을 하나도 읽지 못하면 빈 목록 대신 오류를 낸다', async () => {
    rest.mockResolvedValue({ ok: false, status: 500, data: null });
    await expect(
      service().getLikedPlaylists(USER as never),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
