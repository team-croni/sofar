import { useState, useEffect } from 'react';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Button, Input, Badge, Logo } from '../components/ui';
import { Plus, Trash2, Edit, ArrowUp, ArrowDown, Eye, EyeOff, Loader2, ListMusic, Lock, Sparkles, Radio, Clock, CheckCircle2 } from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import PlaylistTracksModal, { skippedTracksOf } from '../components/PlaylistTracksModal';
import { useAdmin } from '../context/AdminContext';
import { useToast } from '../context/ToastContext';
import './CurationsPage.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';
const WEB_URL = import.meta.env.VITE_WEB_URL || 'http://localhost:5173';

export default function CurationsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const categoryParam = searchParams.get('category');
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
      fetchPlaylists(savedKey);
      fetchUserPlaylists(savedKey);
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

  /** 외부 큐레이션 피드로 받은 비활성 플레이리스트를 승인(게시)한다 */
  const handleApprove = async (playlist) => {
    if (!window.confirm(`'${playlist.title}' 플레이리스트를 게시하시겠습니까?`)) return;
    try {
      const res = await fetch(`${API_BASE}/api/admin/playlists/${playlist.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-key': adminKey,
        },
        body: JSON.stringify({ is_active: true }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success !== false) {
        setPlaylists((prev) =>
          prev.map((item) => (item.id === playlist.id ? { ...item, is_active: true } : item))
        );
        showSuccessToast(`'${playlist.title}' 플레이리스트를 게시했습니다.`, '승인 완료');
      } else {
        showErrorToast('게시하지 못했습니다.');
      }
    } catch (err) {
      console.error('Failed to approve feed playlist:', err);
      showErrorToast('게시 중 오류가 발생했습니다.');
    }
  };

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

  const handleMove = async (index, direction) => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= playlists.length) return;

    const updated = [...playlists];
    const temp = updated[index];
    updated[index] = updated[targetIndex];
    updated[targetIndex] = temp;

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

  const filteredPlaylists = playlists.filter((item) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'feed') return item.source === 'curation_feed';
    return item.category === activeTab;
  });

  const feedPlaylists = playlists.filter((item) => item.source === 'curation_feed');
  const feedPendingCount = feedPlaylists.filter((item) => !item.is_active).length;

  const getTabLabel = (tab) => {
    switch (tab) {
      case 'theme': return '테마별 큐레이션';
      case 'situation': return '상황별 큐레이션';
      case 'genre': return '장르별 큐레이션';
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
                  {playlists.length}
                </span>
              </button>
              <button
                className={`admin-tab-btn ${activeTab === 'theme' ? 'active' : ''}`}
                onClick={() => handleTabChange('theme')}
              >
                <span>테마</span>
                <span className="admin-tab-badge">
                  {playlists.filter((p) => p.category === 'theme').length}
                </span>
              </button>
              <button
                className={`admin-tab-btn ${activeTab === 'situation' ? 'active' : ''}`}
                onClick={() => handleTabChange('situation')}
              >
                <span>상황</span>
                <span className="admin-tab-badge">
                  {playlists.filter((p) => p.category === 'situation').length}
                </span>
              </button>
              <button
                className={`admin-tab-btn ${activeTab === 'genre' ? 'active' : ''}`}
                onClick={() => handleTabChange('genre')}
              >
                <span>장르</span>
                <span className="admin-tab-badge">
                  {playlists.filter((p) => p.category === 'genre').length}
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
              승인 대기 중인 플레이리스트가 {feedPendingCount}개 있습니다. 노출 여부의 &lsquo;승인 대기&rsquo;를 누르면 게시됩니다.
            </div>
          )}

          {activeTab === 'user_shared' ? (
            isUserLoading ? (
              <div className="empty-state">
                <Loader2 size={24} className="animate-spin-slow" />
                <p className="empty-state-text">공유 플레이리스트 불러오는 중...</p>
              </div>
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
                                  src={item.cover || item.cover_url}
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
            <div className="empty-state">
              <Loader2 size={24} className="animate-spin-slow" />
              <p className="empty-state-text">플레이리스트 불러오는 중...</p>
            </div>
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
                    <th className="col-order">순서</th>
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
                    const isPending = isFeed && !item.is_active;
                    const skippedCount = isFeed ? skippedTracksOf(item).length : 0;

                    return (
                      <tr key={item.id} className={isSystem ? 'system-curation-row' : ''}>
                        <td className="text-center">
                          {isSystem ? (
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
                                src={item.cover || item.cover_url}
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
                                    피드
                                  </Badge>
                                )}
                              </div>
                              <span className="playlist-subtitle-text">
                                {item.subtitle || item.category_label || 'sofar'}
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
                              {item.category === 'theme' ? '테마' : item.category === 'situation' ? '상황' : '장르'}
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
                              onClick={() => handleApprove(item)}
                              title="클릭하여 승인하고 메인 앱에 게시"
                              aria-label={`'${item.title}' 승인하고 게시`}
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
                              <Button
                                variant="danger"
                                size="md"
                                leadingIcon={<Trash2 size={16} />}
                                onClick={() => handleDelete(item.id, item.title)}
                              >
                              </Button>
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
