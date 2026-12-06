import { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAudio } from '../../contexts/AudioContext';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../contexts/AuthContext';
import { Trash2, Plus, ChevronLeft, Music, MoreVertical, MoreHorizontal, Pencil, ListPlus, ListMusic, Search, Home, Headphones, Share2, Link2, Play, Shuffle, TvMinimal, LayoutGrid, Loader2 } from 'lucide-react';

import { useQueryClient } from '@tanstack/react-query';

// 새로 추출한 서브 컴포넌트 & 유틸 임포트
import TrackRowItem from './TrackRowItem';
import QueueRowItem from './QueueRowItem';
import TrackThumbnail from './TrackThumbnail';
import PlaylistCard from './PlaylistCard';
import PlaylistSignalsBar from './PlaylistSignalsBar';
import { supportsPlaylistSignals } from '../../utils/playlistSignals';
import { usePlaylistLikeCounts } from '../../hooks/usePlaylistLikeCounts';
import { extractMetadataWithLocalLLM, cleanYoutubeMetadata, searchYoutube, fetchVideoDurations } from '../../utils/youtube';
import { durationCache } from '../../utils/durationCache';
import { extractTracksFromDragData, handleTrackDragStart, isInteractiveDragTarget, createCustomDragGhost } from '../../utils/dragUtils';
import { isMatchTrack } from '../../utils/trackUtils';
import { isShareablePlaylistId, copyPlaylistShareUrl } from '../../utils/shareLink';
import { Button, Logo, Dropdown } from '../ui';
import './PlaylistManager.css';

// TanStack Query Hooks
import { 
  usePlaylistsQuery, 
  usePlaylistPreviewsQuery, 
  useCreatePlaylistMutation, 
  useUpdatePlaylistMutation, 
  useDeletePlaylistMutation,
  useReorderPlaylistsMutation,
} from '../../hooks/usePlaylists';
import { 
  usePlaylistTracksQuery, 
  useAddTracksMutation,
  useDeleteTrackMutation,
  useClearPlaylistTracksMutation,
  useReorderTracksMutation
} from '../../hooks/useTracks';
import PlaylistModal from './PlaylistModal';
import { PlaylistCoverImage, coverImageSrc } from '@sofar/ui';
import { hasCustomTheme } from '../../utils/nowPlayingTheme';
import { getStaggerStyle } from '../../utils/animation';

const SELECTED_PLAYLIST_STORAGE_KEY = 'sofar_selected_playlist_id';
const SELECTED_PLAYLIST_TITLE_STORAGE_KEY = 'sofar_selected_playlist_title';

// 사이드바 화면 전환 시간. PlaylistManager.css의 header-fade · grid/detail zoom(0.16s)과 같아야 한다.
const VIEW_TRANSITION_MS = 160;
// 처음 목록이 뜰 때 카드가 하나씩 나타나는 효과(stagger-fade-item)가 끝나는 시간 (최대 지연 216ms + 1s)
const GRID_INTRO_MS = 1300;

// 설정의 '동작 줄이기' 또는 시스템 동작 줄이기가 켜져 있으면 전환 애니메이션을 기다리지 않는다
function prefersReducedMotion() {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('reduce-motion')
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

function viewTransitionMs() {
  return prefersReducedMotion() ? 0 : VIEW_TRANSITION_MS;
}

// 나가는 애니메이션이 끝난 뒤(동작 줄이기면 바로) 화면을 바꾼다
function afterViewTransition(fn) {
  const ms = viewTransitionMs();
  if (ms === 0) fn();
  else setTimeout(fn, ms);
}

export default function PlaylistManager() {
  const { user, loading: isAuthLoading } = useAuth();
  const { 
    setPlaylist, 
    queue, setQueue, 
    currentTrack, playTrack, 
    isPlaying, togglePlay, showToast,
    isShuffleFor, toggleShuffleFor,
    activeSharedPlaylist, setActiveSharedPlaylist,
    playingSource, setPlayingSource,
    showVideoInVinyl, isLyricsExpanded, triggerReturnToVinyl
  } = useAudio();

  const navigate = useNavigate();
  const location = useLocation();
  const isNowPlayingPage = location.pathname === '/now' || location.pathname === '/now-playing';
  const displayInVinyl = showVideoInVinyl && !isLyricsExpanded && isNowPlayingPage;

  // TanStack Queries & Mutations
  const queryClient = useQueryClient();
  const { data: playlists = [], isLoading: isPlaylistsLoading } = usePlaylistsQuery();
  const { data: playlistPreviews = {} } = usePlaylistPreviewsQuery();

  useEffect(() => {
    const handleTracksUpdated = () => {
      queryClient.invalidateQueries({ queryKey: ['tracks'] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
    };
    const handlePlaylistsUpdated = () => {
      queryClient.invalidateQueries({ queryKey: ['playlists'] });
      queryClient.invalidateQueries({ queryKey: ['playlist-previews'] });
    };
    window.addEventListener('tracks-updated', handleTracksUpdated);
    window.addEventListener('playlists-updated', handlePlaylistsUpdated);
    return () => {
      window.removeEventListener('tracks-updated', handleTracksUpdated);
      window.removeEventListener('playlists-updated', handlePlaylistsUpdated);
    };
  }, [queryClient]);

  // 새로고침 후에도 마지막으로 열어둔 플레이리스트를 유지 (사이드바는 라우트와 독립된 패널이므로 URL 대신 저장소 사용)
  const [selectedPlaylistId, setSelectedPlaylistId] = useState(() => {
    try {
      return localStorage.getItem(SELECTED_PLAYLIST_STORAGE_KEY) || null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    try {
      if (selectedPlaylistId) {
        localStorage.setItem(SELECTED_PLAYLIST_STORAGE_KEY, String(selectedPlaylistId));
      } else {
        localStorage.removeItem(SELECTED_PLAYLIST_STORAGE_KEY);
        localStorage.removeItem(SELECTED_PLAYLIST_TITLE_STORAGE_KEY);
      }
    } catch {
      // 저장소 접근 불가 환경 대비
    }
  }, [selectedPlaylistId]);

  // 새로고침 직후 플레이리스트 목록 로딩 전에도 제목을 바로 표시하기 위해 제목도 함께 보관
  const [cachedSelectedTitle] = useState(() => {
    try {
      return localStorage.getItem(SELECTED_PLAYLIST_TITLE_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const selectedPlaylistTitle = playlists.find(p => String(p.id) === String(selectedPlaylistId))?.title;
  useEffect(() => {
    if (!selectedPlaylistId || !selectedPlaylistTitle) return;
    try {
      localStorage.setItem(SELECTED_PLAYLIST_TITLE_STORAGE_KEY, selectedPlaylistTitle);
    } catch {
      // ignore
    }
  }, [selectedPlaylistId, selectedPlaylistTitle]);
  const restoredSelectedIdRef = useRef(selectedPlaylistId);
  const selectedHeaderTitle = selectedPlaylistTitle
    || ((isAuthLoading || isPlaylistsLoading)
      ? (String(selectedPlaylistId) === String(restoredSelectedIdRef.current) ? cachedSelectedTitle : '')
      : '플레이리스트');

  // 복원한 플레이리스트가 삭제되었거나 다른 계정의 것이면 목록 화면으로 되돌림 (최초 로드 시 1회만 검사)
  const restoredSelectionCheckedRef = useRef(false);
  useEffect(() => {
    if (restoredSelectionCheckedRef.current) return;
    if (isAuthLoading || isPlaylistsLoading) return;
    restoredSelectionCheckedRef.current = true;
    if (selectedPlaylistId && !playlists.some(p => String(p.id) === String(selectedPlaylistId))) {
      setSelectedPlaylistId(null);
    }
  }, [isAuthLoading, isPlaylistsLoading, playlists, selectedPlaylistId]);
  const { 
    data: fetchedTracks = [], 
    isLoading: isTracksLoading, 
  } = usePlaylistTracksQuery(selectedPlaylistId);

  const createPlaylistMutation = useCreatePlaylistMutation();
  const updatePlaylistMutation = useUpdatePlaylistMutation();
  const deletePlaylistMutation = useDeletePlaylistMutation();
  const reorderPlaylistsMutation = useReorderPlaylistsMutation();
  const addTracksMutation = useAddTracksMutation();
  const deleteTrackMutation = useDeleteTrackMutation();
  const clearPlaylistTracksMutation = useClearPlaylistTracksMutation();
  const reorderTracksMutation = useReorderTracksMutation();

  const [pendingFolderId, setPendingFolderId] = useState(null);
  const [batchAddingInfo, setBatchAddingInfo] = useState(null);
  const isAddingBatchTracks = addTracksMutation.isPending || !!batchAddingInfo;

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [activeTab, setActiveTab] = useState('playlists');

  // 플레이리스트 수정 관련 상태
  const [editingPlaylist, setEditingPlaylist] = useState(null);

  // 드래그앤드랍 위치 표시 및 이동 상태
  const [draggedIndex, setDraggedIndex] = useState(null);
  const [dragOverInfo, setDragOverInfo] = useState(null);

  // 플레이리스트 내부 곡 순서 드래그앤드랍 상태
  const [draggedPlaylistTrackIndex, setDraggedPlaylistTrackIndex] = useState(null);
  const [dragOverPlaylistTrackInfo, setDragOverPlaylistTrackInfo] = useState(null);

  // 플레이리스트 폴더 화면 전환 애니메이션 상태
  const [enteringFolderId, setEnteringFolderId] = useState(null);
  const [isEnteringDetail, setIsEnteringDetail] = useState(false);
  const [isExitingDetail, setIsExitingDetail] = useState(false);
  const [isEnteringFromDetail, setIsEnteringFromDetail] = useState(false);
  // 들어가는 효과(상세 줌인 / 목록 줌인)는 여러 곳에서 켜므로 타이머를 하나로 관리한다
  const enterDetailTimerRef = useRef(null);
  const enterGridTimerRef = useRef(null);
  const playEnterDetail = useCallback(() => {
    clearTimeout(enterDetailTimerRef.current);
    setIsEnteringDetail(true);
    enterDetailTimerRef.current = setTimeout(() => setIsEnteringDetail(false), viewTransitionMs());
  }, []);
  const playEnterGrid = useCallback(() => {
    clearTimeout(enterGridTimerRef.current);
    setIsEnteringFromDetail(true);
    enterGridTimerRef.current = setTimeout(() => setIsEnteringFromDetail(false), viewTransitionMs());
  }, []);
  useEffect(() => () => {
    clearTimeout(enterDetailTimerRef.current);
    clearTimeout(enterGridTimerRef.current);
  }, []);

  // 목록 카드가 하나씩 나타나는 효과는 처음 한 번만. 상세에서 돌아올 때는 목록 줌인만 쓴다.
  const [gridIntroDone, setGridIntroDone] = useState(false);
  useEffect(() => {
    if (gridIntroDone || playlists.length === 0) return undefined;
    const t = setTimeout(() => setGridIntroDone(true), prefersReducedMotion() ? 0 : GRID_INTRO_MS);
    return () => clearTimeout(t);
  }, [gridIntroDone, playlists.length]);

  // 하단 '대기열' 버튼은 처음 화면이 뜰 때 한 번만 등장 모션 (대기열 탭에서 돌아올 때는 생략)
  const [queueBarEntered, setQueueBarEntered] = useState(false);
  useEffect(() => {
    if (queueBarEntered) return undefined;
    // animationend가 오지 않는 경우(동작 줄이기 등)를 대비한 안전장치
    const t = setTimeout(() => setQueueBarEntered(true), 1500);
    return () => clearTimeout(t);
  }, [queueBarEntered]);

  // ── 사이드바 뷰 히스토리 스택 (Navigation History Stack) ──
  const sidebarHistoryRef = useRef([]);
  const isNavigatingBackRef = useRef(false);
  const prevViewStateRef = useRef({
    activeTab: 'playlists',
    selectedPlaylistId: null,
    activeSharedPlaylist: null,
    activeSharedPlaylistId: null,
  });

  // 뷰 스냅샷 동등 비교 헬퍼 (유효 플레이리스트 ID 기반 비교, _openedAt 무시)
  const isSameView = (a, b) => {
    if (!a || !b) return false;
    const aEffectiveId = a.selectedPlaylistId || a.activeSharedPlaylist?.id || null;
    const bEffectiveId = b.selectedPlaylistId || b.activeSharedPlaylist?.id || null;
    return (
      a.activeTab === b.activeTab &&
      String(aEffectiveId || '') === String(bEffectiveId || '')
    );
  };

  useEffect(() => {
    const currentSharedId = activeSharedPlaylist ? activeSharedPlaylist.id : null;
    const prevSharedId = prevViewStateRef.current.activeSharedPlaylistId;

    // id 기준으로 변경 여부 판단 (_openedAt 타임스탬프는 무시)
    const isStateChanged =
      prevViewStateRef.current.activeTab !== activeTab ||
      prevViewStateRef.current.selectedPlaylistId !== selectedPlaylistId ||
      prevSharedId !== currentSharedId;

    if (isStateChanged) {
      if (isNavigatingBackRef.current) {
        isNavigatingBackRef.current = false;
      } else {
        const prevSnapshot = {
          activeTab: prevViewStateRef.current.activeTab,
          selectedPlaylistId: prevViewStateRef.current.selectedPlaylistId,
          activeSharedPlaylist: prevViewStateRef.current.activeSharedPlaylist,
        };

        const currentSnapshot = {
          activeTab,
          selectedPlaylistId,
          activeSharedPlaylist,
        };

        // 이전 뷰가 현재 목적지와 동일하면 스택에 추가하지 않음
        if (!isSameView(prevSnapshot, currentSnapshot)) {
          // 스택에서 현재 목적지와 동일한 항목 제거 (목적지 중복 방지)
          // 예: A→B→A 에서 세 번째 A 클릭 시, 스택의 기존 A를 제거한 뒤 B를 push
          sidebarHistoryRef.current = sidebarHistoryRef.current.filter(
            item => !isSameView(item, currentSnapshot)
          );
          sidebarHistoryRef.current.push(prevSnapshot);
          if (sidebarHistoryRef.current.length > 20) sidebarHistoryRef.current.shift();
        }
      }

      prevViewStateRef.current = {
        activeTab,
        selectedPlaylistId,
        activeSharedPlaylist,
        activeSharedPlaylistId: currentSharedId,
      };
    }
  }, [activeTab, selectedPlaylistId, activeSharedPlaylist]);

  // 로그아웃·계정 전환 시 이전 계정의 뒤로 기록을 버린다
  const historyUserIdRef = useRef(user?.id ?? null);
  useEffect(() => {
    const currentUserId = user?.id ?? null;
    if (historyUserIdRef.current !== currentUserId) {
      historyUserIdRef.current = currentUserId;
      sidebarHistoryRef.current = [];
    }
  }, [user?.id]);

  // 사이드바 히스토리 뒤로가기 핸들러 (부드러운 전환 및 잔상/플래시 방지)
  const handleSidebarBack = () => {
    if (isExitingDetail) return;

    const stack = sidebarHistoryRef.current;

    // 현재 뷰와 실질적으로 동일한 항목(동일 플레이리스트)이 스택 상단에 남아있다면 제거
    const currentViewSnapshot = {
      activeTab,
      selectedPlaylistId,
      activeSharedPlaylist,
    };
    while (stack.length > 0 && isSameView(stack[stack.length - 1], currentViewSnapshot)) {
      stack.pop();
    }

    // 스택이 비었거나 폴더 그리드(루트)로 복귀
    const targetState = stack.length > 0
      ? stack.pop()
      : { activeTab: 'playlists', selectedPlaylistId: null, activeSharedPlaylist: null };

    const isTargetDetail = !!(targetState.selectedPlaylistId || targetState.activeSharedPlaylist);

    setIsExitingDetail(true);
    afterViewTransition(() => {
      isNavigatingBackRef.current = true;
      if (setActiveSharedPlaylist) setActiveSharedPlaylist(targetState.activeSharedPlaylist || null);
      setSelectedPlaylistId(targetState.selectedPlaylistId || null);
      setActiveTab(targetState.activeTab || 'playlists');
      setIsExitingDetail(false);

      if (isTargetDetail) playEnterDetail();
      else if ((targetState.activeTab || 'playlists') === 'playlists') playEnterGrid();
      // 대기열은 패널이 새로 그려지며 스스로 들어가는 효과를 낸다
      setTimeout(() => {
        isNavigatingBackRef.current = false;
      }, viewTransitionMs());
    });
  };

  // 내 플레이리스트 순서 바꾸기: 끌고 있는 플레이리스트, 놓을 자리(카드 앞/뒤)
  const [reorderDragId, setReorderDragId] = useState(null);
  const [reorderOver, setReorderOver] = useState(null);

  const handlePlaylistReorderStart = (e, playlist) => {
    if (isInteractiveDragTarget(e)) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('application/x-sofar-playlist-order', String(playlist.id));
    e.dataTransfer.effectAllowed = 'move';
    // 고스트는 다른 곳의 플레이리스트 끌기와 같은 모양 (커버 · 이름 · 곡 수)
    const tracks = playlistPreviews[playlist.id] || [];
    const ghostEl = createCustomDragGhost({
      custom_title: playlist.title,
      custom_artist: playlist.is_public ? '공유 중' : '비공개',
      cover: coverImageSrc(playlist.cover_url || playlist.cover) || tracks[0]?.artwork || tracks[0]?.thumbnail,
      youtube_video_id: tracks[0]?.youtube_video_id,
    }, tracks.length);
    if (ghostEl && e.dataTransfer.setDragImage) {
      e.dataTransfer.setDragImage(ghostEl, 0, 0);
      setTimeout(() => ghostEl.remove(), 0);
    }
    setReorderDragId(playlist.id);
  };

  const handlePlaylistReorderOver = (e, playlistId) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (playlistId === reorderDragId) {
      if (reorderOver) setReorderOver(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const side = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
    if (reorderOver?.id !== playlistId || reorderOver?.side !== side) {
      setReorderOver({ id: playlistId, side });
    }
  };

  const endPlaylistReorder = () => {
    setReorderDragId(null);
    setReorderOver(null);
  };

  const handlePlaylistReorderDrop = (e, playlistId) => {
    e.preventDefault();
    e.stopPropagation();
    const draggedId = reorderDragId;
    const side = reorderOver?.id === playlistId ? reorderOver.side : 'before';
    endPlaylistReorder();
    if (!draggedId || draggedId === playlistId) return;
    const ids = playlists.map((pl) => pl.id).filter((id) => id !== draggedId);
    const targetIndex = ids.indexOf(playlistId);
    if (targetIndex < 0) return;
    ids.splice(side === 'after' ? targetIndex + 1 : targetIndex, 0, draggedId);
    const unchanged = ids.every((id, i) => id === playlists[i]?.id);
    if (!unchanged) reorderPlaylistsMutation.mutate(ids);
  };

  // 홈 화면 트랙 드래그앤드롭 드롭 타겟 상태 & 핸들러
  const [dragOverFolderId, setDragOverFolderId] = useState(null);
  const [isQueueDragOver, setIsQueueDragOver] = useState(false);
  const [isBackDragOver, setIsBackDragOver] = useState(false);
  const [isDetailDragOver, setIsDetailDragOver] = useState(false);

  // 스프링 로드 폴더/대기열 자동 진입 지연 시간 (0.9초: 바로 드롭할 여유를 충분히 주며 의도적 호버 시 진입)
  const SPRING_LOAD_HOVER_DELAY_MS = 900;
  const dragHoverTimerRef = useRef(null);

  const clearDragHoverTimer = useCallback(() => {
    if (dragHoverTimerRef.current) {
      clearTimeout(dragHoverTimerRef.current);
      dragHoverTimerRef.current = null;
    }
  }, []);

  // 모든 드래그 하이라이트 상태 일괄 초기화 함수
  const resetAllDragOverStates = useCallback(() => {
    clearDragHoverTimer();
    setDragOverFolderId(null);
    setIsQueueDragOver(false);
    setIsDetailDragOver(false);
    setIsBackDragOver(false);
    setDragOverInfo(null);
    setDragOverPlaylistTrackInfo(null);
  }, [clearDragHoverTimer]);

  // 화면 전환(탭, 선택 플레이리스트, 공유 플레이리스트 등) 발생 시 모든 dragover 잔여 스타일 즉시 클리어
  useEffect(() => {
    resetAllDragOverStates();
  }, [activeTab, selectedPlaylistId, activeSharedPlaylist, resetAllDragOverStates]);

  const handleFolderDragOver = (e, folderId) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverFolderId !== folderId) {
      setDragOverFolderId(folderId);
      clearDragHoverTimer();
      dragHoverTimerRef.current = setTimeout(() => {
        resetAllDragOverStates();
        handleSelectPlaylistFolder(folderId);
      }, SPRING_LOAD_HOVER_DELAY_MS);
    } else if (!dragHoverTimerRef.current && !selectedPlaylistId && !enteringFolderId) {
      dragHoverTimerRef.current = setTimeout(() => {
        resetAllDragOverStates();
        handleSelectPlaylistFolder(folderId);
      }, SPRING_LOAD_HOVER_DELAY_MS);
    }
  };

  const handleFolderDragLeave = (e, folderId) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget && e.currentTarget.contains(e.relatedTarget)) {
      return;
    }
    if (dragOverFolderId === folderId) {
      setDragOverFolderId(null);
      clearDragHoverTimer();
    }
  };

  const handleFolderDrop = async (e, folder) => {
    e.preventDefault();
    e.stopPropagation();
    clearDragHoverTimer();
    setDragOverFolderId(null);
    try {
      const jsonStr = e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
      if (!jsonStr) return;
      const rawData = JSON.parse(jsonStr);
      const tracks = extractTracksFromDragData(rawData);
      if (!tracks || tracks.length === 0) return;

      setPendingFolderId(folder.id);
      setBatchAddingInfo({
        playlistId: folder.id,
        playlistTitle: folder.title,
        count: tracks.length,
      });

      if (tracks.length > 1) {
        showToast(`'${folder.title}'에 ${tracks.length}곡을 추가하는 중입니다...`);
      }

      const { inserted, skippedCount } = await addTracksMutation.mutateAsync({
        playlistId: folder.id,
        tracks,
      });

      if (inserted.length === 0 && skippedCount > 0) {
        if (tracks.length === 1) {
          const singleTitle = tracks[0].custom_title || tracks[0].title || tracks[0].name || tracks[0].trackName || '';
          showToast(singleTitle ? `'${singleTitle}' 곡은 '${folder.title}'에 이미 추가된 곡입니다.` : `'${folder.title}'에 이미 추가된 곡입니다.`);
        } else {
          showToast(`'${folder.title}'에 이미 모두 담겨있는 곡들입니다.`);
        }
        return;
      }

      if (inserted.length === 1) {
        const title = inserted[0].custom_title || inserted[0].title || '제목 없음';
        if (skippedCount > 0) {
          showToast(`'${title}' 1곡을 추가했습니다. (중복 ${skippedCount}곡 제외)`);
        } else {
          showToast(`'${title}' 곡을 '${folder.title}' 플레이리스트에 추가했습니다.`);
        }
      } else if (inserted.length > 1) {
        const label = rawData.name || rawData.title || `${inserted.length}곡`;
        if (skippedCount > 0) {
          showToast(`'${label}' ${inserted.length}곡을 추가했습니다. (중복 ${skippedCount}곡 제외)`);
        } else {
          showToast(`'${label}' ${inserted.length}곡을 '${folder.title}' 플레이리스트에 추가했습니다.`);
        }
      }
    } catch (err) {
      console.warn('Drop to folder failed:', err);
      showToast('플레이리스트 추가 중 오류가 발생했습니다.');
    } finally {
      setPendingFolderId(null);
      setBatchAddingInfo(null);
    }
  };

  const handleQueueDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (!isQueueDragOver) {
      setIsQueueDragOver(true);
      if (activeTab !== 'queue') {
        clearDragHoverTimer();
        dragHoverTimerRef.current = setTimeout(() => {
          resetAllDragOverStates();
          if (setActiveSharedPlaylist) setActiveSharedPlaylist(null);
          setSelectedPlaylistId(null);
          setActiveTab('queue');
        }, SPRING_LOAD_HOVER_DELAY_MS);
      }
    } else if (!dragHoverTimerRef.current && activeTab !== 'queue') {
      dragHoverTimerRef.current = setTimeout(() => {
        resetAllDragOverStates();
        if (setActiveSharedPlaylist) setActiveSharedPlaylist(null);
        setSelectedPlaylistId(null);
        setActiveTab('queue');
      }, SPRING_LOAD_HOVER_DELAY_MS);
    }
  };

  const handleQueueDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget && e.currentTarget.contains(e.relatedTarget)) {
      return;
    }
    setIsQueueDragOver(false);
    clearDragHoverTimer();
  };

  const handleQueueDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    resetAllDragOverStates();
    try {
      const jsonStr = e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
      if (!jsonStr) return;
      const rawData = JSON.parse(jsonStr);
      const tracks = extractTracksFromDragData(rawData);
      if (!tracks || tracks.length === 0) return;

      addToQueue(tracks, 'end');
    } catch (err) {
      console.warn('Drop to queue failed:', err);
    }
  };

  const handleBackDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (!isBackDragOver) {
      setIsBackDragOver(true);
    }
    if (!dragHoverTimerRef.current) {
      dragHoverTimerRef.current = setTimeout(() => {
        resetAllDragOverStates();
        handleSidebarBack();
      }, SPRING_LOAD_HOVER_DELAY_MS);
    }
  };

  const handleBackDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget && e.currentTarget.contains(e.relatedTarget)) {
      return;
    }
    setIsBackDragOver(false);
    clearDragHoverTimer();
  };

  const handleBackDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    resetAllDragOverStates();
    handleSidebarBack();
  };

  const handleDetailDragOver = (e) => {
    if (!selectedPlaylistId || activeSharedPlaylist) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    if (!isDetailDragOver) {
      setIsDetailDragOver(true);
    }
    if (dragOverPlaylistTrackInfo !== null) {
      setDragOverPlaylistTrackInfo(null);
    }
  };

  const handleDetailDragLeave = (e) => {
    if (!selectedPlaylistId || activeSharedPlaylist) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget && e.currentTarget.contains(e.relatedTarget)) {
      return;
    }
    setIsDetailDragOver(false);
    setDragOverPlaylistTrackInfo(null);
  };

  const handlePlaylistTrackDragStart = (e, index, track) => {
    setDraggedPlaylistTrackIndex(index);
    const payload = {
      ...track,
      _fromPlaylistId: selectedPlaylistId,
      _fromIndex: index,
    };
    handleTrackDragStart(e, payload);
  };

  const handlePlaylistTrackDragOver = (e, index) => {
    if (isReadOnlyShared) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';

    if (isDetailDragOver) {
      setIsDetailDragOver(false);
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relativeY = e.clientY - rect.top;
    const position = relativeY < rect.height / 2 ? 'top' : 'bottom';

    let targetIndex = index;
    let targetPosition = position;
    const displayTracks = getCurrentDetailTracks();
    if (position === 'bottom' && index < displayTracks.length - 1) {
      targetIndex = index + 1;
      targetPosition = 'top';
    }

    if (draggedPlaylistTrackIndex !== null) {
      const boundaryIndex = targetPosition === 'top' ? targetIndex : targetIndex + 1;
      const insertIndex = draggedPlaylistTrackIndex < boundaryIndex ? boundaryIndex - 1 : boundaryIndex;

      if (insertIndex === draggedPlaylistTrackIndex) {
        if (dragOverPlaylistTrackInfo !== null) {
          setDragOverPlaylistTrackInfo(null);
        }
        return;
      }
    }

    if (
      !dragOverPlaylistTrackInfo ||
      dragOverPlaylistTrackInfo.index !== targetIndex ||
      dragOverPlaylistTrackInfo.position !== targetPosition
    ) {
      setDragOverPlaylistTrackInfo({ index: targetIndex, position: targetPosition });
    }
  };

  const handlePlaylistTrackDragEnd = () => {
    setDraggedPlaylistTrackIndex(null);
    setDragOverPlaylistTrackInfo(null);
    setIsDetailDragOver(false);
  };

  const handlePlaylistTrackDrop = async (e, targetIndex) => {
    if (isReadOnlyShared || !selectedPlaylistId) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDetailDragOver(false);

    const currentDetailTracks = getCurrentDetailTracks();

    // 드롭 위치 계산 (dragOverPlaylistTrackInfo가 가리키는 정확한 위치 사용)
    let calculatedTargetIndex = targetIndex;
    if (dragOverPlaylistTrackInfo) {
      calculatedTargetIndex = dragOverPlaylistTrackInfo.position === 'bottom'
        ? dragOverPlaylistTrackInfo.index + 1
        : dragOverPlaylistTrackInfo.index;
    }

    // 1) 같은 플레이리스트 내부 아이템 순서 변경
    if (draggedPlaylistTrackIndex !== null) {
      let insertIndex = draggedPlaylistTrackIndex;
      if (dragOverPlaylistTrackInfo) {
        const boundaryIndex = dragOverPlaylistTrackInfo.position === 'top' ? dragOverPlaylistTrackInfo.index : dragOverPlaylistTrackInfo.index + 1;
        insertIndex = draggedPlaylistTrackIndex < boundaryIndex ? boundaryIndex - 1 : boundaryIndex;
      } else if (targetIndex !== undefined && targetIndex !== null) {
        insertIndex = targetIndex;
      }

      setDraggedPlaylistTrackIndex(null);
      setDragOverPlaylistTrackInfo(null);

      if (draggedPlaylistTrackIndex !== insertIndex) {
        const newTracks = [...currentDetailTracks];
        const [movedItem] = newTracks.splice(draggedPlaylistTrackIndex, 1);
        const finalInsert = Math.max(0, Math.min(insertIndex, newTracks.length));
        newTracks.splice(finalInsert, 0, movedItem);

        // TanStack Query 캐시 즉각 낙관적 갱신
        queryClient.setQueriesData({ queryKey: ['tracks', selectedPlaylistId] }, newTracks);
        reorderTracksMutation.mutate({ playlistId: selectedPlaylistId, reorderedTracks: newTracks });
      }
      return;
    }

    // 2) 외부 드롭 또는 rawData 기반 처리
    setDraggedPlaylistTrackIndex(null);
    setDragOverPlaylistTrackInfo(null);

    try {
      const jsonStr = e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
      if (!jsonStr) return;
      const rawData = JSON.parse(jsonStr);

      // 같은 플레이리스트에서 온 곡인 경우 (순서 이동)
      if (rawData?._fromPlaylistId === selectedPlaylistId && typeof rawData?._fromIndex === 'number') {
        const fromIndex = rawData._fromIndex;
        let insertIndex = calculatedTargetIndex ?? fromIndex;
        if (fromIndex !== insertIndex) {
          const newTracks = [...currentDetailTracks];
          const [movedItem] = newTracks.splice(fromIndex, 1);
          const finalInsert = Math.max(0, Math.min(insertIndex, newTracks.length));
          newTracks.splice(finalInsert, 0, movedItem);

          queryClient.setQueriesData({ queryKey: ['tracks', selectedPlaylistId] }, newTracks);
          reorderTracksMutation.mutate({ playlistId: selectedPlaylistId, reorderedTracks: newTracks });
        }
        return;
      }

      const tracks = extractTracksFromDragData(rawData);
      if (!tracks || tracks.length === 0) return;

      const currentPl = playlists.find(p => p.id === selectedPlaylistId);
      const plTitle = currentPl?.title || '플레이리스트';

      setPendingFolderId(selectedPlaylistId);
      setBatchAddingInfo({
        playlistId: selectedPlaylistId,
        playlistTitle: plTitle,
        count: tracks.length,
      });

      if (tracks.length > 1) {
        showToast(`'${plTitle}'에 ${tracks.length}곡을 추가하는 중입니다...`);
      }

      const { inserted, skippedCount } = await addTracksMutation.mutateAsync({
        playlistId: selectedPlaylistId,
        tracks,
        targetIndex: calculatedTargetIndex,
      });

      if (inserted.length === 0 && skippedCount > 0) {
        const plTitle = currentPl?.title || '플레이리스트';
        if (tracks.length === 1) {
          const singleTitle = tracks[0].custom_title || tracks[0].title || tracks[0].name || tracks[0].trackName || '';
          showToast(singleTitle ? `'${singleTitle}' 곡은 '${plTitle}'에 이미 추가된 곡입니다.` : `'${plTitle}'에 이미 추가된 곡입니다.`);
        } else {
          showToast(`'${plTitle}'에 이미 모두 담겨있는 곡들입니다.`);
        }
        return;
      }

      if (inserted.length === 1) {
        const title = inserted[0].custom_title || inserted[0].title || '제목 없음';
        if (skippedCount > 0) {
          showToast(`'${title}' 1곡을 추가했습니다. (중복 ${skippedCount}곡 제외)`);
        } else {
          showToast(`'${title}' 곡을 '${currentPl?.title || '플레이리스트'}'에 추가했습니다.`);
        }
      } else if (inserted.length > 1) {
        const label = rawData.name || rawData.title || `${inserted.length}곡`;
        if (skippedCount > 0) {
          showToast(`'${label}' ${inserted.length}곡을 추가했습니다. (중복 ${skippedCount}곡 제외)`);
        } else {
          showToast(`'${label}' ${inserted.length}곡을 '${currentPl?.title || '플레이리스트'}'에 추가했습니다.`);
        }
      }
    } catch (err) {
      console.warn('Drop to detail track failed:', err);
      showToast('플레이리스트 추가 중 오류가 발생했습니다.');
    } finally {
      setPendingFolderId(null);
      setBatchAddingInfo(null);
    }
  };

  const handleDetailDrop = async (e) => {
    if (!selectedPlaylistId || activeSharedPlaylist) return;
    e.preventDefault();
    e.stopPropagation();
    resetAllDragOverStates();
    setDraggedPlaylistTrackIndex(null);
    setDragOverPlaylistTrackInfo(null);

    try {
      const jsonStr = e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
      if (!jsonStr) return;
      const rawData = JSON.parse(jsonStr);

      // 같은 플레이리스트에서 온 드래그인 경우 (순서 변경 실패/제자리 드롭 시 에러 토스트 차단)
      if (draggedPlaylistTrackIndex !== null || rawData?._fromPlaylistId === selectedPlaylistId) {
        return;
      }

      const tracks = extractTracksFromDragData(rawData);
      if (!tracks || tracks.length === 0) return;

      const currentPl = playlists.find(p => p.id === selectedPlaylistId);
      const plTitle = currentPl?.title || '플레이리스트';

      setPendingFolderId(selectedPlaylistId);
      setBatchAddingInfo({
        playlistId: selectedPlaylistId,
        playlistTitle: plTitle,
        count: tracks.length,
      });

      if (tracks.length > 1) {
        showToast(`'${plTitle}'에 ${tracks.length}곡을 추가하는 중입니다...`);
      }

      const { inserted, skippedCount } = await addTracksMutation.mutateAsync({
        playlistId: selectedPlaylistId,
        tracks,
      });

      if (inserted.length === 0 && skippedCount > 0) {
        const plTitle = currentPl?.title || '플레이리스트';
        if (tracks.length === 1) {
          const singleTitle = tracks[0].custom_title || tracks[0].title || tracks[0].name || tracks[0].trackName || '';
          showToast(singleTitle ? `'${singleTitle}' 곡은 '${plTitle}'에 이미 추가된 곡입니다.` : `'${plTitle}'에 이미 추가된 곡입니다.`);
        } else {
          showToast(`'${plTitle}'에 이미 모두 담겨있는 곡들입니다.`);
        }
        return;
      }

      if (inserted.length === 1) {
        const title = inserted[0].custom_title || inserted[0].title || '제목 없음';
        if (skippedCount > 0) {
          showToast(`'${title}' 1곡을 추가했습니다. (중복 ${skippedCount}곡 제외)`);
        } else {
          showToast(`'${title}' 곡을 '${currentPl?.title || '플레이리스트'}'에 추가했습니다.`);
        }
      } else if (inserted.length > 1) {
        const label = rawData.name || rawData.title || `${inserted.length}곡`;
        if (skippedCount > 0) {
          showToast(`'${label}' ${inserted.length}곡을 추가했습니다. (중복 ${skippedCount}곡 제외)`);
        } else {
          showToast(`'${label}' ${inserted.length}곡을 '${currentPl?.title || '플레이리스트'}'에 추가했습니다.`);
        }
      }
    } catch (err) {
      console.warn('Drop to detail failed:', err);
      showToast('플레이리스트 추가 중 오류가 발생했습니다.');
    } finally {
      setPendingFolderId(null);
      setBatchAddingInfo(null);
    }
  };

  const sidebarRef = useRef(null);

  // 전역 dragover/dragend/drop 이벤트 감지: 마우스 좌표가 사이드바 영역 밖이면 즉시 border/하이라이트 초기화 및 OS 네이티브 스냅백 애니메이션 차단
  useEffect(() => {
    const handleGlobalDragOver = (e) => {
      // 전역 dragover에서 preventDefault를 호출하면 빈 공간에 놓았을 때 고스트가 원위치로 날아가는 OS 네이티브 스냅백 모션을 차단합니다.
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'move';
      }

      if (sidebarRef.current) {
        const rect = sidebarRef.current.getBoundingClientRect();
        const x = e.clientX;
        const y = e.clientY;
        const isInside = (
          x >= rect.left && 
          x <= rect.right && 
          y >= rect.top && 
          y <= rect.bottom
        );
        
        if (!isInside) {
          resetAllDragOverStates();
        }
      }
    };

    const handleGlobalDragEnd = () => {
      resetAllDragOverStates();
    };

    window.addEventListener('dragover', handleGlobalDragOver);
    window.addEventListener('dragend', handleGlobalDragEnd);
    window.addEventListener('drop', handleGlobalDragEnd);
    return () => {
      window.removeEventListener('dragover', handleGlobalDragOver);
      window.removeEventListener('dragend', handleGlobalDragEnd);
      window.removeEventListener('drop', handleGlobalDragEnd);
    };
  }, [resetAllDragOverStates]);

  // 차트 컨텍스트 트랙 youtube_video_id resolve 상태
  const [resolvedChartTracks, setResolvedChartTracks] = useState(null);
  const resolveAbortRef = useRef(null);

  // ── 사이드바 트랙 목록 가시성 (뷰 전환 시 불투명 프레임 노출 완전 차단 후 스크롤 완료 시 페이드인) ──
  const currentViewKey = `${activeTab}_${selectedPlaylistId || 'null'}_${activeSharedPlaylist?._openedAt || activeSharedPlaylist?.id || 'null'}`;
  const [prevViewKey, setPrevViewKey] = useState(currentViewKey);
  const [isTrackListVisible, setIsTrackListVisible] = useState(true);
  const lastViewSwitchTimeRef = useRef(0);

  // 렌더링 단계에서 뷰 키 변경 즉시 감지 (DOM 페인팅 이전 동기화하여 불투명 첫 프레임 노출 차단)
  if (prevViewKey !== currentViewKey) {
    setPrevViewKey(currentViewKey);
    setIsTrackListVisible(false);
    lastViewSwitchTimeRef.current = Date.now();
  }

  useLayoutEffect(() => {
    if (!isTrackListVisible) {
      const activeEl = document.querySelector('.playlist-sidebar-container .track-row-item.active');
      const currentContainer = document.querySelector('.playlist-sidebar-container .track-item-list');

      // 1) activeEl이 DOM에 정상 렌더링된 경우: 즉시 스크롤 후 페이드인
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        const raf = requestAnimationFrame(() => {
          setIsTrackListVisible(true);
        });
        return () => cancelAnimationFrame(raf);
      }

      // 2) 지금 재생 중인 곡이 이 목록에 없으면 기다릴 이유가 없다: 맨 위에서 바로 보여 준다
      //    (기다리는 동안 들어가는 줌 효과가 보이지 않은 채 지나가 버리는 것을 막는다)
      const listTracks = activeTab === 'queue' ? queue : getCurrentDetailTracks();
      const hasCurrentInList = !!currentTrack && (listTracks || []).some((t) => isMatchTrack(t, currentTrack));
      if (!hasCurrentInList) {
        if (currentContainer) currentContainer.scrollTop = 0;
        setIsTrackListVisible(true);
        return undefined;
      }

      // 3) 재생 중인 곡이 목록에 있지만 아직 그려지는 중이면 최대 150ms까지 기다린 뒤 다시 찾는다
      const timeoutTimer = setTimeout(() => {
        const retryActiveEl = document.querySelector('.playlist-sidebar-container .track-row-item.active');
        if (retryActiveEl) {
          retryActiveEl.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        } else if (currentContainer) {
          currentContainer.scrollTop = 0;
        }
        setIsTrackListVisible(true);
      }, 150);

      return () => clearTimeout(timeoutTimer);
    }
  }, [
    isTrackListVisible, 
    currentTrack?.id, 
    currentTrack?.youtube_video_id, 
    fetchedTracks?.length, 
    resolvedChartTracks?.length, 
    activeSharedPlaylist?.id
  ]);

  // 같은 뷰 안에서 재생 트랙이 바뀔 때는 부드러운 스크롤 (뷰 전환 직후 0.8초간은 제외)
  useEffect(() => {
    if (!currentTrack) return;
    const isSwitchRecent = (Date.now() - lastViewSwitchTimeRef.current) < 800;
    if (isSwitchRecent) return;

    const timer = setTimeout(() => {
      const activeEl = document.querySelector('.playlist-sidebar-container .track-row-item.active');
      if (activeEl) {
        activeEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    }, 60);

    return () => clearTimeout(timer);
  }, [
    currentTrack?.id,
    currentTrack?.youtube_video_id,
    currentTrack?.custom_title,
    fetchedTracks?.length,
    resolvedChartTracks?.length,
  ]);

  // 열려는 플레이리스트가 내 것이면 내 플레이리스트 id, 아니면 null (실시간 차트 컨텍스트는 항상 null)
  const getOwnPlaylistId = useCallback((pl) => {
    if (!pl || pl.isChartContext) return null;
    const matched = playlists.find(p => String(p.id) === String(pl.id));
    if (matched) return matched.id;
    if (user && pl.user_id && pl.user_id === user.id) return pl.id;
    return null;
  }, [playlists, user]);

  // 같은 공유 플레이리스트를 다시 열 때만 들어가는 효과를 다시 낸다 (_openedAt 기준)
  const prevSharedPlaylistIdRef = useRef(null);

  // 외부(홈화면 등)에서 공유/차트 플레이리스트 상세 열기 이벤트 수신
  useEffect(() => {
    const handleOpenSharedPlaylist = (e) => {
      const targetPl = e.detail;
      if (!targetPl) return;

      // 내 플레이리스트는 공유 보기 대신 내 플레이리스트 상세로 연다 (같은 렌더에서 바꿔 중간 화면이 기록에 남지 않게)
      const ownId = getOwnPlaylistId(targetPl);
      if (setActiveSharedPlaylist) setActiveSharedPlaylist(ownId != null ? null : targetPl);
      setSelectedPlaylistId(ownId);
      setActiveTab('playlists');
      playEnterDetail();
    };

    const handleOpenQueue = () => {
      setActiveTab('queue');
    };

    // 외부(내 정보 등)에서 내 플레이리스트 목록 화면 열기
    const handleOpenPlaylistList = () => {
      if (setActiveSharedPlaylist) setActiveSharedPlaylist(null);
      setSelectedPlaylistId(null);
      setActiveTab('playlists');
      playEnterGrid();
    };

    window.addEventListener('trigger-open-shared-playlist', handleOpenSharedPlaylist);
    window.addEventListener('trigger-open-queue', handleOpenQueue);
    window.addEventListener('trigger-open-playlist-list', handleOpenPlaylistList);
    return () => {
      window.removeEventListener('trigger-open-shared-playlist', handleOpenSharedPlaylist);
      window.removeEventListener('trigger-open-queue', handleOpenQueue);
      window.removeEventListener('trigger-open-playlist-list', handleOpenPlaylistList);
    };
  }, [setActiveSharedPlaylist, getOwnPlaylistId, playEnterDetail, playEnterGrid]);

  // 공유 플레이리스트가 이벤트 없이 바뀐 경우(지금 재생 화면 복원 등)에도 같은 규칙으로 사이드바를 맞춘다
  useEffect(() => {
    if (!activeSharedPlaylist) {
      prevSharedPlaylistIdRef.current = null;
      return;
    }

    const ownId = getOwnPlaylistId(activeSharedPlaylist);
    if (ownId != null) {
      if (setActiveSharedPlaylist) setActiveSharedPlaylist(null);
      setSelectedPlaylistId(ownId);
      setActiveTab('playlists');
      playEnterDetail();
      return;
    }

    setSelectedPlaylistId(null);
    setActiveTab('playlists');

    const currentToken = activeSharedPlaylist._openedAt || activeSharedPlaylist.id;
    if (prevSharedPlaylistIdRef.current !== currentToken) {
      prevSharedPlaylistIdRef.current = currentToken;
      if (!isNavigatingBackRef.current) playEnterDetail();
    }
  }, [activeSharedPlaylist, getOwnPlaylistId, setActiveSharedPlaylist, playEnterDetail]);

  // 차트 컨텍스트가 열릴 때:
  // 1) 백엔드가 pre-enriched한 durationSec을 durationCache에 즉시 등록
  // 2) 아직 youtube_video_id가 없는 트랙만 폴백으로 개별 검색
  useEffect(() => {
    if (!activeSharedPlaylist?.isChartContext) {
      setResolvedChartTracks(null);
      return;
    }

    const tracks = activeSharedPlaylist.tracks || [];
    setResolvedChartTracks([...tracks]);

    // 백엔드 pre-enriched durationSec → 즉시 durationCache에 등록
    tracks.forEach(track => {
      if (track.youtube_video_id && track.durationSec && track.durationSec > 0) {
        durationCache.set(track.youtube_video_id, track.durationSec);
      }
    });

    // youtube_video_id가 있는 트랙들 중 아직 캐시에 없는 것들의 duration 조회
    const videoIdsToFetch = tracks
      .map(t => t.youtube_video_id)
      .filter(id => Boolean(id) && !durationCache.get(id));
    if (videoIdsToFetch.length > 0) {
      fetchVideoDurations(videoIdsToFetch);
    }

    // youtube_video_id가 없는 트랙만 폴백 검색 (백엔드 enrichment가 아직 완료 안 된 경우)
    const unresolved = tracks.filter(t => !t.youtube_video_id);
    if (unresolved.length === 0) return;

    if (resolveAbortRef.current) {
      resolveAbortRef.current.abort();
    }
    const abortController = new AbortController();
    resolveAbortRef.current = abortController;

    Promise.all(
      unresolved.map(async (t) => {
        const query = `${t.custom_title || t.title} ${t.custom_artist || t.artist}`.trim();
        try {
          const results = await searchYoutube(query, t.durationSec || 0);
          if (results && results.length > 0) {
            return {
              id: t.id || query,
              resolved: results[0],
            };
          }
        } catch {
          // ignore
        }
        return null;
      })
    ).then(resolvedItems => {
      if (abortController.signal.aborted) return;
      if (!resolvedItems || resolvedItems.length === 0) return;

      const resolutionMap = new Map();
      resolvedItems.forEach(item => {
        if (item) {
          resolutionMap.set(item.id, item.resolved);
        }
      });

      setResolvedChartTracks(prev => {
        if (!prev) return prev;
        return prev.map(t => {
          if (t.youtube_video_id) return t;
          const query = `${t.custom_title || t.title} ${t.custom_artist || t.artist}`.trim();
          const key = t.id || query;
          const resolved = resolutionMap.get(key);
          if (resolved) {
            return {
              ...t,
              youtube_video_id: resolved.youtube_video_id,
              durationSec: resolved.durationSec || t.durationSec,
              artwork: resolved.artwork || t.artwork,
            };
          }
          return t;
        });
      });
    }).catch(err => {
      console.warn('Fallback chart track resolution error:', err);
    });

    return () => {
      abortController.abort();
    };
  }, [activeSharedPlaylist?.id, activeSharedPlaylist?._openedAt]);

  // 폴더 클릭: 누른 카드가 커지며 목록이 사라진 뒤 상세가 줌인으로 들어온다
  const handleSelectPlaylistFolder = (folderId) => {
    if (enteringFolderId || selectedPlaylistId) return;
    if (setActiveSharedPlaylist) setActiveSharedPlaylist(null);
    setEnteringFolderId(folderId);

    afterViewTransition(() => {
      setSelectedPlaylistId(folderId);
      setEnteringFolderId(null);
      playEnterDetail();
    });
  };

  // Sync fetched tracks with AudioContext playlist state
  useEffect(() => {
    if (selectedPlaylistId) {
      setPlaylist(fetchedTracks || []);
    }
  }, [selectedPlaylistId, fetchedTracks, setPlaylist]);

  const handleCreatePlaylist = async ({ title, cover_url, now_playing_theme }) => {
    try {
      const newPl = await createPlaylistMutation.mutateAsync({ title, cover_url });
      if (newPl?.id && hasCustomTheme(now_playing_theme)) {
        await updatePlaylistMutation.mutateAsync({ playlistId: newPl.id, now_playing_theme });
      }
      setSelectedPlaylistId(newPl.id);
      showToast('플레이리스트가 생성되었습니다.');
    } catch (err) {
      console.error('Playlist creation error:', err);
      showToast(`생성 실패: ${err?.message || '알 수 없는 데이터베이스 오류'}`);
      throw err;
    }
  };

  const handleDeletePlaylist = async (playlistId, e) => {
    if (e) e.stopPropagation();
    if (!confirm('정말 이 플레이리스트를 삭제하시겠습니까?')) return;

    try {
      await deletePlaylistMutation.mutateAsync(playlistId);
      // 지운 플레이리스트로 '뒤로' 돌아가지 않도록 기록에서도 뺀다
      const deletedId = String(playlistId);
      sidebarHistoryRef.current = sidebarHistoryRef.current.filter(
        (item) => String(item.selectedPlaylistId ?? '') !== deletedId
          && String(item.activeSharedPlaylist?.id ?? '') !== deletedId
      );
      if (String(selectedPlaylistId) === deletedId) {
        // 지금 열린 화면이 기록에 다시 쌓이지 않게 하고 목록으로 돌아간다
        isNavigatingBackRef.current = true;
        setSelectedPlaylistId(null);
        playEnterGrid();
      }
      showToast('플레이리스트가 삭제되었습니다.');
    } catch (err) {
      console.error('Delete playlist error:', err);
      showToast('삭제 중 오류가 발생했습니다.');
    }
  };

  const openEditModal = (pl, e) => {
    if (e) e.stopPropagation();
    setEditingPlaylist(pl);
  };

  const handleUpdatePlaylistInfo = async ({ title, cover_url, now_playing_theme }) => {
    if (!editingPlaylist) return;

    try {
      await updatePlaylistMutation.mutateAsync({
        playlistId: editingPlaylist.id,
        title,
        cover_url,
        now_playing_theme,
      });
      showToast('플레이리스트 정보가 수정되었습니다.');
    } catch (err) {
      console.error('Update playlist error:', err);
      showToast('정보 수정 중 오류가 발생했습니다.');
      throw err;
    }
  };

  const handleCopyPlaylistLink = async (playlistId, e) => {
    if (e) e.stopPropagation();
    const ok = await copyPlaylistShareUrl(playlistId);
    showToast(ok ? '공유 링크가 복사되었습니다.' : '링크를 복사하지 못했습니다.');
  };

  // knownCount: 열어 둔 플레이리스트처럼 미리보기보다 정확한 곡 수를 알 때 넘긴다
  const handleToggleSharePlaylist = async (pl, e, knownCount = 0) => {
    if (e) e.stopPropagation();
    const nextPublicState = !pl.is_public;
    const count = Math.max((playlistPreviews[pl.id] || []).length, knownCount);
    if (nextPublicState && count === 0) {
      showToast('곡이 없는 빈 플레이리스트는 공유할 수 없습니다.');
      return;
    }
    try {
      await updatePlaylistMutation.mutateAsync({
        playlistId: pl.id,
        is_public: nextPublicState,
      });
      if (nextPublicState) {
        const copied = isShareablePlaylistId(pl.id) && await copyPlaylistShareUrl(pl.id);
        showToast(copied
          ? `'${pl.title}' 플레이리스트를 공유했습니다. 링크가 복사되었습니다.`
          : `'${pl.title}' 플레이리스트가 공유 플레이리스트에 등록되었습니다.`);
      } else {
        showToast(`'${pl.title}' 공유가 해제되었습니다.`);
      }
    } catch (err) {
      console.error('Toggle share playlist error:', err);
      showToast('공유 상태 변경 중 오류가 발생했습니다.');
    }
  };

  // 플레이리스트의 전체 수록곡 (로그인: DB, 게스트: 로컬 저장소, 실패 시 미리보기 목록)
  const loadPlaylistTracks = async (playlistId) => {
    let tracks = [];
    if (user && !user.isGuest && supabase) {
      const { data } = await supabase
        .from('tracks')
        .select('*')
        .eq('playlist_id', playlistId)
        .order('sequence', { ascending: true })
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });
      if (data && data.length > 0) tracks = data;
    } else {
      const localTr = localStorage.getItem('sofar_tracks');
      if (localTr) {
        const parsed = JSON.parse(localTr);
        tracks = parsed.filter(t => t.playlist_id === playlistId).sort((a, b) => a.sequence - b.sequence);
      }
    }

    if (!tracks || tracks.length === 0) {
      tracks = playlistPreviews[playlistId] || [];
    }

    return tracks || [];
  };

  const handleAddPlaylistToQueue = async (playlistId, e) => {
    if (e) e.stopPropagation();
    const tracks = await loadPlaylistTracks(playlistId);
    if (!tracks || tracks.length === 0) {
      showToast('대기열에 추가할 곡이 없습니다.');
      return;
    }

    setQueue(prev => [...prev, ...tracks]);
    setActiveTab('queue');
    const targetPl = playlists.find(p => p.id === playlistId);
    showToast(`'${targetPl?.title || '플레이리스트'}' ${tracks.length}곡을 대기열에 추가했습니다.`);
  };

  // 사이드바 카드에 표시할 내 공개 플레이리스트의 좋아요 수
  const likeCounts = usePlaylistLikeCounts(
    (playlists || []).filter((p) => p.is_public).map((p) => p.id),
  );

  const isMyPlaylist = activeSharedPlaylist && !activeSharedPlaylist.isChartContext && (
    playlists.some(p => String(p.id) === String(activeSharedPlaylist.id)) ||
    (user && activeSharedPlaylist.user_id && activeSharedPlaylist.user_id === user.id)
  );
  const isReadOnlyShared = !!(activeSharedPlaylist && !isMyPlaylist);

  const getCurrentDetailTracks = () => {
    if (activeSharedPlaylist) {
      if (activeSharedPlaylist.isChartContext) {
        return resolvedChartTracks || activeSharedPlaylist.tracks || [];
      }
      if (!isReadOnlyShared && fetchedTracks && fetchedTracks.length > 0) {
        return fetchedTracks;
      }
      return activeSharedPlaylist.tracks || [];
    }
    if (fetchedTracks && fetchedTracks.length > 0) {
      return fetchedTracks;
    }
    if (selectedPlaylistId && playlistPreviews[selectedPlaylistId]) {
      return playlistPreviews[selectedPlaylistId];
    }
    return fetchedTracks || [];
  };

  // 뷰 진입 직후 미리보기 → 실제 트랙 데이터로 교체되며 순서가 바뀌면 활성 곡 위치 재보정
  const detailOrderKey = (activeTab === 'playlists' ? getCurrentDetailTracks() : [])
    .map(t => t.id || t.youtube_video_id)
    .join('|');
  useLayoutEffect(() => {
    if (!detailOrderKey) return;
    if (Date.now() - lastViewSwitchTimeRef.current > 1500) return;
    const activeEl = document.querySelector('.playlist-sidebar-container .track-row-item.active');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
    }
  }, [detailOrderKey]);

  const handlePlayAllDetail = (e) => {
    if (e) e.stopPropagation();
    const tracks = getCurrentDetailTracks();
    if (!tracks || tracks.length === 0) {
      showToast('재생할 곡이 없습니다.');
      return;
    }
    const title = activeSharedPlaylist
      ? activeSharedPlaylist.title
      : (playlists.find(p => p.id === selectedPlaylistId)?.title || '플레이리스트');

    // 전체 재생은 사용자가 명시적으로 구성한 대기열을 건드리지 않고,
    // 현재 플레이리스트를 연속 재생 컨텍스트로만 설정한다.
    playTrack(tracks[0], tracks);
    if (activeSharedPlaylist) {
      if (setPlayingSource) setPlayingSource({ type: 'shared', data: activeSharedPlaylist });
    } else if (selectedPlaylistId) {
      if (setPlayingSource) setPlayingSource({ type: 'my', playlistId: selectedPlaylistId });
    }
    showToast(`'${title}' ${tracks.length}곡 전체 재생`);
  };

  const detailKey = activeSharedPlaylist
    ? `shared_${activeSharedPlaylist.id}`
    : selectedPlaylistId
    ? `my_${selectedPlaylistId}`
    : null;

  const isDetailShuffle = isShuffleFor ? isShuffleFor(detailKey) : false;
  const isQueueShuffle = isShuffleFor ? isShuffleFor('queue') : false;

  const handleShufflePlayDetail = (e) => {
    if (e) e.stopPropagation();
    const tracks = getCurrentDetailTracks();
    if (!tracks || tracks.length === 0) {
      showToast('재생할 곡이 없습니다.');
      return;
    }
    const title = activeSharedPlaylist
      ? activeSharedPlaylist.title
      : (playlists.find(p => p.id === selectedPlaylistId)?.title || '플레이리스트');

    const isCurrentPlaylistPlaying = currentTrack && tracks.some(t => 
      t.id === currentTrack.id || (t.youtube_video_id && currentTrack.youtube_video_id && t.youtube_video_id === currentTrack.youtube_video_id)
    );

    const nextState = !isDetailShuffle;
    if (toggleShuffleFor) toggleShuffleFor(detailKey, nextState);

    if (!nextState) {
      showToast('셔플 재생 해제');
    } else {
      if (isCurrentPlaylistPlaying) {
        showToast('셔플 재생 켬');
      } else {
        const randomIndex = Math.floor(Math.random() * tracks.length);
        const startTrack = tracks[randomIndex];
        setQueue([...tracks]);
        if (activeSharedPlaylist) {
          if (setPlayingSource) setPlayingSource({ type: 'shared', data: activeSharedPlaylist });
        } else if (selectedPlaylistId) {
          if (setPlayingSource) setPlayingSource({ type: 'my', playlistId: selectedPlaylistId });
        }
        playTrack(startTrack, tracks);
        showToast(`'${title}' ${tracks.length}곡 셔플 재생`);
      }
    }
  };

  const handleClearPlaylistTracks = async (e) => {
    if (e) e.stopPropagation();
    const tracks = getCurrentDetailTracks();
    if (!tracks || tracks.length === 0) {
      showToast('플레이리스트가 비어 있습니다.');
      return;
    }
    const targetPlId = selectedPlaylistId || (isMyPlaylist ? activeSharedPlaylist?.id : null);
    if (!targetPlId) {
      showToast('플레이리스트를 찾을 수 없습니다.');
      return;
    }

    try {
      await clearPlaylistTracksMutation.mutateAsync({ playlistId: targetPlId });
      showToast('플레이리스트 곡을 전체 삭제했습니다.');
    } catch (err) {
      console.error('Clear playlist tracks error:', err);
      showToast('전체 삭제 중 오류가 발생했습니다.');
    }
  };

  const handleClearQueue = (e) => {
    if (e) e.stopPropagation();
    if (queue.length === 0) {
      showToast('대기열이 비어 있습니다.');
      return;
    }
    setQueue([]);
    showToast('대기열을 전체 삭제했습니다.');
  };

  const handlePlayAllQueue = (e) => {
    if (e) e.stopPropagation();
    if (!queue || queue.length === 0) {
      showToast('대기열에 곡이 없습니다.');
      return;
    }
    playTrack(queue[0], queue);
    if (setPlayingSource) setPlayingSource({ type: 'queue' });
    showToast('대기열 전체 재생');
  };

  const handleShufflePlayQueue = (e) => {
    if (e) e.stopPropagation();
    if (!queue || queue.length === 0) {
      showToast('대기열에 곡이 없습니다.');
      return;
    }
    const nextState = !isQueueShuffle;
    if (toggleShuffleFor) toggleShuffleFor('queue', nextState);

    if (!nextState) {
      showToast('셔플 재생 해제');
    } else {
      const isCurrentInQueue = currentTrack && queue.some(t => 
        t.id === currentTrack.id || (t.youtube_video_id && currentTrack.youtube_video_id && t.youtube_video_id === currentTrack.youtube_video_id)
      );
      if (isCurrentInQueue && isPlaying) {
        showToast('셔플 재생 켬');
      } else {
        const randomIndex = Math.floor(Math.random() * queue.length);
        const startTrack = queue[randomIndex];
        if (setPlayingSource) setPlayingSource({ type: 'queue' });
        playTrack(startTrack, queue);
        showToast('대기열 셔플 재생');
      }
    }
  };

  const detailShareId = activeSharedPlaylist
    ? (!activeSharedPlaylist.isChartContext ? activeSharedPlaylist.id : null)
    : selectedPlaylistId;
  const detailOwnPlaylist = playlists.find(p => String(p.id) === String(detailShareId));
  const canCopyDetailLink = isShareablePlaylistId(detailShareId)
    && (detailOwnPlaylist ? !!detailOwnPlaylist.is_public : !!activeSharedPlaylist);

  const playlistDetailDropdownOptions = [
    {
      label: '전체 재생',
      icon: <Play size={15} />,
      onClick: handlePlayAllDetail
    },
    {
      label: isDetailShuffle ? '셔플 재생 해제' : '셔플 재생',
      icon: <Shuffle size={15} />,
      className: isDetailShuffle ? 'active-option' : '',
      onClick: handleShufflePlayDetail
    },
    {
      label: '대기열에 전체 추가',
      icon: <ListPlus size={15} />,
      onClick: (e) => {
        if (activeSharedPlaylist) {
          const tracks = getCurrentDetailTracks();
          if (tracks.length > 0) {
            setQueue(prev => [...prev, ...tracks]);
            setActiveTab('queue');
            showToast(`'${activeSharedPlaylist.title}' ${tracks.length}곡을 대기열에 추가했습니다.`);
          } else {
            showToast('대기열에 추가할 곡이 없습니다.');
          }
        } else {
          handleAddPlaylistToQueue(selectedPlaylistId, e);
        }
      }
    },
    // 내 플레이리스트를 열어 둔 상태: 목록 카드 메뉴와 같은 공유하기 / 공유 해제 (빈 플레이리스트는 공유할 수 없어 숨김)
    ...(!isReadOnlyShared && detailOwnPlaylist
      && (detailOwnPlaylist.is_public || getCurrentDetailTracks().length > 0) ? [
      {
        label: detailOwnPlaylist.is_public ? '공유 해제' : '공유하기',
        icon: <Share2 size={15} />,
        className: detailOwnPlaylist.is_public ? 'shared-option' : '',
        onClick: (e) => handleToggleSharePlaylist(detailOwnPlaylist, e, getCurrentDetailTracks().length)
      }
    ] : []),
    ...(canCopyDetailLink ? [
      {
        label: '링크 복사',
        icon: <Link2 size={15} />,
        onClick: (e) => handleCopyPlaylistLink(detailShareId, e)
      }
    ] : []),
    ...(!isReadOnlyShared ? [
      {
        // 이름 · 커버 · Now Playing 커스텀(배경/효과) 수정
        label: '정보 수정',
        icon: <Pencil size={15} />,
        onClick: (e) => {
          const currentPl = playlists.find(p => String(p.id) === String(selectedPlaylistId || activeSharedPlaylist?.id));
          if (currentPl) openEditModal(currentPl, e);
        }
      },
      {
        label: '전체 삭제',
        icon: <Trash2 size={15} />,
        className: 'btn-delete',
        onClick: handleClearPlaylistTracks
      }
    ] : [])
  ];

  const queueDropdownOptions = [
    {
      label: '전체 재생',
      icon: <Play size={15} />,
      onClick: handlePlayAllQueue
    },
    {
      label: isQueueShuffle ? '셔플 재생 해제' : '셔플 재생',
      icon: <Shuffle size={15} />,
      className: isQueueShuffle ? 'active-option' : '',
      onClick: handleShufflePlayQueue
    },
    {
      label: '전체 삭제',
      icon: <Trash2 size={15} />,
      className: 'btn-delete',
      onClick: handleClearQueue
    }
  ];

  // ignoreCustomCover: 수정 모달 미리보기에서 "기본 2x2"를 골랐을 때 저장된 커스텀 커버 대신 타일을 보여주기 위함
  const render2x2Cover = (pl, { ignoreCustomCover = false } = {}) => {
    const plObj = typeof pl === 'object' ? pl : playlists.find(p => p.id === pl);
    const playlistId = typeof pl === 'object' ? pl?.id : pl;

    let customCoversMap = {};
    try {
      const localCovers = localStorage.getItem('sofar_playlist_covers');
      if (localCovers) customCoversMap = JSON.parse(localCovers);
    } catch (e) {}

    const customCover = ignoreCustomCover ? null : (customCoversMap[playlistId] || plObj?.cover_url || plObj?.cover);

    if (customCover) {
      return (
        <div className="folder-tile-cover custom-cover">
          <PlaylistCoverImage url={customCover} alt={plObj?.title || 'Cover'} className="folder-custom-cover-img" />
        </div>
      );
    }

    const previewTracks = playlistPreviews[playlistId] || [];
    const slots = [0, 1, 2, 3];

    return (
      <div className="folder-tile-cover">
        {slots.map(index => {
          const track = previewTracks[index];
          if (track && (track.youtube_video_id || track.custom_title)) {
            return (
              <div key={index} className="folder-tile-cell">
                <TrackThumbnail 
                  title={track.custom_title} 
                  artist={track.custom_artist} 
                  youtubeId={track.youtube_video_id} 
                  artwork={track.artwork}
                />
              </div>
            );
          }
          return (
            <div key={index} className="folder-tile-cell empty">
              <Music size={14} className="empty-cell-icon" />
            </div>
          );
        })}
      </div>
    );
  };

  const handleTrackInserted = (newTrack, needLlmRefine, rawTitle, rawChannel) => {
    setPlaylist(prev => [...prev, { ...newTrack, isRefining: needLlmRefine }]);
    if (needLlmRefine) {
      refineTrackMetadata(newTrack.id, newTrack.youtube_video_id, rawTitle, rawChannel);
    }
  };

  // 백그라운드 로컬 LLM 정밀 가공 프로세스
  const refineTrackMetadata = async (trackId, videoId, rawTitle, rawChannel) => {
    let cleaned = null;

    const sp = (user && !user.isGuest && supabase);
    if (sp) {
      try {
        // 이미 다른 유저나 자신이 정제한 메타데이터가 데이터베이스에 있는지 확인
        const { data, error } = await supabase
          .from('tracks')
          .select('custom_title, custom_artist')
          .eq('youtube_video_id', videoId)
          .neq('id', trackId)
          .not('custom_title', 'is', null)
          .not('custom_artist', 'is', null)
          .neq('custom_title', '유튜브 동영상')
          .limit(1);

        if (!error && data && data.length > 0) {
          cleaned = {
            title: data[0].custom_title,
            artist: data[0].custom_artist
          };
        }
      } catch (e) {
        console.warn('Failed to query existing track from DB:', e);
      }
    } else {
      try {
        // 로컬 스토리지에 이미 정제된 트랙이 있는지 확인
        const localTr = localStorage.getItem('sofar_tracks');
        if (localTr) {
          const parsed = JSON.parse(localTr);
          const matched = parsed.find(
            t => t.youtube_video_id === videoId && 
            t.custom_title && 
            t.custom_title !== '유튜브 동영상' &&
            t.id !== trackId // 현재 가공 중인 자기 자신 제외
          );
          if (matched) {
            cleaned = {
              title: matched.custom_title,
              artist: matched.matched_artist || matched.custom_artist
            };
          }
        }
      } catch (e) {
        console.warn('Failed to query existing track from localStorage:', e);
      }
    }

    // 기존 정제본이 없으면 LLM 정제 진행
    if (!cleaned) {
      cleaned = await extractMetadataWithLocalLLM(rawTitle, rawChannel);
    }
    
    // LLM도 실패하면 정규식 가공 진행
    if (!cleaned) {
      cleaned = cleanYoutubeMetadata(rawTitle, rawChannel);
    }

    const updates = {
      custom_title: cleaned.title,
      custom_artist: cleaned.artist,
      isRefining: false
    };

    setPlaylist(prev => prev.map(t => t.id === trackId ? { ...t, ...updates } : t));
    
    if (currentTrack && currentTrack.id === trackId) {
      playTrack({ ...currentTrack, ...updates });
    }

    if (sp) {
      await supabase
        .from('tracks')
        .update({
          custom_title: cleaned.title,
          custom_artist: cleaned.artist
        })
        .eq('id', trackId);
    } else {
      const localTr = localStorage.getItem('sofar_tracks');
      if (localTr) {
        const parsed = JSON.parse(localTr);
        const updated = parsed.map(t => t.id === trackId ? { ...t, custom_title: cleaned.title, custom_artist: cleaned.artist } : t);
        localStorage.setItem('sofar_tracks', JSON.stringify(updated));
      }
    }
  };

  const handleDeleteTrack = async (trackId) => {
    try {
      await deleteTrackMutation.mutateAsync({ trackId, playlistId: selectedPlaylistId });
      showToast('곡이 플레이리스트에서 삭제되었습니다.');
    } catch (err) {
      console.error('Delete track error:', err);
      showToast('삭제 중 오류가 발생했습니다.');
    }
  };

  const addToQueue = (track, action = 'end') => {
    const normalizedTrack = {
      ...track,
      id: track.id ? `tr-queue-${track.id}-${Date.now()}` : `tr-queue-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      lyric_offset: track.lyric_offset ?? 0,
      custom_lyrics: track.custom_lyrics ?? ''
    };

    setQueue(prev => {
      const filtered = prev.filter(t => t.youtube_video_id !== normalizedTrack.youtube_video_id);
      if (action === 'next') {
        const currentIdx = currentTrack ? filtered.findIndex(t => t.id === currentTrack.id) : -1;
        if (currentIdx !== -1) {
          const nextQueue = [...filtered];
          nextQueue.splice(currentIdx + 1, 0, normalizedTrack);
          return nextQueue;
        }
        return [normalizedTrack, ...filtered];
      } else {
        return [...filtered, normalizedTrack];
      }
    });
    setActiveTab('queue');
    showToast(action === 'next' ? '대기열 다음 재생 목록에 추가했습니다.' : '대기열 뒤에 추가했습니다.');
  };

  const removeFromQueue = (trackId) => {
    setQueue(prev => prev.filter(t => t.id !== trackId));
    showToast('대기열에서 곡을 제외했습니다.');
  };

  const handleDragStart = (e, index) => {
    setDraggedIndex(index);
    e.dataTransfer.setData('text/plain', index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e, index) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';

    const rect = e.currentTarget.getBoundingClientRect();
    const relativeY = e.clientY - rect.top;
    const position = relativeY < rect.height / 2 ? 'top' : 'bottom';

    // 인접 아이템 간의 border 정렬 차이로 인한 1px 유격 흔들림 현상을 방지하기 위해,
    // 마지막 아이템을 제외한 모든 'bottom' 위치는 다음 아이템의 'top'으로 단일화(정규화)합니다.
    let targetIndex = index;
    let targetPosition = position;
    if (position === 'bottom' && index < queue.length - 1) {
      targetIndex = index + 1;
      targetPosition = 'top';
    }

    if (draggedIndex !== null) {
      // 무의미한 위치 이동(예: 자신의 바로 위/아래 등 실제 순서 변경이 없는 상태)인 경우 가이드라인 표시 생략
      const boundaryIndex = targetPosition === 'top' ? targetIndex : targetIndex + 1;
      const insertIndex = draggedIndex < boundaryIndex ? boundaryIndex - 1 : boundaryIndex;

      if (insertIndex === draggedIndex) {
        if (dragOverInfo !== null) {
          setDragOverInfo(null);
        }
        return;
      }
    }

    if (!dragOverInfo || dragOverInfo.index !== targetIndex || dragOverInfo.position !== targetPosition) {
      setDragOverInfo({ index: targetIndex, position: targetPosition });
    }
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
    setDragOverInfo(null);
  };

  const handleDrop = (e, targetIndex) => {
    e.preventDefault();
    e.stopPropagation();

    // 1) 대기열 내부 아이템 순서 변경
    if (draggedIndex !== null) {
      let insertIndex = draggedIndex;
      if (dragOverInfo) {
        const boundaryIndex = dragOverInfo.position === 'top' ? dragOverInfo.index : dragOverInfo.index + 1;
        insertIndex = draggedIndex < boundaryIndex ? boundaryIndex - 1 : boundaryIndex;
      } else if (targetIndex !== undefined && targetIndex !== null) {
        insertIndex = targetIndex;
      }

      if (draggedIndex !== insertIndex) {
        const newQueue = [...queue];
        const [movedItem] = newQueue.splice(draggedIndex, 1);
        const finalInsert = Math.max(0, Math.min(insertIndex, newQueue.length));
        newQueue.splice(finalInsert, 0, movedItem);
        setQueue(newQueue);
      }

      setDraggedIndex(null);
      setDragOverInfo(null);
      return;
    }

    // 2) 외부 트랙 / 아티스트 트랙들을 대기열 특정 위치로 드롭한 경우
    try {
      const jsonStr = e.dataTransfer.getData('application/json') || e.dataTransfer.getData('text/plain');
      if (!jsonStr) return;
      const rawData = JSON.parse(jsonStr);
      const rawTracks = extractTracksFromDragData(rawData);
      if (!rawTracks || rawTracks.length === 0) return;

      const normalizedTracks = rawTracks.map((track, idx) => {
        const customTitle = track.custom_title || track.title || track.name || '제목 없음';
        const customArtist = track.custom_artist || track.artist || '아티스트 미상';
        const artwork = track.artwork || track.thumbnail || track.coverUrl || track.cover || null;
        return {
          ...track,
          id: track.id && String(track.id).startsWith('tr-queue-')
            ? track.id
            : `tr-queue-${track.id || 'track'}-${Date.now()}-${idx}-${Math.random().toString(36).substr(2, 6)}`,
          custom_title: customTitle,
          custom_artist: customArtist,
          artwork: artwork,
          thumbnail: artwork || track.thumbnail,
          youtube_video_id: track.youtube_video_id || track.videoId || null,
          durationSec: track.durationSec || track.duration || 0,
          searchQuery: track.searchQuery || `${customArtist} ${customTitle}`.trim(),
          lyric_offset: track.lyric_offset ?? 0,
          custom_lyrics: track.custom_lyrics ?? ''
        };
      });

      let insertIndex = queue.length;
      if (dragOverInfo) {
        insertIndex = dragOverInfo.position === 'top' ? dragOverInfo.index : dragOverInfo.index + 1;
      } else if (targetIndex !== undefined && targetIndex !== null) {
        const rect = e.currentTarget?.getBoundingClientRect?.();
        if (rect) {
          const offset = e.clientY - rect.top;
          const pos = offset < rect.height / 2 ? 'top' : 'bottom';
          insertIndex = pos === 'top' ? targetIndex : targetIndex + 1;
        } else {
          insertIndex = targetIndex;
        }
      }

      setQueue(prev => {
        let filtered = [...prev];
        normalizedTracks.forEach(newTrack => {
          const existingIdx = filtered.findIndex(t => isMatchTrack(t, newTrack));
          if (existingIdx !== -1) {
            filtered.splice(existingIdx, 1);
            if (existingIdx < insertIndex) {
              insertIndex = Math.max(0, insertIndex - 1);
            }
          }
        });

        const clampedIndex = Math.max(0, Math.min(insertIndex, filtered.length));
        const nextQueue = [...filtered];
        nextQueue.splice(clampedIndex, 0, ...normalizedTracks);
        return nextQueue;
      });

      setActiveTab('queue');

      if (normalizedTracks.length === 1) {
        showToast(`'${normalizedTracks[0].custom_title}' 곡을 대기열에 추가했습니다.`);
      } else {
        const label = rawData.name || rawData.title || `${normalizedTracks.length}곡`;
        showToast(`'${label}' ${normalizedTracks.length}곡을 대기열에 추가했습니다.`);
      }
    } catch (err) {
      console.warn('Drop to queue item failed:', err);
    } finally {
      setDraggedIndex(null);
      setDragOverInfo(null);
      setIsQueueDragOver(false);
    }
  };

  const handleContainerDragOver = (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    // 1) 내부 대기열 아이템 이동 중인 경우
    if (draggedIndex !== null) {
      if (queue.length === 0) return;
      const lastIndex = queue.length - 1;
      if (draggedIndex === lastIndex) {
        if (dragOverInfo !== null) setDragOverInfo(null);
        return;
      }
      setDragOverInfo({ index: lastIndex, position: 'bottom' });
      return;
    }

    // 2) 외부 트랙 드래그 중인 경우
    if (queue.length === 0) {
      if (!isQueueDragOver) setIsQueueDragOver(true);
      if (dragOverInfo !== null) setDragOverInfo(null);
    } else {
      const lastIndex = queue.length - 1;
      setDragOverInfo({ index: lastIndex, position: 'bottom' });
      if (isQueueDragOver) setIsQueueDragOver(false);
    }
  };

  const handleContainerDragLeave = (e) => {
    e.preventDefault();
    if (e.currentTarget && e.currentTarget.contains(e.relatedTarget)) {
      return;
    }
    if (draggedIndex === null) {
      setIsQueueDragOver(false);
      setDragOverInfo(null);
    }
  };

  const handleContainerDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();

    // 1) 내부 대기열 아이템 이동
    if (draggedIndex !== null) {
      if (queue.length === 0) return;
      const lastIndex = queue.length - 1;
      if (draggedIndex !== lastIndex) {
        const newQueue = [...queue];
        const [movedItem] = newQueue.splice(draggedIndex, 1);
        newQueue.push(movedItem);
        setQueue(newQueue);
      }
      setDraggedIndex(null);
      setDragOverInfo(null);
      return;
    }

    // 2) 외부 트랙을 대기열 끝 또는 빈 대기열에 드롭
    handleDrop(e, queue.length);
  };

  const moveQueueItem = (index, direction) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= queue.length) return;
    
    const newQueue = [...queue];
    const [movedItem] = newQueue.splice(index, 1);
    newQueue.splice(targetIndex, 0, movedItem);
    setQueue(newQueue);
  };

  const handleNowPlayingClick = useCallback(() => {
    navigate('/now');

    // 재생 중인 곡이 없는 경우 현재 사이드바 뷰(탭 및 열린 플레이리스트) 상태 유지
    if (!currentTrack) {
      return;
    }

    let targetTab = 'queue';
    let targetSelectedId = null;
    let targetSharedData = null;

    // 1. 현재 재생 출처(playingSource)가 shared(백그라운드 차트/공유 플레이리스트)인 경우
    if (playingSource?.type === 'shared' && playingSource?.data) {
      targetTab = 'playlists';
      targetSharedData = playingSource.data;
    } 
    // 2. 현재 재생 중인 트랙(currentTrack)이 활성화된 공유/차트 플레이리스트(activeSharedPlaylist)에 포함된 경우
    else if (
      activeSharedPlaylist &&
      currentTrack &&
      activeSharedPlaylist.tracks &&
      activeSharedPlaylist.tracks.some(t => isMatchTrack(t, currentTrack))
    ) {
      targetTab = 'playlists';
      targetSharedData = activeSharedPlaylist;
    }
    // 3. 현재 사이드바에 백그라운드/공유 플레이리스트(activeSharedPlaylist)가 열려 있거나 선택된 경우 (현재 뷰 보존)
    else if (activeSharedPlaylist) {
      targetTab = 'playlists';
      targetSharedData = activeSharedPlaylist;
    }
    // 4. 현재 재생 출처가 내 플레이리스트(my)인 경우
    else if (playingSource?.type === 'my' && playingSource?.playlistId) {
      targetTab = 'playlists';
      targetSelectedId = playingSource.playlistId;
    }
    // 5. 현재 재생 곡이 내 플레이리스트 곡인 경우
    else if (currentTrack?.playlist_id && playlists.some(p => String(p.id) === String(currentTrack.playlist_id))) {
      targetTab = 'playlists';
      targetSelectedId = currentTrack.playlist_id;
    }
    // 6. 현재 사이드바에서 내 플레이리스트가 선택되어 있는 경우
    else if (selectedPlaylistId) {
      targetTab = 'playlists';
      targetSelectedId = selectedPlaylistId;
    }
    // 7. 그 외 대기열(queue) 재생 중이거나 기본 상태
    else if (playingSource?.type === 'queue') {
      targetTab = 'queue';
    }

    const currentSharedId = activeSharedPlaylist ? String(activeSharedPlaylist.id) : null;
    const targetSharedId = targetSharedData ? String(targetSharedData.id) : null;
    const currentSelectedIdStr = selectedPlaylistId != null ? String(selectedPlaylistId) : null;
    const targetSelectedIdStr = targetSelectedId != null ? String(targetSelectedId) : null;

    const isSameView = 
      activeTab === targetTab &&
      currentSelectedIdStr === targetSelectedIdStr &&
      currentSharedId === targetSharedId;

    if (isSameView) {
      // 이미 해당 화면일 때는 부드럽게(smooth) 현재 재생 음악으로 스크롤 이동
      setTimeout(() => {
        const activeEl = document.querySelector('.playlist-sidebar-container .track-row-item.active');
        if (activeEl) {
          activeEl.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
            inline: 'nearest'
          });
        }
      }, 50);
      return;
    }

    // 다른 화면일 때는 해당 화면으로 전환
    if (targetTab === 'playlists') {
      if (setActiveSharedPlaylist) setActiveSharedPlaylist(targetSharedData);
      setSelectedPlaylistId(targetSelectedId);
      setActiveTab('playlists');
    } else {
      if (setActiveSharedPlaylist) setActiveSharedPlaylist(null);
      setSelectedPlaylistId(null);
      setActiveTab('queue');
    }

    // 화면 전환 후 현재 재생 중인 음악으로 자동 스크롤
    setTimeout(() => {
      const activeEl = document.querySelector('.playlist-sidebar-container .track-row-item.active');
      if (activeEl) {
        activeEl.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
          inline: 'nearest'
        });
      }
    }, 120);
  }, [navigate, playingSource, currentTrack, playlists, activeSharedPlaylist, selectedPlaylistId, activeTab, setActiveSharedPlaylist]);

  // 외부(하단 플레이어 바 클릭 등)에서 NOW PLAYING 복원이 요청되었을 때 동기 수신 처리
  useEffect(() => {
    const handleRestoreNowPlaying = () => {
      handleNowPlayingClick();
    };
    window.addEventListener('trigger-restore-now-playing-view', handleRestoreNowPlaying);
    return () => {
      window.removeEventListener('trigger-restore-now-playing-view', handleRestoreNowPlaying);
    };
  }, [handleNowPlayingClick]);

  return (
    <div 
      ref={sidebarRef}
      className={`playlist-sidebar-container ${currentTrack ? 'has-current-track' : 'no-current-track'}`}
    >
      {/* 로고 및 액션 헤더 영역 */}
      <div className="sidebar-logo-section">
        <Logo iconSize={26} titleSize={30} onClick={() => navigate('/')} />
        <div className="sidebar-logo-actions">
          <Button 
            onClick={() => navigate('/')} 
            variant="icon"
            size="lg"
            className={location.pathname === '/' || location.pathname === '/home' ? 'active' : ''}
            title="홈 화면"
            aria-label="홈 화면"
            leadingIcon={<Home size={20} />}
          />
          <Button 
            onClick={handleNowPlayingClick} 
            variant="icon"
            size="lg"
            className={location.pathname === '/now' || location.pathname === '/now-playing' ? 'active' : ''}
            title="NOW PLAYING"
            aria-label="현재 재생 뷰"
            leadingIcon={<Headphones size={20} />}
          />
          <Button 
            onClick={() => navigate('/search')} 
            variant="icon"
            size="lg"
            className={location.pathname === '/search' ? 'active' : ''}
            title="음악 검색"
            aria-label="음악 검색"
            leadingIcon={<Search size={20} />}
          />
        </div>
      </div>

      <div className="playlist-content-body scrollbar-none">
        
        {/* 탭 1: 플레이리스트 뷰 */}
        {activeTab === 'playlists' && (
          <div className="tab-content-panel">
            {!selectedPlaylistId && !activeSharedPlaylist ? (
              /* --- 1) 폴더 그리드 뷰 (Windows 탐색기 폴더 스타일) --- */
              <div className="tab-content-panel playlist-list-panel">
                {/* 플레이리스트 목록 상단 헤더 (순수 페이드 애니메이션) */}
                <div className="playlist-detail-header list-header">
                  <div className={`playlist-detail-header-inner ${enteringFolderId ? 'header-fade-out' : ''} ${isEnteringFromDetail ? 'header-fade-in' : ''}`}>
                    <div className="playlist-detail-title-area">
                      <h3 className="playlist-detail-title">
                        <LayoutGrid size={20} strokeWidth={1.5} className="title-icon" />
                        내 플레이리스트
                      </h3>
                    </div>
                    <div className="playlist-detail-header-actions">
                      <Button 
                        variant="icon"
                        size="md"
                        onClick={() => setIsCreateModalOpen(true)}
                        title="새 플레이리스트 추가"
                        aria-label="새 플레이리스트 추가"
                        leadingIcon={<Plus size={16} />}
                      />
                    </div>
                  </div>
                </div>

                {/* 본문 폴더 그리드 (줌 & 페이드 애니메이션) */}
                <div className={`playlist-grid-wrapper ${enteringFolderId ? 'is-leaving' : ''} ${isEnteringFromDetail ? 'grid-enter-zoom' : ''}`}>
                  <div className="playlist-grid-container scrollbar-none">
                    <div className="playlist-folder-grid">
                      {playlists.map((pl, plIdx) => {
                        const count = (playlistPreviews[pl.id] || []).length;
                        const folderDropdownOptions = [
                          {
                            label: '대기열 추가',
                            icon: <ListPlus size={16} />,
                            onClick: () => handleAddPlaylistToQueue(pl.id)
                          },
                          {
                            label: '정보 수정',
                            icon: <Pencil size={14} />,
                            onClick: () => openEditModal(pl)
                          },
                          ...(count > 0 || pl.is_public ? [
                            {
                              label: pl.is_public ? '공유 해제' : '공유하기',
                              icon: <Share2 size={14} />,
                              className: pl.is_public ? 'shared-option' : '',
                              onClick: (e) => handleToggleSharePlaylist(pl, e)
                            }
                          ] : []),
                          ...(pl.is_public && isShareablePlaylistId(pl.id) ? [
                            {
                              label: '링크 복사',
                              icon: <Link2 size={14} />,
                              onClick: (e) => handleCopyPlaylistLink(pl.id, e)
                            }
                          ] : []),
                          {
                            label: '삭제',
                            icon: <Trash2 size={14} />,
                            className: 'btn-delete',
                            onClick: () => handleDeletePlaylist(pl.id)
                          }
                        ];

                        const isEnteringThisFolder = enteringFolderId === pl.id;

                        const isProcessingThis = pendingFolderId === pl.id && isAddingBatchTracks;

                        return (
                          <PlaylistCard
                            key={pl.id}
                            playlist={{ ...pl, tracks: playlistPreviews[pl.id] || [] }}
                            count={count}
                            cover={render2x2Cover(pl)}
                            subText={pl.is_public ? '공유 중' : '비공개'}
                            likeCount={pl.is_public ? (likeCounts[pl.id] || 0) : 0}
                            menuOptions={folderDropdownOptions}
                            // 끌어서 순서를 바꾼다 (곡을 끌어다 놓는 것과는 따로 처리)
                            draggable={!isAddingBatchTracks}
                            onDragStart={(e) => handlePlaylistReorderStart(e, pl)}
                            className={`${gridIntroDone ? '' : 'stagger-fade-item'} ${isEnteringThisFolder ? 'entering-zoom' : ''} ${dragOverFolderId === pl.id ? 'is-drop-target' : ''} ${isProcessingThis ? 'is-processing' : ''} ${reorderDragId === pl.id ? 'is-reorder-dragging' : ''} ${reorderOver?.id === pl.id ? `is-reorder-${reorderOver.side}` : ''}`}
                            style={getStaggerStyle(plIdx)}
                            onOpen={() => !isAddingBatchTracks && handleSelectPlaylistFolder(pl.id)}
                            coverOverlay={isProcessingThis ? (
                              <div className="folder-card-processing-overlay">
                                <Loader2 size={22} className="spin-icon" />
                                <span className="folder-processing-text">
                                  {batchAddingInfo?.count ? `${batchAddingInfo.count}곡 추가 중...` : '추가 중...'}
                                </span>
                              </div>
                            ) : null}
                            rootProps={{
                              onDragOver: (e) => {
                                if (reorderDragId) handlePlaylistReorderOver(e, pl.id);
                                else if (!isAddingBatchTracks) handleFolderDragOver(e, pl.id);
                              },
                              onDragLeave: (e) => {
                                if (reorderDragId) return;
                                if (!isAddingBatchTracks) handleFolderDragLeave(e, pl.id);
                              },
                              onDrop: (e) => {
                                if (reorderDragId) handlePlaylistReorderDrop(e, pl.id);
                                else if (!isAddingBatchTracks) handleFolderDrop(e, pl);
                              },
                              onDragEnd: endPlaylistReorder,
                            }}
                          />
                        );
                      })}
                    </div>
                  </div>

                </div>
              </div>
            ) : (
              /* --- 2) 단일 플레이리스트 곡 목록 상세 뷰 (뒤로가기 포함) --- */
              <div className="tab-content-panel playlist-detail-wrapper">
                {/* 상세 뷰 상단 뒤로가기 및 제목 헤더 (순수 페이드 애니메이션) */}
                <div className="playlist-detail-header detail-header">
                  <div key={activeSharedPlaylist ? activeSharedPlaylist.id : (selectedPlaylistId || 'header-detail')} className={`playlist-detail-header-inner ${isExitingDetail ? 'header-fade-out' : 'header-fade-in'}`}>
                    <Button 
                      variant="icon"
                      size="md"
                      onClick={handleSidebarBack}
                      onDragOver={handleBackDragOver}
                      onDragLeave={handleBackDragLeave}
                      onDrop={handleBackDrop}
                      className={isBackDragOver ? 'drag-over-btn' : ''}
                      title="이전 화면으로 돌아가기"
                      aria-label="이전 화면으로 돌아가기"
                      leadingIcon={<ChevronLeft size={20} strokeWidth={1.75} />}
                    />
                    
                    <div className="playlist-detail-title-area">
                      <h3 className="playlist-detail-title">
                        {activeSharedPlaylist ? activeSharedPlaylist.title : selectedHeaderTitle}
                      </h3>
                      {/* 내 플레이리스트의 '이름 수정' 자리에, 다른 사람 플레이리스트는 좋아요를 둔다 */}
                      {isReadOnlyShared && supportsPlaylistSignals(activeSharedPlaylist) && (
                        <PlaylistSignalsBar playlist={activeSharedPlaylist} />
                      )}
                      {!isReadOnlyShared && (
                        <button 
                          onClick={(e) => {
                            const currentPl = playlists.find(p => String(p.id) === String(selectedPlaylistId || activeSharedPlaylist?.id));
                            if (currentPl) openEditModal(currentPl, e);
                          }}
                          className="bottom-edit-btn"
                          title="플레이리스트 이름 수정"
                          aria-label="플레이리스트 이름 수정"
                        >
                          <Pencil size={14} strokeWidth={1.5} />
                        </button>
                      )}
                    </div>

                    <div className="playlist-detail-header-actions">
                      <Dropdown 
                        options={playlistDetailDropdownOptions}
                        align="right"
                        trigger={(isOpen) => (
                          <button 
                            type="button"
                            className={`sofar-dropdown-trigger-btn ${isOpen ? 'active' : ''}`}
                            title="더보기"
                            aria-label="더보기 메뉴"
                          >
                            <MoreHorizontal size={18} strokeWidth={1.75} />
                          </button>
                        )}
                      />
                    </div>
                  </div>
                </div>

                {/* 본문 곡 목록 (줌 & 페이드 애니메이션) */}
                {(() => {
                  const displayTracks = getCurrentDetailTracks();
                  const isDetailEmpty = !displayTracks || displayTracks.length === 0;
                  const listContextId = activeSharedPlaylist?.id || selectedPlaylistId || 'local';

                  return (
                    <div 
                      key={activeSharedPlaylist ? activeSharedPlaylist.id : (selectedPlaylistId || 'detail-tracks')}
                      className={`track-item-list scrollbar-none ${isEnteringDetail ? 'detail-enter-zoom' : ''} ${isExitingDetail ? 'detail-exit-zoom' : ''} ${isDetailDragOver && isDetailEmpty ? 'drag-over' : ''} ${!isTrackListVisible ? 'track-list-pre-scroll' : ''} ${isAddingBatchTracks ? 'is-processing' : ''}`}
                      onDragOver={isAddingBatchTracks ? undefined : handleDetailDragOver}
                      onDragLeave={isAddingBatchTracks ? undefined : handleDetailDragLeave}
                      onDrop={isAddingBatchTracks ? undefined : handleDetailDrop}
                    >
                      {isAddingBatchTracks && (
                        <div className="track-list-processing-overlay">
                          <div className="track-list-processing-spinner-box">
                            <Loader2 size={24} className="spin-icon" />
                          </div>
                        </div>
                      )}
                      {(!activeSharedPlaylist && isTracksLoading && isDetailEmpty) ? (
                        <div className="track-loading-skeleton-list delayed-skeleton-container">
                          {[1, 2, 3, 4, 5, 6].map((num) => (
                            <div key={num} className="track-skeleton-row">
                              <div className="track-skeleton-meta">
                                <div className="track-skeleton-thumb skeleton-pulse" />
                                <div className="track-skeleton-texts">
                                  <div className="track-skeleton-title skeleton-pulse" style={{ width: num % 2 === 0 ? '65%' : '50%' }} />
                                  <div className="track-skeleton-artist skeleton-pulse" style={{ width: num % 2 === 0 ? '40%' : '32%' }} />
                                </div>
                              </div>
                              <div className="track-skeleton-actions">
                                <div className="track-skeleton-duration skeleton-pulse" />
                                <div className="track-skeleton-btn skeleton-pulse" />
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <>
                          {displayTracks.map((track, idx) => {
                            const isLastItemAndDetailDragOver = isDetailDragOver && !dragOverPlaylistTrackInfo && idx === displayTracks.length - 1;
                            const currentDragOverPosition = dragOverPlaylistTrackInfo && dragOverPlaylistTrackInfo.index === idx
                              ? dragOverPlaylistTrackInfo.position
                              : (isLastItemAndDetailDragOver ? 'bottom' : null);

                            return (
                              <TrackRowItem 
                                key={`${listContextId}_${track.id || track.youtube_video_id || idx}_${idx}`}
                                track={track}
                                index={idx}
                                currentTrack={currentTrack}
                                isPlaying={isPlaying}
                                togglePlay={togglePlay}
                                playTrack={(t) => {
                                  playTrack(t, displayTracks);
                                  if (activeSharedPlaylist) {
                                    if (setPlayingSource) setPlayingSource({ type: 'shared', data: activeSharedPlaylist });
                                  } else if (selectedPlaylistId) {
                                    if (setPlayingSource) setPlayingSource({ type: 'my', playlistId: selectedPlaylistId });
                                  }
                                }}
                                addToQueue={addToQueue}
                                onDeleteTrack={isReadOnlyShared ? null : handleDeleteTrack}
                                handleDragStart={isReadOnlyShared ? null : handlePlaylistTrackDragStart}
                                handleDragOver={isReadOnlyShared ? null : handlePlaylistTrackDragOver}
                                handleDrop={isReadOnlyShared ? null : handlePlaylistTrackDrop}
                                handleDragEnd={isReadOnlyShared ? null : handlePlaylistTrackDragEnd}
                                dragOverPosition={currentDragOverPosition}
                              />
                            );
                          })}
                          
                          {isDetailEmpty && (
                            <div className={`empty-list-message ${isDetailDragOver ? 'drag-over' : ''}`}>
                              등록된 음악이 없습니다.
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>
        )}

        {/* 탭 2: 실시간 대기열 뷰 */}
        {activeTab === 'queue' && (
          <div className="tab-content-panel queue-list-panel">
            <div className="playlist-detail-header queue-header">
              <div key="header-queue" className={`playlist-detail-header-inner ${isExitingDetail ? 'header-fade-out' : 'header-fade-in'}`}>
                <Button 
                  variant="icon"
                  size="md"
                  onClick={handleSidebarBack}
                  onDragOver={handleBackDragOver}
                  onDragLeave={handleBackDragLeave}
                  onDrop={handleBackDrop}
                  className={isBackDragOver ? 'drag-over-btn' : ''}
                  title="이전 화면으로 돌아가기"
                  aria-label="이전 화면으로 돌아가기"
                  leadingIcon={<ChevronLeft size={20} strokeWidth={1.75} />}
                />
                <div className="playlist-detail-title-area">
                  <h3 className="playlist-detail-title">
                    대기열
                  </h3>
                </div>
                <div className="playlist-detail-header-actions">
                  <Dropdown 
                    options={queueDropdownOptions}
                    align="right"
                    trigger={(isOpen) => (
                      <button 
                        type="button"
                        className={`sofar-dropdown-trigger-btn ${isOpen ? 'active' : ''}`}
                        title="더보기"
                        aria-label="더보기 메뉴"
                      >
                        <MoreHorizontal size={18} strokeWidth={1.75} />
                      </button>
                    )}
                  />
                </div>
              </div>
            </div>

            {/* 대기열 본문: 탭이 열릴 때 줌인, 뒤로 갈 때 줌아웃 (상세 목록과 같은 효과) */}
            <div className={`queue-list-body ${isExitingDetail ? 'detail-exit-zoom' : ''}`}>
            <div 
              className="track-item-list scrollbar-none"
              onDragOver={handleContainerDragOver}
              onDragLeave={handleContainerDragLeave}
              onDrop={handleContainerDrop}
            >
              {queue.map((track, index) => (
                <QueueRowItem 
                  key={`queue-${track.id}-${index}`}
                  track={track}
                  index={index}
                  currentTrack={currentTrack}
                  isPlaying={isPlaying}
                  togglePlay={togglePlay}
                  queueLength={queue.length}
                  handleDragStart={handleDragStart}
                  handleDragOver={handleDragOver}
                  handleDrop={handleDrop}
                  handleDragEnd={handleDragEnd}
                  dragOverPosition={dragOverInfo && dragOverInfo.index === index ? dragOverInfo.position : null}
                  moveQueueItem={moveQueueItem}
                  playTrack={(t) => {
                    playTrack(t);
                    if (setPlayingSource) setPlayingSource({ type: 'queue' });
                  }}
                  removeFromQueue={removeFromQueue}
                />
              ))}
              
              {queue.length === 0 && (
                <div className={`empty-list-message queue ${isQueueDragOver ? 'drag-over' : ''}`}>
                  현재 대기열이 비어 있습니다.
                </div>
              )}
            </div>
            </div>
          </div>
        )}

        {/* ── 사이드바 하단 고정 대기열 컨트롤 바 (대기열 탭이 아닐 때만 노출) ── */}
      {activeTab !== 'queue' && (
        <div 
          className={`playlist-bottom-control-bar ${isQueueDragOver ? 'drag-over' : ''} ${queueBarEntered ? '' : 'is-entering'}`}
          onAnimationEnd={(e) => {
            if (e.target === e.currentTarget) setQueueBarEntered(true);
          }}
          onDragOver={handleQueueDragOver}
          onDragLeave={handleQueueDragLeave}
          onDrop={handleQueueDrop}
        >
          <Button 
            variant="secondary"
            className="btn-create-playlist-bar"
            onClick={() => {
              if (setActiveSharedPlaylist) setActiveSharedPlaylist(null);
              setSelectedPlaylistId(null);
              setActiveTab('queue');
            }}
            leadingIcon={<ListMusic size={16} />}
          >
            대기열
            {queue.length > 0 && (
              <span className="queue-btn-badge">{queue.length}</span>
            )}
          </Button>
        </div>
      )}
      </div>

      {/* ── 사이드바 하단 미니 플레이어 영역 (부드러운 확장 트랜지션) ── */}
      <div className={`sidebar-miniplayer-wrapper ${currentTrack ? 'show' : ''}`}>
        <div className="sidebar-miniplayer-section">
          <div id="sidebar-miniplayer-slot" className="sidebar-miniplayer-slot">
            {displayInVinyl && (
              <div 
                className="sidebar-miniplayer-in-vinyl-msg"
                onClick={triggerReturnToVinyl}
                title="미니 플레이어로 복원"
              >
                <TvMinimal size={36} strokeWidth={1.5} />
                <span className="in-vinyl-text">플레이어에서 영상 재생 중</span>
                <span className="in-vinyl-subtext">클릭하여 사이드바 배치로 복원</span>
              </div>
            )}
          </div>
        </div>
      </div>


      {/* 플레이리스트 생성 모달 */}
      <PlaylistModal 
        isOpen={isCreateModalOpen}
        mode="create"
        onClose={() => setIsCreateModalOpen(false)}
        onSubmit={handleCreatePlaylist}
        render2x2Cover={render2x2Cover}
      />

      {/* 플레이리스트 정보 수정 모달 */}
      <PlaylistModal 
        isOpen={!!editingPlaylist}
        mode="edit"
        initialPlaylist={editingPlaylist}
        onClose={() => setEditingPlaylist(null)}
        onSubmit={handleUpdatePlaylistInfo}
        render2x2Cover={render2x2Cover}
      />
    </div>
  );
}
