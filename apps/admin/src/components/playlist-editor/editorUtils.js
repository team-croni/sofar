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

/** 장르별 인기곡 목록 (음원 차트로 자동으로 만들어 보기만 한다) */
export const isGenreChart = (p) => String(p?.id || '').startsWith('cat-');

/**
 * 검토 대기: sofar·운영 계정의 플레이리스트 중 아직 공개하지 않은 것 (외부 피드로 받은 것 포함).
 * 리스너의 비공개 플레이리스트는 서버가 내려 주지 않는다.
 */
export const isAwaitingReview = (p) => Boolean(p?.owner_managed) && p.is_public === false;
