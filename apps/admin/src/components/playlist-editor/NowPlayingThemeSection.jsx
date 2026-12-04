import React from 'react';
import { coverImageSrc } from '@sofar/ui';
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
import { firstArtworkOf } from './editorUtils';

/**
 * 'Now Playing' 탭 (배경 이미지 · 흐림 · 어둡기 · 배경 효과 · 날씨 효과).
 * 앱에서 이 플레이리스트를 재생하는 동안 Now Playing 화면에 적용된다. 설정 항목은 앱과 같다.
 * 미리보기는 탭 위쪽에 붙어 있어 아래 설정을 바꾸는 동안에도 보인다.
 */
export default function NowPlayingThemeSection() {
  const { formData, handleChange, isReadonly } = usePlaylistEditor();
  const theme = formData.now_playing_theme || normalizeTheme(null);
  const firstTrack = (formData.tracks || [])[0];
  const coverUrl = coverImageSrc(formData.cover) || firstArtworkOf(formData.tracks);

  const effectLabel = THEME_EFFECTS.find((e) => e.value === theme.effect)?.label || '없음';
  const intensityLabel = THEME_INTENSITIES.find((i) => i.value === theme.intensity)?.label || '';
  const summary = [
    theme.background ? '직접 고른 배경' : '앨범 커버 배경',
    theme.effect === 'none' ? '효과 없음' : `${effectLabel} · ${intensityLabel}`,
    theme.grain && '필름 질감',
  ].filter(Boolean);

  return (
    <div className="ple-np">
      <div className="ple-np-preview">
        <NowPlayingThemePreview theme={theme} coverUrl={coverUrl} title={firstTrack?.custom_title || formData.title || ''} />
        <div className="ple-np-summary">
          <span className="ple-muted">{summary.join(' · ')}</span>
          {hasCustomTheme(theme) && !isReadonly && (
            <button type="button" className="ple-link-btn" onClick={() => handleChange('now_playing_theme', normalizeTheme(null))}>
              <RotateCcw size={12} />
              기본으로
            </button>
          )}
        </div>
      </div>

      <fieldset className="ple-np-controls" disabled={isReadonly}>
        <NowPlayingThemeControls theme={theme} onChange={(next) => handleChange('now_playing_theme', next)} />
      </fieldset>
    </div>
  );
}
