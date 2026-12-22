import { supabaseRest } from '../listening/supabase-rest';
import {
  forgetOfficialAccount,
  OfficialAccountMissingError,
} from './official-account';
import {
  cleanTracks,
  createOfficialPlaylist,
  InvalidTracksError,
  replaceTracks,
} from './playlist-store';

jest.mock('../listening/supabase-rest', () => ({ supabaseRest: jest.fn() }));

const rest = supabaseRest as jest.MockedFunction<typeof supabaseRest>;
const ok = (data: unknown = null) => ({ ok: true, status: 200, data });
const fail = { ok: false, status: 500, data: null, error: 'boom' };

/** 보낸 요청을 'METHOD 표' 순서로 모은다 */
const calls = () =>
  rest.mock.calls.map(([path, init]) => ({
    what: `${init?.method || 'GET'} ${path.split('?')[0]}`,
    path,
    body: init?.body ? JSON.parse(String(init.body)) : undefined,
  }));

const track = (n: number, id?: string) => ({
  ...(id ? { id } : {}),
  custom_title: `곡 ${n}`,
  custom_artist: `가수 ${n}`,
  youtube_video_id: `video-${n}`,
});

describe('playlist-store', () => {
  beforeEach(() => {
    rest.mockReset();
    forgetOfficialAccount();
  });

  describe('cleanTracks', () => {
    it('빈 줄은 버리고, 영상이 없는 곡은 이름을 알려 준다', () => {
      expect(
        cleanTracks([
          track(1),
          { custom_title: ' ', custom_artist: '', youtube_video_id: 'x' },
        ]),
      ).toHaveLength(1);
      expect(() =>
        cleanTracks([{ custom_title: '밤편지', custom_artist: '아이유' }]),
      ).toThrow(
        new InvalidTracksError(
          '유튜브 영상이 연결되지 않은 곡이 1개 있습니다: 밤편지',
        ),
      );
    });
  });

  describe('createOfficialPlaylist', () => {
    it('비공개로 만들어 곡까지 넣은 뒤에 공개한다', async () => {
      rest.mockImplementation(async (path, init) => {
        if (path.startsWith('profiles?')) return ok([{ id: 'official' }]);
        if (path === 'playlists') return ok([{ id: 'pl-1' }]);
        if (init?.method === 'PATCH') return ok([{ id: 'pl-1' }]);
        return ok();
      });

      await expect(
        createOfficialPlaylist({
          title: '새벽',
          isPublic: true,
          tracks: [track(1), track(2)],
        }),
      ).resolves.toBe('pl-1');

      const sent = calls();
      expect(sent.map((c) => c.what)).toEqual([
        'GET profiles',
        'POST playlists',
        'POST tracks',
        'PATCH playlists',
      ]);
      expect(sent[1].body).toMatchObject({
        user_id: 'official',
        author: 'sofar',
        is_public: false,
      });
      expect(sent[2].body.map((t: any) => t.sequence)).toEqual([0, 1]);
      expect(sent[3].body).toEqual({ is_public: true });
    });

    it('곡 저장에 실패하면 만든 플레이리스트를 지운다', async () => {
      rest.mockImplementation(async (path, init) => {
        if (path.startsWith('profiles?')) return ok([{ id: 'official' }]);
        if (path === 'playlists') return ok([{ id: 'pl-1' }]);
        if (path === 'tracks') return fail;
        return ok(init?.method === 'DELETE' ? [{ id: 'pl-1' }] : null);
      });
      await expect(
        createOfficialPlaylist({ title: '새벽', tracks: [track(1)] }),
      ).rejects.toThrow('boom');
      expect(calls().map((c) => c.what)).toContain('DELETE playlists');
    });

    it('공식 계정이 없으면 만들지 않는다', async () => {
      rest.mockResolvedValue(ok([]));
      await expect(
        createOfficialPlaylist({ title: '새벽', tracks: [] }),
      ).rejects.toBeInstanceOf(OfficialAccountMissingError);
      expect(calls()).toHaveLength(1);
    });
  });

  describe('replaceTracks', () => {
    const saved = [
      { id: 'a', youtube_video_id: 'video-1', lyric_offset: 1.5 },
      { id: 'b', youtube_video_id: 'video-2', lyric_offset: 2 },
      { id: 'c', youtube_video_id: 'video-3', lyric_offset: 0 },
    ];

    it('있던 곡은 고치고, 새 곡을 넣은 다음, 빠진 곡을 지운다', async () => {
      rest.mockImplementation(async (_path, init) =>
        ok(init?.method ? null : saved),
      );
      await replaceTracks('pl-1', [
        { ...track(2, 'b'), youtube_video_id: 'other' },
        track(9),
        track(1, 'a'),
      ]);

      const [, update, insert, remove] = calls();
      expect(update.path).toBe('tracks?on_conflict=id');
      // 순서를 새로 매기고, 영상이 바뀐 곡만 가사 싱크를 처음으로 되돌린다
      expect(update.body).toEqual([
        expect.objectContaining({ id: 'b', sequence: 0, lyric_offset: 0 }),
        expect.objectContaining({ id: 'a', sequence: 2, lyric_offset: 1.5 }),
      ]);
      expect(insert.body).toEqual([
        expect.objectContaining({ youtube_video_id: 'video-9', sequence: 1 }),
      ]);
      expect(remove.what).toBe('DELETE tracks');
      expect(decodeURIComponent(remove.path)).toContain('id=in.("c")');
    });

    it('id 없이 온 곡은 같은 영상의 행을 이어 쓴다', async () => {
      rest.mockImplementation(async (_path, init) =>
        ok(init?.method ? null : saved),
      );
      await replaceTracks('pl-1', [track(3), track(2), track(1)]);
      const sent = calls();
      expect(sent).toHaveLength(2); // 읽기, 고치기
      expect(sent[1].body.map((t: any) => t.id)).toEqual(['c', 'b', 'a']);
    });

    it('새 곡 저장에 실패하면 있던 곡을 지우지 않는다', async () => {
      rest.mockImplementation(async (path, init) => {
        if (!init?.method) return ok(saved);
        return path === 'tracks' ? fail : ok();
      });
      await expect(replaceTracks('pl-1', [track(9)])).rejects.toThrow('boom');
      expect(calls().some((c) => c.what === 'DELETE tracks')).toBe(false);
    });
  });
});
