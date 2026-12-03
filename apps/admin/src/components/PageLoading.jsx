import { Loader2 } from 'lucide-react';
import useSpinDelay from '../hooks/useSpinDelay';

/**
 * 어드민 공용 로딩 표시
 *
 * 위치 기준: 불러올 콘텐츠가 들어갈 영역의 가운데(가로·세로)에 스피너와 문구를 둔다.
 * - variant="page"    : 본문 전체를 불러올 때. AdminLayout의 loading으로만 쓴다 (헤더 아래 본문 영역 가운데).
 * - variant="area"    : 목록·표 카드처럼 페이지 안 한 영역을 불러올 때 (기본값, 최소 높이 320px).
 * - variant="compact" : 모달·오른쪽 패널처럼 좁은 곳 (최소 높이 160px).
 *
 * 깜빡임 방지 (hooks/useSpinDelay.js):
 * - 로딩이 400ms 안에 끝나면 스피너를 띄우지 않는다. 그동안은 같은 크기의 빈 자리만 잡아 둔다.
 * - visible을 넘기면 부모가 보일 때를 정한다 (AdminLayout은 한 번 뜬 스피너를 500ms 유지한다).
 */
export default function PageLoading({ message = '', variant = 'area', visible, className = '' }) {
  const delayed = useSpinDelay(visible === undefined);
  const show = visible === undefined ? delayed : visible;
  const iconSize = variant === 'compact' ? 18 : 22;
  const classes = `admin-loading admin-loading--${variant} ${show ? '' : 'is-pending'} ${className}`
    .replace(/\s+/g, ' ')
    .trim();

  if (!show) {
    // 아직 기다리는 중: 자리만 잡고 아무것도 보이지 않는다 (레이아웃이 튀지 않게)
    return <div className={classes} aria-busy="true" />;
  }

  return (
    <div className={classes} role="status" aria-live="polite">
      <Loader2 size={iconSize} className="admin-loading-spinner animate-spin" aria-hidden="true" />
      <p className="admin-loading-text">{message || '불러오고 있습니다'}</p>
    </div>
  );
}
