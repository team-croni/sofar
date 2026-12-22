import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ClipboardPaste, Download, Link, Mic2, Music } from 'lucide-react';
import { Button } from '../ui';
import { usePlaylistEditor } from './PlaylistEditorContext';
import TrackSearchBar from './TrackSearchBar';
import TrackItemCard from './TrackItemCard';
import { totalDurationLabel } from './editorUtils';

/** 곡 가져오기 메뉴 (가수 · 유튜브/URL · 텍스트) */
function ImportMenu() {
  const { setIsArtistModalOpen, setIsLinkImportModalOpen, setIsPasteModalOpen } = usePlaylistEditor();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const items = [
    { icon: <Mic2 size={15} />, label: '가수로 가져오기', desc: '대표곡을 골라 영상까지 맞춥니다', onClick: () => setIsArtistModalOpen(true) },
    { icon: <Link size={15} />, label: '유튜브/URL 가져오기', desc: '영상·재생목록 링크를 붙여넣습니다', onClick: () => setIsLinkImportModalOpen(true) },
    { icon: <ClipboardPaste size={15} />, label: '텍스트 붙여넣기', desc: '"곡명 - 가수" 목록을 한 번에', onClick: () => setIsPasteModalOpen(true) },
  ];

  return (
    <div className="ple-menu" ref={ref}>
      <Button
        variant="secondary"
        size="sm"
        leadingIcon={<Download size={14} />}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        곡 가져오기
        <ChevronDown size={14} className={`ple-menu-caret ${open ? 'open' : ''}`} />
      </Button>
      {open && (
        <div className="ple-menu-pop" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className="ple-menu-item"
              onClick={() => {
                setOpen(false);
                it.onClick();
              }}
            >
              <span className="ple-menu-icon">{it.icon}</span>
              <span className="ple-menu-text">
                <span>{it.label}</span>
                <span className="ple-muted">{it.desc}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 오른쪽 수록곡 패널: 머리(곡 수·길이·가져오기) + 검색 + 스크롤되는 목록 */
export default function PlaylistTrackListSection() {
  const {
    formData,
    tracksLocked,
    isDragOverDropZone,
    setIsDragOverDropZone,
    setDropTargetIndex,
    draggingTrackIndex,
    handleDropTrack,
  } = usePlaylistEditor();
  const duration = totalDurationLabel(formData.tracks);

  return (
    <section
      className={`ple-panel ple-tracks ${isDragOverDropZone ? 'drag-over-active' : ''}`}
      onDragOver={(e) => {
        if (tracksLocked) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = draggingTrackIndex !== null ? 'move' : 'copy';
        if (!isDragOverDropZone) setIsDragOverDropZone(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        if (!e.currentTarget.contains(e.relatedTarget)) {
          setIsDragOverDropZone(false);
          setDropTargetIndex(null);
        }
      }}
      onDrop={tracksLocked ? undefined : (e) => handleDropTrack(e)}
    >
      <div className="ple-panel-head">
        <div className="ple-panel-title">
          <h3>수록곡</h3>
          <span className="ple-muted">
            {formData.tracks.length}곡{duration && ` · ${duration}`}
          </span>
        </div>
        {!tracksLocked && <ImportMenu />}
      </div>

      {!tracksLocked && (
        <div className="ple-tracks-search">
          <TrackSearchBar />
        </div>
      )}

      <div className="ple-panel-scroll ple-tracks-scroll">
        {formData.tracks.length === 0 ? (
          <div className="ple-empty">
            <Music size={28} />
            <p>아직 수록곡이 없습니다.</p>
            {!tracksLocked && (
              <span className="ple-muted">위에서 곡을 검색하거나, &lsquo;곡 가져오기&rsquo;로 가수·링크·텍스트에서 한 번에 넣어 보세요.</span>
            )}
          </div>
        ) : (
          <div className="editor-tracks-container">
            {formData.tracks.map((track, idx) => (
              <TrackItemCard key={track.id || idx} track={track} idx={idx} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
