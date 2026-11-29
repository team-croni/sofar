import React, { useState } from 'react';
import { Info, Image as ImageIcon, Loader2, Wallpaper } from 'lucide-react';
import { hasCustomTheme } from '@sofar/ui';
import AdminLayout from '../AdminLayout';
import { usePlaylistEditor } from './PlaylistEditorContext';

import EditorHeaderBar from './EditorHeaderBar';
import PlaylistBasicInfoForm from './PlaylistBasicInfoForm';
import PlaylistCoverPanel from './PlaylistCoverPanel';
import PlaylistTrackListSection from './PlaylistTrackListSection';
import PasteTracksModal from './PasteTracksModal';
import LinkImportModal from './LinkImportModal';
import TrackDetailModal from './TrackDetailModal';
import ArtistImportModal from './ArtistImportModal';
import NowPlayingThemeSection from './NowPlayingThemeSection';
import './PlaylistEditorLayout.css';

/**
 * 플레이리스트 편집 화면
 * - 위: 지금 만드는 플레이리스트 요약 + 저장 (항상 보임)
 * - 왼쪽: 설정 탭 (기본 정보 · 커버 · Now Playing). 탭 안만 스크롤
 * - 오른쪽: 수록곡. 목록만 스크롤
 * 화면 높이에 맞춰져 페이지 전체가 길게 스크롤되지 않는다 (좁은 화면에서는 한 줄로 쌓인다).
 */
export default function PlaylistEditorContent() {
  const { isLoading, isNew, isUserType, isSystem, formData, handleSubmit } = usePlaylistEditor();
  const [tab, setTab] = useState('info');

  const pageBreadcrumbText = isUserType ? '유저 공유 상세' : isNew ? '큐레이션 생성' : '큐레이션 수정';
  const activeTab = isNew ? 'new' : isUserType ? 'user_shared' : formData.category || 'all';

  const tabs = [
    { id: 'info', label: '기본 정보', icon: <Info size={14} /> },
    { id: 'cover', label: '커버', icon: <ImageIcon size={14} />, dot: Boolean(formData.cover) },
    // 시스템 장르 큐레이션은 실시간 차트라 저장하지 않으므로 꾸미기가 없다
    ...(isSystem
      ? []
      : [{ id: 'theme', label: 'Now Playing', icon: <Wallpaper size={14} />, dot: hasCustomTheme(formData.now_playing_theme) }]),
  ];

  return (
    <AdminLayout pageTitle={pageBreadcrumbText} activeTab={activeTab} fill>
      {isLoading ? (
        <div className="ple-loading">
          <Loader2 size={28} className="animate-spin-slow" />
          <p>플레이리스트 데이터를 불러오는 중...</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="ple">
          <EditorHeaderBar />

          <div className="ple-body">
            <section className="ple-panel ple-settings">
              <div className="ple-tabs" role="tablist" aria-label="플레이리스트 설정">
                {tabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    id={`ple-tab-${t.id}`}
                    aria-selected={tab === t.id}
                    aria-controls={`ple-tabpanel-${t.id}`}
                    className={`ple-tab ${tab === t.id ? 'active' : ''}`}
                    onClick={() => setTab(t.id)}
                  >
                    {t.icon}
                    {t.label}
                    {t.dot && <span className="ple-tab-dot" aria-label="설정됨" />}
                  </button>
                ))}
              </div>

              <div
                className="ple-panel-scroll"
                role="tabpanel"
                id={`ple-tabpanel-${tab}`}
                aria-labelledby={`ple-tab-${tab}`}
                key={tab}
              >
                {tab === 'info' && <PlaylistBasicInfoForm />}
                {tab === 'cover' && <PlaylistCoverPanel />}
                {tab === 'theme' && !isSystem && <NowPlayingThemeSection />}
              </div>
            </section>

            <PlaylistTrackListSection />
          </div>
        </form>
      )}

      <PasteTracksModal />
      <LinkImportModal />
      <TrackDetailModal />
      <ArtistImportModal />
    </AdminLayout>
  );
}
