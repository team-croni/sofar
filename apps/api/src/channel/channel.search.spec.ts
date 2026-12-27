import { INestApplication, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { supabaseRest } from '../listening/supabase-rest';
import { ListeningService } from '../listening/listening.service';
import { ChannelController } from './channel.controller';
import { ChannelService, SEARCH_LIMIT } from './channel.service';

jest.mock('../listening/supabase-rest', () => ({
  ...jest.requireActual('../listening/supabase-rest'),
  supabaseRest: jest.fn(),
}));

const rest = supabaseRest as jest.MockedFunction<typeof supabaseRest>;
const ok = (data: unknown) => ({ ok: true, status: 200, data });
const row = (id: string, username: string, extra = {}) => ({
  id,
  username,
  handle: `h.${id}`,
  avatar_url: null,
  ...extra,
});

/** auth 관리자 API 응답: 정지 계정, 확인 실패(500) */
let banned: Set<string>;
let unknown: Set<string>;
const fetchMock = jest.fn(async (url: string) => {
  const id = decodeURIComponent(url.split('/').pop() ?? '');
  return {
    ok: !unknown.has(id),
    json: async () => ({ user_metadata: { is_banned: banned.has(id) } }),
  };
});

const realFetch = global.fetch;
beforeAll(() => {
  global.fetch = fetchMock as never;
});
afterAll(() => {
  global.fetch = realFetch;
});
beforeEach(() => {
  rest.mockReset();
  fetchMock.mockClear();
  banned = new Set();
  unknown = new Set();
});

const service = () => new ChannelService({} as never);
/** 마지막 DB 요청의 조건 */
const lastQuery = () =>
  new URLSearchParams(rest.mock.calls.at(-1)![0].split('?')[1]);

describe('ChannelService.searchUsers', () => {
  it('닉네임이 맞는 사람의 공개 프로필만 돌려준다', async () => {
    const avatar = 'https://x/storage/v1/object/public/avatars/a/1.png';
    rest.mockResolvedValue(
      ok([
        row('a', '늦은 밤산책', { avatar_url: avatar, playlists: [{}] }),
        row('b', '밤 산책', {
          avatar_url: 'https://lh3.googleusercontent.com/x',
        }),
      ]),
    );
    const users = await service().searchUsers('밤산책');
    expect(users).toEqual([
      {
        handle: 'h.b',
        nickname: '밤 산책',
        // Google 사진은 내보내지 않는다
        avatarUrl: null,
        avatarColor: expect.any(Number),
      },
      {
        handle: 'h.a',
        nickname: '늦은 밤산책',
        avatarUrl: avatar,
        avatarColor: expect.any(Number),
      },
    ]);
  });

  it('닉네임 검색은 닉네임을 표시한 공개 플레이리스트가 있는 사람으로 거른다', async () => {
    rest.mockResolvedValue(ok([]));
    await service().searchUsers('밤산책');
    const query = lastQuery();
    expect(query.get('username')).toBe('imatch.밤\\s*산\\s*책');
    expect(query.get('handle')).toBe('not.is.null');
    expect(query.get('or')).toBe(
      '(preferences->>showNicknameOnShared.is.null,preferences->>showNicknameOnShared.neq.false)',
    );
    expect(query.get('select')).toContain(
      'playlists!inner(id,tracks!inner(id))',
    );
    expect(query.get('playlists.is_public')).toBe('eq.true');
    expect(query.get('playlists.or')).toBe(
      '(author.is.null,author.neq."익명의 리스너")',
    );
  });

  it("'@핸들'은 정확히 같은 핸들만, 공유 여부와 관계없이 찾는다", async () => {
    rest.mockResolvedValue(ok([row('a', '산책')]));
    expect(await service().searchUsers('@H.A')).toHaveLength(1);
    const query = lastQuery();
    expect(query.get('handle')).toBe('eq.h.a');
    expect(query.get('select')).not.toContain('playlists');
    expect(query.has('or')).toBe(false);
  });

  it('정지된 계정은 닉네임으로도 핸들로도 나오지 않는다', async () => {
    banned.add('a');
    rest.mockResolvedValue(ok([row('a', '산책'), row('b', '산책러')]));
    expect((await service().searchUsers('산책')).map((u) => u.handle)).toEqual([
      'h.b',
    ]);
    rest.mockResolvedValue(ok([row('a', '산책')]));
    expect(await service().searchUsers('@h.a')).toEqual([]);
  });

  it('정지 여부를 확인하지 못한 계정은 빼고, 그 결과는 기억하지 않는다', async () => {
    unknown.add('a');
    rest.mockResolvedValue(ok([row('a', '산책')]));
    const channels = service();
    expect(await channels.searchUsers('산책')).toEqual([]);
    unknown.clear();
    expect(await channels.searchUsers('산책')).toHaveLength(1);
  });

  it('정지 계정이 앞에 몰려 있어도 뒤에서 채우고, 최대 수를 넘지 않는다', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => row(`u${i}`, '산책'));
    rows.slice(0, 8).forEach((r) => banned.add(r.id));
    rest.mockResolvedValue(ok(rows));
    const users = await service().searchUsers('산책');
    expect(users).toHaveLength(SEARCH_LIMIT);
    expect(users[0].handle).toBe('h.u8');
    // 필요한 만큼만 확인한다
    expect(fetchMock).toHaveBeenCalledTimes(SEARCH_LIMIT * 2);
  });

  it('같은 검색은 잠시 기억하고, 맞을 수 없는 말은 DB에 묻지 않는다', async () => {
    rest.mockResolvedValue(ok([row('a', '밤산책')]));
    const channels = service();
    await channels.searchUsers('밤산책');
    await channels.searchUsers(' 밤 산책 ');
    expect(rest).toHaveBeenCalledTimes(1);
    for (const q of ['', '밤', '@밤산책', undefined])
      expect(await channels.searchUsers(q)).toEqual([]);
    expect(rest).toHaveBeenCalledTimes(1);
  });

  it('DB 오류는 빈 결과가 아니라 503이고, 기억하지 않는다', async () => {
    rest.mockResolvedValueOnce({ ok: false, status: 500, data: null });
    const channels = service();
    await expect(channels.searchUsers('산책')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    rest.mockResolvedValue(ok([row('a', '산책')]));
    expect(await channels.searchUsers('산책')).toHaveLength(1);
  });
});

describe('GET /channels/search', () => {
  let app: INestApplication;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [ChannelController],
      providers: [
        ChannelService,
        {
          provide: ListeningService,
          useValue: { resolveUser: async () => null },
        },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });
  afterAll(() => app.close());

  it("':handle'에 걸리지 않고 로그인 없이 검색한다", async () => {
    rest.mockResolvedValue(ok([row('a', '산책')]));
    const res = await request(app.getHttpServer())
      .get('/channels/search')
      .query({ q: '산책' })
      .expect(200);
    expect(res.body).toEqual({
      success: true,
      users: [
        {
          handle: 'h.a',
          nickname: '산책',
          avatarUrl: null,
          avatarColor: expect.any(Number),
        },
      ],
    });
  });

  it('q가 없거나 여러 개여도 빈 목록이다', async () => {
    for (const path of ['/channels/search', '/channels/search?q=aa&q=bb']) {
      const res = await request(app.getHttpServer()).get(path).expect(200);
      expect(res.body.users).toEqual([]);
    }
    expect(rest).not.toHaveBeenCalled();
  });

  it('검색을 많이 해도 채널 열기는 막히지 않는다', async () => {
    rest.mockResolvedValue(ok([]));
    const server = app.getHttpServer();
    let last = 200;
    for (let i = 0; i < 130 && last === 200; i++)
      last = (await request(server).get('/channels/search?q=')).status;
    expect(last).toBe(429);
    await request(server).get('/channels/nobody').expect(404);
  });
});
