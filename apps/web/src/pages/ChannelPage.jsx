import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Link2, Pencil, Home, ListMusic, Heart, Music, CalendarDays, UserPlus, UserCheck, UserMinus, Users } from 'lucide-react';
import { useAudio } from '../contexts/AudioContext';
import { Avatar, Button, Modal } from '../components/ui';
import SharedPlaylistCard from '../components/home/SharedPlaylistCard';
import { useChannel, useChannelUsers, useFollowChannel, channelUrl, channelPath } from '../hooks/useChannel';
import { useHandle } from '../hooks/useHandle';
import { vinylHueFromSeed } from '../utils/vinylColor';
import { relativeTime, fullDate } from '../utils/relativeTime';
import './AccountPages.css';
import './ChannelPage.css';

const HEADER_HEIGHT = 64; // RightHeader 높이 (sticky 바가 이 아래에 붙는다)


function openPlaylistInSidebar(pl) {
  window.dispatchEvent(new CustomEvent('trigger-open-shared-playlist', {
    detail: { ...pl, _openedAt: Date.now() },
  }));
}

const joinedLabel = (iso) => {
  if (!iso) return null;
  const d = new Date(iso);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
};

const TABS = [
  { id: 'playlists', label: '플레이리스트' },
  { id: 'about', label: '정보' },
];

const SORTS = [
  { id: 'recent', label: '최신순' },
  { id: 'popular', label: '인기순' },
];

/**
 * 스크롤에 맞춰 배너를 천천히 움직이고(패럴렉스), 바가 헤더 아래에 붙었는지 알려 준다.
 * 스크롤 컨테이너는 window가 아니라 오른쪽 본문(.right-main-content)이다.
 */
function useChannelScroll(pageRef, bannerRef, sentinelRef, enabled) {
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const page = pageRef.current;
    const scroller = page?.closest('.right-main-content');
    if (!page || !scroller) return undefined;

    const reduceMotion = document.documentElement.classList.contains('reduce-motion')
      || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let frame = 0;
    const update = () => {
      frame = 0;
      const y = scroller.scrollTop;
      const hero = bannerRef.current;
      if (hero && !reduceMotion) {
        const h = hero.offsetHeight || 1;
        const p = Math.min(1, Math.max(0, y / h));
        // 배경은 스크롤보다 느리게(0.5배) 내려가며 옅어지고, 프로필은 살짝 위로 빠지며 흐려진다
        hero.style.setProperty('--ch-parallax', `${y * 0.5}px`);
        hero.style.setProperty('--ch-hero-fade', String(1 - p * 0.9));
        hero.style.setProperty('--ch-hero-lift', `${y * -0.12}px`);
        hero.style.setProperty('--ch-hero-content-fade', String(Math.max(0, 1 - p * 1.3)));
      }
      const sentinel = sentinelRef.current;
      if (sentinel) {
        const top = sentinel.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
        setStuck(top <= HEADER_HEIGHT);
      }
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enabled, pageRef, bannerRef, sentinelRef]);

  return stuck;
}

/** 프로필 뒤 배경: 프로필 이미지를 크게 흐리거나(없으면 핸들별 색), 아래로 갈수록 페이지 배경에 녹아든다 */
function ChannelHeroBackdrop({ channel }) {
  return (
    <div className="channel-hero-backdrop" aria-hidden="true">
      <div className="channel-hero-media">
        {channel.avatarUrl ? (
          <img src={channel.avatarUrl} alt="" className="channel-hero-img" draggable={false} />
        ) : (
          <div className="channel-hero-gradient" />
        )}
      </div>
    </div>
  );
}

/**
 * 불러오는 동안: 실제 화면과 같은 구조·크기(프로필 → 탭 바 → 카드)로 자리를 잡아
 * 데이터가 들어올 때 화면이 밀리지 않게 한다. 크기는 CSS의 실제 요소와 같은 값을 쓴다.
 */
function ChannelSkeleton() {
  return (
    <div className="channel-layout channel-layout--skeleton" aria-busy="true" aria-label="채널을 불러오는 중">
      <section className="channel-hero">
        <div className="channel-identity">
          <div className="channel-skel channel-skel--avatar" />
          <div className="channel-identity-text">
            <div className="channel-skel channel-skel--name" />
            <div className="channel-skel channel-skel--sub" />
            <div className="channel-actions">
              <div className="channel-skel channel-skel--button" />
            </div>
          </div>
        </div>
      </section>
      <div className="channel-tabbar">
        <div className="channel-tabbar-inner">
          <div className="channel-tabs">
            <div className="channel-skel channel-skel--tab" />
            <div className="channel-skel channel-skel--tab" />
          </div>
        </div>
      </div>
      <div className="channel-panel">
        <div className="playlist-folder-grid">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="channel-skel-card">
              <div className="channel-skel channel-skel--cover" />
              <div className="channel-skel channel-skel--title" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const FOLLOW_LABELS = ['팔로우', '팔로잉', '팔로우 취소'];

/**
 * 팔로우 버튼: 팔로우 중이면 '팔로잉', 올려 두면 '팔로우 취소'.
 * 세 문구를 같은 칸에 겹쳐 두고 하나만 보이게 해서, 글자가 바뀌어도 버튼 크기가 그대로다.
 */
function FollowButton({ handle, following }) {
  const { showToast } = useAudio();
  const { isMember, setFollow, isPending } = useFollowChannel(handle);
  const [hover, setHover] = useState(false);

  const toggle = async () => {
    if (!isMember) {
      showToast('로그인 후 이용할 수 있습니다.');
      return;
    }
    if (isPending) return;
    const next = !following;
    try {
      await setFollow(next);
      // 팔로우 직후에는 마우스가 버튼 위에 있어도 '팔로우 취소'가 바로 뜨지 않게 한다
      setHover(false);
      if (next) showToast(`@${handle} 채널을 팔로우합니다`);
    } catch (error) {
      showToast(error.message || '요청을 처리하지 못했습니다.');
    }
  };

  const label = !following ? FOLLOW_LABELS[0] : hover ? FOLLOW_LABELS[2] : FOLLOW_LABELS[1];
  const Icon = !following ? UserPlus : hover ? UserMinus : UserCheck;

  return (
    <Button
      variant={following ? 'secondary' : 'primary'}
      size="sm"
      className={`channel-follow-btn ${following ? 'is-following' : ''}`}
      leadingIcon={<Icon size={14} />}
      onClick={toggle}
      onMouseEnter={() => following && setHover(true)}
      onMouseLeave={() => setHover(false)}
      aria-pressed={following}
      aria-label={following ? `@${handle} 팔로우 취소` : `@${handle} 팔로우`}
    >
      <span className="channel-follow-labels">
        {FOLLOW_LABELS.map((text) => (
          <span key={text} className={text === label ? 'is-visible' : ''} aria-hidden="true">{text}</span>
        ))}
      </span>
    </Button>
  );
}

/** 팔로워·팔로잉 목록: 누르면 그 사람의 채널로 간다 */
function ChannelUserList({ handle, kind, onNavigate }) {
  const navigate = useNavigate();
  const { data: users, isLoading, isError } = useChannelUsers(handle, kind);

  if (isLoading) {
    return (
      <ul className="channel-user-list" aria-busy="true">
        {Array.from({ length: 4 }, (_, i) => (
          <li key={i} className="channel-user-row is-skeleton">
            <div className="channel-skel channel-skel--user-avatar" />
            <div className="channel-skel channel-skel--sub" />
          </li>
        ))}
      </ul>
    );
  }
  if (isError) return <p className="acct-empty">목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>;
  if (!users?.length) {
    const empty = kind === 'followers'
      ? '아직 나를 팔로우하는 리스너가 없습니다. 채널 링크를 공유해 보세요.'
      : '아직 팔로우한 채널이 없습니다. 마음에 드는 플레이리스트의 작성자를 눌러 팔로우해 보세요.';
    return <p className="acct-empty">{empty}</p>;
  }
  return (
    <ul className="channel-user-list">
      {users.map((u, i) => (
        <li key={u.handle} className="channel-user-row" style={{ '--enter-i': Math.min(i, 9) }}>
          <button type="button" className="channel-user-link" onClick={() => { onNavigate?.(); navigate(channelPath(u.handle)); }}>
            <Avatar src={u.avatarUrl} name={u.nickname} size={44} />
            <span className="channel-user-text">
              <span className="channel-user-name">{u.nickname}</span>
              <span className="channel-user-handle">@{u.handle}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

const FOLLOW_KINDS = [
  { id: 'followers', label: '팔로워' },
  { id: 'following', label: '팔로잉' },
];

/** 내 채널에서만 여는 팔로워·팔로잉 목록 */
function FollowListModal({ handle, kind, onKindChange, onClose, stats }) {
  return (
    <Modal isOpen={Boolean(kind)} onClose={onClose} title="팔로우" size="md" className="channel-follow-modal">
      <div className="channel-sort channel-follow-switch" role="tablist" aria-label="팔로워·팔로잉">
        {FOLLOW_KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="tab"
            aria-selected={kind === k.id}
            className={`channel-sort-btn ${kind === k.id ? 'is-active' : ''}`}
            onClick={() => onKindChange(k.id)}
          >
            {k.label} {(stats?.[k.id] || 0).toLocaleString()}
          </button>
        ))}
      </div>
      {kind && <ChannelUserList key={kind} handle={handle} kind={kind} onNavigate={onClose} />}
    </Modal>
  );
}

/** 채널 = sofar.app/@handle 공개 프로필 (헤더 뒤까지 번지는 프로필 배경 + 헤더 아래에 붙는 탭 바) */
export default function ChannelPage({ handle }) {
  const navigate = useNavigate();
  const { currentTrack, playTrack, addToQueue, setPlayingSource, showToast } = useAudio();
  const { handle: myHandle } = useHandle();
  const { data, isLoading, isError } = useChannel(handle);
  const [tab, setTab] = useState('playlists');
  const [sort, setSort] = useState('recent');
  const [followList, setFollowList] = useState(null);
  const pageRef = useRef(null);
  const bannerRef = useRef(null);
  const sentinelRef = useRef(null);
  const ready = Boolean(data && !data.notFound);
  const stuck = useChannelScroll(pageRef, bannerRef, sentinelRef, ready);

  const hasPlayer = Boolean(currentTrack);
  const isMine = Boolean(data?.viewer?.isSelf || (myHandle && data?.handle && myHandle === data.handle));

  const playlists = useMemo(() => {
    const list = (data?.playlists || []).map((pl) => ({
      ...pl,
      authorAvatar: data.avatarUrl,
      authorHandle: data.handle,
    }));
    if (sort === 'popular') {
      list.sort((a, b) => (b.likeCount - a.likeCount) || (b.trackCount - a.trackCount));
    }
    return list;
  }, [data, sort]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(channelUrl(data.handle));
      showToast('채널 링크를 복사했습니다');
    } catch {
      showToast('링크를 복사하지 못했습니다');
    }
  };

  const playPlaylist = (pl) => {
    if (!pl.tracks?.length) {
      showToast('플레이리스트에 곡이 없습니다');
      return;
    }
    playTrack(pl.tracks[0], pl.tracks);
    setPlayingSource?.({ type: 'shared', data: pl });
    openPlaylistInSidebar(pl);
  };

  // 탭을 바꾸면 바가 붙어 있는 위치를 유지한 채 내용만 바꾼다 (너무 위로 튀지 않게)
  const selectTab = (id) => {
    setTab(id);
    const scroller = pageRef.current?.closest('.right-main-content');
    const sentinel = sentinelRef.current;
    if (stuck && scroller && sentinel) {
      scroller.scrollTop = sentinel.offsetTop - HEADER_HEIGHT;
    }
  };

  const pageClass = `acct-page channel-page scrollbar-none ${hasPlayer ? 'has-player' : ''}`;

  if (data?.notFound || isError) {
    return (
      <div className={pageClass}>
        <section className="acct-card channel-missing">
          <h1 className="channel-missing-title">{data?.notFound ? '채널을 찾을 수 없습니다' : '채널을 불러오지 못했습니다'}</h1>
          <p className="channel-missing-desc">
            {data?.notFound
              ? `@${handle} 핸들을 쓰는 리스너가 없거나, 핸들이 바뀌었을 수 있습니다.`
              : '잠시 후 다시 시도해 주세요.'}
          </p>
          <Button variant="secondary" size="sm" leadingIcon={<Home size={15} />} onClick={() => navigate('/')}>
            홈으로
          </Button>
        </section>
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div className={pageClass} ref={pageRef}>
        <ChannelSkeleton />
      </div>
    );
  }

  const joined = joinedLabel(data.joinedAt);

  return (
    <div className={pageClass} ref={pageRef}>
      <div className="channel-layout">
        <section
          ref={bannerRef}
          className="channel-hero"
          style={{ '--ch-hue': vinylHueFromSeed(data.handle) }}
        >
          <ChannelHeroBackdrop channel={data} />
          <div className="channel-identity">
          <Avatar src={data.avatarUrl} name={data.nickname} size={160} className="channel-avatar" />
          <div className="channel-identity-text">
            <h1 className="channel-name" title={data.nickname}>{data.nickname}</h1>
            <p className="channel-sub">
              <span className="channel-handle">@{data.handle}</span>
              {/* 팔로워·팔로잉은 내 채널에서만 보인다 */}
              {isMine && (
                <>
                  <span aria-hidden="true">·</span>
                  <button type="button" className="channel-sub-link" onClick={() => setFollowList('followers')}>
                    팔로워 <strong>{(data.stats.followers || 0).toLocaleString()}</strong>
                  </button>
                  <span aria-hidden="true">·</span>
                  <button type="button" className="channel-sub-link" onClick={() => setFollowList('following')}>
                    팔로잉 <strong>{(data.stats.following || 0).toLocaleString()}</strong>
                  </button>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>플레이리스트 {data.stats.playlists.toLocaleString()}개</span>
              <span aria-hidden="true">·</span>
              <span>받은 좋아요 {data.stats.likes.toLocaleString()}</span>
            </p>
            <div className="channel-actions">
              {!isMine && <FollowButton handle={data.handle} following={Boolean(data.viewer?.following)} />}
              {isMine && (
                <Button variant="primary" size="sm" leadingIcon={<Pencil size={14} />} onClick={() => navigate('/me')}>
                  프로필 편집
                </Button>
              )}
            </div>
          </div>
          </div>
        </section>

        {/* 이 지점이 헤더 아래에 닿으면 탭 바가 붙는다 */}
        <div ref={sentinelRef} className="channel-sticky-sentinel" aria-hidden="true" />
        <div className={`channel-tabbar ${stuck ? 'is-stuck' : ''}`}>
          <div className="channel-tabbar-inner">
            <div className="channel-tabbar-identity" aria-hidden={!stuck}>
              <Avatar src={data.avatarUrl} name={data.nickname} size={28} />
              <span className="channel-tabbar-name">{data.nickname}</span>
            </div>
            <div className="channel-tabs" role="tablist" aria-label="채널 메뉴">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  id={`channel-tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls={`channel-panel-${t.id}`}
                  className={`channel-tab ${tab === t.id ? 'is-active' : ''}`}
                  onClick={() => selectTab(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {tab === 'playlists' && playlists.length > 1 && (
              <div className="channel-sort" role="group" aria-label="정렬">
                {SORTS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`channel-sort-btn ${sort === s.id ? 'is-active' : ''}`}
                    aria-pressed={sort === s.id}
                    onClick={() => setSort(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {tab === 'playlists' ? (
          <section
            id="channel-panel-playlists"
            role="tabpanel"
            aria-labelledby="channel-tab-playlists"
            className="channel-panel"
          >
            {playlists.length > 0 ? (
              // key: 정렬을 바꿀 때도 카드가 순서대로 다시 나타나게 한다
              <div className="playlist-folder-grid channel-grid" key={sort}>
                {playlists.map((pl, i) => (
                  <div key={pl.id} className="channel-grid-item" style={{ '--enter-i': Math.min(i, 9) }}>
                    <SharedPlaylistCard
                      likeCount={pl.likeCount || 0}
                      playlist={pl}
                      onSelectPlaylist={openPlaylistInSidebar}
                      onPlayPlaylist={playPlaylist}
                      onAddPlaylistToQueue={(p) => (p.tracks?.length ? addToQueue(p.tracks, 'end') : showToast('대기열에 추가할 곡이 없습니다'))}
                      canCopyLink
                      showAuthor={false}
                      // 채널 주인이 만든 것뿐이라 만든 사람 대신 만든 시점을 보여 준다
                      subText={pl.createdAt ? (
                        <span className="channel-card-date" title={fullDate(pl.createdAt)}>
                          {relativeTime(pl.createdAt)}
                        </span>
                      ) : undefined}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <p className="acct-empty">
                {isMine
                  ? '아직 공개한 플레이리스트가 없습니다. 사이드바에서 플레이리스트 메뉴의 ‘공유하기’를 눌러 보세요.'
                  : '아직 공개한 플레이리스트가 없습니다.'}
              </p>
            )}
          </section>
        ) : (
          <section
            id="channel-panel-about"
            role="tabpanel"
            aria-labelledby="channel-tab-about"
            className="channel-panel channel-about"
          >
            <ul className="channel-about-stats">
              <li><ListMusic size={16} aria-hidden="true" /><strong>{data.stats.playlists.toLocaleString()}</strong><span>공개 플레이리스트</span></li>
              <li><Music size={16} aria-hidden="true" /><strong>{data.stats.tracks.toLocaleString()}</strong><span>담긴 곡</span></li>
              <li><Heart size={16} aria-hidden="true" /><strong>{data.stats.likes.toLocaleString()}</strong><span>받은 좋아요</span></li>
              {isMine && (
                <li><Users size={16} aria-hidden="true" /><strong>{(data.stats.followers || 0).toLocaleString()}</strong><span>팔로워</span></li>
              )}
              {joined && (
                <li><CalendarDays size={16} aria-hidden="true" /><strong>{joined}</strong><span>가입</span></li>
              )}
            </ul>
            <div className="channel-about-link">
              <span className="channel-about-url">{channelUrl(data.handle).replace(/^https?:\/\//, '')}</span>
              <Button variant="secondary" size="sm" leadingIcon={<Link2 size={14} />} onClick={copyLink}>
                링크 복사
              </Button>
            </div>
          </section>
        )}
      </div>
      {isMine && (
        <FollowListModal
          handle={data.handle}
          kind={followList}
          onKindChange={setFollowList}
          onClose={() => setFollowList(null)}
          stats={data.stats}
        />
      )}
    </div>
  );
}
