import { useState, useEffect } from 'react';
import { coverImageSrc } from '@sofar/ui';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Button, Input, Badge, Logo, Checkbox } from '../components/ui';
import { Plus, Trash2, Edit, ArrowUp, ArrowDown, Eye, EyeOff, Loader2, ListMusic, Lock, Sparkles, Radio, Clock, CheckCircle2, RefreshCw } from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import PlaylistTracksModal, { skippedTracksOf } from '../components/PlaylistTracksModal';
import FeedPublishModal from '../components/FeedPublishModal';
import VideoRematchModal from '../components/VideoRematchModal';
import { useAdmin } from '../context/AdminContext';
import { useToast } from '../context/ToastContext';
import './CurationsPage.css';
import PageLoading from '../components/PageLoading';
import {
  CATEGORY_LABELS,
  isInRecommendTab,
  isAwaitingReview,
  isUserAwaitingReview,
} from '../components/playlist-editor/editorUtils';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';
const WEB_URL = import.meta.env.VITE_WEB_URL || 'http://localhost:5173';

/** 외부 피드 플레이리스트가 들어온 경로 */
const FEED_ORIGIN_LABELS = { request: '바로 만들기', auto: '자동 발행', category: '피드' };

/** 외부 피드로 받아 아직 게시하지 않은 플레이리스트 */
const isFeedPending = (p) => p.source === 'curation_feed' && !p.is_active;
/** 외부 피드 플레이리스트의 카테고리 키 (externalId = cf:<key>) */
const feedCategoryKey = (p) => String(p.external_id || '').replace(/^cf:/, '');

/** 노출 상태 칸: 지금 상태만 보여 준다 (누를 수 없음). 바꾸는 버튼은 관리 열에 작게 둔다 */
function ExposureCell({ tone, icon, label, stateTitle }) {
  return (
    <span className={`status-badge static ${tone}`} title={stateTitle}>
      {icon}
      <span>{label}</span>
    </span>
  );
}

/** 관리 열의 노출 바꾸기 버튼: 작은 글자 버튼 (누르면 일어날 일을 적는다) */
function ExposureAction({ label, onClick, title, positive = false }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className={`exposure-action ${positive ? 'is-positive' : ''}`}
      onClick={onClick}
      title={title}
    >
      {label}
    </Button>
  );
}

export default function CurationsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // 예전 주소: 상황(?category=situation)은 테마로, 외부 피드(?category=feed)는 검토 대기로 연다
  const LEGACY_TABS = { situation: 'theme', feed: 'review' };
  const rawCategory = searchParams.get('category');
  const categoryParam = LEGACY_TABS[rawCategory] || rawCategory;
  const { showErrorToast, showSuccessToast } = useToast();

  const {
    adminKey,
    isLoggedIn,
    playlists,
    setPlaylists,
    userPlaylists,
    setUserPlaylists,
    isLoading,
    isUserLoading,
    isFetched,
    isUserFetched,
    fetchPlaylists,
    fetchUserPlaylists,
    login,
    logout,
    isRightSidebarOpen,
  } = useAdmin();

  const [keyInput, setKeyInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [activeTab, setActiveTab] = useState(categoryParam || 'all');
  // 곡 목록 미리보기: { playlist, editPath }
  const [preview, setPreview] = useState(null);
  // 제목을 정해 게시할 외부 피드 플레이리스트
  const [publishTarget, setPublishTarget] = useState(null);
  // 수록곡 유튜브 영상 다시 매칭 창
  const [isRematchOpen, setIsRematchOpen] = useState(false);
  // 검토 대기에서 고른 외부 피드 플레이리스트 id
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [activeTab]);

  /** 행의 플레이리스트 칸을 눌렀을 때 곡 목록을 연다 (Enter·Space도 지원) */
  const openPreviewProps = (playlist, editPath) => ({
    role: 'button',
    tabIndex: 0,
    title: '곡 목록 보기',
    'aria-label': `${playlist.title || '플레이리스트'} 곡 목록 보기`,
    onClick: () => setPreview({ playlist, editPath }),
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setPreview({ playlist, editPath });
      }
    },
  });

  useEffect(() => {
    const targetCategory = categoryParam || 'all';
    if (targetCategory !== activeTab) {
      setActiveTab(targetCategory);
    }
  }, [categoryParam]);

  const handleTabChange = (newTab) => {
    setActiveTab(newTab);
    setSearchParams({ category: newTab });
  };

  useEffect(() => {
    const savedKey = sessionStorage.getItem('sofar_admin_key') || localStorage.getItem('sofar_admin_key') || adminKey;
    if (savedKey) {
      // 이미 받은 목록이 있으면 로딩 화면 없이 뒤에서 새로 받는다
      // (메뉴를 옮길 때 목록 → 로딩 → 목록으로 깜빡이지 않게)
      fetchPlaylists(savedKey, isFetched);
      fetchUserPlaylists(savedKey, isUserFetched);
    }
  }, [location.key, adminKey]);

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!keyInput.trim()) return;

    setIsVerifying(true);
    setAuthError('');

    try {
      const res = await login(keyInput);
      if (!res.success) {
        setAuthError(res.message);
        showErrorToast(res.message, '인증 실패');
      } else {
        showSuccessToast('관리자로 성공적으로 로그인했습니다.', '로그인 성공');
      }
    } catch (err) {
      setAuthError('서버 연결 실패: API 서버가 실행 중인지 확인하세요.');
      showErrorToast('서버 연결에 실패했습니다.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleLogout = () => {
    logout();
  };

  const handleToggleUserActive = async (playlist) => {
    const currentActive = playlist.is_active !== false && playlist.is_public !== false;
    const newStatus = !currentActive;
    if (newStatus && !window.confirm(`'${playlist.title}'을(를) 공개할까요?\n앱 홈 추천 탭과 채널에 보이게 됩니다.`)) return;
    try {
      const res = await fetch(`${API_BASE}/api/admin/user-playlists/${playlist.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': adminKey,
        },
        body: JSON.stringify({ is_public: newStatus, is_active: newStatus }),
      });

      if (res.ok) {
        setUserPlaylists((prev) =>
          prev.map((item) =>
            item.id === playlist.id ? { ...item, is_public: newStatus, is_active: newStatus } : item
          )
        );
        showSuccessToast(`공유 상태가 ${newStatus ? '공개' : '비공개'}로 변경되었습니다.`);
      } else {
        showErrorToast('상태 변경 실패');
      }
    } catch (err) {
      console.error('Failed to update user playlist active status:', err);
      showErrorToast('상태 변경 중 오류가 발생했습니다.');
    }
  };

  const handleDeleteUserPlaylist = async (id, title) => {
    if (!window.confirm(`'${title}' 공유 플레이리스트를 삭제하시겠습니까?`)) return;

    try {
      const res = await fetch(`${API_BASE}/api/admin/user-playlists/${id}`, {
        method: 'DELETE',
        headers: { 'x-admin-key': adminKey },
      });

      if (res.ok) {
        setUserPlaylists((prev) => prev.filter((item) => item.id !== id));
        showSuccessToast(`'${title}' 공유 플레이리스트가 삭제되었습니다.`);
      } else {
        showErrorToast('삭제 실패');
      }
    } catch (err) {
      console.error('Failed to delete user playlist:', err);
      showErrorToast('삭제 중 오류가 발생했습니다.');
    }
  };

  const handleToggleActive = async (playlist) => {
    const newStatus = !playlist.is_active;
    if (newStatus && !window.confirm(`'${playlist.title}'을(를) 앱에 노출할까요?`)) return;
    try {
      const res = await fetch(`${API_BASE}/api/admin/playlists/${playlist.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': adminKey,
        },
        body: JSON.stringify({ is_active: newStatus }),
      });

      if (res.ok) {
        setPlaylists((prev) =>
          prev.map((item) =>
            item.id === playlist.id ? { ...item, is_active: newStatus } : item
          )
        );
        showSuccessToast(`공개 상태가 ${newStatus ? '공개' : '비공개'}로 변경되었습니다.`);
      } else {
        showErrorToast('상태 변경 실패');
      }
    } catch (err) {
      console.error('Failed to update playlist status:', err);
      showErrorToast('상태 변경 중 오류가 발생했습니다.');
    }
  };

  /** 외부 피드 플레이리스트를 정한 제목으로 게시한다 (게시 창에서 부른다) */
  const publishWithTitle = async (playlist, title) => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/curation-feed/playlists/${encodeURIComponent(playlist.id)}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify({ title }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.success === false) throw new Error(json?.message || `HTTP ${res.status}`);
      setPlaylists((prev) => prev.map((item) => (item.id === playlist.id ? { ...item, title, is_active: true } : item)));
      showSuccessToast(`'${title}'을(를) 게시했습니다.`, '게시 완료');
      return true;
    } catch (err) {
      console.error('Failed to publish feed playlist:', err);
      showErrorToast(err.message || '게시하지 못했습니다.');
      return false;
    }
  };

  /**
   * 외부 피드 일괄 처리: publish(게시) · remove(삭제하고 자동화 설정에서 그 카테고리도 해제)
   * @returns { count, removedCategories } (실패하면 null)
   */
  const runFeedAction = async (action, ids) => {
    if (ids.length === 0) return null;
    setBulkBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/admin/curation-feed/playlists/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify({ ids }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.success === false) throw new Error(json?.message || `HTTP ${res.status}`);
      const updated = new Set(json.updated || []);
      setPlaylists((prev) =>
        action === 'remove'
          ? prev.filter((item) => !updated.has(item.id))
          : prev.map((item) => (updated.has(item.id) ? { ...item, is_active: true } : item))
      );
      setSelectedIds((prev) => new Set([...prev].filter((id) => !updated.has(id))));
      return { count: updated.size, removedCategories: json.removedCategories || [] };
    } catch (err) {
      console.error(`Failed to ${action} feed playlists:`, err);
      showErrorToast('처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      return null;
    } finally {
      setBulkBusy(false);
    }
  };

  const REMOVE_NOTE = '\n삭제한 플레이리스트는 되돌릴 수 없습니다.';

  const handleBulk = async (action) => {
    const ids = [...selectedIds];
    const label = action === 'publish' ? '게시' : '삭제';
    const extra = action === 'remove' ? REMOVE_NOTE : '';
    if (!window.confirm(`선택한 플레이리스트 ${ids.length}개를 ${label}하시겠습니까?${extra}`)) return;
    const res = await runFeedAction(action, ids);
    if (res) showSuccessToast(`플레이리스트 ${res.count}개를 ${label}했습니다.`, `${label} 완료`);
  };

  /** 외부 피드 플레이리스트 삭제: 카테고리를 남겨 두면 다음 전송 때 다시 생기므로 함께 해제한다 */
  const handleRemoveFeed = async (playlist) => {
    if (!window.confirm(`'${playlist.title}' 플레이리스트를 삭제하시겠습니까?${REMOVE_NOTE}`)) return;
    const res = await runFeedAction('remove', [playlist.id]);
    if (res?.count) {
      const note = res.removedCategories.length ? ' 자동 발행 후보에서도 뺐습니다.' : '';
      showSuccessToast(`'${playlist.title}'을(를) 삭제했습니다.${note}`, '삭제 완료');
    }
  };

  const toggleSelected = (id) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleDelete = async (id, title) => {
    if (!window.confirm(`'${title}' 플레이리스트를 삭제하시겠습니까?`)) return;

    try {
      const res = await fetch(`${API_BASE}/api/admin/playlists/${id}`, {
        method: 'DELETE',
        headers: { 'x-admin-key': adminKey },
      });

      if (res.ok) {
        setPlaylists((prev) => prev.filter((item) => item.id !== id));
        showSuccessToast(`'${title}' 큐레이션이 삭제되었습니다.`);
      } else {
        showErrorToast('삭제 실패');
      }
    } catch (err) {
      console.error('Failed to delete playlist:', err);
      showErrorToast('삭제 중 오류가 발생했습니다.');
    }
  };

  /** 보이는 목록(filteredPlaylists)에서 바로 위·아래 항목과 자리를 바꾼다 */
  const handleMove = async (index, direction) => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= filteredPlaylists.length) return;

    const from = playlists.findIndex((p) => p.id === filteredPlaylists[index].id);
    const to = playlists.findIndex((p) => p.id === filteredPlaylists[targetIndex].id);
    if (from < 0 || to < 0) return;
    const updated = [...playlists];
    [updated[from], updated[to]] = [updated[to], updated[from]];

    setPlaylists(updated);

    try {
      const orderedIds = updated.map((item) => item.id);
      await fetch(`${API_BASE}/api/admin/playlists-reorder`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': adminKey,
        },
        body: JSON.stringify({ orderedIds }),
      });
    } catch (err) {
      console.error('Failed to reorder playlists:', err);
      fetchPlaylists();
    }
  };

  const visiblePlaylists = playlists;
  const filteredPlaylists = playlists.filter((item) => {
    if (activeTab === 'all') return true;
    // 검토 대기: 아직 앱에 보이지 않는 것 (외부 피드 승인 대기, 숨겨 둔 큐레이션)
    if (activeTab === 'review') return isAwaitingReview(item);
    // 추천: 앱 홈 '추천' 탭에 보이는 것 (추천 분류 + 추천 탭에도 노출 + 외부 피드)
    if (activeTab === 'recommend') return isInRecommendTab(item);
    return item.category === activeTab;
  });

  const feedPendingIds = playlists.filter(isFeedPending).map((item) => item.id);
  const feedPendingCount = feedPendingIds.length;
  // 검토 대기에서 고를 수 있는 것: 외부 피드 플레이리스트 (일괄 게시·삭제)
  const selectableIds = filteredPlaylists.filter((item) => item.source === 'curation_feed').map((item) => item.id);
  // 공유 탭에는 공개된 것만, 운영 계정의 비공개 플레이리스트는 검토 대기에
  const sharedPlaylists = userPlaylists.filter((item) => !isUserAwaitingReview(item));
  const reviewUserPlaylists = userPlaylists.filter(isUserAwaitingReview);
  const reviewCount = playlists.filter(isAwaitingReview).length + reviewUserPlaylists.length;
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id));

  const getTabLabel = (tab) => {
    switch (tab) {
      case 'theme': return '테마별 큐레이션';
      case 'genre': return '장르별 큐레이션';
      case 'recommend': return '추천 탭 큐레이션';
      case 'user_shared': return '공유 플레이리스트';
      case 'review': return '검토 대기';
      default: return '전체 큐레이션';
    }
  };

  /** 유저 플레이리스트 표 (공유 탭, 검토 대기의 운영 계정 플레이리스트) */
  const renderUserTable = (list) => (
        <div className="admin-table-card">
          <table className="admin-table">
            <thead>
              <tr>
                <th>플레이리스트</th>
                <th className="col-author">소유자</th>
                <th className="col-track-count">곡 수</th>
                <th className="col-status">노출 상태</th>
                <th className="col-actions">관리</th>
              </tr>
            </thead>
            <tbody>
              {list.map((item) => {
                const tracksCount = Array.isArray(item.tracks) ? item.tracks.length : 0;
                const isExposed = item.is_active !== false && item.is_public !== false;
                return (
                  <tr key={item.id}>
                    <td>
                      <div
                        className="playlist-cover-cell clickable"
                        {...openPreviewProps(item, `/playlist/${item.id}?type=user`)}
                      >
                        {item.cover || item.cover_url ? (
                          <img
                            src={coverImageSrc(item.cover || item.cover_url)}
                            alt={item.title}
                            className="playlist-cover-img"
                            onError={(e) => { e.target.style.display = 'none'; }}
                          />
                        ) : (
                          <div className="playlist-cover-img">
                            <ListMusic size={16} />
                          </div>
                        )}
                        <div className="playlist-title-info">
                          <span className="playlist-title-text">{item.title}</span>
                          <span className="playlist-subtitle-text">
                            {item.description || '유저 플레이리스트'}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="text-center">
                      <div className="author-info-cell">
                        <span className="author-nickname">
                          {item.owner_nickname || item.user_nickname || item.author || '익명'}
                            {item.owner_managed && (
                              <Badge variant="secondary" className="badge-managed" title="관리자가 운영하는 계정">
                                운영
                              </Badge>
                            )}
                          </span>
                        {item.owner_handle && <span className="author-user-id">@{item.owner_handle}</span>}
                      </div>
                    </td>
                    <td className="col-track-count text-center">
                      {tracksCount}곡
                    </td>
                    <td className="text-center">
                      {isExposed ? (
                        <ExposureCell
                          tone="active"
                          icon={<Eye size={12} />}
                          label="공개 중"
                          stateTitle="앱에 보이는 중"
                        />
                      ) : (
                        <ExposureCell
                          tone="inactive"
                          icon={<EyeOff size={12} />}
                          label="비공개"
                          stateTitle="아직 앱에 보이지 않음"
                        />
                      )}
                    </td>
                    <td className="text-right">
                      <div className="action-row">
                        <ExposureAction
                          label={isExposed ? '숨기기' : '공개하기'}
                          positive={!isExposed}
                          onClick={() => handleToggleUserActive(item)}
                          title={isExposed ? '비공개로 돌려 앱에서 숨깁니다' : '공개해 앱 홈 추천 탭과 채널에 보이게 합니다'}
                        />
                        <Button
                          variant="secondary"
                          size="md"
                          leadingIcon={<Edit size={16} />}
                          onClick={() => navigate(`/playlist/${item.id}?type=user`)}
                        >
                        </Button>
                        <Button
                          variant="danger"
                          size="md"
                          leadingIcon={<Trash2 size={16} />}
                          onClick={() => handleDeleteUserPlaylist(item.id, item.title)}
                        >
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
  );

  /**
   * sofar 큐레이션 표. selectMode면 순서 칸 대신 외부 피드 플레이리스트 선택 칸을 보여 준다.
   * 고를 수 있는 외부 피드 플레이리스트가 없으면 그 칸을 아예 빼서 빈 칸이 남지 않게 한다.
   */
  const renderCuratedTable = (list, selectMode) => {
    const showFirstCol = !selectMode || list.some((item) => item.source === 'curation_feed');
    return (
        <div className="admin-table-card">
          <table className="admin-table">
            <thead>
              <tr>
                {showFirstCol && (
                <th className="col-order">
                  {selectMode ? (
                    <Checkbox
                      id="feed-select-all"
                      className="feed-select"
                      checked={allSelected}
                      disabled={selectableIds.length === 0}
                      onChange={() => setSelectedIds(allSelected ? new Set() : new Set(selectableIds))}
                      aria-label="외부 피드 플레이리스트 모두 선택"
                      title="외부 피드로 받은 플레이리스트만 고를 수 있습니다 (게시·삭제)"
                    />
                  ) : (
                    '순서'
                  )}
                </th>
                )}
                <th>플레이리스트</th>
                <th className="col-category">카테고리</th>
                <th className="col-track-count">곡 수</th>
                <th className="col-status">노출 상태</th>
                <th className="col-actions">관리</th>
              </tr>
            </thead>
            <tbody>
              {list.map((item, index) => {
                const tracksCount = Array.isArray(item.tracks) ? item.tracks.length : 0;
                const isSystem = Boolean(item.is_system);
                const isFeed = item.source === 'curation_feed';
                const isPending = isFeedPending(item);
                const skippedCount = isFeed ? skippedTracksOf(item).length : 0;

                return (
                  <tr
                    key={item.id}
                    className={isSystem ? 'system-curation-row' : ''}
                  >
                    {showFirstCol && (
                    <td className="text-center">
                      {selectMode ? (
                        isFeed && (
                          <Checkbox
                            id={`feed-select-${item.id}`}
                            className="feed-select"
                            checked={selectedIds.has(item.id)}
                            onChange={() => toggleSelected(item.id)}
                            aria-label={`'${item.title}' 선택`}
                          />
                        )
                      ) : isSystem ? (
                        <span className="system-fixed-tag" title="시스템 기본 연동 플레이리스트 (실시간 자동 차트)">
                          <Lock size={13} />
                        </span>
                      ) : (
                        <div className="order-btn-group justify-center">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="order-btn"
                            disabled={index === 0}
                            onClick={() => handleMove(index, 'up')}
                            title="위로 이동"
                            leadingIcon={<ArrowUp size={13} />}
                          />
                          <Button
                            variant="secondary"
                            size="sm"
                            className="order-btn"
                            disabled={index === list.length - 1}
                            onClick={() => handleMove(index, 'down')}
                            title="아래로 이동"
                            leadingIcon={<ArrowDown size={13} />}
                          />
                        </div>
                      )}
                    </td>
                    )}
                    <td>
                      <div
                        className="playlist-cover-cell clickable"
                        {...openPreviewProps(item, isSystem ? null : `/playlist/${item.id}`)}
                      >
                        {item.cover || item.cover_url ? (
                          <img
                            src={coverImageSrc(item.cover || item.cover_url)}
                            alt={item.title}
                            className="playlist-cover-img"
                            onError={(e) => { e.target.style.display = 'none'; }}
                          />
                        ) : (
                          <div className="playlist-cover-img">
                            <ListMusic size={16} />
                          </div>
                        )}
                        <div className="playlist-title-info">
                          <div className="playlist-title-header-row">
                            <span className="playlist-title-text">{item.title}</span>
                            {isFeed && (
                              <Badge
                                variant="primary"
                                className="badge-feed"
                                title="외부 큐레이션 피드로 받은 플레이리스트"
                              >
                                {FEED_ORIGIN_LABELS[item.external_meta?.origin] || '피드'}
                              </Badge>
                            )}
                          </div>
                          <span className="playlist-subtitle-text">
                            {isFeed && item.external_meta?.concept
                              ? `${item.external_meta.concept} · ${item.subtitle || ''}`
                              : item.subtitle || item.category_label || 'sofar'}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="text-center">
                      {isSystem ? (
                        <Badge variant="primary" className="badge-system-auto">
                          시스템
                        </Badge>
                      ) : (
                        <Badge variant="secondary">
                          {CATEGORY_LABELS[item.category] || '테마'}
                          {/* 장르·테마인데 추천 탭에도 보이는 것 */}
                          {item.category !== 'recommend' && item.show_in_recommend ? ' · 추천' : ''}
                          {/* 계절·기념일 플레이리스트는 노출 기간을 함께 보여 준다 */}
                          {item.season_start && item.season_end
                            ? ` · ${item.season_start}~${item.season_end}`
                            : ''}
                        </Badge>
                      )}
                    </td>
                    <td className="col-track-count text-center">
                      {tracksCount}곡
                      {skippedCount > 0 && (
                        <span className="track-skipped-note" title="피드로 받았지만 저장하지 않은 곡 (플레이리스트를 누르면 목록이 보입니다)">
                          {skippedCount}곡 빠짐
                        </span>
                      )}
                    </td>
                    <td className="text-center">
                      {isSystem ? (
                        <div className="status-badge active static" title="실시간 음원 차트 자동 연동 중">
                          <Radio size={12} />
                          <span>실시간</span>
                        </div>
                      ) : isPending ? (
                        <ExposureCell
                          tone="pending"
                          icon={<Clock size={12} />}
                          label="승인 대기"
                          stateTitle="외부 피드로 받아 아직 게시하지 않음"
                        />
                      ) : item.is_active ? (
                        <ExposureCell
                          tone="active"
                          icon={<Eye size={12} />}
                          label="노출 중"
                          stateTitle="앱에 보이는 중"
                        />
                      ) : (
                        <ExposureCell
                          tone="inactive"
                          icon={<EyeOff size={12} />}
                          label="숨김"
                          stateTitle="아직 앱에 보이지 않음"
                        />
                      )}
                    </td>
                    <td className="text-center">
                      {isSystem ? (
                        <Button
                          variant="secondary"
                          size="md"
                          leadingIcon={<Eye size={16} />}
                          onClick={() => navigate(`/playlist/${item.id}?readonly=true`)}
                          title="실시간 수록곡 목록 미리보기"
                        >
                        </Button>
                      ) : (
                        <div className="action-row">
                          {isPending ? (
                            <ExposureAction
                              label="게시하기"
                              positive
                              onClick={() => setPublishTarget(item)}
                              title="제목을 정해 앱에 게시합니다"
                            />
                          ) : (
                            <ExposureAction
                              label={item.is_active ? '숨기기' : '노출하기'}
                              positive={!item.is_active}
                              onClick={() => handleToggleActive(item)}
                              title={item.is_active ? '앱에서 숨깁니다' : '앱에 보이게 합니다'}
                            />
                          )}
                          <Button
                            variant="secondary"
                            size="md"
                            leadingIcon={<Edit size={16} />}
                            onClick={() => navigate(`/playlist/${item.id}`)}
                          >
                          </Button>
                          {isFeed ? (
                            <Button
                              variant="danger"
                              size="md"
                              disabled={bulkBusy}
                              leadingIcon={<Trash2 size={16} />}
                              onClick={() => handleRemoveFeed(item)}
                              title="삭제"
                              data-key={feedCategoryKey(item)}
                              aria-label={`'${item.title}' 삭제`}
                            >
                            </Button>
                          ) : (
                            <Button
                              variant="danger"
                              size="md"
                              leadingIcon={<Trash2 size={16} />}
                              onClick={() => handleDelete(item.id, item.title)}
                            >
                            </Button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
    );
  };

  return (
    <AdminLayout
      pageTitle={getTabLabel(activeTab)}
      activeTab={activeTab}
      onTabChange={handleTabChange}
    >
      <div className="curation-toolbar">
            <div className="admin-category-tabs">
              <button
                className={`admin-tab-btn ${activeTab === 'all' ? 'active' : ''}`}
                onClick={() => handleTabChange('all')}
              >
                <span>전체</span>
                <span className="admin-tab-badge">
                  {visiblePlaylists.length}
                </span>
              </button>
              <button
                className={`admin-tab-btn ${activeTab === 'theme' ? 'active' : ''}`}
                onClick={() => handleTabChange('theme')}
              >
                <span>테마</span>
                <span className="admin-tab-badge">
                  {visiblePlaylists.filter((p) => p.category === 'theme').length}
                </span>
              </button>
              <button
                className={`admin-tab-btn ${activeTab === 'genre' ? 'active' : ''}`}
                onClick={() => handleTabChange('genre')}
              >
                <span>장르</span>
                <span className="admin-tab-badge">
                  {visiblePlaylists.filter((p) => p.category === 'genre').length}
                </span>
              </button>
              <button
                className={`admin-tab-btn ${activeTab === 'recommend' ? 'active' : ''}`}
                onClick={() => handleTabChange('recommend')}
                title="앱 홈 플레이리스트 '추천' 탭에 보이는 플레이리스트 (추천 분류, 추천 탭에도 노출, 외부 피드)"
              >
                <span>추천</span>
                <span className="admin-tab-badge">
                  {visiblePlaylists.filter(isInRecommendTab).length}
                </span>
              </button>
              {/* 위는 앱에서 보이는 자리별, 아래는 검토할 것과 유저가 만든 것 */}
              <span className="admin-tab-divider" aria-hidden="true" />
              <button
                className={`admin-tab-btn ${activeTab === 'review' ? 'active' : ''}`}
                onClick={() => handleTabChange('review')}
                title="아직 앱에 보이지 않는 플레이리스트 (외부 피드 승인 대기, 숨겨 둔 큐레이션, 운영 계정의 비공개 플레이리스트)"
              >
                <span>검토 대기</span>
                <span className="admin-tab-badge">{reviewCount}</span>
                {reviewCount > 0 && (
                  <span className="pending-dot" role="img" aria-label={`검토 대기 ${reviewCount}개`} />
                )}
              </button>
              <button
                className={`admin-tab-btn share ${activeTab === 'user_shared' ? 'active tab-highlight' : ''}`}
                onClick={() => handleTabChange('user_shared')}
              >
                <span>유저 공유</span>
                <span className="admin-tab-badge">
                  {sharedPlaylists.length}
                </span>
              </button>
            </div>

            <div className="curation-toolbar-actions">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setIsRematchOpen(true)}
                leadingIcon={<RefreshCw size={14} />}
                title="영어 이름 곡을 한국어로 바꾸고, 수록곡 유튜브 영상을 지금 매칭 규칙으로 다시 찾습니다"
              >
                곡 정보·영상 다시 매칭
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => navigate('/playlist/new')}
                leadingIcon={<Plus size={14} />}
              >
                새 큐레이션 생성
              </Button>
            </div>
          </div>

          {activeTab === 'review' && feedPendingCount > 0 && (
            <div className="feed-pending-notice">
              <span className="pending-dot" aria-hidden="true" />
              <span>
                승인 대기 중인 플레이리스트가 {feedPendingCount}개 있습니다. &lsquo;승인 대기&rsquo;를 누르면 추천 제목을
                보고 제목을 정해 게시할 수 있습니다. 여러 개를 고르면 지금 제목 그대로 한꺼번에 게시합니다.
              </span>
              <Button
                variant="secondary"
                size="sm"
                className="feed-notice-action"
                onClick={() => setSelectedIds(new Set(feedPendingIds))}
              >
                승인 대기 모두 선택
              </Button>
            </div>
          )}

          {activeTab === 'review' && selectedIds.size > 0 && (
            <div className="feed-bulk-bar" role="region" aria-label="선택한 플레이리스트 일괄 처리">
              <span className="feed-bulk-count">{selectedIds.size}개 선택됨</span>
              <Button
                variant="primary"
                size="sm"
                disabled={bulkBusy}
                onClick={() => handleBulk('publish')}
                leadingIcon={bulkBusy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
              >
                게시
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={bulkBusy}
                onClick={() => handleBulk('remove')}
                leadingIcon={<Trash2 size={13} />}
              >
                삭제
              </Button>
              <Button variant="secondary" size="sm" disabled={bulkBusy} onClick={() => setSelectedIds(new Set())}>
                선택 해제
              </Button>
            </div>
          )}

          {activeTab === 'user_shared' ? (
            isUserLoading ? (
              <PageLoading message="공유 플레이리스트를 불러오고 있습니다" />
            ) : sharedPlaylists.length === 0 ? (
              <div className="empty-state">
                <ListMusic size={32} className="empty-state-icon" />
                <p className="empty-state-text">등록된 공유 플레이리스트가 없습니다.</p>
              </div>
            ) : (
              renderUserTable(sharedPlaylists)
            )
          ) : isLoading ? (
            <PageLoading message="플레이리스트를 불러오고 있습니다" />
          ) : activeTab === 'review' ? (
            reviewCount === 0 ? (
              <div className="empty-state">
                <CheckCircle2 size={40} className="empty-state-icon" />
                <p className="empty-state-text">검토할 플레이리스트가 없습니다.</p>
              </div>
            ) : (
              <>
                {filteredPlaylists.length > 0 && (
                  <section className="review-section">
                    <h3 className="review-section-title">
                      sofar 큐레이션 <span className="review-section-count">{filteredPlaylists.length}</span>
                    </h3>
                    {renderCuratedTable(filteredPlaylists, true)}
                  </section>
                )}
                {reviewUserPlaylists.length > 0 && (
                  <section className="review-section">
                    <h3 className="review-section-title">
                      운영 계정 플레이리스트 <span className="review-section-count">{reviewUserPlaylists.length}</span>
                    </h3>
                    <p className="review-section-desc">
                      아직 비공개입니다. 관리 열의 &lsquo;공개하기&rsquo;를 누르면 앱 홈 추천 탭과 채널에 보입니다.
                    </p>
                    {renderUserTable(reviewUserPlaylists)}
                  </section>
                )}
              </>
            )
          ) : filteredPlaylists.length === 0 ? (
            <div className="empty-state">
              <ListMusic size={40} className="empty-state-icon" />
              <p className="empty-state-text">등록된 플레이리스트가 없습니다.</p>
            </div>
          ) : (
            renderCuratedTable(filteredPlaylists, false)
          )}
      <VideoRematchModal
        isOpen={isRematchOpen}
        onClose={() => setIsRematchOpen(false)}
        playlists={playlists}
        adminKey={adminKey}
        onApplied={() => fetchPlaylists(adminKey, true)}
      />
      <FeedPublishModal
        playlist={publishTarget}
        onClose={() => setPublishTarget(null)}
        onPublish={(title) => publishWithTitle(publishTarget, title)}
      />
      <PlaylistTracksModal
        playlist={preview?.playlist || null}
        onClose={() => setPreview(null)}
        onEdit={
          preview?.editPath
            ? () => {
                const path = preview.editPath;
                setPreview(null);
                navigate(path);
              }
            : undefined
        }
      />
    </AdminLayout>
  );
}
