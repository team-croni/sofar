import React from 'react';
import { ListMusic } from 'lucide-react';
import { Input, Select, Checkbox } from '../ui';
import { ImageSearchPicker, PLAYLIST_COVER_PRESETS, COVER_SEARCH_KEYWORDS } from '@sofar/ui';
import { usePlaylistEditor } from './PlaylistEditorContext';

export default function PlaylistBasicInfoForm() {
  const { formData, isUserType, handleChange } = usePlaylistEditor();
  // 고른 커버가 없으면 첫 곡 앨범 이미지로 미리 보여 준다
  const firstArtwork = (formData.tracks || []).map((t) => t.artwork || t.thumbnail).find(Boolean) || '';
  const coverPreview = formData.cover || firstArtwork;

  return (
    <div className="editor-section">
      <h3 className="editor-section-title">기본 정보</h3>

      <Input
        label="플레이리스트 제목 *"
        placeholder="예: 비 오는 날 창가 감성 팝"
        value={formData.title}
        onChange={(e) => handleChange('title', e.target.value)}
        required
      />

      <Input
        label="부제목 / 설명"
        placeholder="예: 빗소리와 어울리는 차분한 분위기의 팝 모음"
        value={formData.subtitle}
        onChange={(e) => handleChange('subtitle', e.target.value)}
      />

      <Select
        label="카테고리"
        value={formData.category}
        onChange={(e) => handleChange('category', e.target.value)}
        options={[
          { value: 'theme', label: '테마 (Theme)' },
          { value: 'situation', label: '상황 (Situation)' },
          { value: 'genre', label: '장르 (Genre)' },
        ]}
      />

      <Input
        label="카테고리 라벨"
        placeholder="예: sofar"
        value={formData.category_label}
        onChange={(e) => handleChange('category_label', e.target.value)}
      />

      <div className="editor-field">
        <div className="editor-field-head">
          <span className="editor-field-label">커버 이미지 (앨범)</span>
          <span className="editor-field-desc">
            {isUserType ? '선택하지 않으면 담긴 곡 4개의 앨범으로 자동 구성됩니다.' : '선택하지 않으면 첫 곡의 앨범 이미지를 씁니다.'}
          </span>
        </div>
        <div className="editor-cover-row">
          <div className="editor-cover-thumb">
            {coverPreview ? (
              <img src={coverPreview} alt="" onError={(e) => { e.target.style.visibility = 'hidden'; }} />
            ) : (
              <ListMusic size={20} />
            )}
            {!formData.cover && coverPreview && <span className="editor-cover-auto">자동</span>}
          </div>
          <div className="editor-cover-picker">
            <ImageSearchPicker
              value={formData.cover}
              onChange={(url) => handleChange('cover', url)}
              presets={PLAYLIST_COVER_PRESETS}
              keywords={COVER_SEARCH_KEYWORDS}
              aspect="square"
              emptyLabel="자동"
            />
          </div>
        </div>
      </div>

      <Input
        label="대표 태그"
        placeholder="예: 발라드, 감성, 빗소리"
        value={formData.tags || ''}
        onChange={(e) => handleChange('tags', e.target.value)}
      />

      <Input
        label={isUserType ? "작성자 (수정 불가)" : "작성자"}
        placeholder="예: sofar"
        value={formData.author}
        onChange={(e) => handleChange('author', e.target.value)}
        disabled={isUserType}
        readOnly={isUserType}
        helperText={isUserType ? "공유 플레이리스트의 작성자 이름은 변경할 수 없습니다." : undefined}
      />

      <div className="editor-active-checkbox-wrapper">
        <Checkbox
          id="is_active_cb"
          checked={formData.is_active}
          onChange={(e) => handleChange('is_active', e.target.checked)}
          label="앱 메인 화면에 즉시 노출 (공개 상태)"
        />
      </div>
    </div>
  );
}
