import React from 'react';
import './SectionCard.css';

/**
 * 관리 화면 섹션 카드 공통 컴포넌트
 *
 * 제목·설명 헤더 아래에 카드 양 끝까지 닿는 선을 두어, 본문 안쪽의 줄 구분선과 구별되게 한다.
 *
 * @param {React.ReactNode} title - 섹션 제목
 * @param {React.ReactNode} [description] - 제목 아래 한두 줄 설명
 * @param {React.ReactNode} [actions] - 헤더 오른쪽 컨트롤 (토글, 버튼 등)
 * @param {string} [className] - 카드에 붙일 클래스 (상태 표시 등)
 * @param {string} [bodyClassName] - 본문 영역 클래스
 * @param {'section'|'div'} [as='section'] - 감싸는 요소
 */
export default function SectionCard({
  title,
  description,
  actions,
  children,
  className = '',
  bodyClassName = '',
  as: Tag = 'section',
  ...props
}) {
  const hasHead = Boolean(title || description || actions);
  return (
    <Tag className={`sofar-section-card ${className}`.trim()} {...props}>
      {hasHead && (
        <header className="sofar-section-card-head">
          <div className="sofar-section-card-heading">
            {title && <h3 className="sofar-section-card-title">{title}</h3>}
            {description && <p className="sofar-section-card-desc">{description}</p>}
          </div>
          {actions && <div className="sofar-section-card-actions">{actions}</div>}
        </header>
      )}
      <div className={`sofar-section-card-body ${bodyClassName}`.trim()}>{children}</div>
    </Tag>
  );
}
