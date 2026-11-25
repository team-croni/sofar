import { Edit, ExternalLink, ListMusic, Music } from 'lucide-react';
import { Button, Modal } from './ui';
import './PlaylistTracksModal.css';

const SKIP_REASONS = {
  not_matched: '원곡 영상을 찾지 못함',
  duplicate: '다른 곡과 같은 영상',
};

const fmtDuration = (sec) => {
  if (!sec || sec <= 0) return '';
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

/** 외부 큐레이션 피드에서 빠진 곡 목록 (없으면 빈 배열) */
export function skippedTracksOf(playlist) {
  const list = playlist?.external_meta?.skipped;
  return Array.isArray(list) ? list : [];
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
  // 'N곡' 형태의 부제는 아래 곡 수와 겹치므로 보여 주지 않는다
  const rawSubtitle = playlist?.subtitle || playlist?.description || playlist?.category_label || '';
  const subtitle = /^\d+곡$/.test(rawSubtitle.trim()) ? '' : rawSubtitle;

  return (
    <Modal
      isOpen={Boolean(playlist)}
      onClose={onClose}
      size="lg"
      title={playlist?.title || '플레이리스트'}
      footer={
        <div className="ptm-footer">
          {onEdit && (
            <Button variant="secondary" size="sm" leadingIcon={<Edit size={14} />} onClick={onEdit}>
              편집
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={onClose}>
            닫기
          </Button>
        </div>
      }
    >
      {playlist && (
        <div className="ptm">
          <div className="ptm-summary">
            {cover ? (
              <img src={cover} alt="" className="ptm-cover" onError={(e) => { e.target.style.visibility = 'hidden'; }} />
            ) : (
              <div className="ptm-cover">
                <ListMusic size={18} />
              </div>
            )}
            <div className="ptm-summary-text">
              {subtitle && <span className="ptm-subtitle">{subtitle}</span>}
              <span className="ptm-counts">
                {tracks.length}곡{skipped.length > 0 && <span className="ptm-skipped-count"> · {skipped.length}곡 빠짐</span>}
              </span>
            </div>
          </div>

          {tracks.length === 0 ? (
            <p className="ptm-empty">곡이 없습니다.</p>
          ) : (
            <ol className="ptm-list">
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
                        <Music size={12} />
                      </span>
                    )}
                    <span className="ptm-text">
                      <span className="ptm-title">{title}</span>
                      <span className="ptm-artist">{artist}</span>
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
                        <ExternalLink size={13} />
                      </a>
                    ) : (
                      <span className="ptm-link-placeholder" />
                    )}
                  </li>
                );
              })}
            </ol>
          )}

          {skipped.length > 0 && (
            <section className="ptm-skipped">
              <h4>
                빠진 곡 <span className="ptm-skipped-count">{skipped.length}</span>
              </h4>
              <p className="ptm-skipped-help">
                피드로 받았지만 저장하지 않은 곡입니다. 필요하면 편집 화면에서 직접 추가해 주세요.
              </p>
              <ul className="ptm-list">
                {skipped.map((t) => (
                  <li key={`${t.position}-${t.title}`} className="ptm-row skipped">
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
      )}
    </Modal>
  );
}
