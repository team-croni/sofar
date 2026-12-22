import React from 'react';
import { useNavigate } from 'react-router-dom';
import Avatar from '../ui/Avatar';
import sofarLogo from '@sofar/assets/sofar-logo.svg';
import { channelPath } from '../../hooks/useChannel';
import { avatarColorIndex } from '../../utils/avatarColor';
import { isGenrePlaylist } from '../../utils/playlistSignals';

const ANONYMOUS_AUTHOR = '익명의 리스너';
/** sofar 공식 계정의 핸들. 예약어라 일반 사용자는 가질 수 없다 (서버 official-account.ts와 같다) */
const OFFICIAL_HANDLE = 'sofar';

/**
 * 플레이리스트 만든 사람 표시: "[종류 · ][아바타] 이름[ · 부가 정보]"
 * sofar 공식 계정(@sofar)과 장르별 인기곡 목록은 sofar 로고를, 나머지는 직접 올린 프로필 이미지를
 * 보여 주고, 없으면 이름 기반 기본 아바타를 쓴다. (스타일: PlaylistCard.css)
 * 이름은 누구나 정할 수 있어 로고를 붙이는 기준으로 쓰지 않는다.
 * 핸들(authorHandle)이 있으면 아바타·이름이 그 사람의 채널(/@handle)로 가는 링크가 된다.
 * (익명으로 공유한 플레이리스트에는 서버가 핸들을 내보내지 않는다)
 */
export default function PlaylistAuthor({ playlist, prefix = null, suffix = null }) {
  const navigate = useNavigate();
  const handle = playlist?.authorHandle || null;
  const isGenre = isGenrePlaylist(playlist);
  const isSofar = isGenre || handle === OFFICIAL_HANDLE;
  const author = playlist?.author || (isGenre ? 'sofar' : '');
  // 기본 아바타 색: 서버가 준 색 번호, 없으면 작성자 계정 ID로 (익명이면 이름 기준 — 계정을 짐작할 수 없게)
  const anonymous = author === ANONYMOUS_AUTHOR;
  const colorIndex = anonymous
    ? null
    : playlist?.authorColor ?? avatarColorIndex(playlist?.user_id || playlist?.ownerId);

  if (!author) {
    return <span className="playlist-author__text">{[prefix, suffix].filter(Boolean).join(' · ')}</span>;
  }

  const identity = (
    <>
      {isSofar ? (
        <span className="playlist-author__logo" aria-hidden="true">
          <img src={sofarLogo} alt="" />
        </span>
      ) : (
        <Avatar src={playlist?.authorAvatar || null} name={author} gradientIndex={colorIndex} size={16} className="playlist-author__avatar" />
      )}
      <span className="playlist-author__text">{author}</span>
    </>
  );

  const openChannel = (e) => {
    // 카드 전체 클릭(재생·열기)으로 번지지 않게 막는다
    e.preventDefault();
    e.stopPropagation();
    navigate(channelPath(handle));
  };

  return (
    <span className="playlist-author">
      {prefix && <span className="playlist-author__prefix">{prefix} ·</span>}
      {handle ? (
        <a
          href={channelPath(handle)}
          className="playlist-author__link"
          onClick={openChannel}
          onKeyDown={(e) => e.stopPropagation()}
          draggable={false}
          title={`@${handle} 채널`}
        >
          {identity}
        </a>
      ) : identity}
      {suffix && <span className="playlist-author__suffix">· {suffix}</span>}
    </span>
  );
}
