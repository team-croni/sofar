const escapeHtml = (str) => {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
};

export const createCustomDragGhost = (track) => {
  if (!track) return null;
  const ghost = document.createElement('div');
  ghost.className = 'custom-drag-ghost';

  const artworkSrc =
    track.artwork ||
    track.thumbnail ||
    track.cover ||
    track.cover_url ||
    (track.youtube_video_id ? `https://img.youtube.com/vi/${track.youtube_video_id}/hqdefault.jpg` : null);

  const title = track.custom_title || track.title || '제목 없음';
  const artist = track.custom_artist || track.artist || '아티스트 미상';

  ghost.innerHTML = `
    <div class="drag-ghost-cover">
      ${artworkSrc ? `<img src="${escapeHtml(artworkSrc)}" class="drag-ghost-img" />` : `<div class="drag-ghost-placeholder">🎵</div>`}
    </div>
    <div class="drag-ghost-info">
      <div class="drag-ghost-title">${escapeHtml(title)}</div>
      <div class="drag-ghost-artist">${escapeHtml(artist)}</div>
    </div>
  `;

  document.body.appendChild(ghost);
  return ghost;
};

export const setDragGhost = (e, track) => {
  const ghostEl = createCustomDragGhost(track);
  if (ghostEl && e.dataTransfer && e.dataTransfer.setDragImage) {
    e.dataTransfer.setDragImage(ghostEl, 24, 24);
    setTimeout(() => {
      if (document.body.contains(ghostEl)) {
        document.body.removeChild(ghostEl);
      }
    }, 0);
  }
};

/**
 * 유튜브 영상 카드 드래그 전용 MIME 타입.
 * dragover 중에는 데이터를 읽을 수 없어 types 목록으로 유튜브 영상 드래그인지 구분한다.
 * 유튜브 영상은 새 곡으로 추가하지 않고, 놓은 수록곡의 영상만 바꾼다.
 */
export const YOUTUBE_VIDEO_DRAG_TYPE = 'application/x-sofar-youtube-video';

export const isYoutubeVideoDrag = (e) =>
  Array.from(e?.dataTransfer?.types || []).includes(YOUTUBE_VIDEO_DRAG_TYPE);

export const setYoutubeVideoDragData = (e, yt) => {
  const data = JSON.stringify({
    type: 'sofar-youtube-video',
    youtube_video_id: yt.youtube_video_id,
    custom_title: yt.custom_title || '',
    custom_artist: yt.custom_artist || '',
    thumbnail: yt.thumbnail || '',
  });
  e.dataTransfer.setData(YOUTUBE_VIDEO_DRAG_TYPE, data);
  e.dataTransfer.setData('application/json', data);
  e.dataTransfer.effectAllowed = 'copy';
};
