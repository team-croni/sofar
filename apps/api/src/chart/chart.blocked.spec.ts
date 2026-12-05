import { ChartService } from './chart.service';

/** 외부 재생 차단 영상: 신고 확인 → 차단 목록 → 대체 영상 저장 → 응답에서 교체 */
describe('ChartService blocked videos', () => {
  const BLOCKED = 'AAAAAAAAAAA';
  const ALT = 'BBBBBBBBBBB';
  const ALT2 = 'CCCCCCCCCCC';

  function make(playability: Record<string, string>) {
    const svc = new ChartService();
    const saved: any[] = [];
    jest
      .spyOn(svc as any, 'saveBlockedVideosToDisk')
      .mockImplementation(() => undefined);
    jest
      .spyOn(svc as any, 'savePersistedMismatchData')
      .mockImplementation(() => undefined);
    jest.spyOn(svc as any, 'loadDbResolutions').mockResolvedValue(undefined);
    jest
      .spyOn(svc as any, 'saveDbResolutions')
      .mockImplementation(async (items: any) => {
        saved.push(...items);
      });
    jest
      .spyOn(svc, 'checkPlayability')
      .mockImplementation(
        async (id: string) => (playability[id] as any) || 'ok',
      );
    const search = jest
      .spyOn(svc, 'searchYoutubeKeyless')
      .mockImplementation(async (_q, _d, exclude: string[] = []) =>
        [
          { youtube_video_id: BLOCKED, durationSec: 200, score: 9 },
          { youtube_video_id: ALT, durationSec: 200, score: 8 },
          { youtube_video_id: ALT2, durationSec: 200, score: 7 },
        ].filter((r) => !exclude.includes(r.youtube_video_id)),
      );
    return { svc, saved, search };
  }

  const prevEnv = { ...process.env };
  beforeEach(() => {
    process.env.SUPABASE_URL = '';
    process.env.SUPABASE_SERVICE_ROLE_KEY = '';
  });
  afterAll(() => {
    process.env = prevEnv;
  });

  it('YouTube에서 차단이 확인되면 차단 목록에 올리고 대체 영상을 저장해 돌려준다', async () => {
    const { svc, saved } = make({ [BLOCKED]: 'blocked' });
    const result = await svc.reportUnplayableVideo({
      searchQuery: '노래 가수',
      youtube_video_id: BLOCKED,
      durationSec: 200,
      errorCode: 150,
    });
    expect(result).toEqual({
      confirmed: true,
      alternative: { youtube_video_id: ALT, durationSec: 200 },
    });
    expect(svc.isVideoBlocked(BLOCKED)).toBe(true);
    expect(saved).toEqual([
      { search_query: '노래 가수', youtube_video_id: ALT, duration_sec: 200 },
    ]);
  });

  it('대체 후보도 막혀 있으면 건너뛰고 다음 영상을 고른다', async () => {
    const { svc } = make({ [BLOCKED]: 'blocked', [ALT]: 'blocked' });
    const result = await svc.reportUnplayableVideo({
      searchQuery: '노래 가수',
      youtube_video_id: BLOCKED,
    });
    expect(result.alternative?.youtube_video_id).toBe(ALT2);
    expect(svc.isVideoBlocked(ALT)).toBe(true);
  });

  it('서버에서는 재생되는 영상이면 차단하지 않고 매칭도 저장하지 않는다', async () => {
    const { svc, saved } = make({ [BLOCKED]: 'ok' });
    const result = await svc.reportUnplayableVideo({
      searchQuery: '노래 가수',
      youtube_video_id: BLOCKED,
    });
    expect(result.confirmed).toBe(false);
    expect(result.alternative?.youtube_video_id).toBe(ALT);
    expect(svc.isVideoBlocked(BLOCKED)).toBe(false);
    expect(saved).toEqual([]);
  });

  it('차단된 영상을 가리키는 플레이리스트 곡은 저장된 대체 영상으로 바꿔 내려준다', async () => {
    const { svc } = make({ [BLOCKED]: 'blocked' });
    await svc.reportUnplayableVideo({
      custom_artist: '가수',
      custom_title: '노래',
      youtube_video_id: BLOCKED,
    });
    const tracks = await svc.applyVideoMappings([
      {
        custom_artist: '가수',
        custom_title: '노래',
        youtube_video_id: BLOCKED,
        durationSec: 200,
      },
      { custom_artist: 'x', custom_title: 'y', youtube_video_id: ALT2 },
    ]);
    expect(tracks.map((t) => t.youtube_video_id)).toEqual([ALT, ALT2]);
  });

  it('관리자가 수동 매칭한 영상이 플레이리스트에 저장된 영상보다 우선한다', async () => {
    const { svc } = make({});
    await svc.saveSongMapping({
      query: '박혜원 시든 꽃에 물을 주듯',
      trackId: 'track-1',
      youtube_video_id: ALT,
    });
    const [byKey, byId, untouched] = await svc.applyVideoMappings([
      {
        id: 'track-9',
        custom_artist: '박혜원',
        custom_title: '시든 꽃에 물을 주듯',
        youtube_video_id: ALT2,
        durationSec: 199,
      },
      {
        id: 'track-1',
        custom_artist: 'x',
        custom_title: 'y',
        youtube_video_id: ALT2,
      },
      {
        id: 'track-2',
        custom_artist: 'a',
        custom_title: 'b',
        youtube_video_id: ALT2,
      },
    ]);
    expect(byKey.youtube_video_id).toBe(ALT);
    expect(byKey.durationSec).toBe(199);
    expect(byId.youtube_video_id).toBe(ALT);
    expect(untouched.youtube_video_id).toBe(ALT2);
  });

  it('수동 매칭이 차단된 영상이면 쓰지 않는다', async () => {
    const { svc } = make({});
    await svc.saveSongMapping({
      query: '가수 노래',
      youtube_video_id: BLOCKED,
    });
    await svc.markVideoBlocked(BLOCKED, 'test');
    const [t] = await svc.applyVideoMappings([
      { custom_artist: '가수', custom_title: '노래', youtube_video_id: ALT2 },
    ]);
    expect(t.youtube_video_id).toBe(ALT2);
  });

  it('검색어나 영상 ID가 잘못되면 아무것도 하지 않는다', async () => {
    const { svc, search } = make({});
    await expect(
      svc.reportUnplayableVideo({ searchQuery: 'a', youtube_video_id: 'bad' }),
    ).resolves.toEqual({ confirmed: false, alternative: null });
    expect(search).not.toHaveBeenCalled();
  });
});
