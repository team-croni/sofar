import React from 'react';
import { RotateCcw } from 'lucide-react';
import {
  NowPlayingThemeControls,
  NowPlayingThemePreview,
  hasCustomTheme,
  normalizeTheme,
  THEME_EFFECTS,
  THEME_INTENSITIES,
} from '@sofar/ui';
import { usePlaylistEditor } from './PlaylistEditorContext';

/**
 * Now Playing 커스텀 (배경 이미지 · 흐림 · 어둡기 · 배경 효과 · 날씨 효과)
 * 앱에서 이 플레이리스트를 재생하는 동안 Now Playing 화면에 적용된다. 설정 항목은 앱과 같다.
 */
export default function NowPlayingThemeSection() {
  const { formData, handleChange, isReadonly } = usePlaylistEditor();
  const theme = formData.now_playing_theme || normalizeTheme(null);
  const firstTrack = (formData.tracks || [])[0];
  const coverUrl = formData.cover || firstTrack?.artwork || firstTrack?.thumbnail || '';

  const effectLabel = THEME_EFFECTS.find((e) => e.value === theme.effect)?.label || '없음';
  const intensityLabel = THEME_INTENSITIES.find((i) => i.value === theme.intensity)?.label || '';
  const backgroundEffects =
    [
      theme.background && theme.vignette && '비네트',
      theme.background && theme.grayscale && '흑백',
      theme.grain && '필름 질감',
    ]
      .filter(Boolean)
      .join(' · ') || '없음';

  return (
    <div className="editor-section np-theme-section">
      <div className="np-theme-head">
        <div>
          <h3 className="editor-section-title">Now Playing 커스텀</h3>
          <p className="np-theme-desc">앱에서 이 플레이리스트를 재생하는 동안 Now Playing 화면의 배경과 효과로 쓰입니다.</p>
        </div>
        {hasCustomTheme(theme) && !isReadonly && (
          <button type="button" className="np-theme-reset" onClick={() => handleChange('now_playing_theme', normalizeTheme(null))}>
            <RotateCcw size={12} />
            기본으로
          </button>
        )}
      </div>

      <div className="np-theme-preview-wrap">
        <NowPlayingThemePreview theme={theme} coverUrl={coverUrl} title={firstTrack?.custom_title || formData.title || ''} />
        <dl className="np-theme-summary">
          <div>
            <dt>배경</dt>
            <dd>{theme.background ? '직접 고른 이미지' : '곡 앨범 커버'}</dd>
          </div>
          <div>
            <dt>효과</dt>
            <dd>{theme.effect === 'none' ? '없음' : `${effectLabel} · ${intensityLabel}`}</dd>
          </div>
          <div>
            <dt>배경 효과</dt>
            <dd>{backgroundEffects}</dd>
          </div>
        </dl>
      </div>

      <fieldset className="np-theme-controls" disabled={isReadonly}>
        <NowPlayingThemeControls theme={theme} onChange={(next) => handleChange('now_playing_theme', next)} />
      </fieldset>
    </div>
  );
}
