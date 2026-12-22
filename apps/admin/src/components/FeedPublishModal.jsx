import { useEffect, useState } from 'react';
import { CheckCircle2, ListMusic, Loader2, Sparkles } from 'lucide-react';
import { coverImageSrc } from '@sofar/ui';
import { Button, Input, Modal } from './ui';
import './FeedPublishModal.css';

const ORIGIN_LABELS = { request: '바로 만들기', auto: '자동 발행', category: '카테고리' };

/**
 * 외부 피드로 받은 플레이리스트를 공개하는 창: 제목을 정하고(추천 제목에서 고르거나 직접 입력) 공개한다.
 * onPublish(title)는 성공하면 true를 돌려준다.
 */
export default function FeedPublishModal({ playlist, onClose, onPublish }) {
  const feed = playlist?.feed || {};
  const suggestions = Array.isArray(feed.titleSuggestions) ? feed.titleSuggestions : [];
  const tracks = Array.isArray(playlist?.tracks) ? playlist.tracks : [];
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (playlist) setTitle(playlist.title || suggestions[0] || '');
    // 창을 열 때만 채운다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist?.id]);

  const trimmed = title.trim();
  const submit = async () => {
    if (!trimmed || trimmed.length > 100) return;
    setBusy(true);
    try {
      if (await onPublish(trimmed)) onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(playlist)}
      onClose={onClose}
      size="md"
      title="제목 정하고 공개"
      footer={
        <div className="fpm-footer">
          <Button variant="secondary" size="sm" onClick={onClose} disabled={busy}>
            취소
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={submit}
            disabled={busy || !trimmed || trimmed.length > 100}
            leadingIcon={busy ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
          >
            공개
          </Button>
        </div>
      }
    >
      {playlist && (
        <div className="fpm-body">
          <div className="fpm-hero">
            {playlist.cover ? (
              <img src={coverImageSrc(playlist.cover)} alt="" className="fpm-cover" />
            ) : (
              <div className="fpm-cover">
                <ListMusic size={20} />
              </div>
            )}
            <div className="fpm-hero-text">
              <span className="fpm-eyebrow">
                {[ORIGIN_LABELS[feed.origin], feed.concept].filter(Boolean).join(' · ') || '외부 피드'}
              </span>
              <span className="fpm-tracks">
                {tracks.length}곡 ·{' '}
                {tracks
                  .slice(0, 3)
                  .map((t) => t.custom_artist || t.artist)
                  .filter(Boolean)
                  .join(', ')}
                {tracks.length > 3 ? ' 외' : ''}
              </span>
            </div>
          </div>

          <Input
            id="feed-publish-title"
            label="제목"
            value={title}
            maxLength={100}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit();
            }}
            helperText={`${trimmed.length}/100 · 앱에 이 제목으로 나갑니다.`}
            autoFocus
          />

          {suggestions.length > 0 && (
            <div className="fpm-suggestions">
              <span className="fpm-suggestions-label">
                <Sparkles size={12} /> 추천 제목
              </span>
              <div className="fpm-chips">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`fpm-chip ${s === trimmed ? 'is-selected' : ''}`}
                    aria-pressed={s === trimmed}
                    onClick={() => setTitle(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
