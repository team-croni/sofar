import React from 'react';
import { RotateCcw } from 'lucide-react';
import {
  ImageSearchPicker,
  PLAYLIST_COVER_PRESETS,
  COVER_SEARCH_KEYWORDS,
  PlaylistCoverImage,
  CoverFilterPicker,
  CoverLabelPicker,
  parseCoverUrl,
  buildCoverUrl,
} from '@sofar/ui';
import { usePlaylistEditor } from './PlaylistEditorContext';
import AutoMosaicCover from './AutoMosaicCover';

/** '커버' 탭: 큰 미리보기 + 고르기(추천·검색·링크) */
export default function PlaylistCoverPanel() {
  const { formData, isUserType, handleChange } = usePlaylistEditor();
  // formData.cover에는 이미지 주소 끝에 문구 · 필터 설정(#sofar-label=… · #sofar-filter=…)이 붙어 있을 수 있다
  const { src: coverSrc, label: coverLabel, filter: coverFilter } = parseCoverUrl(formData.cover || '');

  return (
    <div className="ple-fields">
      <div className="ple-cover-hero">
        <div className="ple-cover-big">
          {coverSrc ? (
            <PlaylistCoverImage url={formData.cover} onError={(e) => { e.target.style.visibility = 'hidden'; }} />
          ) : (
            <AutoMosaicCover tracks={formData.tracks} iconSize={18} />
          )}
        </div>
        <div className="ple-cover-hero-text">
          <span className="ple-cover-state">{formData.cover ? '직접 고른 커버' : '자동 커버'}</span>
          <span className="ple-muted">
            {formData.cover
              ? '앱의 플레이리스트 카드와 재생 화면에 이 이미지가 쓰입니다.'
              : formData.tracks.length > 0
                ? '앞 4곡의 앨범 이미지로 자동 구성됩니다.'
                : '곡을 넣으면 앞 4곡의 앨범 이미지로 자동 구성됩니다.'}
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
        value={coverSrc}
        onChange={(url) => handleChange('cover', buildCoverUrl(url, coverLabel, coverFilter))}
        presets={PLAYLIST_COVER_PRESETS}
        keywords={COVER_SEARCH_KEYWORDS}
        aspect="square"
        emptyLabel="자동"
      />

      <div className="ple-cover-label">
        <div className="ple-cover-label-head">
          <span className="ple-cover-label-title">커버 필터</span>
          <span className="ple-muted">
            {coverSrc
              ? '사진이 너무 밝거나 어두워 문구가 잘 보이지 않을 때 조절합니다.'
              : '커버 이미지를 고르면 필터를 조절할 수 있습니다.'}
          </span>
        </div>
        <CoverFilterPicker
          imageSrc={coverSrc}
          label={coverLabel}
          value={coverFilter}
          onChange={(filter) => handleChange('cover', buildCoverUrl(coverSrc, coverLabel, filter))}
        />
      </div>

      <div className="ple-cover-label">
        <div className="ple-cover-label-head">
          <span className="ple-cover-label-title">커버 문구</span>
          <span className="ple-muted">
            {coverSrc
              ? '커버 이미지 위에 문구를 얹습니다. 일부 모양은 직접 쓸 수 있습니다. 앱의 카드와 사이드바에 함께 보입니다.'
              : '커버 이미지를 고르면 문구를 넣을 수 있습니다.'}
          </span>
        </div>
        <CoverLabelPicker
          imageSrc={coverSrc}
          value={coverLabel}
          filter={coverFilter}
          onChange={(label) => handleChange('cover', buildCoverUrl(coverSrc, label, coverFilter))}
        />
      </div>
    </div>
  );
}
