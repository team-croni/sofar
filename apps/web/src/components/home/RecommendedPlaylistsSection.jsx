import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Play, ListPlus, Link2, EyeOff } from 'lucide-react';
import { useHomePanel } from '../../hooks/useHomePanel';
import { useHomeRecommendations } from '../../hooks/useHomeRecommendations';
import { markNextPlayAttribution } from '../../utils/listeningTelemetry';
import { isShareablePlaylistId, copyPlaylistShareUrl } from '../../utils/shareLink';
import { sendNotInterested } from '../../utils/playlistSignals';
import { usePlaylistLikeCounts } from '../../hooks/usePlaylistLikeCounts';
import PlaylistCard from '../playlist/PlaylistCard';
import SharedPlaylistCard from './SharedPlaylistCard';
import { useShelfImpression } from './ForYouSection';

// 추천: 사용자들이 공유한 플레이리스트와 sofar 플레이리스트 중 추천용(추천 분류·추천 탭에도 노출·외부 피드)을 취향순으로 (서버 추천 목록 'listeners')
// 장르·테마: sofar가 만든 플레이리스트. 예전 '상황' 분류는 테마로 합쳤다
const TABS = [
  { id: 'listeners', label: '추천' },
  { id: 'genre', label: '장르' },
  { id: 'theme', label: '테마' },
];

const LISTENER_SHELF_ID = 'listeners';
const MIN_RECOMMENDED_DEFAULT = 12;
const SKELETON_COUNT = 8;

function ListenerSkeleton() {
  return Array.from({ length: SKELETON_COUNT }, (_, i) => (
    <div key={i} className="media-card playlist-card foryou-card--skeleton" aria-hidden="true">
      <div className="media-card__cover-wrap">
        <div className="media-card__cover foryou-skeleton-block" />
      </div>
      <div className="media-card__meta">
        <span className="foryou-skeleton-line foryou-skeleton-block" style={{ width: '72%', height: 14 }} />
        <span className="foryou-skeleton-line foryou-skeleton-block" style={{ width: '46%', height: 11 }} />
      </div>
    </div>
  ));
}

export default function RecommendedPlaylistsSection() {
  const {
    categoryPlaylists,
    playTrack,
    addToQueue,
    showToast,
    activeSharedPlaylist,
    setPlayingSource,
    openSharedPlaylistInSidebar,
  } = useHomePanel();
  const { data, items, shelves, isLoading, logEvent } = useHomeRecommendations();
  const [activeTab, setActiveTab] = useState(null);
  const [hiddenIds, setHiddenIds] = useState(() => new Set());
  const gridRef = useRef(null);

  const playlists = useMemo(() => (categoryPlaylists || []).map((playlist) => ({
    ...playlist,
    // 'recommend'(추천 전용)는 장르·테마 탭에 넣지 않는다. 추천 탭은 서버 추천 목록이 채운다
    category: playlist.category === 'genre' || playlist.category === 'recommend'
      ? playlist.category
      : 'theme',
    playlistSource: 'category',
  })), [categoryPlaylists]);

  const listenerItems = useMemo(() => {
    const shelf = shelves.find((s) => s.id === LISTENER_SHELF_ID);
    if (!shelf) return [];
    const byId = new Map(items.map((item) => [item.id, item]));
    return shelf.itemIds
      .map((id) => byId.get(id))
      .filter((item) => item?.playlist && !hiddenIds.has(item.id));
  }, [items, shelves, hiddenIds]);

  // 좋아요 수는 추천 응답(서버에서 몇 분 캐시)이 아니라 따로 바로 받아 온다.
  // 누가 좋아요를 누르면 사이드바처럼 카드에도 곧바로 반영되게 (누른 사람은 PlaylistSignalsBar가 이 값을 새로 받게 한다)
  const liveLikeCounts = usePlaylistLikeCounts(listenerItems.map((item) => item.playlist.id));
  const likeCountOf = (playlist) => liveLikeCounts[String(playlist.id)] ?? playlist.likeCount ?? 0;

  // 로딩 중에는 추천 탭을 그대로 두고, 받았는데 비어 있으면 탭을 숨긴다
  const tabs = TABS.filter((tab) => {
    if (tab.id === 'listeners') return isLoading || listenerItems.length > 0;
    return playlists.some((playlist) => playlist.category === tab.id);
  });
  // 추천 목록이 12개 미만이면 기본 활성 탭을 장르 탭으로 둔다
  const defaultTab = !isLoading
    && listenerItems.length < MIN_RECOMMENDED_DEFAULT
    && tabs.some((tab) => tab.id === 'genre')
    ? 'genre'
    : 'listeners';
  useEffect(() => {
    if (activeTab !== null || isLoading) return;
    setActiveTab(defaultTab);
  }, [activeTab, isLoading, defaultTab]);
  const resolvedTab = activeTab ?? defaultTab;
  const currentTab = tabs.some((tab) => tab.id === resolvedTab) ? resolvedTab : tabs[0]?.id;
  const isListenerTab = currentTab === 'listeners';

  useShelfImpression(
    gridRef,
    isListenerTab && data?.requestId ? `${data.requestId}:${LISTENER_SHELF_ID}` : null,
    listenerItems,
    logEvent,
  );

  if (tabs.length === 0) return null;

  const filteredPlaylists = playlists.filter((playlist) => playlist.category === currentTab);

  const handleSelectPlaylist = (playlist) => {
    openSharedPlaylistInSidebar?.(playlist);
    setPlayingSource?.({ type: 'shared', data: playlist });
  };

  const handlePlayPlaylist = (playlist) => {
    if (!playlist.tracks || playlist.tracks.length === 0) {
      showToast('플레이리스트에 곡이 없습니다.');
      return;
    }
    playTrack(playlist.tracks[0], playlist.tracks);
    openSharedPlaylistInSidebar?.(playlist);
    setPlayingSource?.({ type: 'shared', data: playlist });
    showToast(`'${playlist.title}' 재생 시작 (${playlist.tracks.length}곡)`);
  };

  const handleAddPlaylistToQueue = (playlist) => {
    const tracks = playlist.tracks || [];
    if (tracks.length > 0) {
      addToQueue(tracks, 'end');
    } else {
      showToast('대기열에 추가할 곡이 없습니다.');
    }
  };

  // ── 추천 탭: 추천 노출·클릭 기록과 '관심 없음'을 함께 쓴다 ──
  const toPlaylistObject = (item) => ({
    ...item.playlist,
    recommendKind: item.playlistKind,
    openSource: 'recommend',
  });

  const openListenerPlaylist = (item, position) => {
    logEvent('click', [{ item, position }]);
    handleSelectPlaylist(toPlaylistObject(item));
  };

  const playListenerPlaylist = (item, position) => {
    const playlist = toPlaylistObject(item);
    if (playlist.tracks?.length) {
      logEvent('click', [{ item, position }]);
      markNextPlayAttribution({
        sourceId: item.itemId,
        recAlgo: data?.algo,
        recRequestId: data?.requestId,
      });
    }
    handlePlayPlaylist(playlist);
  };

  const hideListenerPlaylist = async (item, position) => {
    setHiddenIds((prev) => new Set(prev).add(item.id));
    logEvent('click', [{ item, position }]);
    try {
      await sendNotInterested({ itemType: item.playlistKind, itemId: item.itemId });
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

  const listenerMenu = (item, position) => [
    {
      label: '대기열 추가',
      icon: <ListPlus size={16} />,
      onClick: (e) => {
        e?.stopPropagation();
        handleAddPlaylistToQueue(item.playlist);
      },
    },
    {
      label: '전체 재생',
      icon: <Play size={16} />,
      onClick: (e) => {
        e?.stopPropagation();
        playListenerPlaylist(item, position);
      },
    },
    ...(isShareablePlaylistId(item.playlist.id) ? [{
      label: '링크 복사',
      icon: <Link2 size={16} />,
      onClick: async (e) => {
        e?.stopPropagation();
        const ok = await copyPlaylistShareUrl(item.playlist.id);
        showToast(ok ? '공유 링크가 복사되었습니다.' : '링크를 복사하지 못했습니다.');
      },
    }] : []),
    {
      label: '관심 없음',
      icon: <EyeOff size={15} />,
      onClick: (e) => {
        e?.stopPropagation();
        hideListenerPlaylist(item, position);
      },
    },
  ];

  const isActive = (playlist) => activeSharedPlaylist
    && String(activeSharedPlaylist.id) === String(playlist.id);

  const renderListenerTab = () => {
    if (isLoading) return <ListenerSkeleton />;
    return listenerItems.map((item, position) => (
      <PlaylistCard
        key={item.id}
        playlist={item.playlist}
        likeCount={likeCountOf(item.playlist)}
        isActive={isActive(item.playlist)}
        onOpen={() => openListenerPlaylist(item, position)}
        menuOptions={listenerMenu(item, position)}
      />
    ));
  };

  return (
    <section className="home-section home-section--recommended">
      <div className="section-header">
        <div className="section-title-group">
          <h3 className="section-title">플레이리스트</h3>
        </div>
        <div className="category-filter-tabs" role="tablist" aria-label="플레이리스트 종류">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={currentTab === tab.id}
              className={`category-tab-btn ${currentTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>
      <div ref={gridRef} key={currentTab} className="playlist-folder-grid" role="tabpanel">
        {isListenerTab ? renderListenerTab() : filteredPlaylists.map((playlist) => (
          <SharedPlaylistCard
            key={`${playlist.playlistSource}-${playlist.id}`}
            playlist={playlist}
            isActive={isActive(playlist)}
            onSelectPlaylist={handleSelectPlaylist}
            onPlayPlaylist={handlePlayPlaylist}
            onAddPlaylistToQueue={handleAddPlaylistToQueue}
          />
        ))}
      </div>
    </section>
  );
}
