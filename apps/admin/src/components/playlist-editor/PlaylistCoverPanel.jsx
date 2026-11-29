import React from 'react';
import { ListMusic, RotateCcw } from 'lucide-react';
import { ImageSearchPicker, PLAYLIST_COVER_PRESETS, COVER_SEARCH_KEYWORDS } from '@sofar/ui';
import { usePlaylistEditor } from './PlaylistEditorContext';
import { firstArtworkOf } from './editorUtils';

/** '커버' 탭: 큰 미리보기 + 고르기(추천·검색·링크) */
export default function PlaylistCoverPanel() {
  const { formData, isUserType, handleChange } = usePlaylistEditor();
  const auto = firstArtworkOf(formData.tracks);
  const preview = formData.cover || auto;

  return (
    <div className="ple-fields">
      <div className="ple-cover-hero">
        <div className="ple-cover-big">
          {preview ? (
            <img src={preview} alt="" onError={(e) => { e.target.style.visibility = 'hidden'; }} />
          ) : (
            <ListMusic size={28} />
          )}
        </div>
        <div className="ple-cover-hero-text">
          <span className="ple-cover-state">{formData.cover ? '직접 고른 커버' : '자동 커버'}</span>
          <span className="ple-muted">
            {formData.cover
              ? '앱의 플레이리스트 카드와 재생 화면에 이 이미지가 쓰입니다.'
              : isUserType
                ? '담긴 곡 4개의 앨범으로 자동 구성됩니다.'
                : auto
                  ? '첫 곡의 앨범 이미지를 씁니다.'
                  : '곡을 넣으면 첫 곡의 앨범 이미지를 씁니다.'}
          </span>
          {formData.cover && (
            <button type="button" className="ple-link-btn" onClick={() => handleChange('cover', '')}>
              <RotateCcw size={12} />
              자동 커버로 되돌리기
            </button>
          )}
        </div>
      </div>

      <ImageSearchPicker
        value={formData.cover}
        onChange={(url) => handleChange('cover', url)}
        presets={PLAYLIST_COVER_PRESETS}
        keywords={COVER_SEARCH_KEYWORDS}
        aspect="square"
        emptyLabel="자동"
      />
    </div>
  );
}
