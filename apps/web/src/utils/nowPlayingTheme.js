/**
 * Now Playing 테마 — 값 정의와 정규화는 @sofar/ui(관리자와 공유)에 있고,
 * 여기에는 웹 앱 전용인 로컬 저장소(localStorage 'sofar_playlist_themes') 처리만 둔다.
 */
import { normalizeTheme } from '@sofar/ui';

export {
  THEME_BACKGROUND_PRESETS,
  THEME_EFFECTS,
  THEME_INTENSITIES,
  BACKGROUND_MAX_BLUR_PX,
  DEFAULT_THEME,
  normalizeTheme,
  hasCustomTheme,
  backgroundFilter,
} from '@sofar/ui';

const THEMES_STORAGE_KEY = 'sofar_playlist_themes';

/* ── 로컬 테마 저장소 변경 구독 (저장 즉시 Now Playing 화면에 반영하기 위함) ── */
let themesVersion = 0;
const themeListeners = new Set();

function emitThemesChange() {
  themesVersion += 1;
  themeListeners.forEach((l) => l());
}

export function subscribeThemes(listener) {
  themeListeners.add(listener);
  const onStorage = (e) => {
    if (e.key === THEMES_STORAGE_KEY || e.key === 'sofar_playlists') emitThemesChange();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    themeListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function getThemesVersion() {
  return themesVersion;
}

function readThemesMap() {
  try {
    const raw = localStorage.getItem(THEMES_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

export function saveLocalPlaylistTheme(playlistId, theme) {
  if (!playlistId) return;
  try {
    const map = readThemesMap();
    if (theme) map[playlistId] = normalizeTheme(theme);
    else delete map[playlistId];
    localStorage.setItem(THEMES_STORAGE_KEY, JSON.stringify(map));
  } catch (e) {}
  emitThemesChange();
}

/**
 * 플레이리스트의 테마를 반환합니다.
 * DB 컬럼(now_playing_theme)이 아직 없는 환경에서도 동작하도록 localStorage 사본을 함께 확인합니다.
 */
export function getPlaylistTheme(playlist) {
  if (!playlist) return normalizeTheme(null);
  const fromRow = playlist.now_playing_theme;
  if (fromRow && typeof fromRow === 'object') return normalizeTheme(fromRow);
  return normalizeTheme(readThemesMap()[playlist.id]);
}
