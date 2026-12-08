import { decideRematch, REMATCH_MIN_SCORE_GAIN } from './video-rematch';

const r = (id: string, score: number) => ({ youtube_video_id: id, score });

describe('decideRematch', () => {
  it('지금 영상이 1순위면 그대로 둔다', () => {
    const results = [r('aaaaaaaaaaa', 8000), r('bbbbbbbbbbb', 6000)];
    expect(
      decideRematch({
        currentVideoId: 'aaaaaaaaaaa',
        best: results[0],
        results,
      }).status,
    ).toBe('keep');
  });

  it('새 후보가 충분히 높으면 바꾼다 (라디오 라이브 → 공식 가사 영상)', () => {
    const results = [r('official000', 8000), r('radio000000', 1000)];
    const d = decideRematch({
      currentVideoId: 'radio000000',
      best: results[0],
      results,
    });
    expect(d.status).toBe('change');
    expect(d.currentScore).toBe(1000);
  });

  it('점수 차이가 작으면 흔들지 않는다', () => {
    const results = [
      r('aaaaaaaaaaa', 6400),
      r('bbbbbbbbbbb', 6400 - REMATCH_MIN_SCORE_GAIN + 1),
    ];
    expect(
      decideRematch({
        currentVideoId: 'bbbbbbbbbbb',
        best: results[0],
        results,
      }).status,
    ).toBe('keep');
  });

  it('지금 영상이 검색 결과에 없으면 관리자가 고른 영상일 수 있어 바꾸지 않는다', () => {
    const results = [r('aaaaaaaaaaa', 8000)];
    expect(
      decideRematch({
        currentVideoId: 'handpicked0',
        best: results[0],
        results,
      }).status,
    ).toBe('unknown');
  });

  it('지금 영상이 재생 차단됐거나 비어 있으면 바꾼다', () => {
    const results = [r('aaaaaaaaaaa', 8000)];
    expect(
      decideRematch({
        currentVideoId: 'blocked0000',
        currentBlocked: true,
        best: results[0],
        results,
      }).status,
    ).toBe('change');
    expect(
      decideRematch({ currentVideoId: '', best: results[0], results }).status,
    ).toBe('change');
  });

  it('검색 결과가 없으면 no_result', () => {
    expect(
      decideRematch({ currentVideoId: 'x', best: null, results: [] }).status,
    ).toBe('no_result');
  });
});
