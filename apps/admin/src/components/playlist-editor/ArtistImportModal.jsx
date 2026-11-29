import { useMemo, useState } from 'react';
import { AlertCircle, Check, Loader2, Music, Search, X } from 'lucide-react';
import { Button, Modal, Radio } from '../ui';
import { usePlaylistEditor } from './PlaylistEditorContext';
import './ArtistImportModal.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';
const ARTIST_MAX = 10;
const PER_ARTIST_OPTIONS = [5, 10, 15, 20];

const fmtDuration = (sec) => {
  if (!sec || sec <= 0) return '';
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
};

const UNMATCHED_LABEL = {
  not_found: '영상을 찾지 못함',
  search_unavailable: '검색이 잠시 막힘',
};

/**
 * 가수(여러 명 가능)의 대표곡으로 수록곡을 채운다.
 * 서버가 음원 카탈로그에서 대표곡을 고르고 원곡 영상까지 맞춘 결과를 받아, 고른 곡만 넣는다.
 */
export default function ArtistImportModal() {
  const {
    isArtistModalOpen,
    setIsArtistModalOpen,
    adminKey,
    formData,
    setFormData,
    checkIsDuplicateTrack,
  } = usePlaylistEditor();

  const [input, setInput] = useState('');
  const [artists, setArtists] = useState([]);
  const [perArtist, setPerArtist] = useState(10);
  const [mode, setMode] = useState('append');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [checked, setChecked] = useState(new Set());

  const reset = () => {
    setInput('');
    setArtists([]);
    setResult(null);
    setChecked(new Set());
    setError('');
    setIsLoading(false);
  };

  const close = () => {
    setIsArtistModalOpen(false);
    reset();
  };

  const addArtists = (raw) => {
    // 쉼표로 여러 명을 한 번에 넣을 수 있다
    const names = raw
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (names.length === 0) return;
    setArtists((prev) => {
      const next = [...prev];
      for (const n of names) {
        if (next.length >= ARTIST_MAX) break;
        if (!next.some((a) => a.toLowerCase() === n.toLowerCase())) next.push(n);
      }
      return next;
    });
    setInput('');
    setResult(null);
  };

  const removeArtist = (name) => {
    setArtists((prev) => prev.filter((a) => a !== name));
    setResult(null);
  };

  const duplicateFlags = useMemo(
    () => (result?.tracks || []).map((t) => mode === 'append' && checkIsDuplicateTrack(t, formData.tracks)),
    [result, mode, formData.tracks, checkIsDuplicateTrack],
  );

  const handleSearch = async () => {
    const list = input.trim() ? [...artists, input.trim()] : artists;
    if (input.trim()) addArtists(input);
    if (list.length === 0) return;
    setIsLoading(true);
    setError('');
    setResult(null);
    try {
      const res = await fetch(`${API_BASE}/api/admin/artist-tracks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify({ artists: list.slice(0, ARTIST_MAX), perArtist }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json?.message || `HTTP ${res.status}`);
      setResult(json.data);
      // 영상을 찾았고 이미 목록에 없는 곡만 처음에 고른다
      setChecked(
        new Set(
          json.data.tracks
            .map((t, i) => (t.matched && !(mode === 'append' && checkIsDuplicateTrack(t, formData.tracks)) ? i : -1))
            .filter((i) => i >= 0),
        ),
      );
    } catch (e) {
      setError(
        e instanceof TypeError
          ? 'API 서버에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'
          : e.message || '곡을 가져오지 못했습니다.',
      );
    } finally {
      setIsLoading(false);
    }
  };

  const toggle = (i) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const selectable = (result?.tracks || []).map((t, i) => t.matched && !duplicateFlags[i]);
  const selectableCount = selectable.filter(Boolean).length;
  const allChecked = selectableCount > 0 && selectable.every((ok, i) => !ok || checked.has(i));
  const toggleAll = () =>
    setChecked(allChecked ? new Set() : new Set(selectable.map((ok, i) => (ok ? i : -1)).filter((i) => i >= 0)));

  const handleApply = () => {
    const picked = result.tracks
      .map((t, i) => ({ t, i }))
      .filter(({ i }) => checked.has(i) && selectable[i])
      .map(({ t, i }) => ({
        id: `artist-${Date.now()}-${i}`,
        custom_title: t.custom_title,
        custom_artist: t.custom_artist,
        youtube_video_id: t.youtube_video_id,
        thumbnail: t.thumbnail,
        artwork: t.artwork,
        durationSec: t.durationSec,
        searchQuery: t.searchQuery,
        is_confirmed: true,
      }));
    if (picked.length === 0) return;

    const names = result.artists.filter((a) => a.name).map((a) => a.query);
    setFormData((prev) => ({
      ...prev,
      tracks: mode === 'replace' ? picked : [...prev.tracks, ...picked],
      // 비어 있을 때만 채운다
      title: prev.title?.trim() ? prev.title : names.length === 1 ? `${names[0]} 대표곡` : names.join(' · '),
      cover: prev.cover?.trim() ? prev.cover : picked[0].artwork || prev.cover,
    }));
    close();
  };

  const canSearch = (artists.length > 0 || input.trim()) && !isLoading;
  const pickedCount = [...checked].filter((i) => selectable[i]).length;

  return (
    <Modal
      isOpen={isArtistModalOpen}
      title="가수로 곡 가져오기"
      onClose={close}
      size="lg"
      className="aim-modal"
      footer={
        <div className="aim-footer">
          <div className="modal-paste-options">
            <Radio
              id="artist-mode-append"
              name="artistMode"
              label="기존 목록 뒤에 추가"
              checked={mode === 'append'}
              onChange={() => setMode('append')}
            />
            <Radio
              id="artist-mode-replace"
              name="artistMode"
              label="기존 목록 지우고 교체"
              checked={mode === 'replace'}
              onChange={() => setMode('replace')}
            />
          </div>
          <div className="aim-footer-actions">
            <Button variant="secondary" size="sm" onClick={close}>
              취소
            </Button>
            <Button variant="primary" size="sm" disabled={!result || pickedCount === 0} onClick={handleApply}>
              {pickedCount > 0 ? `${pickedCount}곡 넣기` : '넣기'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="aim">
        <p className="modal-desc-text">
          가수 이름을 넣으면 음원 카탈로그의 대표곡을 골라 원곡 영상까지 맞춰 드립니다. 여러 명을 넣으면 한 곡씩 번갈아 섞습니다.
        </p>

        <div className="aim-field">
          <div className="aim-input-row">
            <div className="aim-input-box">
              <Search size={14} className="aim-input-icon" />
              <input
                className="aim-input"
                placeholder={artists.length >= ARTIST_MAX ? `최대 ${ARTIST_MAX}명까지 넣을 수 있습니다` : '가수 이름 (쉼표로 여러 명)'}
                value={input}
                disabled={artists.length >= ARTIST_MAX || isLoading}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addArtists(input);
                  } else if (e.key === 'Backspace' && !input && artists.length) {
                    removeArtist(artists[artists.length - 1]);
                  }
                }}
                aria-label="가수 이름"
              />
            </div>
            <Button variant="secondary" size="sm" onClick={() => addArtists(input)} disabled={!input.trim() || isLoading}>
              추가
            </Button>
          </div>

          {artists.length > 0 && (
            <div className="aim-chips">
              {artists.map((a) => (
                <span key={a} className="aim-chip">
                  {a}
                  <button type="button" onClick={() => removeArtist(a)} aria-label={`${a} 빼기`} disabled={isLoading}>
                    <X size={12} />
                  </button>
                </span>
              ))}
              <span className="aim-chip-count">
                {artists.length} / {ARTIST_MAX}
              </span>
            </div>
          )}
        </div>

        <div className="aim-options">
          <span className="aim-option-label">가수당</span>
          <div className="aim-segment" role="group" aria-label="가수당 곡 수">
            {PER_ARTIST_OPTIONS.map((n) => (
              <button
                key={n}
                type="button"
                className={perArtist === n ? 'active' : ''}
                aria-pressed={perArtist === n}
                onClick={() => {
                  setPerArtist(n);
                  setResult(null);
                }}
                disabled={isLoading}
              >
                {n}곡
              </button>
            ))}
          </div>
          <Button
            variant="primary"
            size="sm"
            className="aim-search-btn"
            onClick={handleSearch}
            disabled={!canSearch}
            leadingIcon={isLoading ? <Loader2 size={14} className="aim-spin" /> : <Search size={14} />}
          >
            {result ? '다시 찾기' : '곡 찾기'}
          </Button>
        </div>

        {error && (
          <div className="aim-notice error">
            <AlertCircle size={14} />
            {error}
          </div>
        )}

        {isLoading && (
          <div className="aim-loading">
            <Loader2 size={20} className="aim-spin" />
            <span>대표곡을 고르고 원곡 영상을 맞추는 중입니다. 곡이 많으면 1분 가까이 걸릴 수 있습니다.</span>
          </div>
        )}

        {result && !isLoading && (
          <>
            <div className="aim-resolved">
              {result.artists.map((a) => (
                <span key={a.query} className={`aim-resolved-item ${a.name ? '' : 'missing'}`}>
                  {a.name ? <Check size={12} /> : <AlertCircle size={12} />}
                  {a.query}
                  {a.name && a.name.toLowerCase() !== a.query.toLowerCase() && <span className="aim-muted">→ {a.name}</span>}
                  <span className="aim-muted">{a.name ? `${a.trackCount}곡` : '찾지 못함'}</span>
                </span>
              ))}
            </div>

            {result.tracks.length === 0 ? (
              <p className="aim-empty">가져올 곡이 없습니다. 가수 이름을 다시 확인해 주세요.</p>
            ) : (
              <div className="aim-list-wrap">
                <div className="aim-list-head">
                  <label className="aim-check">
                    <input type="checkbox" checked={allChecked} onChange={toggleAll} disabled={selectableCount === 0} />
                    <span>전체 선택</span>
                  </label>
                  <span className="aim-muted">
                    {pickedCount}곡 선택 · 영상 찾음 {result.tracks.filter((t) => t.matched).length}/{result.tracks.length}
                  </span>
                </div>
                <ol className="aim-list">
                  {result.tracks.map((t, i) => {
                    const dup = duplicateFlags[i];
                    const disabled = !selectable[i];
                    return (
                      <li key={`${t.searchQuery}-${i}`} className={`aim-row ${disabled ? 'disabled' : ''}`}>
                        <label className="aim-row-label">
                          <input type="checkbox" checked={checked.has(i) && !disabled} disabled={disabled} onChange={() => toggle(i)} />
                          {t.artwork ? (
                            <img src={t.artwork} alt="" className="aim-art" loading="lazy" />
                          ) : (
                            <span className="aim-art">
                              <Music size={12} />
                            </span>
                          )}
                          <span className="aim-text">
                            <span className="aim-title">{t.custom_title}</span>
                            <span className="aim-artist">{t.custom_artist}</span>
                          </span>
                          {dup ? (
                            <span className="aim-tag">이미 있음</span>
                          ) : !t.matched ? (
                            <span className="aim-tag warn">{UNMATCHED_LABEL[t.unmatchedReason] || '영상을 찾지 못함'}</span>
                          ) : (
                            <span className="aim-duration">{fmtDuration(t.durationSec)}</span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </>
        )}
      </div>

    </Modal>
  );
}
