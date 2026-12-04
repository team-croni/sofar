import React from 'react';
import { PlaylistCoverImage } from '@sofar/ui';
import { Eye, EyeOff, Lock, Radio, Save } from 'lucide-react';
import { Button } from '../ui';
import { usePlaylistEditor } from './PlaylistEditorContext';
import { CATEGORY_LABELS, totalDurationLabel } from './editorUtils';
import AutoMosaicCover from './AutoMosaicCover';

/** 편집 화면 맨 위: 지금 만드는 플레이리스트 요약(표지·제목·곡 수·공개 상태)과 저장 */
export default function EditorHeaderBar() {
  const { isUserType, isNew, isSystem, formData, isSaving, handleSubmit, navigate } = usePlaylistEditor();

  const eyebrow = isSystem
    ? '시스템 실시간 차트'
    : isUserType
      ? '유저 공유 플레이리스트'
      : isNew
        ? '새 큐레이션'
        : '큐레이션 수정';
  const duration = totalDurationLabel(formData.tracks);
  const meta = [
    !isUserType && !isSystem && CATEGORY_LABELS[formData.category],
    `${formData.tracks.length}곡`,
    duration,
  ].filter(Boolean);

  return (
    <div className="ple-top">
      <div className="ple-identity">
        <div className="ple-identity-cover">
          {formData.cover ? (
            <PlaylistCoverImage url={formData.cover} onError={(e) => { e.target.style.visibility = 'hidden'; }} />
          ) : (
            <AutoMosaicCover tracks={formData.tracks} iconSize={11} />
          )}
        </div>
        <div className="ple-identity-text">
          <span className="ple-identity-eyebrow">
            {isSystem && <Lock size={11} />}
            {eyebrow}
          </span>
          <h2 className={`ple-identity-title ${formData.title.trim() ? '' : 'is-placeholder'}`}>
            {formData.title.trim() || '제목 없음'}
          </h2>
          <div className="ple-identity-meta">
            <span>{meta.join(' · ')}</span>
            {isSystem ? (
              <span className="ple-pill live">
                <Radio size={11} />
                실시간
              </span>
            ) : (
              <span className={`ple-pill ${formData.is_active ? 'live' : 'muted'}`}>
                {formData.is_active ? <Eye size={11} /> : <EyeOff size={11} />}
                {formData.is_active ? '공개' : '비공개'}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="ple-top-actions">
        {isSystem ? (
          <Button variant="secondary" size="sm" onClick={() => navigate('/curations?category=genre')}>
            목록으로
          </Button>
        ) : (
          <>
            <Button variant="secondary" size="sm" onClick={() => navigate(isUserType ? '/curations?category=user_shared' : '/curations')}>
              취소
            </Button>
            <Button variant="primary" size="sm" leadingIcon={<Save size={14} />} loading={isSaving} onClick={handleSubmit}>
              저장하기
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
