import { useMemo, useRef, useState } from 'react';
import { ArrowRight, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { Button, Checkbox, Modal } from './ui';
import { useToast } from '../context/ToastContext';
import './VideoRematchModal.css';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001';

const thumb = (id) => (id ? `https://img.youtube.com/vi/${id}/mqdefault.jpg` : '');
const watchUrl = (id) => `https://www.youtube.com/watch?v=${id}`;

// 영상 교체 제안이 있거나, 영어 이름을 한국어로 바꾸자는 제안이 있는 곡
const hasChange = (it) => it.status === 'change' || Boolean(it.rename);

/**
 * sofar·운영 계정 플레이리스트 수록곡의 곡 정보·유튜브 영상을 현재 규칙으로 다시 고른다.
 * - 영어 이름으로 저장된 한국 곡은 한국어 정식 이름을 제안한다
 * - 영상은 (바뀐) 이름으로 다시 찾아 더 나은 영상이 있으면 제안한다
 * 1) 미리보기: 플레이리스트마다 바뀔 곡을 모아 보여 준다 (저장하지 않음)
 * 2) 적용: 체크한 곡만 저장한다
 */
export default function VideoRematchModal({ isOpen, onClose, playlists, adminKey, onApplied }) {
  const { showErrorToast, showSuccessToast } = useToast();
  const [phase, setPhase] = useState('idle'); // idle | scanning | ready | applying | done
  const [progress, setProgress] = useState({ done: 0, total: 0, current: '' });
  const [results, setResults] = useState([]); // [{ playlistId, title, items }]
  const [selected, setSelected] = useState(new Set()); // `${playlistId}:${index}`
  const cancelRef = useRef(false);

  // 리스너가 만든 플레이리스트의 수록곡은 바꾸지 않는다
  const targets = useMemo(
    () => (playlists || []).filter((p) => p?.id && p.owner_managed),
    [playlists],
  );

  const changes = useMemo(
    () =>
      results.flatMap((r) =>
        r.items.filter(hasChange).map((it) => ({ ...it, playlistId: r.playlistId, playlistTitle: r.title })),
      ),
    [results],
  );
  const counts = useMemo(() => {
    const c = { keep: 0, mapped: 0, unknown: 0, no_result: 0, rename: 0, video: 0 };
    results.forEach((r) =>
      r.items.forEach((it) => {
        if (it.rename) c.rename++;
        if (it.status === 'change') c.video++;
        else if (!it.rename && c[it.status] !== undefined) c[it.status]++;
      }),
    );
    return c;
  }, [results]);

  const reset = () => {
    setPhase('idle');
    setProgress({ done: 0, total: 0, current: '' });
    setResults([]);
    setSelected(new Set());
  };

  const handleClose = () => {
    if (phase === 'scanning') cancelRef.current = true;
    if (phase === 'applying') return;
    reset();
    onClose();
  };

  const startScan = async () => {
    cancelRef.current = false;
    setPhase('scanning');
    setResults([]);
    setProgress({ done: 0, total: targets.length, current: '' });
    const collected = [];
    for (let i = 0; i < targets.length; i++) {
      if (cancelRef.current) break;
      const p = targets[i];
      setProgress({ done: i, total: targets.length, current: p.title || p.id });
      try {
        const res = await fetch(`${API_BASE}/api/admin/user-playlists/${encodeURIComponent(p.id)}/rematch-videos/preview`, {
          method: 'POST',
          headers: { 'x-admin-key': adminKey },
        });
        const json = await res.json();
        if (res.ok && json?.success) {
          collected.push(json.data);
          setResults([...collected]);
        }
      } catch (err) {
        console.warn('Rematch preview failed:', p.id, err);
      }
    }
    if (cancelRef.current) return;
    const allChanges = collected.flatMap((r) =>
      r.items.filter(hasChange).map((it) => `${r.playlistId}:${it.index}`),
    );
    setSelected(new Set(allChanges));
    setProgress({ done: targets.length, total: targets.length, current: '' });
    setPhase('ready');
  };

  const toggle = (key) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const applySelected = async () => {
    const byPlaylist = new Map();
    changes.forEach((c) => {
      if (!selected.has(`${c.playlistId}:${c.index}`)) return;
      if (!byPlaylist.has(c.playlistId)) byPlaylist.set(c.playlistId, []);
      byPlaylist.get(c.playlistId).push({
        index: c.index,
        ...(c.status === 'change' && c.to ? { from: c.from.youtube_video_id, to: c.to.youtube_video_id } : {}),
        ...(c.rename ? { fromTitle: c.title, fromArtist: c.artist, title: c.rename.title, artist: c.rename.artist } : {}),
      });
    });
    if (byPlaylist.size === 0) return;

    setPhase('applying');
    let applied = 0;
    let skipped = 0;
    let failed = 0;
    for (const [playlistId, list] of byPlaylist) {
      try {
        const res = await fetch(`${API_BASE}/api/admin/user-playlists/${encodeURIComponent(playlistId)}/rematch-videos/apply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-admin-key': adminKey },
          body: JSON.stringify({ changes: list }),
        });
        const json = await res.json();
        if (res.ok && json?.success) {
          applied += json.data.applied;
          skipped += json.data.skipped;
        } else failed += list.length;
      } catch (_) {
        failed += list.length;
      }
    }
    setPhase('done');
    if (failed > 0) showErrorToast(`${failed}곡은 저장하지 못했습니다.`);
    showSuccessToast(
      `${applied}곡을 바꿨습니다.${skipped ? ` 그사이 수정된 ${skipped}곡은 건너뛰었습니다.` : ''}`,
      '곡 정보·영상 다시 매칭',
    );
    onApplied?.();
  };

  const selectedCount = changes.filter((c) => selected.has(`${c.playlistId}:${c.index}`)).length;

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      size="lg"
      className="vrm-modal"
      title="곡 정보·영상 다시 매칭"
      footer={
        <div className="vrm-footer">
          {phase === 'idle' && (
            <>
              <span className="vrm-note">미리보기는 저장하지 않습니다. 목록을 확인한 뒤 적용할 곡만 고를 수 있습니다.</span>
              <Button variant="primary" size="sm" leadingIcon={<RefreshCw size={14} />} onClick={startScan} disabled={targets.length === 0}>
                미리보기 시작
              </Button>
            </>
          )}
          {phase === 'scanning' && (
            <>
              <span className="vrm-note">
                {progress.done}/{progress.total} 플레이리스트 확인 중{progress.current ? ` · ${progress.current}` : ''}
              </span>
              <Button variant="secondary" size="sm" onClick={handleClose}>
                중단
              </Button>
            </>
          )}
          {(phase === 'ready' || phase === 'applying') && (
            <>
              <span className="vrm-note">
                {changes.length}곡 변경 제안 중 {selectedCount}곡 선택됨
              </span>
              <Button
                variant="primary"
                size="sm"
                disabled={selectedCount === 0 || phase === 'applying'}
                leadingIcon={phase === 'applying' ? <Loader2 size={14} className="animate-spin" /> : null}
                onClick={applySelected}
              >
                선택한 {selectedCount}곡 적용
              </Button>
            </>
          )}
          {phase === 'done' && (
            <Button variant="secondary" size="sm" onClick={handleClose}>
              닫기
            </Button>
          )}
        </div>
      }
    >
      <div className="vrm-body">
        {phase === 'idle' && (
          <div className="vrm-intro">
            <p>
              sofar와 운영 계정의 플레이리스트 {targets.length}개의 수록곡을 다시 확인합니다. 영어 이름으로 저장된 한국 곡은 한국어 정식 이름으로 바꾸고,
              영상은 공식 음원·가사 영상을 우선해 다시 찾습니다. 뮤직비디오·라이브·노래방 영상은 뒤로 미룹니다.
            </p>
            <ul>
              <li>해외 곡과 이미 한국어 이름인 곡은 이름을 바꾸지 않습니다.</li>
              <li>수동 매칭한 곡과, 검색 결과에 없는 직접 고른 영상은 바꾸지 않습니다.</li>
              <li>새 영상이 지금 영상보다 확실히 나을 때만 변경을 제안합니다.</li>
              <li>리스너가 만든 플레이리스트와 장르 차트는 제외합니다.</li>
              <li>곡이 많으면 몇 분 걸릴 수 있습니다.</li>
            </ul>
          </div>
        )}

        {phase !== 'idle' && (
          <>
            {phase !== 'scanning' && (
              <div className="vrm-summary">
                <span>변경 제안 {changes.length}</span>
                <span>한국어 이름 {counts.rename}</span>
                <span>영상 교체 {counts.video}</span>
                <span>그대로 {counts.keep}</span>
                <span>수동 매칭 유지 {counts.mapped}</span>
                <span>직접 고른 영상 유지 {counts.unknown}</span>
                {counts.no_result > 0 && <span>검색 결과 없음 {counts.no_result}</span>}
              </div>
            )}
            {changes.length === 0 && phase !== 'scanning' ? (
              <p className="vrm-empty">바꿀 곡이 없습니다.</p>
            ) : (
              <ul className="vrm-list">
                {changes.map((c) => {
                  const key = `${c.playlistId}:${c.index}`;
                  return (
                    <li key={key} className="vrm-item">
                      <Checkbox
                        checked={selected.has(key)}
                        onChange={() => toggle(key)}
                        disabled={phase !== 'ready'}
                        aria-label={`${c.title} 변경 적용`}
                      />
                      <div className="vrm-song">
                        {c.rename ? (
                          <>
                            <div className="vrm-song-title">
                              <span className="vrm-old-name">{c.title}</span> → {c.rename.title}
                            </div>
                            <div className="vrm-song-meta">
                              <span className="vrm-old-name">{c.artist}</span> → {c.rename.artist} · {c.playlistTitle}
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="vrm-song-title">{c.title}</div>
                            <div className="vrm-song-meta">
                              {c.artist} · {c.playlistTitle}
                            </div>
                          </>
                        )}
                      </div>
                      {c.status === 'change' && c.to ? (
                        <>
                          <a className="vrm-video" href={watchUrl(c.from.youtube_video_id)} target="_blank" rel="noreferrer" title={c.from.title || c.from.youtube_video_id}>
                            <img src={thumb(c.from.youtube_video_id)} alt="" />
                            <span>{c.from.title || c.from.youtube_video_id || '영상 없음'}</span>
                          </a>
                          <ArrowRight size={14} className="vrm-arrow" />
                          <a className="vrm-video is-new" href={watchUrl(c.to.youtube_video_id)} target="_blank" rel="noreferrer" title={c.to.title}>
                            <img src={thumb(c.to.youtube_video_id)} alt="" />
                            <span>
                              {c.to.title}
                              {c.to.channel ? ` · ${c.to.channel}` : ''}
                            </span>
                            <ExternalLink size={11} />
                          </a>
                        </>
                      ) : (
                        <span className="vrm-video-keep">영상은 그대로</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {phase === 'scanning' && (
              <p className="vrm-scanning">
                <Loader2 size={14} className="animate-spin" /> 수록곡을 다시 찾고 있습니다
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

