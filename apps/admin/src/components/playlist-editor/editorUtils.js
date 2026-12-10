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

export const CATEGORY_LABELS = { theme: '테마', genre: '장르', recommend: '추천' };

/**
 * 앱 홈 플레이리스트 '추천' 탭에 보이는 sofar 플레이리스트인지.
 * 추천 분류(추천 탭에만), '추천 탭에도 노출'을 켠 장르·테마, 외부 피드로 받은 것
 */
export const isInRecommendTab = (p) =>
  p?.category === 'recommend' || p?.show_in_recommend === true || p?.source === 'curation_feed';

/**
 * 검토 대기인 sofar 큐레이션: 아직 앱에 보이지 않는 것 (외부 피드 승인 대기, 숨겨 둔 큐레이션).
 * 실시간 차트 같은 시스템 플레이리스트는 늘 보이므로 빼고 센다.
 */
export const isAwaitingReview = (p) => Boolean(p) && !p.is_system && !p.is_active;

/** 검토 대기인 유저 플레이리스트: 운영 계정이 만들고 아직 공개하지 않은 것 */
export const isUserAwaitingReview = (p) => Boolean(p?.owner_managed) && p.is_public === false;
