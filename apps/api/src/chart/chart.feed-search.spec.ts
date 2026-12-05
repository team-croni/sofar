import { ChartService, SearchUnavailableError } from './chart.service';

/** 피드 곡 매칭 검색: 간격·재시도·차단 감지 */
describe('ChartService feed search', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  function make(responses: (q: string) => any[]) {
    const svc = new ChartService();
    const calls: string[] = [];
    jest
      .spyOn(svc, 'searchYoutubeKeyless')
      .mockImplementation(async (q: string) => {
        calls.push(q);
        return responses(q);
      });
    jest.spyOn(svc as any, 'getSongMapping').mockResolvedValue(null);
    jest.spyOn(svc as any, 'saveDbResolutions').mockResolvedValue(undefined);
    jest.spyOn(svc, 'checkPlayability').mockResolvedValue('ok');
    return { svc, calls };
  }

  const video = (id: string, durationSec = 200) => ({
    youtube_video_id: id,
    durationSec,
  });

  it('결과가 0건이어도 YouTube가 응답하면(확인 검색 성공) 곡이 없는 것으로 본다', async () => {
    const { svc, calls } = make((q) =>
      q.startsWith('official audio') ? [video('c')] : [],
    );
    const done = svc.matchOriginalTrack({ searchQuery: 'nothing here' });
    await jest.advanceTimersByTimeAsync(10_000);
    await expect(done).resolves.toBeNull();
    expect(calls).toEqual([
      'nothing here',
      expect.stringMatching(/^official audio/),
    ]);
  });

  it('막혔다가 풀리면 기다렸다 다시 찾는다', async () => {
    let blocked = true;
    const { svc } = make((q) =>
      blocked
        ? []
        : q === 'artist song'
          ? [video('v1xxxxxxxxx')]
          : [video('c')],
    );
    const done = svc.matchOriginalTrack({
      searchQuery: 'artist song',
      durationSec: 200,
    });
    await jest.advanceTimersByTimeAsync(4_000); // 첫 시도 + 확인 검색 (간격 포함)
    blocked = false;
    await jest.advanceTimersByTimeAsync(10_000); // 5초 뒤 다시 시도
    await expect(done).resolves.toEqual({
      youtube_video_id: 'v1xxxxxxxxx',
      durationSec: 200,
    });
  });

  it('끝까지 막혀 있으면 SearchUnavailableError를 던지고, 잠시 검색을 멈춘다', async () => {
    const { svc, calls } = make(() => []);
    const done = svc.matchOriginalTrack({ searchQuery: 'a b' });
    const caught = done.catch((e) => e);
    await jest.advanceTimersByTimeAsync(120_000);
    expect(await caught).toBeInstanceOf(SearchUnavailableError);

    const before = calls.length;
    await expect(
      svc.matchOriginalTrack({ searchQuery: 'c d' }),
    ).rejects.toBeInstanceOf(SearchUnavailableError);
    expect(calls.length).toBe(before); // 멈춘 동안에는 검색을 보내지 않는다
  });

  it('검색 사이에 최소 간격을 둔다', async () => {
    const { svc, calls } = make((q) => [video(q)]);
    const a = svc.matchOriginalTrack({ searchQuery: 'q1' });
    const b = svc.matchOriginalTrack({ searchQuery: 'q2' });
    await jest.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['q1']);
    await jest.advanceTimersByTimeAsync(1_500);
    expect(calls).toEqual(['q1', 'q2']);
    await Promise.all([a, b]);
  });
});
