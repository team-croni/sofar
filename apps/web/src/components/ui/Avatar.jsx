import React, { useState, useEffect } from 'react';
import './Avatar.css';

// 화사하고 선명한 3가지 색상 조합 그라디언트 테마 (Vibrant 3-Color Gradients)
const THREE_COLOR_GRADIENTS = [
  // 0: Vibrant Sunset (선명한 코랄 핑크 & 로즈 피치 & 웜 골드)
  'linear-gradient(135deg, #ff6b6b 0%, #ff8e53 50%, #feca57 100%)',
  // 1: Neon Violet & Rose (선명한 자줏빛 바이올렛 & 오키드 핑크 & 펄 퍼플)
  'linear-gradient(135deg, #ff007f 0%, #9c88ff 50%, #48dbfb 100%)',
  // 2: Tropical Amber (soFar 시그니처 웜 골드 & 코랄 오렌지 & 딥 마젠타)
  'linear-gradient(135deg, #d4a373 0%, #ff7675 50%, #fd79a8 100%)',
  // 3: Electric Ocean (선명한 에메랄드 민트 & 아쿠아 블루 & 인디고)
  'linear-gradient(135deg, #00f2fe 0%, #4facfe 50%, #6c5ce7 100%)',
  // 4: Fresh Lime (라임 & 민트 그린 & 틸)
  'linear-gradient(135deg, #c6f56f 0%, #2ecc8f 50%, #1aa3a3 100%)',
  // 5: Berry Plum (라즈베리 & 플럼 & 딥 인디고)
  'linear-gradient(135deg, #ff5e8a 0%, #c25fd6 50%, #5b4bdb 100%)',
  // 6: Golden Hour (레몬 & 앰버 & 테라코타)
  'linear-gradient(135deg, #ffe680 0%, #ffb347 50%, #e0704a 100%)',
  // 7: Lagoon (스카이 & 터쿼이즈 & 에메랄드)
  'linear-gradient(135deg, #7ad7ff 0%, #2fc6c0 50%, #1f9d6b 100%)'
];

function getGradientIndex(name = '') {
  if (!name) return 0;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % THREE_COLOR_GRADIENTS.length;
}

// 그라디언트마다 대표 색 (가운데 색). 채널 배경처럼 이 아바타와 어울리는 한 가지 색이 필요할 때 쓴다
const GRADIENT_KEY_COLORS = ['#ff8e53', '#9c88ff', '#ff7675', '#4facfe', '#2ecc8f', '#c25fd6', '#ffb347', '#2fc6c0'];

/**
 * 프로필 이미지가 없을 때 기본 아바타 대표 색.
 * index(계정마다 고정된 색 번호)가 있으면 그것을, 없으면 이름으로 정한다.
 */
export function avatarFallbackColor(name = '', index = null) {
  const i = Number.isInteger(index) ? index % GRADIENT_KEY_COLORS.length : getGradientIndex(name);
  return GRADIENT_KEY_COLORS[i];
}

export default function Avatar({
  src = null,
  name = '',
  size = 28,
  className = '',
  gradientIndex = null,
  ...props
}) {
  const [error, setError] = useState(false);

  useEffect(() => {
    setError(false);
  }, [src]);

  // gradientIndex: 계정마다 고정된 색 번호 (utils/avatarColor.js). 없으면(비회원·익명) 이름으로 정한다
  const idx = Number.isInteger(gradientIndex)
    ? gradientIndex % THREE_COLOR_GRADIENTS.length
    : getGradientIndex(name);
  const avatarBackground = THREE_COLOR_GRADIENTS[idx];

  const containerStyle = {
    width: `${size}px`,
    height: `${size}px`
  };

  return (
    <div 
      className={`sofar-avatar ${className}`} 
      style={containerStyle}
      {...props}
    >
      {src && !error ? (
        <img
          src={src}
          alt={name}
          className="avatar-img"
          onError={() => setError(true)}
        />
      ) : (
        <div 
          className="avatar-fallback mesh-avatar"
          style={{ background: avatarBackground }}
        />
      )}
    </div>
  );
}
