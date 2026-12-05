import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from "react";
import { searchYoutube } from "../utils/youtube";
import { isMatchTrack } from "../utils/trackUtils";
import { isUsableArtwork } from "../utils/thumbnailCache";
import { STORAGE_KEYS, getStorageItem, setStorageItem } from "../utils/audioStorage";
import { getSettings } from "../utils/settings";
import { useToast } from "../hooks/useToast";
import { useAuth, supabase } from "./AuthContext";
import {
  beginPlaySession,
  endPlaySession,
  getClientId,
  markNextPlayTrigger,
  notePlaySeek,
  setTelemetryAccessToken,
  tickPlaySession,
} from "../utils/listeningTelemetry";

const AudioContext = createContext(null);

export const isValidYoutubeVideoId = (id) => {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id);
};

export const getShuffleKey = (source) => {
  if (!source) return 'default';
  if (typeof source === 'string') return source;
  if (source.type === 'my') return `my_${source.playlistId}`;
  if (source.type === 'shared') return `shared_${source.data?.id}`;
  if (source.type === 'queue') return 'queue';
  return 'default';
};

export function AudioProvider({ children }) {
  const auth = useAuth();
  const user = auth?.user;
  const userRef = useRef(user);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  // 감상 기록을 로그인 사용자 기준으로 남기기 위해 액세스 토큰을 전달
  const accessToken = auth?.session?.access_token;
  useEffect(() => {
    setTelemetryAccessToken(accessToken);
  }, [accessToken]);

  // 트랙의 잘못된 비디오 ID를 실제 올바른 유튜브 ID로 Supabase / LocalStorage에 자가 치유(Self-healing) 업데이트
  const updatePersistedTrackVideoId = useCallback(async (trackId, newVideoId) => {
    if (!trackId || !isValidYoutubeVideoId(newVideoId)) return;

    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(trackId));
    const currentUser = userRef.current;

    if (currentUser && !currentUser.isGuest && supabase && isUuid) {
      try {
        await supabase
          .from('tracks')
          .update({ youtube_video_id: newVideoId })
          .eq('id', trackId);
      } catch (e) {
        console.warn('Failed to self-heal track videoId in Supabase:', e);
      }
    } else {
      try {
        const localTr = localStorage.getItem('sofar_tracks');
        if (localTr) {
          const parsed = JSON.parse(localTr);
          const updated = parsed.map(t => (String(t.id) === String(trackId) ? { ...t, youtube_video_id: newVideoId } : t));
          localStorage.setItem('sofar_tracks', JSON.stringify(updated));
        }
      } catch (e) {
        console.warn('Failed to self-heal track videoId in localStorage:', e);
      }
    }
    window.dispatchEvent(new Event('tracks-updated'));
  }, []);

  // 1. 기본 오디오/플레이어 관련 상태
  const [player, setPlayer] = useState(null);
  const [isPlayerReady, setIsPlayerReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoadingTrack, setIsLoadingTrack] = useState(false);

  // 2. 로컬스토리지 복원 상태
  // 설정 '앱을 다시 열면 이어 듣기'가 꺼져 있으면 마지막 곡·위치·대기열을 복원하지 않음
  const startupSettings = getSettings();
  const shouldResume = startupSettings.resumeOnLaunch;
  const restore = (key, fallback) => (shouldResume ? getStorageItem(key, fallback) : fallback);

  const [currentTime, setCurrentTime] = useState(() => restore(STORAGE_KEYS.CURRENT_TIME, 0));
  const [duration, setDuration] = useState(() => restore(STORAGE_KEYS.DURATION, 0));
  const [volume, setVolume] = useState(() => getStorageItem(STORAGE_KEYS.VOLUME, 80));
  const [isMuted, setIsMuted] = useState(false);

  const [playlist, setPlaylist] = useState(() => restore(STORAGE_KEYS.PLAYLIST, []));
  const [queue, setQueue] = useState(() => restore(STORAGE_KEYS.QUEUE, []));
  const [currentTrack, setCurrentTrack] = useState(() => restore(STORAGE_KEYS.CURRENT_TRACK, null));
  const [repeatMode, setRepeatMode] = useState(() => (
    startupSettings.startupRepeatMode === 'keep'
      ? getStorageItem(STORAGE_KEYS.REPEAT_MODE, 'all')
      : startupSettings.startupRepeatMode
  ));

  const [shuffleMap, setShuffleMap] = useState(() => getStorageItem('sofar_shuffle_map', {}));
  // 수면 예약: sleepTimer = 남은 시간(초), setSleepTimer(분) 으로 시작 / null 로 해제
  const [sleepTimer, setSleepTimerRemaining] = useState(null);
  // 사용자가 고른 예약 시간(분) — 메뉴의 선택 표시용 (남은 시간은 계속 줄어들므로 따로 보관)
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState(null);
  const sleepEndAtRef = useRef(null);
  const [showVideoInVinyl, setShowVideoInVinyl] = useState(false);
  const [videoVinylState, setVideoVinylState] = useState("idle");
  const [isLyricsExpanded, setIsLyricsExpanded] = useState(false);
  const [isLyricsHidden, setIsLyricsHidden] = useState(() => {
    if (startupSettings.startupLyrics === 'show') return false;
    if (startupSettings.startupLyrics === 'hide') return true;
    return getStorageItem(STORAGE_KEYS.IS_LYRICS_HIDDEN, false);
  });

  useEffect(() => {
    setStorageItem(STORAGE_KEYS.IS_LYRICS_HIDDEN, isLyricsHidden);
  }, [isLyricsHidden]);

  const [playbackContext, setPlaybackContext] = useState(() => restore(STORAGE_KEYS.PLAYBACK_CONTEXT, []));
  const [activeSharedPlaylist, setActiveSharedPlaylist] = useState(null);
  const [playingSource, setPlayingSource] = useState(() => restore(STORAGE_KEYS.PLAYING_SOURCE, null));

  useEffect(() => {
    setStorageItem('sofar_shuffle_map', shuffleMap);
  }, [shuffleMap]);

  const isShuffleFor = useCallback((key) => {
    if (!key) return false;
    return !!shuffleMap[key];
  }, [shuffleMap]);

  const toggleShuffleFor = useCallback((key, value) => {
    if (!key) return;
    setShuffleMap((prev) => {
      const nextVal = value !== undefined ? !!value : !prev[key];
      return { ...prev, [key]: nextVal };
    });
  }, []);

  const currentShuffleKey = useMemo(() => {
    return getShuffleKey(playingSource);
  }, [playingSource]);

  const isShuffle = useMemo(() => {
    return !!shuffleMap[currentShuffleKey];
  }, [shuffleMap, currentShuffleKey]);

  const setIsShuffle = useCallback((val) => {
    if (!currentShuffleKey) return;
    if (typeof val === 'function') {
      setShuffleMap((prev) => {
        const currentVal = !!prev[currentShuffleKey];
        return { ...prev, [currentShuffleKey]: val(currentVal) };
      });
    } else {
      toggleShuffleFor(currentShuffleKey, val);
    }
  }, [currentShuffleKey, toggleShuffleFor]);

  // 매칭 피드백(네/아니오) 제출 이력 저장 상태 (한번이라도 선택 시 더이상 노출 안함)
  const [votedMatchVideos, setVotedMatchVideos] = useState(() => {
    try {
      const saved = localStorage.getItem('sofar_voted_match_videos');
      return saved ? JSON.parse(saved) : [];
    } catch (e) {
      return [];
    }
  });

  // 대체 음원 매칭 진행 중 로딩 상태
  const [isMatchFeedbackLoading, setIsMatchFeedbackLoading] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem('sofar_voted_match_videos', JSON.stringify(votedMatchVideos));
    } catch (e) {}
  }, [votedMatchVideos]);

  const hasVotedCurrentTrack = useMemo(() => {
    if (!currentTrack || !currentTrack.youtube_video_id) return true;
    const query = (currentTrack.searchQuery || `${currentTrack.custom_artist || ''} ${currentTrack.custom_title || ''}`).trim().toLowerCase();
    const videoId = currentTrack.youtube_video_id;
    return votedMatchVideos.includes(videoId) || votedMatchVideos.includes(`${query}::${videoId}`);
  }, [currentTrack, votedMatchVideos]);

  useEffect(() => {
    if (playingSource) {
      setStorageItem(STORAGE_KEYS.PLAYING_SOURCE, playingSource);
    }
  }, [playingSource]);

  // 3. 토스트 관리 커스텀 훅
  const { toastMessage, isToastVisible, showToast } = useToast();

  // 4. 비동기 핸들러용 Ref 동기화
  const isInitializingRef = useRef(false);
  const lastSeekTimeRef = useRef(0);
  const lastSavedTimeRef = useRef(0);
  const handlePlayerStateChangeRef = useRef(null);
  const handlePlayerErrorRef = useRef(null);
  const playNextRef = useRef(null);
  const durationRef = useRef(duration);
  const currentTrackRef = useRef(currentTrack);
  const currentTimeRef = useRef(currentTime);
  const excludedVideoIdsRef = useRef({});
  const lastFeedbackTimeRef = useRef(0);
  const matchFeedbackCountRef = useRef({});
  const playlistRef = useRef(playlist);
  const queueRef = useRef(queue);
  const playbackContextRef = useRef(playbackContext);
  const repeatModeRef = useRef(repeatMode);
  const isShuffleRef = useRef(isShuffle);
  const playerRef = useRef(player);
  const playingSourceRef = useRef(playingSource);
  const shuffleMapRef = useRef(shuffleMap);

  useEffect(() => {
    durationRef.current = duration;
    currentTrackRef.current = currentTrack;
    currentTimeRef.current = currentTime;
    playlistRef.current = playlist;
    queueRef.current = queue;
    playbackContextRef.current = playbackContext;
    repeatModeRef.current = repeatMode;
    isShuffleRef.current = isShuffle;
    playerRef.current = player;
    playingSourceRef.current = playingSource;
    shuffleMapRef.current = shuffleMap;
  }, [duration, currentTrack, currentTime, playlist, queue, playbackContext, repeatMode, isShuffle, player, playingSource, shuffleMap]);

  // 5. 로컬 스토리지 자동 영속화
  useEffect(() => {
    if (currentTrack) setStorageItem(STORAGE_KEYS.CURRENT_TRACK, currentTrack);
  }, [currentTrack]);

  useEffect(() => {
    setStorageItem(STORAGE_KEYS.PLAYLIST, playlist);
  }, [playlist]);

  useEffect(() => {
    setStorageItem(STORAGE_KEYS.QUEUE, queue);
  }, [queue]);

  useEffect(() => {
    setStorageItem(STORAGE_KEYS.PLAYBACK_CONTEXT, playbackContext);
  }, [playbackContext]);

  useEffect(() => {
    if (Math.abs(currentTime - lastSavedTimeRef.current) > 1) {
      setStorageItem(STORAGE_KEYS.CURRENT_TIME, currentTime);
      lastSavedTimeRef.current = currentTime;
    }
  }, [currentTime]);

  useEffect(() => {
    setStorageItem(STORAGE_KEYS.DURATION, duration);
  }, [duration]);

  useEffect(() => {
    setStorageItem(STORAGE_KEYS.VOLUME, volume);
  }, [volume]);

  useEffect(() => {
    setStorageItem(STORAGE_KEYS.REPEAT_MODE, repeatMode);
  }, [repeatMode]);

  // 5-1. 앱을 다시 열 때 복원한 곡(현재 곡·대기열·재생 목록)의 영상을 서버의 최신 매칭으로 맞춘다.
  //      관리자가 수동 매칭을 바꿨거나 영상이 외부 재생 차단으로 대체됐으면, 저장돼 있던 예전 영상 대신 새 영상을 쓴다.
  const hasRefreshedRestoredRef = useRef(false);
  useEffect(() => {
    if (hasRefreshedRestoredRef.current) return;
    hasRefreshedRestoredRef.current = true;

    // 재생 중 자동 대체된 곡은 이미 이 기기에서 확인된 영상이므로 건드리지 않는다
    const eligible = (t) => t && !t._hasRetriedAlternative && (t.custom_title || t.id);
    const keyOf = (t) => [t.id ?? '', t.custom_artist || '', t.custom_title || '', t.youtube_video_id || ''].join('|');

    const unique = new Map();
    [currentTrackRef.current, ...queueRef.current, ...playbackContextRef.current, ...playlistRef.current]
      .filter(eligible)
      .forEach((t) => { if (!unique.has(keyOf(t))) unique.set(keyOf(t), t); });
    const list = Array.from(unique.values()).slice(0, 500);
    if (list.length === 0) return;

    const backendUrl = import.meta.env.VITE_API_URL || 'http://localhost:3001';
    fetch(`${backendUrl}/api/chart/resolve-videos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10000),
      body: JSON.stringify({
        tracks: list.map((t) => ({
          id: t.id,
          youtube_video_id: t.youtube_video_id,
          durationSec: t.durationSec,
          searchQuery: t.searchQuery,
          custom_title: t.custom_title,
          custom_artist: t.custom_artist,
        })),
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const data = Array.isArray(json?.data) ? json.data : [];
        const changes = new Map();
        list.forEach((t, i) => {
          const vid = data[i]?.youtube_video_id;
          if (isValidYoutubeVideoId(vid) && vid !== t.youtube_video_id) {
            changes.set(keyOf(t), { youtube_video_id: vid, durationSec: data[i]?.durationSec || 0 });
          }
        });
        if (changes.size === 0) return;

        const update = (t) => {
          if (!eligible(t)) return t;
          const c = changes.get(keyOf(t));
          return c ? { ...t, youtube_video_id: c.youtube_video_id, durationSec: c.durationSec || t.durationSec } : t;
        };
        setQueue((prev) => prev.map(update));
        setPlaybackContext((prev) => prev.map(update));
        setPlaylist((prev) => prev.map(update));

        // 현재 곡: 이미 재생을 시작했으면 그대로 두고, 아니면 새 영상을 처음부터 올려 둔다
        const cur = currentTrackRef.current;
        const p = playerRef.current;
        const state = p && typeof p.getPlayerState === 'function' ? p.getPlayerState() : null;
        const isActive = state === 1 || state === 3; // 재생 중 · 버퍼링
        if (cur && eligible(cur) && changes.has(keyOf(cur)) && !isActive) {
          const updated = update(cur);
          // 플레이어가 아직 준비 전이면 onReady가 저장소의 곡·위치를 읽어 올린다
          setStorageItem(STORAGE_KEYS.CURRENT_TRACK, updated);
          setStorageItem(STORAGE_KEYS.CURRENT_TIME, 0);
          setCurrentTrack(updated);
          setCurrentTime(0);
          if (updated.durationSec) setDuration(updated.durationSec);
          if (p && typeof p.cueVideoById === 'function') {
            p.cueVideoById({ videoId: updated.youtube_video_id, startSeconds: 0 });
          }
        }
      })
      .catch((e) => console.warn('Failed to refresh restored track videos:', e));
  }, []);

  // 6. 재생 컨트롤 로직 (playTrack, playNext, playPrevious 등)
  const playTrack = useCallback(async (track, contextList = null) => {
    if (!track) return;
    if (contextList && Array.isArray(contextList) && contextList.length > 0) {
      setPlaybackContext(contextList);
    }
    setCurrentTrack(track);
    beginPlaySession(track);
    setCurrentTime(0);
    setDuration(0);
    setIsLoadingTrack(true);
    setIsPlaying(true);

    let activeTrack = track;
    const hasValidVideoId = isValidYoutubeVideoId(activeTrack.youtube_video_id);

    // 11자리 유효한 유튜브 비디오 ID가 없거나 잘못된 임시 식별자(itunes-..., trk_... 등)인 경우 자가 복구(Self-healing) 검색 실행
    if (!hasValidVideoId) {
      try {
        const query = activeTrack.searchQuery || `${activeTrack.custom_artist || ''} ${activeTrack.custom_title || ''}`.trim();
        const results = await searchYoutube(query, activeTrack.durationSec || 0, [], { playable: true });
        const firstResult = results && results.length > 0 ? results[0] : null;
        const matchedId = firstResult?.youtube_video_id || firstResult?.id;

        if (firstResult && isValidYoutubeVideoId(matchedId)) {
          activeTrack = {
            ...firstResult,
            ...activeTrack,
            id: activeTrack.id || firstResult.id,
            youtube_video_id: matchedId,
            custom_title: activeTrack.custom_title || firstResult.custom_title,
            custom_artist: activeTrack.custom_artist || firstResult.custom_artist,
            thumbnail: activeTrack.thumbnail || firstResult.thumbnail,
            durationSec: activeTrack.durationSec || firstResult.durationSec
          };
          setCurrentTrack(activeTrack);
          setQueue(prev => prev.map(t => isMatchTrack(t, track) ? activeTrack : t));
          setPlaybackContext(prev => prev.map(t => isMatchTrack(t, track) ? activeTrack : t));
          setPlaylist(prev => prev.map(t => isMatchTrack(t, track) ? activeTrack : t));

          // Supabase DB 또는 LocalStorage에 올바른 유튜브 ID로 자동 영속화
          if (activeTrack.id) {
            updatePersistedTrackVideoId(activeTrack.id, matchedId);
          }
        } else {
          showToast(`'${activeTrack.custom_title || '곡'}' 재생 정보를 찾을 수 없습니다.`);
          setIsLoadingTrack(false);
          setIsPlaying(false);
          setTimeout(() => {
            markNextPlayTrigger('auto');
            if (playNextRef.current) playNextRef.current();
          }, 1000);
          return;
        }
      } catch (err) {
        console.warn('Auto search youtube error in playTrack:', err);
        setIsLoadingTrack(false);
        setIsPlaying(false);
        setTimeout(() => {
          markNextPlayTrigger('auto');
          if (playNextRef.current) playNextRef.current();
        }, 1000);
        return;
      }
    }

    const p = playerRef.current || player;
    if (p && typeof p.loadVideoById === "function") {
      p.loadVideoById({
        videoId: activeTrack.youtube_video_id,
        startSeconds: 0,
      });
      p.playVideo();
    }
    hasLoggedPlayRef.current = false;
  }, [player, showToast, updatePersistedTrackVideoId]);

  const playNext = useCallback(() => {
    const currentQueue = queueRef.current;
    const currentPlaybackCtx = playbackContextRef.current;
    const currentPlaylist = playlistRef.current;
    const activeTrack = currentTrackRef.current;
    const activeRepeat = repeatModeRef.current;
    const currentShuffleKey = getShuffleKey(playingSourceRef.current);
    const activeShuffle = !!shuffleMapRef.current[currentShuffleKey];

    let targetList = [];
    if (currentQueue.length > 0 && activeTrack && currentQueue.some((t) => isMatchTrack(t, activeTrack))) {
      targetList = currentQueue;
    } else if (currentPlaybackCtx.length > 0 && activeTrack && currentPlaybackCtx.some((t) => isMatchTrack(t, activeTrack))) {
      targetList = currentPlaybackCtx;
    } else if (currentPlaylist.length > 0 && activeTrack && currentPlaylist.some((t) => isMatchTrack(t, activeTrack))) {
      targetList = currentPlaylist;
    } else if (currentPlaybackCtx.length > 0) {
      targetList = currentPlaybackCtx;
    } else if (currentPlaylist.length > 0) {
      targetList = currentPlaylist;
    }

    if (targetList.length > 0) {
      if (activeShuffle && targetList.length > 1) {
        const remainingTracks = targetList.filter((t) => !activeTrack || !isMatchTrack(t, activeTrack));
        const randomIndex = Math.floor(Math.random() * remainingTracks.length);
        playTrack(remainingTracks[randomIndex]);
        return;
      }

      const currentIdx = activeTrack ? targetList.findIndex((t) => isMatchTrack(t, activeTrack)) : -1;
      if (currentIdx !== -1 && currentIdx < targetList.length - 1) {
        playTrack(targetList[currentIdx + 1]);
        return;
      }
      if (activeRepeat === "all") {
        playTrack(targetList[0]);
        return;
      }
    }

    setIsPlaying(false);
  }, [playTrack]);

  useEffect(() => {
    playNextRef.current = playNext;
  }, [playNext]);

  const playPrevious = useCallback(() => {
    const currentQueue = queueRef.current;
    const currentPlaybackCtx = playbackContextRef.current;
    const currentPlaylist = playlistRef.current;
    const activeTrack = currentTrackRef.current;
    const activeRepeat = repeatModeRef.current;
    const currentShuffleKey = getShuffleKey(playingSourceRef.current);
    const activeShuffle = !!shuffleMapRef.current[currentShuffleKey];

    let targetList = [];
    if (currentQueue.length > 0 && activeTrack && currentQueue.some((t) => isMatchTrack(t, activeTrack))) {
      targetList = currentQueue;
    } else if (currentPlaybackCtx.length > 0 && activeTrack && currentPlaybackCtx.some((t) => isMatchTrack(t, activeTrack))) {
      targetList = currentPlaybackCtx;
    } else if (currentPlaylist.length > 0 && activeTrack && currentPlaylist.some((t) => isMatchTrack(t, activeTrack))) {
      targetList = currentPlaylist;
    } else if (currentPlaybackCtx.length > 0) {
      targetList = currentPlaybackCtx;
    } else if (currentPlaylist.length > 0) {
      targetList = currentPlaylist;
    }

    if (targetList.length > 0) {
      if (activeShuffle && targetList.length > 1) {
        const remainingTracks = targetList.filter((t) => !activeTrack || !isMatchTrack(t, activeTrack));
        const randomIndex = Math.floor(Math.random() * remainingTracks.length);
        playTrack(remainingTracks[randomIndex]);
        return;
      }

      const currentIdx = activeTrack ? targetList.findIndex((t) => isMatchTrack(t, activeTrack)) : -1;
      if (currentIdx > 0) {
        playTrack(targetList[currentIdx - 1]);
        return;
      }
      if (activeRepeat === "all") {
        playTrack(targetList[targetList.length - 1]);
        return;
      }
      if (targetList.length > 0) {
        playTrack(targetList[0]);
        return;
      }
    }
  }, [playTrack]);

  const handleTrackEnded = useCallback(() => {
    endPlaySession('ended');
    if (repeatModeRef.current === "one") {
      beginPlaySession(currentTrackRef.current, 'auto');
      const p = playerRef.current;
      if (p && typeof p.seekTo === "function" && typeof p.playVideo === "function") {
        p.seekTo(0, true);
        p.playVideo();
        setIsPlaying(true);
      }
    } else {
      markNextPlayTrigger('auto');
      playNext();
    }
  }, [playNext]);

  const handlePlayerStateChange = useCallback((event) => {
    if (!window.YT) return;
    if (event.data === window.YT.PlayerState.PLAYING) {
      setIsPlaying(true);
      setIsLoadingTrack(false);
      if (event.target && typeof event.target.getDuration === "function") {
        const d = event.target.getDuration();
        if (d && !isNaN(d) && d > 0) {
          setDuration(d);
        }
      }
    } else if (event.data === window.YT.PlayerState.PAUSED) {
      setIsPlaying(false);
    } else if (event.data === window.YT.PlayerState.ENDED) {
      setIsPlaying(false);
      handleTrackEnded();
    }
  }, [handleTrackEnded]);

  const handlePlayerError = useCallback(async (event) => {
    console.error("YouTube Player Error:", event.data);
    const failedTrack = currentTrackRef.current;
    const errorCode = event.data;
    const isEmbedBlocked = errorCode === 101 || errorCode === 150;

    // 만약 영상 재생 차단(101, 150) 또는 영상 없음(100)이고 아직 대체 영상을 찾지 않은 경우, 대체 영상 1회 시도
    if (failedTrack && failedTrack.youtube_video_id && !failedTrack._hasRetriedAlternative) {
      const query = (failedTrack.searchQuery || `${failedTrack.custom_artist || ''} ${failedTrack.custom_title || ''}`).trim();
      try {
        // 1. 서버에 신고: 서버가 YouTube에서 직접 확인해 막힌 영상이면 차단 목록에 올리고,
        //    대체 영상을 찾아 저장한다 → 다음부터 이 곡은 처음부터 대체 영상으로 재생된다
        let alternative = null;
        try {
          const backendUrl = import.meta.env.VITE_API_URL || 'http://localhost:3001';
          const res = await fetch(`${backendUrl}/api/chart/report-unplayable`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(10000),
            body: JSON.stringify({
              searchQuery: query,
              youtube_video_id: failedTrack.youtube_video_id,
              custom_title: failedTrack.custom_title,
              custom_artist: failedTrack.custom_artist,
              durationSec: failedTrack.durationSec || 0,
              errorCode,
            }),
          });
          if (res.ok) {
            const json = await res.json();
            if (isValidYoutubeVideoId(json?.alternative?.youtube_video_id)) alternative = json.alternative;
          }
        } catch (e) {
          console.warn('Failed to report unplayable video:', e);
        }

        // 2. 서버가 대체 영상을 주지 못하면 직접 제외 검색
        if (!alternative) {
          const altResults = await searchYoutube(query, failedTrack.durationSec || 0, [failedTrack.youtube_video_id]);
          const altFirst = altResults && altResults.length > 0 ? altResults[0] : null;
          const altFirstId = altFirst?.youtube_video_id || altFirst?.id;
          if (isValidYoutubeVideoId(altFirstId)) {
            alternative = { youtube_video_id: altFirstId, durationSec: altFirst.durationSec || 0 };
          }
        }
        const altId = alternative?.youtube_video_id;

        if (alternative && isValidYoutubeVideoId(altId)) {
          console.log(`[Self-Healing] Alternative video found for '${failedTrack.custom_title}':`, altId);
          showToast(isEmbedBlocked ? "외부 재생이 제한된 영상입니다. 대체 음원으로 자동 연결합니다." : "대체 음원으로 자동 연결합니다.");
          // 곡 정보(제목·가수·앨범 아트)는 그대로 두고 영상만 바꾼다
          const repairedTrack = {
            ...failedTrack,
            youtube_video_id: altId,
            durationSec: failedTrack.durationSec || alternative.durationSec || undefined,
            _hasRetriedAlternative: true,
          };
          setCurrentTrack(repairedTrack);
          setQueue(prev => prev.map(t => isMatchTrack(t, failedTrack) ? repairedTrack : t));
          setPlaybackContext(prev => prev.map(t => isMatchTrack(t, failedTrack) ? repairedTrack : t));
          if (repairedTrack.id) {
            updatePersistedTrackVideoId(repairedTrack.id, altId);
          }
          const p = playerRef.current;
          if (p && typeof p.loadVideoById === "function") {
            p.loadVideoById({ videoId: altId, startSeconds: 0 });
            p.playVideo();
            return;
          }
        }
      } catch (retryErr) {
        console.warn('Failed to find alternative video on player error:', retryErr);
      }
    }

    showToast(isEmbedBlocked ? "소유자가 외부 사이트 재생을 제한한 영상입니다. 다음 곡으로 이동합니다." : "재생할 수 없는 영상입니다. 다음 곡으로 이동합니다.");
    setTimeout(() => {
      endPlaySession('error');
      markNextPlayTrigger('auto');
      playNext();
    }, 2000);
  }, [playNext, showToast, updatePersistedTrackVideoId]);

  useEffect(() => {
    handlePlayerStateChangeRef.current = handlePlayerStateChange;
    handlePlayerErrorRef.current = handlePlayerError;
  }, [handlePlayerStateChange, handlePlayerError]);

  useEffect(() => {
    if (window.YT && window.YT.Player) {
      setIsPlayerReady(true);
      return;
    }
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    const firstScriptTag = document.getElementsByTagName("script")[0];
    if (firstScriptTag && firstScriptTag.parentNode) {
      firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
    }
    window.onYouTubeIframeAPIReady = () => {
      setIsPlayerReady(true);
    };
  }, []);

  const initPlayer = useCallback((elementId) => {
    if (!window.YT || !window.YT.Player || player || isInitializingRef.current) return;
    isInitializingRef.current = true;

    new window.YT.Player(elementId, {
      height: "100%",
      width: "100%",
      videoId: "",
      playerVars: {
        playsinline: 1,
        controls: 0,
        disablekb: 1,
        rel: 0,
        modestbranding: 1,
        origin: window.location.origin,
      },
      events: {
        onReady: (event) => {
          setPlayer(event.target);
          event.target.setVolume(volume);
          isInitializingRef.current = false;

          try {
            if (!getSettings().resumeOnLaunch) return;
            const savedTrack = getStorageItem(STORAGE_KEYS.CURRENT_TRACK, null);
            const savedTime = getStorageItem(STORAGE_KEYS.CURRENT_TIME, 0);
            if (savedTrack && savedTrack.youtube_video_id && event.target.cueVideoById) {
              event.target.cueVideoById({
                videoId: savedTrack.youtube_video_id,
                startSeconds: savedTime
              });
            }
          } catch (e) {
            console.warn('Failed to cue initial video onReady:', e);
          }
        },
        onStateChange: (event) => {
          if (handlePlayerStateChangeRef.current) {
            handlePlayerStateChangeRef.current(event);
          }
        },
        onError: (event) => {
          if (handlePlayerErrorRef.current) {
            handlePlayerErrorRef.current(event);
          }
        },
      },
    });
  }, [player, volume]);

  const hasLoggedPlayRef = useRef(false);

  useEffect(() => {
    let interval;
    if (player && typeof player.getCurrentTime === "function") {
      interval = setInterval(() => {
        if (Date.now() - lastSeekTimeRef.current < 500) return;
        try {
          const playerState = typeof player.getPlayerState === "function" ? player.getPlayerState() : -1;
          tickPlaySession({
            playing: playerState === 1,
            track: currentTrackRef.current,
            duration: typeof player.getDuration === "function" ? player.getDuration() : 0,
            playingSource: playingSourceRef.current,
            myPlaylistTracks: playlistRef.current,
          });
          if (playerState === 1) {
            setIsPlaying(true);
            setIsLoadingTrack(false);
            const t = player.getCurrentTime();
            if (typeof t === "number" && !isNaN(t) && t >= 0) {
              setCurrentTime(t);
            }
            const trackDuration = player.getDuration();
            if (trackDuration && typeof trackDuration === "number" && !isNaN(trackDuration) && trackDuration > 0) {
              setDuration(trackDuration);
            }

            // 30초 이상 연속 감상 시 1회 백엔드로 유효 스트리밍 로그(Valid Stream) 전송 (Melon/Spotify 어뷰징 방지 표준)
            const activeTr = currentTrackRef.current;
            if (!hasLoggedPlayRef.current && activeTr && typeof t === "number" && t >= 30) {
              hasLoggedPlayRef.current = true;
              try {
                const backendUrl = import.meta.env.VITE_API_URL || 'http://localhost:3001';
                fetch(`${backendUrl}/api/chart/play-log`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    custom_title: activeTr.custom_title,
                    custom_artist: activeTr.custom_artist,
                    searchQuery: activeTr.searchQuery,
                    youtube_video_id: activeTr.youtube_video_id,
                    playedSec: Math.floor(t),
                    clientId: getClientId(),
                  }),
                }).catch(() => {});
              } catch (e) {}
            }
          } else if (playerState === 2) {
            const t = player.getCurrentTime();
            if (typeof t === "number" && !isNaN(t) && t >= 0) {
              setCurrentTime(t);
            }
          }
        } catch (e) {
          // Catch
        }
      }, 200);
    }
    return () => clearInterval(interval);
  }, [player]);

  const togglePlay = useCallback(() => {
    if (!player) return;
    if (isPlaying) {
      player.pauseVideo();
      setIsPlaying(false);
    } else {
      if (!currentTrack) {
        if (queue.length > 0) {
          playTrack(queue[0]);
        } else if (playlist.length > 0) {
          playTrack(playlist[0]);
        }
      } else {
        player.playVideo();
        setIsPlaying(true);
      }
    }
  }, [player, isPlaying, currentTrack, queue, playlist, playTrack]);

  const seekTo = useCallback((seconds) => {
    if (player && typeof player.seekTo === "function") {
      lastSeekTimeRef.current = Date.now();
      notePlaySeek();
      player.seekTo(seconds, true);
      setCurrentTime(seconds);
    }
  }, [player]);

  const changeVolume = useCallback((val) => {
    setVolume(val);
    if (val > 0) setIsMuted(false);
    if (player && typeof player.setVolume === "function") {
      player.setVolume(val);
    }
  }, [player]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (player && typeof player.setVolume === "function") {
        player.setVolume(next ? 0 : volume);
      }
      return next;
    });
  }, [player, volume]);

  // 수면 예약 타이머 (F-PLAY-05): 남은 30초 동안 볼륨을 서서히 줄인 뒤 일시정지
  const volumeRef = useRef(volume);
  const isMutedRef = useRef(isMuted);
  useEffect(() => { volumeRef.current = volume; }, [volume]);
  useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);

  const restorePlayerVolume = useCallback(() => {
    const p = playerRef.current;
    if (p && typeof p.setVolume === "function") {
      p.setVolume(isMutedRef.current ? 0 : volumeRef.current);
    }
  }, []);

  const setSleepTimer = useCallback((mins) => {
    if (!mins || mins <= 0) {
      if (sleepEndAtRef.current) restorePlayerVolume();
      sleepEndAtRef.current = null;
      setSleepTimerRemaining(null);
      setSleepTimerMinutes(null);
      return;
    }
    sleepEndAtRef.current = Date.now() + mins * 60 * 1000;
    setSleepTimerRemaining(Math.round(mins * 60));
    setSleepTimerMinutes(mins);
  }, [restorePlayerVolume]);

  const isSleepTimerActive = sleepTimer !== null;
  useEffect(() => {
    if (!isSleepTimerActive) return undefined;
    const FADE_SECONDS = 30;
    const id = setInterval(() => {
      const endAt = sleepEndAtRef.current;
      if (!endAt) return;
      const remain = Math.max(0, Math.round((endAt - Date.now()) / 1000));
      const p = playerRef.current;

      if (remain <= 0) {
        if (p && typeof p.pauseVideo === "function") p.pauseVideo();
        setIsPlaying(false);
        sleepEndAtRef.current = null;
        setSleepTimerRemaining(null);
        setSleepTimerMinutes(null);
        // 다음 재생은 원래 볼륨으로
        setTimeout(restorePlayerVolume, 300);
        showToast('수면 예약 시간이 되어 재생을 멈췄습니다');
        return;
      }

      setSleepTimerRemaining(remain);
      if (getSettings().sleepFadeOut && remain <= FADE_SECONDS && !isMutedRef.current
        && p && typeof p.setVolume === "function") {
        p.setVolume(Math.round(volumeRef.current * (remain / FADE_SECONDS)));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [isSleepTimerActive, restorePlayerVolume, showToast]);

  const triggerReturnToVinyl = useCallback(() => {
    if (videoVinylState !== 'video') return;
    setVideoVinylState('hiding-video');
    setTimeout(() => {
      setShowVideoInVinyl(false);
      setVideoVinylState('idle');
    }, 300);
  }, [videoVinylState]);

  const [openModalCount, setOpenModalCount] = useState(0);

  const registerModalOpen = useCallback(() => {
    setOpenModalCount((prev) => prev + 1);
  }, []);

  const registerModalClose = useCallback(() => {
    setOpenModalCount((prev) => Math.max(0, prev - 1));
  }, []);

  // 전역 모달창 열림/닫힘 이벤트 감지 리스너
  useEffect(() => {
    const handleModalOpen = () => {
      setOpenModalCount((prev) => prev + 1);
    };
    const handleModalClose = () => {
      setOpenModalCount((prev) => Math.max(0, prev - 1));
    };

    window.addEventListener('sofar:modal-open', handleModalOpen);
    window.addEventListener('sofar:modal-close', handleModalClose);

    return () => {
      window.removeEventListener('sofar:modal-open', handleModalOpen);
      window.removeEventListener('sofar:modal-close', handleModalClose);
    };
  }, []);

  // 모달창이 켜지면 비디오 플레이어가 사이드 패널 배치로 자동 복귀
  useEffect(() => {
    if (openModalCount > 0 && (showVideoInVinyl || videoVinylState !== 'idle')) {
      if (videoVinylState === 'video') {
        triggerReturnToVinyl();
      } else {
        setShowVideoInVinyl(false);
        setVideoVinylState('idle');
      }
    }
  }, [openModalCount, showVideoInVinyl, videoVinylState, triggerReturnToVinyl]);

  const updateTrackMetadata = useCallback((trackId, updates) => {
    setCurrentTrack((prev) => (prev && prev.id === trackId ? { ...prev, ...updates } : prev));
    setPlaylist((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...updates } : t)));
    setQueue((prev) => prev.map((t) => (t.id === trackId ? { ...t, ...updates } : t)));
  }, []);

  const toggleShuffle = useCallback(() => {
    setIsShuffle((prev) => !prev);
  }, []);

  const openQueueInSidebar = useCallback(() => {
    window.dispatchEvent(new CustomEvent('trigger-open-queue'));
  }, []);

  const normalizeQueueTrack = (track, idx = 0) => {
    if (!track) return null;
    const customTitle = track.custom_title || track.title || track.name || '제목 없음';
    const customArtist = track.custom_artist || track.artist || '아티스트 미상';
    const rawArtwork = track.artwork || track.coverUrl || track.cover || track.album_cover || track.thumbnail || null;
    const artwork = isUsableArtwork(rawArtwork) ? rawArtwork : null;
    const youtubeId = track.youtube_video_id || track.videoId || null;

    return {
      ...track,
      id: track.id && String(track.id).startsWith('tr-queue-') 
        ? track.id 
        : `tr-queue-${track.id || 'track'}-${Date.now()}-${idx}-${Math.random().toString(36).substr(2, 6)}`,
      custom_title: customTitle,
      custom_artist: customArtist,
      artwork: artwork,
      thumbnail: artwork || (isUsableArtwork(track.thumbnail) ? track.thumbnail : null),
      youtube_video_id: youtubeId,
      durationSec: track.durationSec || track.duration || 0,
      searchQuery: track.searchQuery || `${customArtist} ${customTitle}`.trim(),
      lyric_offset: track.lyric_offset ?? 0,
      custom_lyrics: track.custom_lyrics ?? ''
    };
  };

  const addToQueue = useCallback((trackOrTracks, position = 'end', options = {}) => {
    if (!trackOrTracks) return;
    const isArray = Array.isArray(trackOrTracks);
    const rawList = isArray ? trackOrTracks.filter(Boolean) : [trackOrTracks];
    if (rawList.length === 0) return;

    const tracksToAdd = rawList.map((t, idx) => normalizeQueueTrack(t, idx)).filter(Boolean);
    if (tracksToAdd.length === 0) return;

    setQueue((prevQueue) => {
      let updatedQueue = [...prevQueue];

      // 기존 큐에서 추가하려는 트랙들과 매칭되는 항목들 제거 (중복 방지)
      tracksToAdd.forEach((newTrack) => {
        const existingIndex = updatedQueue.findIndex(t => isMatchTrack(t, newTrack));
        if (existingIndex !== -1) {
          updatedQueue.splice(existingIndex, 1);
        }
      });

      if (position === 'next') {
        if (currentTrackRef.current) {
          const currentIndex = updatedQueue.findIndex(t => isMatchTrack(t, currentTrackRef.current));
          if (currentIndex !== -1) {
            updatedQueue.splice(currentIndex + 1, 0, ...tracksToAdd);
          } else {
            updatedQueue.unshift(...tracksToAdd);
          }
        } else {
          updatedQueue.unshift(...tracksToAdd);
        }
      } else {
        updatedQueue.push(...tracksToAdd);
      }

      return updatedQueue;
    });

    if (!options?.noOpenQueue) {
      window.dispatchEvent(new CustomEvent('trigger-open-queue'));
    }

    if (!options?.silent) {
      if (isArray) {
        if (tracksToAdd.length === 1) {
          const single = tracksToAdd[0];
          const posText = position === 'next' ? '다음에 재생하도록 대기열에' : '대기열 맨 뒤에';
          showToast(`'${single.custom_title}'을(를) ${posText} 추가했습니다.`);
        } else {
          const posText = position === 'next' ? '다음에 재생하도록 대기열에' : '대기열에';
          showToast(`음악 ${tracksToAdd.length}곡을 ${posText} 추가했습니다.`);
        }
      } else {
        const posText = position === 'next' ? '다음에 재생하도록 대기열에' : '대기열 맨 뒤에';
        showToast(`'${tracksToAdd[0].custom_title}'을(를) ${posText} 추가했습니다.`);
      }
    }
  }, [showToast]);

  // 트랙 매칭 피드백 기록 및 즉각 대체 음원 자동 전환 (어뷰징 방지 대책 및 지속적 평가 팝업 노출 포함)
  const reportMatchFeedback = useCallback(async (isCorrect) => {
    const activeTrack = currentTrackRef.current;
    if (!activeTrack || !activeTrack.youtube_video_id) return;

    // 1. 어뷰징 방지: 이미 대체 음원 탐색 중이면 추가 클릭 무시
    if (isMatchFeedbackLoading) return;

    // 2. 어뷰징 방지: 클릭 간격 쿨다운 (최소 1.5초)
    const now = Date.now();
    if (now - lastFeedbackTimeRef.current < 1500) {
      showToast('잠시 후 다시 시도해주세요.');
      return;
    }
    lastFeedbackTimeRef.current = now;

    const query = activeTrack.searchQuery || `${activeTrack.custom_artist || ''} ${activeTrack.custom_title || ''}`;
    const videoId = activeTrack.youtube_video_id;
    const trackKey = activeTrack.id || query.trim().toLowerCase();

    // 로그인 회원인 경우에만 백엔드 서버(DB 캐시 갱신 및 패널티/어드민 신고)로 피드백 전송
    const currentUser = userRef.current;
    const isGuest = !currentUser || Boolean(currentUser.isGuest);

    if (!isGuest && currentUser?.id) {
      const backendUrl = import.meta.env.VITE_API_URL || 'http://localhost:3001';
      try {
        fetch(`${backendUrl}/api/chart/match-feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            searchQuery: query,
            youtube_video_id: videoId,
            isCorrect,
            custom_title: activeTrack.custom_title,
            custom_artist: activeTrack.custom_artist,
            artwork: activeTrack.artwork || activeTrack.cover || activeTrack.thumbnail || '',
            userId: currentUser.id,
            isGuest: false,
          }),
        }).catch(() => {});
      } catch (e) {}
    }

    // '예' 선택 시: 해당 비디오 ID 확인 처리 -> votedMatchVideos 기록 -> 팝업 완료 닫힘
    if (isCorrect) {
      setVotedMatchVideos(prev => Array.from(new Set([...prev, videoId, `${query.trim().toLowerCase()}::${videoId}`])));
      showToast(isGuest ? '원곡 매칭이 확인되었습니다.' : '원곡 매칭 의견이 서버에 반영되었습니다. 감사합니다!');
      return;
    }

    // '아니요' 선택 시:
    // 3. 어뷰징 방지: 연속 '아니요' 횟수 제한 (한 트랙당 최대 5회)
    const currentNoCount = (matchFeedbackCountRef.current[trackKey] || 0) + 1;
    matchFeedbackCountRef.current[trackKey] = currentNoCount;

    if (currentNoCount > 5) {
      setVotedMatchVideos(prev => Array.from(new Set([...prev, videoId, `${query.trim().toLowerCase()}::${videoId}`])));
      showToast('최대 대체 탐색 횟수(5회)에 도달하였습니다.');
      return;
    }

    // 이전에 이 트랙에 대해 제외한 비디오 ID 목록 누적
    if (!excludedVideoIdsRef.current[trackKey]) {
      excludedVideoIdsRef.current[trackKey] = new Set();
    }
    excludedVideoIdsRef.current[trackKey].add(videoId);

    const excludeList = Array.from(excludedVideoIdsRef.current[trackKey]);

    // 현재 제외된 비디오 ID만 제출 목록에 저장 (새 비디오 ID는 저장하지 않아 팝업이 지속 노출됨)
    setVotedMatchVideos(prev => Array.from(new Set([...prev, videoId])));

    setIsMatchFeedbackLoading(true);
    showToast('다른 원곡 음원 영상으로 즉시 탐색 중...');

    try {
      const results = await searchYoutube(query, activeTrack.durationSec || 0, excludeList);

      // 탐색 도중 사용자가 완전히 다른 트랙으로 변경한 경우 처리 중단
      if (currentTrackRef.current?.id !== activeTrack.id && currentTrackRef.current?.youtube_video_id !== activeTrack.youtube_video_id) {
        setIsMatchFeedbackLoading(false);
        return;
      }

      if (results && results.length > 0) {
        const nextCandidate = results[0];
        const updatedTrack = {
          ...activeTrack,
          youtube_video_id: nextCandidate.youtube_video_id,
          durationSec: nextCandidate.durationSec || activeTrack.durationSec,
        };

        // 1) Context 상태 및 큐/플레이리스트 동기화
        setCurrentTrack(updatedTrack);
        setQueue(prev => prev.map(t => isMatchTrack(t, activeTrack) ? updatedTrack : t));
        setPlaylist(prev => prev.map(t => isMatchTrack(t, activeTrack) ? updatedTrack : t));

        // 2) 플레이어 세션 즉각 교체 재생 (현재 시간대 유지)
        const p = playerRef.current || player;
        if (p && typeof p.loadVideoById === "function") {
          const currentSec = currentTimeRef.current || 0;
          p.loadVideoById({
            videoId: nextCandidate.youtube_video_id,
            startSeconds: currentSec > 5 ? currentSec : 0,
          });
          if (typeof p.playVideo === "function") {
            p.playVideo();
          }
          setIsPlaying(true);
        }

        showToast(`다음 우선순위 영상으로 즉시 교체되었습니다. (${currentNoCount}/5)`);
      } else {
        setVotedMatchVideos(prev => Array.from(new Set([...prev, videoId, `${query.trim().toLowerCase()}::${videoId}`])));
        showToast('대체할 다른 유튜브 음원 영상을 찾을 수 없습니다.');
      }
    } catch (err) {
      console.warn('Failed to switch to alternative video candidate:', err);
      showToast('대체 음원 탐색 중 오류가 발생했습니다.');
    } finally {
      setIsMatchFeedbackLoading(false);
    }
  }, [player, showToast, isMatchFeedbackLoading]);

  // 플레이어의 다음/이전 버튼으로 넘긴 재생은 따로 표시한다 (자동 넘김과 구분)
  const playNextByButton = useCallback(() => {
    markNextPlayTrigger('skip_button');
    playNext();
  }, [playNext]);
  const playPreviousByButton = useCallback(() => {
    markNextPlayTrigger('skip_button');
    playPrevious();
  }, [playPrevious]);

  const value = {
    player,
    isPlayerReady,
    isPlaying,
    setIsPlaying,
    isLoadingTrack,
    currentTime,
    setCurrentTime,
    duration,
    setDuration,
    volume,
    setVolume,
    isMuted,
    setIsMuted,
    playlist,
    setPlaylist,
    queue,
    setQueue,
    addToQueue,
    openQueueInSidebar,
    currentTrack,
    setCurrentTrack,
    repeatMode,
    setRepeatMode,
    isShuffle,
    setIsShuffle,
    toggleShuffle,
    shuffleMap,
    isShuffleFor,
    toggleShuffleFor,
    sleepTimer,
    sleepTimerMinutes,
    setSleepTimer,
    toastMessage,
    isToastVisible,
    showToast,
    reportMatchFeedback,
    hasVotedCurrentTrack,
    isMatchFeedbackLoading,
    initPlayer,
    playTrack,
    togglePlay,
    playNext: playNextByButton,
    playPrevious: playPreviousByButton,
    seekTo,
    changeVolume,
    toggleMute,
    showVideoInVinyl,
    setShowVideoInVinyl,
    videoVinylState,
    setVideoVinylState,
    triggerReturnToVinyl,
    isLyricsExpanded,
    setIsLyricsExpanded,
    isLyricsHidden,
    setIsLyricsHidden,
    toggleLyricsHidden: () => setIsLyricsHidden(prev => !prev),
    updateTrackMetadata,
    activeSharedPlaylist,
    setActiveSharedPlaylist,
    playingSource,
    setPlayingSource,
    registerModalOpen,
    registerModalClose,
    isModalOpen: openModalCount > 0,
    isTrackCurrent: (track) => isMatchTrack(track, currentTrack),
  };

  return <AudioContext.Provider value={value}>{children}</AudioContext.Provider>;
}

export function useAudio() {
  const context = useContext(AudioContext);
  if (!context) {
    throw new Error("useAudio must be used within an AudioProvider");
  }
  return context;
}
