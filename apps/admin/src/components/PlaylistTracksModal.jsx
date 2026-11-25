import { AlertCircle, Clock, Edit, Eye, EyeOff, ExternalLink, ListMusic, Music, Radio } from 'lucide-react';
import { Button, Modal } from './ui';
import './PlaylistTracksModal.css';

const SKIP_REASONS = {
  not_matched: '원곡 영상을 찾지 못함',
  duplicate: '다른 곡과 같은 영상',
};

const CATEGORY_LABELS = { theme: '테마', situation: '상황', genre: '장르' };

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
 * 플레이리스트 곡 목록 미리보기.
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

  return (
    <Modal
      isOpen={Boolean(playlist)}
      onClose={onClose}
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
              <img src={cover} alt="" className="ptm-cover" onError={(e) => { e.target.style.visibility = 'hidden'; }} />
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

          <div className="ptm-scroll">
            {tracks.length === 0 ? (
              <p className="ptm-empty">곡이 없습니다.</p>
            ) : (
              <ol className="ptm-list" aria-label="수록곡">
                {tracks.map((t, i) => {
                  const title = t.custom_title || t.title || '제목 없음';
                  const artist = t.custom_artist || t.artist || '';
                  return (
                    <li key={t.id || `${i}-${title}`} className="ptm-row">
                      <span className="ptm-index">{i + 1}</span>
                      {t.artwork ? (
                        <img src={t.artwork} alt="" className="ptm-art" loading="lazy" />
                      ) : (
                        <span className="ptm-art">
                          <Music size={14} />
                        </span>
                      )}
                      <span className="ptm-text">
                        <span className="ptm-title">{title}</span>
                        {artist && <span className="ptm-artist">{artist}</span>}
                      </span>
                      <span className="ptm-duration">{fmtDuration(t.durationSec)}</span>
                      {t.youtube_video_id ? (
                        <a
                          className="ptm-link"
                          href={`https://www.youtube.com/watch?v=${encodeURIComponent(t.youtube_video_id)}`}
                          target="_blank"
                          rel="noreferrer"
                          title="매칭된 영상 열기"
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
                    <p>피드로 받았지만 저장하지 않은 곡입니다. 필요하면 편집 화면에서 직접 추가해 주세요.</p>
                  </div>
                </div>
                <ul className="ptm-skipped-list">
                  {skipped.map((t) => (
                    <li key={`${t.position}-${t.title}`} className="ptm-skipped-row">
                      <span className="ptm-index">{t.position}</span>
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
        </>
      )}
    </Modal>
  );
}
