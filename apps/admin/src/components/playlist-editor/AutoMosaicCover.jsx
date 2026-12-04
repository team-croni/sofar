import React from 'react';
import { Music } from 'lucide-react';

/** 곡 하나의 표지 이미지 (앨범 이미지 → 유튜브 썸네일 순) */
const trackImageOf = (track) => track?.artwork || track?.thumbnail || track?.cover || track?.cover_url
  || (track?.youtube_video_id ? `https://img.youtube.com/vi/${track.youtube_video_id}/hqdefault.jpg` : '');

/**
 * 고른 커버가 없을 때의 자동 커버. 앱 플레이리스트 카드와 같은 모양:
 * 앞 4곡의 표지를 2x2로 놓고, 곡이 모자라면 빈 칸에 음표를 둔다.
 */
export default function AutoMosaicCover({ tracks = [], iconSize = 14 }) {
  return (
    <div className="ple-mosaic">
      {[0, 1, 2, 3].map((index) => {
        const src = trackImageOf(tracks[index]);
        return (
          <div key={index} className="ple-mosaic-cell">
            {src ? (
              <img src={src} alt="" onError={(e) => { e.target.style.visibility = 'hidden'; }} />
            ) : (
              <Music size={iconSize} />
            )}
          </div>
        );
      })}
    </div>
  );
}
