import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2, Music, RotateCw, Search, X } from 'lucide-react';
import { Button, Checkbox, Modal, Radio } from '../ui';
import { usePlaylistEditor } from './PlaylistEditorContext';
import './ArtistImportModal.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';
const ARTIST_MAX = 10;
const PER_ARTIST_OPTIONS = [5, 10, 15, 20];

const fmtDuration = (sec) => {
  if (!sec || sec <= 0) return '';
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;
};

/** 한 번에 영상 매칭을 요청하는 곡 수 (서버 최대 5) */
const MATCH_BATCH = 4;

const STATUS_LABEL = {
  pending: '대기 중',
  matching: '영상 찾는 중',
  not_found: '영상을 찾지 못함',
  search_unavailable: 'YouTube 검색이 막힘',
  timeout: '응답이 늦음',
  failed: '연결 오류',
};
/** 다시 찾아볼 수 있는 상태 (곡 문제가 아니라 검색·연결 문제) */
const RETRYABLE = new Set(['search_unavailable', 'timeout', 'failed']);

/**
 * 가수(여러 명 가능)의 대표곡으로 수록곡을 채운다.
 * 1) 서버가 음원 카탈로그에서 대표곡 목록을 바로 돌려주고 (이미 저장된 영상 매칭은 함께)
 * 2) 나머지 곡은 화면이 몇 곡씩 영상 매칭을 요청해 줄마다 채운다.
 *    서버의 YouTube 검색은 막히지 않도록 하나씩 천천히 나가므로, 한꺼번에 기다리지 않게 나눠서 받는다.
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
  const [tracks, setTracks] = useState([]);
  const [checked, setChecked] = useState(new Set());
  const [isMatching, setIsMatching] = useState(false);
  // 검색이 막히거나 연결이 끊겨 멈춘 이유 (안내 문구용)
  const [paused, setPaused] = useState(null);
  // 관리자가 직접 체크를 바꾼 곡 (매칭이 끝나도 자동으로 고르지 않는다)
  const touchedRef = useRef(new Set());
  const tracksRef = useRef([]);
  // 새로 찾거나 창을 닫으면 진행 중인 매칭을 멈추기 위한 번호
  const runRef = useRef(0);

  useEffect(() => {
    tracksRef.current = tracks;
  }, [tracks]);
  useEffect(() => () => {
    runRef.current += 1;
  }, []);

  const reset = () => {
    runRef.current += 1;
    setInput('');
    setArtists([]);
    setResult(null);
    setTracks([]);
    setIsMatching(false);
    setPaused(null);
    touchedRef.current = new Set();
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
  };

  const removeArtist = (name) => {
    setArtists((prev) => prev.filter((a) => a !== name));
  };

  const duplicateFlags = useMemo(
    () => tracks.map((t) => mode === 'append' && checkIsDuplicateTrack(t, formData.tracks)),
    [tracks, mode, formData.tracks, checkIsDuplicateTrack],
  );

  const isDuplicate = (t) => mode === 'append' && checkIsDuplicateTrack(t, formData.tracks);

  /** 대기 중인 곡을 몇 곡씩 서버에 맡겨 영상을 찾는다. 다른 실행이 시작되면 멈춘다 */
  const runMatching = async () => {
    const run = ++runRef.current;
    setIsMatching(true);
    setPaused(null);
    try {
      while (run === runRef.current) {
        const batch = tracksRef.current
          .map((t, i) => ({ t, i }))
          .filter(({ t }) => t.status === 'pending')
          .slice(0, MATCH_BATCH);
        if (batch.length === 0) break;
        const idx = new Set(batch.map((b) => b.i));
        setTracks((prev) => prev.map((t, i) => (idx.has(i) ? { ...t, status: 'matching' } : t)));
        tracksRef.current = tracksRef.current.map((t, i) => (idx.has(i) ? { ...t, status: 'matching' } : t));

        let results = null;
        try {
          const res = await fetch(`${API_BASE}/api/admin/artist-tracks/match`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
            body: JSON.stringify({
              tracks: batch.map(({ t }) => ({ searchQuery: t.searchQuery, durationSec: t.durationSec })),
            }),
          });
          const json = await res.json().catch(() => ({}));
          if (res.ok && json.success) results = json.data;
        } catch (e) {
          results = null;
        }
        if (run !== runRef.current) return;

        const byQuery = new Map((results || []).map((r) => [r.searchQuery, r]));
        const update = (t, i) => {
          if (!idx.has(i)) return t;
          const r = byQuery.get(t.searchQuery);
          if (!r) return { ...t, status: 'failed' };
          return {
            ...t,
            status: r.status,
            youtube_video_id: r.youtube_video_id || '',
            durationSec: t.durationSec || r.durationSec || 0,
          };
        };
        const next = tracksRef.current.map(update);
        tracksRef.current = next;
        setTracks(next);
        // 새로 영상을 찾은 곡은 관리자가 손대지 않았고 목록에 없으면 바로 고른다
        setChecked((prev) => {
          const out = new Set(prev);
          next.forEach((t, i) => {
            if (idx.has(i) && t.status === 'matched' && !touchedRef.current.has(i) && !isDuplicate(t)) out.add(i);
          });
          return out;
        });
        // 검색이 막혔거나 연결이 끊겼으면 남은 곡은 보내지 않고 멈춘다 (다시 찾기로 이어서 할 수 있다)
        const stop = !results
          ? 'failed'
          : results.find((r) => r.status === 'search_unavailable' || r.status === 'timeout')?.status;
        if (stop) {
          const rest = tracksRef.current.map((t) => (t.status === 'pending' ? { ...t, status: stop } : t));
          tracksRef.current = rest;
          setTracks(rest);
          setPaused(stop);
          break;
        }
      }
    } finally {
      if (run === runRef.current) setIsMatching(false);
    }
  };

  const retryFailed = () => {
    const next = tracksRef.current.map((t) => (RETRYABLE.has(t.status) ? { ...t, status: 'pending' } : t));
    tracksRef.current = next;
    setTracks(next);
    runMatching();
  };

  const handleSearch = async () => {
    const list = input.trim() ? [...artists, input.trim()] : artists;
    if (input.trim()) addArtists(input);
    if (list.length === 0) return;
    runRef.current += 1;
    setIsLoading(true);
    setIsMatching(false);
    setError('');
    setResult(null);
    setTracks([]);
    touchedRef.current = new Set();
    try {
      const res = await fetch(`${API_BASE}/api/admin/artist-tracks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
        body: JSON.stringify({ artists: list.slice(0, ARTIST_MAX), perArtist }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) throw new Error(json?.message || `HTTP ${res.status}`);
      setResult({ artists: json.data.artists });
      tracksRef.current = json.data.tracks;
      setTracks(json.data.tracks);
      // 이미 영상이 있고 목록에 없는 곡만 처음에 고른다. 나머지는 찾는 대로 골라진다
      setChecked(
        new Set(json.data.tracks.map((t, i) => (t.status === 'matched' && !isDuplicate(t) ? i : -1)).filter((i) => i >= 0)),
      );
      if (json.data.tracks.some((t) => t.status === 'pending')) runMatching();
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

  const toggle = (i) => {
    touchedRef.current.add(i);
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };

  const selectable = tracks.map((t, i) => t.status === 'matched' && !duplicateFlags[i]);
  const selectableCount = selectable.filter(Boolean).length;
  const allChecked = selectableCount > 0 && selectable.every((ok, i) => !ok || checked.has(i));
  const toggleAll = () => {
    tracks.forEach((_, i) => touchedRef.current.add(i));
    setChecked(allChecked ? new Set() : new Set(selectable.map((ok, i) => (ok ? i : -1)).filter((i) => i >= 0)));
  };
  const matchedCount = tracks.filter((t) => t.status === 'matched').length;
  const doneCount = tracks.filter((t) => t.status !== 'pending' && t.status !== 'matching').length;
  const retryableCount = tracks.filter((t) => RETRYABLE.has(t.status)).length;

  const handleApply = () => {
    const picked = tracks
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

    const names = (result?.artists || []).filter((a) => a.name).map((a) => a.query);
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
                onClick={() => setPerArtist(n)}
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
            <span>음원 카탈로그에서 대표곡을 고르는 중입니다.</span>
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

            {paused && !isMatching && (
              <div className="aim-notice warn">
                <AlertCircle size={14} />
                <span>
                  {paused === 'failed'
                    ? 'API 서버와 연결이 끊겨 영상 찾기를 멈췄습니다.'
                    : 'YouTube 검색이 잠시 막혀 영상 찾기를 멈췄습니다. 짧은 시간에 검색이 몰리면 생기며 보통 몇 분 뒤 풀립니다.'}{' '}
                  잠시 뒤 &lsquo;다시 찾기&rsquo;를 눌러 이어서 찾아 주세요.
                </span>
              </div>
            )}

            {tracks.length === 0 ? (
              <p className="aim-empty">가져올 곡이 없습니다. 가수 이름을 다시 확인해 주세요.</p>
            ) : (
              <div className="aim-list-wrap">
                <div className="aim-list-head">
                  <Checkbox
                    id="aim-check-all"
                    label="전체 선택"
                    checked={allChecked}
                    onChange={toggleAll}
                    disabled={selectableCount === 0}
                  />
                  <div className="aim-list-status">
                    {isMatching ? (
                      <span className="aim-progress">
                        <Loader2 size={12} className="aim-spin" />
                        영상 찾는 중 {doneCount}/{tracks.length}
                      </span>
                    ) : (
                      <span className="aim-muted">영상 찾음 {matchedCount}/{tracks.length}</span>
                    )}
                    <span className="aim-muted">· {pickedCount}곡 선택</span>
                    {!isMatching && retryableCount > 0 && (
                      <button type="button" className="aim-retry" onClick={retryFailed}>
                        <RotateCw size={12} />
                        {retryableCount}곡 다시 찾기
                      </button>
                    )}
                  </div>
                </div>
                <ol className="aim-list">
                  {tracks.map((t, i) => {
                    const dup = duplicateFlags[i];
                    const disabled = !selectable[i];
                    const busy = t.status === 'pending' || t.status === 'matching';
                    const id = `aim-track-${i}`;
                    return (
                      <li
                        key={`${t.searchQuery}-${i}`}
                        className={`aim-row ${disabled ? 'disabled' : ''} ${busy ? 'busy' : ''}`}
                      >
                        <Checkbox
                          id={id}
                          checked={checked.has(i) && !disabled}
                          disabled={disabled}
                          onChange={() => toggle(i)}
                          aria-label={`${t.custom_title} 고르기`}
                        />
                        <label className="aim-row-label" htmlFor={id}>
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
                          ) : t.status === 'matched' ? (
                            <span className="aim-duration">{fmtDuration(t.durationSec)}</span>
                          ) : busy ? (
                            <span className="aim-tag">
                              {t.status === 'matching' && <Loader2 size={11} className="aim-spin" />}
                              {STATUS_LABEL[t.status]}
                            </span>
                          ) : (
                            <span className={`aim-tag ${RETRYABLE.has(t.status) ? 'warn' : 'muted'}`}>
                              {STATUS_LABEL[t.status] || '영상을 찾지 못함'}
                            </span>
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
