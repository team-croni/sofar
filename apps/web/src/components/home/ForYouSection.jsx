import React, { useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Play, Shuffle, ListPlus } from 'lucide-react';
import TrackCard from './TrackCard';
import HScrollSection from './HScrollSection';
import { useHomePanel } from '../../hooks/useHomePanel';
import { useHomeRecommendations } from '../../hooks/useHomeRecommendations';
import { markNextPlayAttribution } from '../../utils/listeningTelemetry';
import { sendNotInterested } from '../../utils/playlistSignals';

const SKELETON_SHELVES = 2;
const SKELETON_CARDS = 8;
const REVEAL_DURATION_MS = 900;

// 이미 카드를 순서대로 띄운 목록 (`응답 ID:목록 ID`). 다른 화면에 갔다 와도 같은 추천이면 다시 움직이지 않는다
const revealedShelves = new Set();

function ForYouSkeleton({ title }) {
  return (
    <>
      {Array.from({ length: SKELETON_SHELVES }, (_, shelf) => (
        <section key={shelf} className="home-section" aria-hidden="true">
          <div className="section-header">
            <div className="section-title-group">
              {shelf === 0
                ? <h3 className="section-title">{title}</h3>
                : <span className="foryou-skeleton-line foryou-skeleton-block" style={{ width: 180, height: 22 }} />}
            </div>
          </div>
          <div className="foryou-skeleton-row">
            {Array.from({ length: SKELETON_CARDS }, (__, i) => (
              <div key={i} className="media-card track-card foryou-shelf-card foryou-card--skeleton">
                <div className="media-card__cover-wrap">
                  <div className="media-card__cover foryou-skeleton-block" />
                </div>
                <div className="media-card__meta">
                  <span className="foryou-skeleton-line foryou-skeleton-block" style={{ width: '72%', height: 14 }} />
                  <span className="foryou-skeleton-line foryou-skeleton-block" style={{ width: '46%', height: 11 }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}

/** 예전 서버 응답(목록 없음)일 때: 추천 곡을 한 줄로 */
function fallbackShelves(items, title) {
  return [
    { id: 'mix', title, type: 'track', itemIds: items.filter((i) => i.type === 'track').map((i) => i.id) },
  ];
}

/** 한 목록이 화면에 실제로 보였을 때 한 번만 노출을 기록한다 (홈 플레이리스트 '추천' 탭도 사용) */
export function useShelfImpression(ref, key, items, logEvent) {
  const loggedRef = useRef(new Set());
  useEffect(() => {
    const node = ref.current;
    if (!node || !key || items.length === 0 || loggedRef.current.has(key)) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        loggedRef.current.add(key);
        logEvent('impression', items.map((item, position) => ({ item, position })));
        observer.disconnect();
      }
    }, { threshold: 0.2 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref, key, items, logEvent]);
}

/**
 * 목록마다 따로, 스크롤해서 그 목록이 화면에 들어올 때 카드를 왼쪽부터 순서대로 띄운다.
 * pending(보이길 기다림, 카드 숨김) → revealing(나타나는 중) → done
 */
function useShelfReveal(ref, key) {
  const [state, setState] = useState(() => (key && !revealedShelves.has(key) ? 'pending' : 'done'));
  useEffect(() => {
    if (!key || revealedShelves.has(key)) {
      setState('done');
      return undefined;
    }
    const node = ref.current;
    if (!node) return undefined;
    setState('pending');
    let timer;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        revealedShelves.add(key);
        setState('revealing');
        timer = setTimeout(() => setState('done'), REVEAL_DURATION_MS);
        observer.disconnect();
      }
    }, { threshold: 0.25 });
    observer.observe(node);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [ref, key]);
  return state;
}

function ForYouShelf({ shelf, requestId, logEvent, renderItem, actions, onTitleClick }) {
  const ref = useRef(null);
  const key = requestId && `${requestId}:${shelf.id}`;
  useShelfImpression(ref, key, shelf.items, logEvent);
  const reveal = useShelfReveal(ref, key);
  return (
    <div
      ref={ref}
      className={`foryou-shelf ${reveal === 'pending' ? 'is-reveal-pending' : ''} ${reveal === 'revealing' ? 'is-revealing' : ''}`}
    >
      <HScrollSection title={shelf.title} actions={actions} onTitleClick={onTitleClick}>
        {shelf.items.map((item, position) => renderItem(shelf, item, position))}
      </HScrollSection>
    </div>
  );
}

/**
 * 홈 하단 추천: 서버가 나눠 준 곡 목록(자주 듣는 아티스트, 비슷한 곡, 취향 저격 믹스, 지금 인기 …)을
 * 받은 순서대로 한 줄씩 보여 준다. 앞 목록일수록 취향에 더 가깝다.
 * 플레이리스트 목록('listeners')은 위쪽 플레이리스트 섹션의 '추천' 탭에서 보여 준다.
 */
export default function ForYouSection() {
  const {
    playTrack,
    handleAddQueue,
    showToast,
    isTrackCurrent,
    setActiveSharedPlaylist,
    setPlayingSource,
    addToQueue,
    isShuffleFor,
    toggleShuffleFor,
    openSharedPlaylistInSidebar,
  } = useHomePanel();
  const { data, items, shelves, personalized, isLoading, logEvent } = useHomeRecommendations();
  const [hiddenIds, setHiddenIds] = useState(() => new Set());
  const fallbackTitle = personalized ? '취향 저격 추천' : '이런 음악은 어때요?';

  const visibleShelves = useMemo(() => {
    const byId = new Map(items.map((item) => [item.id, item]));
    const source = shelves.length > 0 ? shelves : fallbackShelves(items, fallbackTitle);
    return source
      .filter((shelf) => shelf.type === 'track')
      .map((shelf) => ({
        ...shelf,
        items: shelf.itemIds
          .map((id) => byId.get(id))
          .filter((item) => item && item.track && !hiddenIds.has(item.id)),
      }))
      .filter((shelf) => shelf.items.length > 0);
  }, [items, shelves, hiddenIds, fallbackTitle]);

  const requestId = data?.requestId;

  if (!isLoading && visibleShelves.length === 0) return null;

  const attribute = (shelf, item, position) => {
    logEvent('click', [{ item, position }]);
    markNextPlayAttribution({
      sourceId: `recommend-${shelf.id}`,
      recAlgo: data?.algo,
      recRequestId: data?.requestId,
    });
  };

  // 목록 안의 곡을 누르면 그 목록 전체를 이어서 재생한다
  // 목록 하나를 재생 목록(사이드바·재생 출처)으로 쓸 때의 모양
  const contextOf = (shelf) => ({
    id: `recommend-${shelf.id}`,
    title: shelf.title,
    tracks: shelf.items.map((i) => i.track),
    isChartContext: true,
    isRecommendContext: true,
  });

  const playRecommendedTrack = (shelf, item, position) => {
    attribute(shelf, item, position);
    const context = contextOf(shelf);
    playTrack(item.track, context.tracks);
    setActiveSharedPlaylist?.(context);
    setPlayingSource?.({ type: 'shared', data: context });
  };

  // ── 목록 머리글 버튼: '뜨고 있는 음악'과 같은 전체 재생 · 셔플 · 대기열 추가, 제목을 누르면 사이드바에 목록 ──
  const playShelf = (shelf, startIndex) => {
    const context = contextOf(shelf);
    const item = shelf.items[startIndex];
    attribute(shelf, item, startIndex);
    openSharedPlaylistInSidebar?.(context);
    setPlayingSource?.({ type: 'shared', data: context });
    playTrack(item.track, context.tracks);
  };

  const playShelfAll = (shelf) => {
    playShelf(shelf, 0);
    showToast(`'${shelf.title}' ${shelf.items.length}곡 전체 재생`);
  };

  const shuffleKeyOf = (shelf) => `shared_recommend-${shelf.id}`;

  const toggleShelfShuffle = (shelf) => {
    const next = !isShuffleFor?.(shuffleKeyOf(shelf));
    toggleShuffleFor?.(shuffleKeyOf(shelf), next);
    if (!next) {
      showToast('셔플 재생 해제');
      return;
    }
    playShelf(shelf, Math.floor(Math.random() * shelf.items.length));
    showToast(`'${shelf.title}' ${shelf.items.length}곡 셔플 재생`);
  };

  const addShelfToQueue = (shelf) => {
    addToQueue(shelf.items.map((i) => i.track), 'end');
  };

  const openShelfInSidebar = (shelf) => {
    const context = contextOf(shelf);
    if (openSharedPlaylistInSidebar) openSharedPlaylistInSidebar(context);
    else setActiveSharedPlaylist?.(context);
  };

  const shelfActions = (shelf) => {
    const shuffleOn = isShuffleFor ? isShuffleFor(shuffleKeyOf(shelf)) : false;
    return (
      <div className="section-title-actions">
        <button
          className="section-header-action-btn"
          onClick={() => playShelfAll(shelf)}
          title="전체 재생"
          aria-label={`${shelf.title} 전체 재생`}
        >
          <Play size={15} />
        </button>
        <button
          className={`section-header-action-btn ${shuffleOn ? 'active' : ''}`}
          onClick={() => toggleShelfShuffle(shelf)}
          title={shuffleOn ? '셔플 재생 켬' : '셔플 재생'}
          aria-label={`${shelf.title} 셔플 재생`}
        >
          <Shuffle size={15} />
        </button>
        <button
          className="section-header-action-btn"
          onClick={() => addShelfToQueue(shelf)}
          title="대기열 추가"
          aria-label={`${shelf.title} 대기열 추가`}
        >
          <ListPlus size={15} />
        </button>
      </div>
    );
  };

  // '관심 없음': 바로 화면에서 빼고, 다음 추천부터 반영되도록 서버에 기록
  const hideItem = async (item, position) => {
    setHiddenIds((prev) => new Set(prev).add(item.id));
    logEvent('click', [{ item, position }]);
    try {
      await sendNotInterested({
        itemType: 'track',
        itemId: item.itemId,
        artist: item.track?.custom_artist,
      });
      showToast('이 추천은 더 이상 표시하지 않습니다.');
    } catch (error) {
      setHiddenIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
      showToast(error.message || '요청을 처리하지 못했습니다.');
    }
  };

  const notInterestedOption = (item, position) => ({
    label: '관심 없음',
    icon: <EyeOff size={15} />,
    onClick: (e) => {
      e?.stopPropagation();
      hideItem(item, position);
    },
  });

  // 목록 제목이 이미 이유를 말해 주는 줄(아티스트·비슷한 곡·인기)에서는 카드의 추천 이유를 숨긴다
  const reasonFor = (shelf, item) => (
    shelf.id === 'mix' && item.reason !== shelf.title ? item.reason : undefined
  );

  const renderItem = (shelf, item, position) => (
    <TrackCard
      key={item.id}
      className="foryou-shelf-card"
      track={item.track}
      isPlaying={isTrackCurrent(item.track)}
      reason={reasonFor(shelf, item)}
      onPlay={() => playRecommendedTrack(shelf, item, position)}
      onAddQueue={handleAddQueue}
      extraOptions={[notInterestedOption(item, position)]}
      draggable
    />
  );

  return (
    <div
      className="foryou-shelves"
    >
      {isLoading ? (
        <ForYouSkeleton title={fallbackTitle} />
      ) : (
        visibleShelves.map((shelf) => (
          <ForYouShelf
            key={shelf.id}
            shelf={shelf}
            requestId={requestId}
            logEvent={logEvent}
            renderItem={renderItem}
            actions={shelfActions(shelf)}
            onTitleClick={() => openShelfInSidebar(shelf)}
          />
        ))
      )}
    </div>
  );
}
