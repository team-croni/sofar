import { useState, useEffect } from 'react';
import { coverImageSrc } from '@sofar/ui';
import { useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { Button, Badge, Checkbox } from '../components/ui';
import { Plus, Trash2, Edit, Eye, EyeOff, Loader2, ListMusic, Radio, CheckCircle2, RefreshCw } from 'lucide-react';
import AdminLayout from '../components/AdminLayout';
import PlaylistTracksModal, { skippedTracksOf } from '../components/PlaylistTracksModal';
import FeedPublishModal from '../components/FeedPublishModal';
import VideoRematchModal from '../components/VideoRematchModal';
import { useAdmin } from '../context/AdminContext';
import { useToast } from '../context/ToastContext';
import './PlaylistsPage.css';
import PageLoading from '../components/PageLoading';
import { isAwaitingReview } from '../components/playlist-editor/editorUtils';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

/** 외부 피드 플레이리스트가 들어온 경로 */
const FEED_ORIGIN_LABELS = { request: '바로 만들기', auto: '자동 발행', category: '피드' };

const TABS = [
  { id: 'shared', label: '공유 플레이리스트', hint: '앱에 보이는 플레이리스트 (sofar · 운영 계정 · 리스너)' },
  { id: 'review', label: '검토 대기', hint: 'sofar와 운영 계정이 만들고 아직 공개하지 않은 플레이리스트' },
  { id: 'genre', label: '장르 차트', hint: "음원 차트로 자동으로 만드는 앱 홈 '장르' 탭 목록" },
];

const formatDate = (value) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('ko-KR') : '';
};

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

export default function PlaylistsPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab = TABS.some((tab) => tab.id === tabParam) ? tabParam : 'shared';
  const setActiveTab = (tab) => setSearchParams({ tab });
  const { showErrorToast, showSuccessToast } = useToast();

  const {
    adminKey,
    counts,
    genrePlaylists,
    sharedPlaylists,
    setSharedPlaylists,
    isLoading,
    isSharedLoading,
    isFetched,
    isSharedFetched,
    fetchGenrePlaylists,
    fetchSharedPlaylists,
  } = useAdmin();

  // 곡 목록 미리보기로 연 플레이리스트
  const [preview, setPreview] = useState(null);
  // 제목을 정해 공개할 외부 피드 플레이리스트
  const [publishTarget, setPublishTarget] = useState(null);
  // 수록곡 유튜브 영상 다시 매칭 창
  const [isRematchOpen, setIsRematchOpen] = useState(false);
  // 검토 대기에서 고른 외부 피드 플레이리스트 id
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [activeTab]);

  useEffect(() => {
    if (!adminKey) return;
    // 이미 받은 목록이 있으면 로딩 화면 없이 뒤에서 새로 받는다
    // (메뉴를 옮길 때 목록 → 로딩 → 목록으로 깜빡이지 않게)
    fetchGenrePlaylists(adminKey, isFetched);
    fetchSharedPlaylists(adminKey, isSharedFetched);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, adminKey]);

  const editPathOf = (playlist) => `/playlist/${playlist.id}`;

  /** 행의 플레이리스트 칸을 눌렀을 때 곡 목록을 연다 (Enter·Space도 지원) */
  const openPreviewProps = (playlist) => ({
    role: 'button',
    tabIndex: 0,
    title: '곡 목록 보기',
    'aria-label': `${playlist.title || '플레이리스트'} 곡 목록 보기`,
    onClick: () => setPreview(playlist),
    onKeyDown: (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setPreview(playlist);
      }
    },
  });

  /** 플레이리스트 값을 저장하고 목록에도 반영한다. 성공하면 true */
  const savePlaylist = async (playlist, patch) => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/user-playlists/${playlist.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify(patch),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.success === false) throw new Error(json?.message);
      setSharedPlaylists((prev) => prev.map((item) => (item.id === playlist.id ? { ...item, ...patch } : item)));
      return true;
    } catch (err) {
      console.error('Failed to update playlist:', err);
      showErrorToast(err.message || '저장하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      return false;
    }
  };

  const handleTogglePublic = async (playlist) => {
    const isPublic = playlist.is_public === false;
    if (isPublic && !window.confirm(`'${playlist.title}'을(를) 공개할까요?\n앱 홈 추천 탭과 채널에 보이게 됩니다.`)) return;
    // 리스너가 만든 것은 숨기면 이 목록에서도 사라져 여기서 다시 공개할 수 없다
    if (
      !isPublic &&
      !playlist.owner_managed &&
      !window.confirm(`'${playlist.title}'은(는) 리스너가 만든 플레이리스트입니다.\n숨기면 이 목록에서도 사라지고, 만든 사람만 다시 공개할 수 있습니다. 숨길까요?`)
    ) return;
    if (await savePlaylist(playlist, { is_public: isPublic })) {
      showSuccessToast(isPublic ? '공개했습니다.' : '비공개로 돌렸습니다.');
    }
  };

  /** 외부 피드로 받은 플레이리스트를 정한 제목으로 공개한다 (공개 창에서 부른다) */
  const publishWithTitle = async (playlist, title) => {
    const ok = await savePlaylist(playlist, { title, is_public: true });
    if (ok) showSuccessToast(`'${title}'을(를) 공개했습니다.`);
    return ok;
  };

  /**
   * 외부 피드 일괄 처리: publish(공개) · remove(삭제하고 자동화 설정에서 그 카테고리도 해제)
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
      setSharedPlaylists((prev) =>
        action === 'remove'
          ? prev.filter((item) => !updated.has(item.id))
          : prev.map((item) => (updated.has(item.id) ? { ...item, is_public: true } : item))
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
    const label = action === 'publish' ? '공개' : '삭제';
    const extra = action === 'remove' ? REMOVE_NOTE : '';
    if (!window.confirm(`선택한 플레이리스트 ${ids.length}개를 ${label}하시겠습니까?${extra}`)) return;
    const res = await runFeedAction(action, ids);
    if (res) showSuccessToast(`플레이리스트 ${res.count}개를 ${label}했습니다.`, `${label} 완료`);
  };

  const handleDelete = async (playlist) => {
    if (!window.confirm(`'${playlist.title}' 플레이리스트를 삭제하시겠습니까?${REMOVE_NOTE}`)) return;
    // 외부 피드로 받은 것은 카테고리를 남겨 두면 다음 전송 때 다시 생기므로 함께 해제한다
    if (playlist.feed) {
      const res = await runFeedAction('remove', [playlist.id]);
      if (res?.count) {
        const note = res.removedCategories.length ? ' 자동 발행 후보에서도 뺐습니다.' : '';
        showSuccessToast(`'${playlist.title}'을(를) 삭제했습니다.${note}`, '삭제 완료');
      }
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/admin/user-playlists/${playlist.id}`, {
        method: 'DELETE',
        headers: { 'x-admin-key': adminKey },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSharedPlaylists((prev) => prev.filter((item) => item.id !== playlist.id));
      showSuccessToast(`'${playlist.title}'을(를) 삭제했습니다.`, '삭제 완료');
    } catch (err) {
      console.error('Failed to delete playlist:', err);
      showErrorToast('삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
  };

  const toggleSelected = (id) =>
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const reviewPlaylists = sharedPlaylists.filter(isAwaitingReview);
  const publicPlaylists = sharedPlaylists.filter((item) => !isAwaitingReview(item));
  // 검토 대기에서 고를 수 있는 것: 외부 피드로 받은 플레이리스트 (일괄 공개·삭제)
  const selectableIds = reviewPlaylists.filter((item) => item.feed).map((item) => item.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id));

  const renderCoverCell = (item, subtitle) => (
    <div className="playlist-cover-cell clickable" {...openPreviewProps(item)}>
      {item.cover ? (
        <img
          src={coverImageSrc(item.cover)}
          alt=""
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
          {item.feed && (
            <Badge variant="primary" className="badge-feed" title="외부 큐레이션 피드로 받은 플레이리스트">
              {FEED_ORIGIN_LABELS[item.feed.origin] || '피드'}
            </Badge>
          )}
        </div>
        {subtitle && <span className="playlist-subtitle-text">{subtitle}</span>}
      </div>
    </div>
  );

  /**
   * 공유 플레이리스트 표 (공유 플레이리스트 · 검토 대기).
   * 검토 대기에 외부 피드로 받은 것이 있으면 맨 앞에 선택 칸을 보여 준다.
   */
  const renderSharedTable = (list, canSelect) => (
    <div className="admin-table-card">
      <table className="admin-table">
        <thead>
          <tr>
            {canSelect && (
              <th className="col-select">
                <Checkbox
                  id="feed-select-all"
                  className="feed-select"
                  checked={allSelected}
                  onChange={() => setSelectedIds(allSelected ? new Set() : new Set(selectableIds))}
                  aria-label="외부 피드 플레이리스트 모두 선택"
                  title="외부 피드로 받은 플레이리스트만 고를 수 있습니다 (공개·삭제)"
                />
              </th>
            )}
            <th>플레이리스트</th>
            <th className="col-author">만든 사람</th>
            <th className="col-track-count">곡 수</th>
            <th className="col-status">노출 상태</th>
            <th className="col-actions">관리</th>
          </tr>
        </thead>
        <tbody>
          {list.map((item) => {
            const isPublic = item.is_public !== false;
            const skippedCount = skippedTracksOf(item).length;
            const createdAt = formatDate(item.created_at);
            return (
              <tr key={item.id}>
                {canSelect && (
                  <td className="text-center">
                    {item.feed && (
                      <Checkbox
                        id={`feed-select-${item.id}`}
                        className="feed-select"
                        checked={selectedIds.has(item.id)}
                        onChange={() => toggleSelected(item.id)}
                        aria-label={`'${item.title}' 선택`}
                      />
                    )}
                  </td>
                )}
                <td>{renderCoverCell(item, [item.feed?.concept, createdAt].filter(Boolean).join(' · '))}</td>
                <td className="text-center">
                  <div className="author-info-cell">
                    <span className="author-nickname">
                      {item.owner_nickname}
                      {item.owner_managed && (
                        <Badge
                          variant="secondary"
                          className="badge-managed"
                          title={item.owner_official ? 'sofar 공식 계정' : '관리자가 운영하는 계정'}
                        >
                          {item.owner_official ? '공식' : '운영'}
                        </Badge>
                      )}
                    </span>
                    {item.owner_handle && <span className="author-user-id">@{item.owner_handle}</span>}
                  </div>
                </td>
                <td className="col-track-count text-center">
                  {item.tracks?.length || 0}곡
                  {skippedCount > 0 && (
                    <span className="track-skipped-note" title="피드로 받았지만 저장하지 않은 곡 (플레이리스트를 누르면 목록이 보입니다)">
                      {skippedCount}곡 빠짐
                    </span>
                  )}
                </td>
                <td className="text-center">
                  {isPublic ? (
                    <ExposureCell tone="active" icon={<Eye size={12} />} label="공개 중" stateTitle="앱에 보이는 중" />
                  ) : (
                    <ExposureCell tone="inactive" icon={<EyeOff size={12} />} label="비공개" stateTitle="아직 앱에 보이지 않음" />
                  )}
                </td>
                <td className="text-right">
                  <div className="action-row">
                    <ExposureAction
                      label={isPublic ? '숨기기' : '공개하기'}
                      positive={!isPublic}
                      // 피드로 받은 것은 추천 제목을 보고 제목을 정해 공개한다
                      onClick={() => (!isPublic && item.feed ? setPublishTarget(item) : handleTogglePublic(item))}
                      title={isPublic ? '비공개로 돌려 앱에서 숨깁니다' : '공개해 앱 홈 추천 탭과 채널에 보이게 합니다'}
                    />
                    <Button
                      variant="secondary"
                      size="md"
                      leadingIcon={<Edit size={16} />}
                      onClick={() => navigate(editPathOf(item))}
                      title="편집"
                      aria-label={`'${item.title}' 편집`}
                    />
                    <Button
                      variant="danger"
                      size="md"
                      disabled={bulkBusy}
                      leadingIcon={<Trash2 size={16} />}
                      onClick={() => handleDelete(item)}
                      title="삭제"
                      aria-label={`'${item.title}' 삭제`}
                    />
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  /** 장르별 인기곡 목록 표 (자동으로 만들어 보기만 한다) */
  const renderGenreTable = () => (
    <div className="admin-table-card">
      <table className="admin-table">
        <thead>
          <tr>
            <th>플레이리스트</th>
            <th className="col-track-count">곡 수</th>
            <th className="col-status">노출 상태</th>
            <th className="col-actions">관리</th>
          </tr>
        </thead>
        <tbody>
          {genrePlaylists.map((item) => (
            <tr key={item.id}>
              <td>{renderCoverCell(item, item.subtitle)}</td>
              <td className="col-track-count text-center">{item.tracks?.length || 0}곡</td>
              <td className="text-center">
                <ExposureCell tone="active" icon={<Radio size={12} />} label="실시간" stateTitle="음원 차트로 자동으로 만들어 앱에 보이는 중" />
              </td>
              <td className="text-right">
                <div className="action-row">
                  <Button
                    variant="secondary"
                    size="md"
                    leadingIcon={<Eye size={16} />}
                    onClick={() => navigate(editPathOf(item))}
                    title="수록곡 보기"
                    aria-label={`'${item.title}' 수록곡 보기`}
                  />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderEmpty = (text, icon = <ListMusic size={40} className="empty-state-icon" />) => (
    <div className="empty-state">
      {icon}
      <p className="empty-state-text">{text}</p>
    </div>
  );

  const renderContent = () => {
    if (activeTab === 'genre') {
      if (isLoading) return <PageLoading message="장르 차트를 불러오고 있습니다" />;
      return genrePlaylists.length > 0 ? renderGenreTable() : renderEmpty('장르 차트를 불러오지 못했습니다.');
    }
    if (isSharedLoading) return <PageLoading message="플레이리스트를 불러오고 있습니다" />;
    if (activeTab === 'review') {
      return reviewPlaylists.length > 0
        ? renderSharedTable(reviewPlaylists, selectableIds.length > 0)
        : renderEmpty('검토할 플레이리스트가 없습니다.', <CheckCircle2 size={40} className="empty-state-icon" />);
    }
    return publicPlaylists.length > 0
      ? renderSharedTable(publicPlaylists, false)
      : renderEmpty('공개한 플레이리스트가 없습니다.');
  };

  return (
    <AdminLayout
      pageTitle={TABS.find((tab) => tab.id === activeTab).label}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      <div className="curation-toolbar">
        <div className="admin-category-tabs">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`admin-tab-btn ${activeTab === tab.id ? 'active' : ''}`}
              onClick={() => setActiveTab(tab.id)}
              title={tab.hint}
            >
              <span>{tab.label}</span>
              <span className="admin-tab-badge">{counts[tab.id]}</span>
              {tab.id === 'review' && counts.review > 0 && (
                <span className="pending-dot" role="img" aria-label={`검토 대기 ${counts.review}개`} />
              )}
            </button>
          ))}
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
            새 플레이리스트
          </Button>
        </div>
      </div>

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
            공개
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

      {renderContent()}

      <VideoRematchModal
        isOpen={isRematchOpen}
        onClose={() => setIsRematchOpen(false)}
        playlists={sharedPlaylists}
        adminKey={adminKey}
        onApplied={() => fetchSharedPlaylists(adminKey, true)}
      />
      <FeedPublishModal
        playlist={publishTarget}
        onClose={() => setPublishTarget(null)}
        onPublish={(title) => publishWithTitle(publishTarget, title)}
      />
      <PlaylistTracksModal
        playlist={preview}
        onClose={() => setPreview(null)}
        onEdit={
          preview && activeTab !== 'genre'
            ? () => {
                const path = editPathOf(preview);
                setPreview(null);
                navigate(path);
              }
            : undefined
        }
      />
    </AdminLayout>
  );
}
