/** 편집 화면 공용 계산 */

/** 고른 커버가 없을 때 쓰는 첫 곡 앨범 이미지 */
export const firstArtworkOf = (tracks = []) =>
  tracks.map((t) => t.artwork || t.thumbnail).find(Boolean) || '';

/** 곡 길이 합 (길이를 아는 곡만) → "1시간 2분" / "48분" / '' */
export function totalDurationLabel(tracks = []) {
  const sec = tracks.reduce((sum, t) => sum + (t.durationSec > 0 ? t.durationSec : 0), 0);
  if (!sec) return '';
  const minutes = Math.round(sec / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}시간${m ? ` ${m}분` : ''}` : `${m}분`;
}

export const CATEGORY_LABELS = { theme: '테마', situation: '상황', genre: '장르' };
