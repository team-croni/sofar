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
const SHARED_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function service() {
  const listening = {
    loadAuthorProfiles: jest.fn(
      async () => new Map([['owner-a', { avatar: 'a.png', handle: 'alice' }]]),
    ),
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

  it('좋아요한 순서로 주고, 비공개로 바뀐 것은 뺀다', async () => {
    rest.mockImplementation(async (path: string) => {
      if (path.startsWith('playlist_likes?'))
        return ok([
          { playlist_id: SHARED_C, created_at: '2026-12-19T10:00:00Z' },
          { playlist_id: SHARED_A, created_at: '2026-12-18T10:00:00Z' },
          { playlist_id: SHARED_B, created_at: '2026-12-17T10:00:00Z' },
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
          {
            id: SHARED_C,
            title: '겨울',
            author: 'sofar',
            user_id: 'official',
            now_playing_theme: { effect: 'snow' },
            tracks: [{ id: 'c1' }],
          },
        ]);
      if (path.startsWith('rpc/get_playlist_signal_stats'))
        return ok([
          { playlist_id: SHARED_A, likes: 3 },
          { playlist_id: SHARED_C, likes: 7 },
        ]);
      return ok([]);
    });

    const result = await service().getLikedPlaylists(USER as never);

    expect(result.map((pl) => pl.id)).toEqual([SHARED_C, SHARED_A]);
    const [winter, shared] = result as Array<Record<string, any>>;
    expect(winter).toMatchObject({
      kind: 'shared',
      author: 'sofar',
      likeCount: 7,
      trackCount: 1,
      likedAt: '2026-12-19T10:00:00Z',
      now_playing_theme: { effect: 'snow' },
    });
    expect(shared).not.toHaveProperty('now_playing_theme');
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

  it('now_playing_theme 열이 없는 DB에서는 그 열만 빼고 읽는다', async () => {
    rest.mockImplementation(async (path: string) => {
      if (path.startsWith('playlist_likes?'))
        return ok([
          { playlist_id: SHARED_A, created_at: '2026-12-18T10:00:00Z' },
        ]);
      if (path.startsWith('playlists?'))
        return path.includes('now_playing_theme')
          ? { ok: false, status: 400, data: null }
          : ok([{ id: SHARED_A, title: 'x', tracks: [{ id: 't1' }] }]);
      return ok([]);
    });
    await expect(
      service().getLikedPlaylists(USER as never),
    ).resolves.toHaveLength(1);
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
