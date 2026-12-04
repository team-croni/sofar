import React from 'react';
import { useNavigate } from 'react-router-dom';
import { formatArtistName } from '../../utils/trackUtils';
import './ArtistLinks.css';

/** 가수 이름으로 검색하는 주소 */
export const artistSearchPath = (name) => `/search?q=${encodeURIComponent(name)}`;

/**
 * 노래 아이템의 가수 이름. 이름을 누르면 그 이름으로 검색 화면에 간다.
 * 여러 가수("빅뱅, 2NE1")는 이름마다 따로 누를 수 있다.
 * 아이템 자체를 누르면 재생되므로 이름 클릭은 아이템까지 전달하지 않는다.
 * 말줄임은 감싸는 요소(.track-card__artist 등)가 그대로 맡는다.
 */
export default function ArtistLinks({ artist }) {
  const navigate = useNavigate();
  const display = formatArtistName(artist || '');
  const names = display.split(',').map((name) => name.trim()).filter(Boolean);
  if (names.length === 0 || display === 'Unknown Artist') return display || null;

  const open = (e, name) => {
    e.stopPropagation();
    // 새 탭·창으로 열기(⌘/Ctrl/Shift/가운데 버튼)는 브라우저에 맡긴다
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button === 1) return;
    e.preventDefault();
    navigate(artistSearchPath(name));
  };

  return names.map((name, i) => (
    <React.Fragment key={`${name}-${i}`}>
      {i > 0 && ', '}
      <a
        href={artistSearchPath(name)}
        className="artist-link"
        draggable={false}
        onClick={(e) => open(e, name)}
        title={`'${name}' 검색`}
      >
        {name}
      </a>
    </React.Fragment>
  ));
}
