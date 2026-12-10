import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Edit,
  Eye,
  EyeOff,
  ExternalLink,
  Info,
  ListMusic,
  Music,
  Radio,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import { PlaylistCoverImage } from '@sofar/ui';
import { useAdmin } from '../context/AdminContext';
import { Button, Modal } from './ui';
import './PlaylistTracksModal.css';

const SKIP_REASONS = {
  not_matched: '원곡 영상을 찾지 못함',
  duplicate: '다른 곡과 같은 영상',
};

const CATEGORY_LABELS = { theme: '테마', genre: '장르', recommend: '추천' };

const fmtDuration = (sec) => {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

const fmtTotal = (sec) => {
  if (!sec || sec <= 0) return '';
  const minutes = Math.round(sec / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}시간${m ? ` ${m}분` : ''}` : `${m}분`;
};

/** 외부 큐레이션 피드에서 빠진 곡 목록 (없으면 빈 배열) */
export function skippedTracksOf(playlist) {
  const list = playlist?.external_meta?.skipped;
  return Array.isArray(list) ? list : [];
}

/** 표의 노출 여부와 같은 기준의 상태 */
function statusOf(p) {
  if (p.is_system) return { tone: 'live', icon: <Radio size={12} />, label: '실시간' };
  const isUserPlaylist = p.is_public !== undefined && p.source === undefined;
  const visible = isUserPlaylist ? p.is_active !== false && p.is_public !== false : Boolean(p.is_active);
  if (visible) return { tone: 'live', icon: <Eye size={12} />, label: '노출 중' };
  if (p.source === 'curation_feed') return { tone: 'pending', icon: <Clock size={12} />, label: '승인 대기' };
  return { tone: 'muted', icon: <EyeOff size={12} />, label: '숨김' };
}

/**
 * 곡 이미지: 앨범아트가 있으면 그것을, 없으면 유튜브 썸네일을 쓴다.
 * 유저 플레이리스트 곡(tracks 테이블)에는 앨범아트 열이 없어 유튜브 썸네일로 보인다. 둘 다 없거나 못 불러오면 음표.
 */
function TrackArt({ track }) {
  const src =
    track.artwork ||
    track.thumbnail ||
    (track.youtube_video_id ? `https://img.youtube.com/vi/${track.youtube_video_id}/mqdefault.jpg` : '');
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  if (!src || failed) {
    return (
      <span className="ptm-art">
        <Music size={14} />
      </span>
    );
  }
  return <img src={src} alt="" className="ptm-art" loading="lazy" onError={() => setFailed(true)} />;
}

/**
 * 미리 듣기 미니 플레이어. 유튜브 정책에 맞춰 영상 화면(16:9, 높이 200px)을 그대로 보여 준다.
 * 곡이 끝나면 onEnded를 부른다 (임베드 플레이어가 postMessage로 보내는 상태 변화를 듣는다).
 */
function MiniPlayer({ track, onPrev, onNext, onClose, onEnded, onDetail }) {
  const iframeRef = useRef(null);
  const videoId = track.youtube_video_id;

  useEffect(() => {
    const handleMessage = (e) => {
      if (e.source !== iframeRef.current?.contentWindow) return;
      let data;
      try {
        data = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      const ended =
        (data?.event === 'onStateChange' && data.info === 0) ||
        (data?.event === 'infoDelivery' && data.info?.playerState === 0);
      if (ended) onEnded();
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onEnded]);

  // 플레이어가 상태 변화를 보내도록 등록한다
  const handleLoad = () => {
    iframeRef.current?.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'ptm-player' }), '*');
  };

  const title = track.custom_title || track.title || '제목 없음';
  const artist = track.custom_artist || track.artist || '';
  const params = new URLSearchParams({
    autoplay: '1',
    rel: '0',
    playsinline: '1',
    enablejsapi: '1',
    origin: window.location.origin,
  });

  return (
    <div className="ptm-player" role="region" aria-label="미리 듣기">
      <iframe
        key={videoId}
        ref={iframeRef}
        className="ptm-player-video"
        src={`https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`}
        title={`${title} 미리 듣기`}
        allow="autoplay; encrypted-media; picture-in-picture"
        allowFullScreen
        onLoad={handleLoad}
      />
      <div className="ptm-player-info">
        <div className="ptm-player-head">
          <div className="ptm-player-text">
            <span className="ptm-player-label">
              <Volume2 size={12} />
              미리 듣기
            </span>
            <span className="ptm-player-title" title={title}>{title}</span>
            {artist && <span className="ptm-player-artist">{artist}</span>}
          </div>
          <button type="button" className="ptm-player-close" onClick={onClose} title="미리 듣기 닫기" aria-label="미리 듣기 닫기">
            <X size={16} />
          </button>
        </div>
        <div className="ptm-player-controls">
          <Button variant="secondary" size="md" onClick={onPrev} disabled={!onPrev} title="이전 곡" aria-label="이전 곡" leadingIcon={<SkipBack size={16} />} />
          <Button variant="secondary" size="md" onClick={onNext} disabled={!onNext} title="다음 곡" aria-label="다음 곡" leadingIcon={<SkipForward size={16} />} />
          <Button variant="ghost" size="sm" className="ptm-player-detail" onClick={onDetail} leadingIcon={<Info size={14} />}>
            곡 상세
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * 플레이리스트 곡 목록 미리보기. 곡을 누르면 아래 미니 플레이어로 들어 볼 수 있다.
 * 외부 큐레이션 피드로 받은 플레이리스트는 매칭에서 빠진 곡도 함께 보여 준다.
 */
export default function PlaylistTracksModal({ playlist, onClose, onEdit }) {
  const tracks = Array.isArray(playlist?.tracks)
    ? [...playlist.tracks].sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0))
    : [];
  const skipped = skippedTracksOf(playlist);
  const cover = playlist?.cover || playlist?.cover_url;
  const totalSec = tracks.reduce((sum, t) => sum + (t.durationSec > 0 ? t.durationSec : 0), 0);

  const eyebrow = playlist
    ? [
        playlist.is_system ? '시스템' : CATEGORY_LABELS[playlist.category] || (playlist.owner_nickname || playlist.author ? '유저 공유' : ''),
        playlist.source === 'curation_feed' ? '외부 피드' : '',
      ].filter(Boolean)
    : [];
  // 'N곡' 형태의 부제는 곡 수와 겹치므로 빼고, 나머지 설명은 보여 준다
  const rawSubtitle = (playlist?.subtitle || playlist?.description || '').trim();
  const subtitle = /^\d+곡$/.test(rawSubtitle) ? '' : rawSubtitle;
  const status = playlist ? statusOf(playlist) : null;

  // 미리 듣는 곡 (tracks 안의 순번). 다른 플레이리스트를 열거나 창을 닫으면 멈춘다
  const [playingIndex, setPlayingIndex] = useState(null);
  useEffect(() => setPlayingIndex(null), [playlist?.id]);
  const playable = (i) => Boolean(tracks[i]?.youtube_video_id);
  const findPlayable = (from, step) => {
    for (let i = from; i >= 0 && i < tracks.length; i += step) if (playable(i)) return i;
    return null;
  };
  const prevIndex = playingIndex === null ? null : findPlayable(playingIndex - 1, -1);
  const nextIndex = playingIndex === null ? null : findPlayable(playingIndex + 1, 1);
  const playingTrack = playingIndex !== null ? tracks[playingIndex] : null;

  // 곡 상세는 대시보드 불일치 리포트와 같은 공용 '노래 상세 정보' 창을 쓴다 (수동 매칭·유튜브 후보 포함)
  const { openSongDetail, selectedDetail, setSelectedDetail } = useAdmin();

  // 재생 중인 곡이 플레이어에 가려지지 않게 목록을 맞춘다
  const listRef = useRef(null);
  useEffect(() => {
    if (playingIndex === null) return;
    listRef.current
      ?.querySelector(`[data-track-index="${playingIndex}"]`)
      ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [playingIndex]);

  return (
    <Modal
      isOpen={Boolean(playlist)}
      // 곡 상세 창이 떠 있으면 Esc·닫기는 그 창만 닫는다
      onClose={() => (selectedDetail ? setSelectedDetail(null) : onClose())}
      size="lg"
      className="ptm-modal"
      title="곡 목록"
      footer={
        onEdit ? (
          <div className="ptm-footer">
            <span className="ptm-footer-note">곡 추가·삭제와 순서 변경은 편집 화면에서 할 수 있습니다.</span>
            <Button variant="primary" size="sm" leadingIcon={<Edit size={14} />} onClick={onEdit}>
              편집
            </Button>
          </div>
        ) : null
      }
    >
      {playlist && (
        <>
          <header className="ptm-hero">
            {cover ? (
              <div className="ptm-cover ptm-cover--image">
                <PlaylistCoverImage url={cover} onError={(e) => { e.target.style.visibility = 'hidden'; }} />
              </div>
            ) : (
              <div className="ptm-cover">
                <ListMusic size={24} />
              </div>
            )}
            <div className="ptm-hero-text">
              {eyebrow.length > 0 && <span className="ptm-eyebrow">{eyebrow.join(' · ')}</span>}
              <h4 className="ptm-title-main">{playlist.title || '제목 없음'}</h4>
              {subtitle && <p className="ptm-desc">{subtitle}</p>}
              <div className="ptm-meta">
                {status && (
                  <span className={`ptm-status ${status.tone}`}>
                    {status.icon}
                    {status.label}
                  </span>
                )}
                <span className="ptm-stat">
                  {tracks.length}곡{totalSec > 0 && ` · ${fmtTotal(totalSec)}`}
                </span>
                {skipped.length > 0 && (
                  <span className="ptm-stat warn">
                    <AlertCircle size={12} />
                    {skipped.length}곡 빠짐
                  </span>
                )}
              </div>
            </div>
          </header>

          <div className="ptm-scroll" ref={listRef}>
            {tracks.length === 0 ? (
              <p className="ptm-empty">곡이 없습니다.</p>
            ) : (
              <ol className="ptm-list" aria-label="수록곡">
                {tracks.map((t, i) => {
                  const title = t.custom_title || t.title || '제목 없음';
                  const artist = t.custom_artist || t.artist || '';
                  const canPlay = Boolean(t.youtube_video_id);
                  const isPlaying = playingIndex === i;
                  return (
                    <li
                      key={t.id || `${i}-${title}`}
                      data-track-index={i}
                      className={`ptm-row ${canPlay ? 'is-playable' : ''} ${isPlaying ? 'is-playing' : ''}`}
                      {...(canPlay && {
                        role: 'button',
                        tabIndex: 0,
                        title: '눌러서 미리 듣기',
                        'aria-label': `${title} 미리 듣기`,
                        'aria-current': isPlaying ? 'true' : undefined,
                        onClick: () => setPlayingIndex(i),
                        onKeyDown: (e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setPlayingIndex(i);
                          }
                        },
                      })}
                    >
                      <span className="ptm-index">{isPlaying ? <Volume2 size={13} /> : i + 1}</span>
                      <TrackArt track={t} />
                      <span className="ptm-text">
                        <span className="ptm-title">{title}</span>
                        {artist && <span className="ptm-artist">{artist}</span>}
                      </span>
                      <span className="ptm-duration">{fmtDuration(t.durationSec)}</span>
                      <button
                        type="button"
                        className="ptm-link"
                        onClick={(e) => {
                          e.stopPropagation();
                          openSongDetail(t);
                        }}
                        title="곡 상세"
                        aria-label={`${title} 곡 상세`}
                      >
                        <Info size={14} />
                      </button>
                      {t.youtube_video_id ? (
                        <a
                          className="ptm-link"
                          href={`https://www.youtube.com/watch?v=${encodeURIComponent(t.youtube_video_id)}`}
                          target="_blank"
                          rel="noreferrer"
                          title="매칭된 영상 열기"
                          onClick={(e) => e.stopPropagation()}
                          aria-label={`${title} 매칭된 영상 열기`}
                        >
                          <ExternalLink size={14} />
                        </a>
                      ) : (
                        <span />
                      )}
                    </li>
                  );
                })}
              </ol>
            )}

            {skipped.length > 0 && (
              <section className="ptm-skipped" aria-label="빠진 곡">
                <div className="ptm-skipped-head">
                  <AlertCircle size={14} />
                  <div>
                    <h5>빠진 곡 {skipped.length}개</h5>
                  </div>
                </div>
                <ul className="ptm-skipped-list">
                  {skipped.map((t) => (
                    <li key={`${t.position}-${t.title}`} className="ptm-skipped-row">
                      <span className="ptm-text">
                        <span className="ptm-title">{t.title}</span>
                        <span className="ptm-artist">{t.artist}</span>
                      </span>
                      <span className="ptm-reason">{SKIP_REASONS[t.reason] || t.reason}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          {playingTrack && (
            <MiniPlayer
              track={playingTrack}
              onPrev={prevIndex !== null ? () => setPlayingIndex(prevIndex) : null}
              onNext={nextIndex !== null ? () => setPlayingIndex(nextIndex) : null}
              onClose={() => setPlayingIndex(null)}
              onEnded={() => setPlayingIndex(nextIndex)}
              onDetail={() => openSongDetail(playingTrack)}
            />
          )}
        </>
      )}
    </Modal>
  );
}
