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
import { CATEGORY_LABELS, isInRecommendTab } from '../components/playlist-editor/editorUtils';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';
const WEB_URL = import.meta.env.VITE_WEB_URL || 'http://localhost:5173';

/** 외부 피드 플레이리스트가 들어온 경로 */
const FEED_ORIGIN_LABELS = { request: '바로 만들기', auto: '자동 발행', category: '피드' };

/** 외부 피드로 받아 아직 게시하지 않은 플레이리스트 */
const isFeedPending = (p) => p.source === 'curation_feed' && !p.is_active;
/** 외부 피드 플레이리스트의 카테고리 키 (externalId = cf:<key>) */
const feedCategoryKey = (p) => String(p.external_id || '').replace(/^cf:/, '');

export default function CurationsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // 상황 분류는 테마로 합쳤다: 예전 주소(?category=situation)는 테마로 연다
  const rawCategory = searchParams.get('category');
  const categoryParam = rawCategory === 'situation' ? 'theme' : rawCategory;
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
  // 외부 피드 탭에서 고른 플레이리스트 id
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
    if (activeTab === 'feed') return item.source === 'curation_feed';
    // 추천: 앱 홈 '추천' 탭에 보이는 것 (추천 분류 + 추천 탭에도 노출 + 외부 피드)
    if (activeTab === 'recommend') return isInRecommendTab(item);
    return item.category === activeTab;
  });

  const feedPlaylists = playlists.filter((item) => item.source === 'curation_feed');
  const feedPendingIds = playlists.filter(isFeedPending).map((item) => item.id);
  const feedPendingCount = feedPendingIds.length;
  const selectableIds = feedPlaylists.map((item) => item.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id));

  const getTabLabel = (tab) => {
    switch (tab) {
      case 'theme': return '테마별 큐레이션';
      case 'genre': return '장르별 큐레이션';
      case 'recommend': return '추천 탭 큐레이션';
      case 'user_shared': return '공유 플레이리스트';
      case 'feed': return '외부 피드 큐레이션';
      default: return '전체 큐레이션';
    }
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
              {/* 위는 카테고리별, 아래는 들어온 경로별 묶음 */}
              <span className="admin-tab-divider" aria-hidden="true" />
              <button
                className={`admin-tab-btn ${activeTab === 'feed' ? 'active' : ''}`}
                onClick={() => handleTabChange('feed')}
                title={
                  feedPendingCount > 0
                    ? `외부 큐레이션 피드로 받은 플레이리스트 (승인 대기 ${feedPendingCount}개)`
                    : '외부 큐레이션 피드로 받은 플레이리스트'
                }
              >
                <span>외부 피드</span>
                <span className="admin-tab-badge">
                  {feedPlaylists.length}
                </span>
                {feedPendingCount > 0 && (
                  <span className="pending-dot" role="img" aria-label={`승인 대기 ${feedPendingCount}개`} />
                )}
              </button>
              <button
                className={`admin-tab-btn share ${activeTab === 'user_shared' ? 'active tab-highlight' : ''}`}
                onClick={() => handleTabChange('user_shared')}
              >
                <span>유저 공유</span>
                <span className="admin-tab-badge">
                  {userPlaylists.length}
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

          {activeTab === 'feed' && feedPendingCount > 0 && (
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

          {activeTab === 'feed' && selectedIds.size > 0 && (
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
            ) : userPlaylists.length === 0 ? (
              <div className="empty-state">
                <ListMusic size={32} className="empty-state-icon" />
                <p className="empty-state-text">등록된 공유 플레이리스트가 없습니다.</p>
              </div>
            ) : (
              <div className="admin-table-card">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>플레이리스트</th>
                      <th className="col-author">소유자</th>
                      <th className="col-track-count">곡 수</th>
                      <th className="col-status">유저 공유</th>
                      <th className="col-status">홈 노출</th>
                      <th className="col-actions">관리</th>
                    </tr>
                  </thead>
                  <tbody>
                    {userPlaylists.map((item) => {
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
                              </span>
                              {item.owner_handle && <span className="author-user-id">@{item.owner_handle}</span>}
                            </div>
                          </td>
                          <td className="col-track-count text-center">
                            {tracksCount}곡
                          </td>
                          <td className="text-center">
                            <div className="status-badge active static" title="유저가 설정한 공유 상태">
                              <Eye size={12} />
                              <span>공개 중</span>
                            </div>
                          </td>
                          <td className="text-center">
                            <button
                              type="button"
                              className={`status-badge clickable ${isExposed ? 'active' : 'inactive'}`}
                              onClick={() => handleToggleUserActive(item)}
                              title="클릭하여 메인 앱 홈 패널 노출/숨김 변경"
                            >
                              {isExposed ? <Eye size={12} /> : <EyeOff size={12} />}
                              <span>{isExposed ? '노출 중' : '숨김'}</span>
                            </button>
                          </td>
                          <td className="text-right">
                            <div className="action-row">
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
            )
          ) : isLoading ? (
            <PageLoading message="플레이리스트를 불러오고 있습니다" />
          ) : filteredPlaylists.length === 0 ? (
            <div className="empty-state">
              <ListMusic size={40} className="empty-state-icon" />
              <p className="empty-state-text">등록된 플레이리스트가 없습니다.</p>
            </div>
          ) : (
            <div className="admin-table-card">
              <table className="admin-table">
                <thead>
                  <tr>
                    <th className="col-order">
                      {activeTab === 'feed' ? (
                        <Checkbox
                          id="feed-select-all"
                          className="feed-select"
                          checked={allSelected}
                          disabled={selectableIds.length === 0}
                          onChange={() => setSelectedIds(allSelected ? new Set() : new Set(selectableIds))}
                          aria-label="외부 피드 플레이리스트 모두 선택"
                        />
                      ) : (
                        '순서'
                      )}
                    </th>
                    <th>플레이리스트</th>
                    <th className="col-category">카테고리</th>
                    <th className="col-track-count">곡 수</th>
                    <th className="col-status">노출 여부</th>
                    <th className="col-actions">관리</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPlaylists.map((item, index) => {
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
                        <td className="text-center">
                          {activeTab === 'feed' ? (
                            <Checkbox
                              id={`feed-select-${item.id}`}
                              className="feed-select"
                              checked={selectedIds.has(item.id)}
                              onChange={() => toggleSelected(item.id)}
                              aria-label={`'${item.title}' 선택`}
                            />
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
                                disabled={index === filteredPlaylists.length - 1}
                                onClick={() => handleMove(index, 'down')}
                                title="아래로 이동"
                                leadingIcon={<ArrowDown size={13} />}
                              />
                            </div>
                          )}
                        </td>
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
                            <button
                              type="button"
                              className="status-badge clickable pending"
                              onClick={() => setPublishTarget(item)}
                              title="제목을 정해 메인 앱에 게시"
                              aria-label={`'${item.title}' 제목 정하고 게시`}
                            >
                              <span className="status-badge-face idle">
                                <Clock size={12} />
                                <span>승인 대기</span>
                              </span>
                              <span className="status-badge-face hover" aria-hidden="true">
                                <CheckCircle2 size={12} />
                                <span>게시하기</span>
                              </span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={`status-badge clickable ${item.is_active ? 'active' : 'inactive'}`}
                              onClick={() => handleToggleActive(item)}
                              title="클릭하여 메인 앱 홈 패널 노출/숨김 변경"
                            >
                              {item.is_active ? <Eye size={12} /> : <EyeOff size={12} />}
                              <span>{item.is_active ? '노출 중' : '숨김'}</span>
                            </button>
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
