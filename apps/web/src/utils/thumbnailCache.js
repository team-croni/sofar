// v5: 다른 가수의 연주·커버 음원 표지가 잘못 저장된 캐시를 버린다
// (v4는 DB 가사 캐시에 남아 있던 잘못된 표지를 그대로 옮겨 담았을 수 있다)
const CACHE_KEY = 'sofar_itunes_thumbnail_cache_v5';
const MAX_CONCURRENT_LOOKUPS = 2;
const NEGATIVE_CACHE_TTL_MS = 10 * 60 * 1000;
// iTunes 차단·네트워크 오류처럼 곡이 없어서가 아닌 실패는 짧게만 다시 찾지 않는다
const TRANSIENT_RETRY_MS = 60 * 1000;
// iTunes Search API는 짧은 시간에 십여 번 넘게 부르면 403/429로 막는다. 막히면 이 시간 동안 부르지 않는다
const ITUNES_BLOCK_MS = 60 * 1000;

export function isYoutubeThumbnail(url) {
  if (typeof url !== 'string') return false;
  return url.includes('img.youtube.com') || url.includes('i.ytimg.com') || url.includes('ytimg.com');
}

// 유튜브는 존재하지 않거나 삭제된 영상의 썸네일 요청에 404와 함께 120x90 회색 placeholder 이미지를 보낸다.
// 이미지 자체는 정상 디코딩되므로 onError가 발생하지 않아, 로드 후 크기로 판별해야 한다.
// (실제 hqdefault 썸네일은 480x360)
export function isYoutubePlaceholderImage(img) {
  if (!img || !isYoutubeThumbnail(img.currentSrc || img.src)) return false;
  return img.naturalWidth === 120 && img.naturalHeight === 90;
}

// Last.fm이 앨범 정보를 찾지 못했을 때 반환하는 공용 투명 placeholder나
// 유튜브 동영상 캡처 썸네일은 정식 앨범 자켓이 아니므로 배제한다.
export function isUsableArtwork(url) {
  return typeof url === 'string'
    && url.trim().length > 0
    && !url.includes('2a96cbd8b46e442fc41c2b86b821562f')
    && !isYoutubeThumbnail(url);
}

// Load initial cache from localStorage
let cacheMap = {};
const pendingLookups = new Map();
const negativeCache = new Map();
const lookupQueue = [];
let activeLookups = 0;

function getKey(artist, title) {
  return `${artist?.trim() || ''} - ${title?.trim() || ''}`.toLowerCase();
}

function persistCache() {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(cacheMap));
  } catch (e) {
    console.warn('Failed to persist thumbnail cache:', e);
  }
}

function runNextLookup() {
  while (activeLookups < MAX_CONCURRENT_LOOKUPS && lookupQueue.length > 0) {
    const next = lookupQueue.shift();
    activeLookups += 1;
    next()
      .catch(() => {})
      .finally(() => {
        activeLookups -= 1;
        runNextLookup();
      });
  }
}

function enqueueLookup(task) {
  return new Promise((resolve, reject) => {
    lookupQueue.push(async () => {
      try {
        resolve(await task());
      } catch (error) {
        reject(error);
      }
    });
    runNextLookup();
  });
}
try {
  // 예전 버전 캐시는 잘못된 표지가 섞여 있을 수 있어 지운다
  ['sofar_itunes_thumbnail_cache_v3', 'sofar_itunes_thumbnail_cache_v4'].forEach((k) => localStorage.removeItem(k));
  const persisted = localStorage.getItem(CACHE_KEY);
  if (persisted) {
    cacheMap = JSON.parse(persisted);
  }
} catch (e) {
  console.warn('Failed to load persisted thumbnail cache:', e);
}

// ---------------------------------------------------------------------------
// iTunes 메타데이터(앨범아트 + 원곡 재생길이) 조회
// ---------------------------------------------------------------------------
// 주의: iTunes Search API에 country=kr을 붙이면 현재 모든 검색이 0건으로 돌아온다.
// 기본(US) 스토어에도 국내 음원이 한글 제목으로 등록되어 있으므로 country를 지정하지 않는다.
const DURATION_CACHE_KEY = 'sofar_itunes_duration_cache_v1';
const VARIANT_PATTERN = /(acoustic|어쿠스틱|instrumental|inst\.?\b|\bmr\b|반주|live|라이브|remix|리믹스|ver\.|version|piano|피아노|remaster|karaoke|노래방|noraebang|sped up|slowed|in the style of|originally performed)/i;
// 앨범 이름으로 알 수 있는 연주·반주·노래방 음반 (예: '피아노로 듣는 응답하라 OST')
const VARIANT_ALBUM_PATTERN = /(piano|피아노|instrumental|inst\.?\b|\bmr\b|반주|karaoke|노래방|noraebang|in the style of|originally performed|orgel|오르골|music box|lullaby|자장가|tribute)/i;

let durationMap = {};
try {
  const persisted = localStorage.getItem(DURATION_CACHE_KEY);
  if (persisted) durationMap = JSON.parse(persisted);
} catch (e) {}

const pendingMeta = new Map();
const metaNegative = new Map();

function persistDurations() {
  try {
    localStorage.setItem(DURATION_CACHE_KEY, JSON.stringify(durationMap));
  } catch (e) {}
}

function normalizeText(str) {
  return (str || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    // 'Part.2', 'Pt. 2', 'Part 2'를 같은 제목으로 본다
    .replace(/\b(part|pt)\b\.?/g, 'pt')
    .replace(/[^0-9a-zㄱ-ㆎ가-힣]+/g, '');
}

const hasHangul = (str) => /[가-힣]/.test(str || '');

/**
 * 검색 결과 중 요청한 곡과 실제로 같은 곡을 고른다.
 * - 제목이 같아야 하며(괄호 부분 제외), 어쿠스틱/MR/피아노 연주 등 파생 버전은 요청하지 않았다면 제외한다.
 *   곡 이름이 같아도 앨범이 연주·반주·노래방 음반이면 제외한다.
 * - 아티스트명이 같은 문자 체계(한글/영문)라면 일치해야 한다.
 *   국내 가수는 iTunes에 영문명(예: 버즈 → Buzz)으로 등록된 경우가 많아, 문자 체계가 다르면
 *   가수를 확인할 수 없으므로 제목이 정확히 같은 곡만 허용하고 artistMatched를 false로 표시한다.
 *   (예전에는 '사랑은 가슴이 시킨다 Part.3'에 KOI의 피아노 연주곡 '사랑은 가슴이 시킨다'가 골라졌다)
 */
function pickBestItunesResult(results, artist, title, { strictArtist = false } = {}) {
  const wantTitle = normalizeText(title);
  const wantArtist = normalizeText(artist);
  const wantsVariant = VARIANT_PATTERN.test(title || '');
  if (!wantTitle) return null;

  let best = null;
  let bestScore = -Infinity;
  let bestArtistMatched = false;
  for (const r of results || []) {
    const gotTitle = normalizeText(r.trackName);
    if (!gotTitle) continue;
    if (!wantsVariant && (VARIANT_PATTERN.test(r.trackName || '') || VARIANT_ALBUM_PATTERN.test(r.collectionName || ''))) continue;

    let score = 0;
    const exactTitle = gotTitle === wantTitle;
    if (exactTitle) score += 10;
    else if (gotTitle.startsWith(wantTitle) || wantTitle.startsWith(gotTitle)) score += 4;
    else continue;

    const gotArtist = normalizeText(r.artistName);
    let artistMatched = !wantArtist;
    if (wantArtist && gotArtist) {
      if (gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist)) {
        score += 6;
        artistMatched = true;
      } else if (strictArtist || hasHangul(artist) === hasHangul(r.artistName) || !exactTitle) {
        continue; // 다른 가수의 동명이곡
      }
    }

    if (score > bestScore) {
      bestScore = score;
      best = r;
      bestArtistMatched = artistMatched;
    }
  }
  return best ? { result: best, artistMatched: bestArtistMatched } : null;
}

let itunesBlockedUntil = 0;

class ItunesUnavailableError extends Error {}

async function fetchItunes(term) {
  if (itunesBlockedUntil > Date.now()) throw new ItunesUnavailableError('itunes blocked');
  const response = await fetch(
    `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=15`
  );
  if (response.status === 403 || response.status === 429) {
    itunesBlockedUntil = Date.now() + ITUNES_BLOCK_MS;
    throw new ItunesUnavailableError(`itunes status ${response.status}`);
  }
  if (!response.ok) throw new ItunesUnavailableError(`itunes status ${response.status}`);
  const data = await response.json();
  return data.results || [];
}

/**
 * iTunes에서 곡의 앨범아트(600x600)와 원곡 재생길이(초)를 조회한다.
 * 동일 곡 요청은 하나의 Promise를 공유한다.
 */
export function lookupItunesMeta(artist, title, { queued = true } = {}) {
  if (!title) return Promise.resolve(null);
  const key = getKey(artist, title);
  const retryAfter = metaNegative.get(key);
  if (retryAfter && retryAfter > Date.now()) return Promise.resolve(null);
  if (pendingMeta.has(key)) return pendingMeta.get(key);

  const run = async () => {
    try {
      let results = await fetchItunes(`${artist || ''} ${title}`.trim());
      let picked = pickBestItunesResult(results, artist, title);
      if (!picked && artist) {
        // 제목만으로 다시 검색할 때는 아티스트가 확실히 일치하는 결과만 허용한다
        results = await fetchItunes(title);
        picked = pickBestItunesResult(results, artist, title, { strictArtist: true });
      }
      if (!picked) {
        metaNegative.set(key, Date.now() + NEGATIVE_CACHE_TTL_MS);
        return null;
      }
      const best = picked.result;
      const durationSec = best.trackTimeMillis ? Math.round(best.trackTimeMillis / 1000) : 0;
      if (durationSec > 0) {
        durationMap[key] = durationSec;
        persistDurations();
        window.dispatchEvent(new CustomEvent('itunes-duration-cached', {
          detail: { key, duration: durationSec }
        }));
      }
      const artwork = best.artworkUrl100
        ? best.artworkUrl100.replace(/\/[0-9]+x[0-9]+(bb)?/, '/600x600bb')
        : null;
      return { artwork, durationSec, artistMatched: picked.artistMatched };
    } catch (e) {
      // 차단·네트워크 오류는 곡이 없다는 뜻이 아니므로 잠시 뒤 다시 찾는다
      metaNegative.set(key, Date.now() + (e instanceof ItunesUnavailableError ? TRANSIENT_RETRY_MS : NEGATIVE_CACHE_TTL_MS));
      return null;
    } finally {
      pendingMeta.delete(key);
    }
  };
  // thumbnailCache.resolve 내부(이미 큐 슬롯을 점유한 상태)에서 호출할 때는 다시 큐에 넣지 않는다 (교착 방지)
  const task = queued ? enqueueLookup(run) : run();
  pendingMeta.set(key, task);
  return task;
}

/** 재생 전에도 목록에 표시할 원곡 재생길이(초). 캐시에 없으면 iTunes에서 조회한다. */
export const itunesDurationCache = {
  keyOf: getKey,
  get(artist, title) {
    if (!title) return 0;
    return durationMap[getKey(artist, title)] || 0;
  },
  async resolve(artist, title) {
    const cached = this.get(artist, title);
    if (cached) return cached;
    const meta = await lookupItunesMeta(artist, title);
    if (meta?.durationSec) return meta.durationSec;
    // iTunes는 국내 곡을 영문 제목(예: 나무 → Tree)으로만 돌려주는 경우가 있어 제목 확인에서 걸러진다.
    // 이때는 재생 시 매칭될 유튜브 영상(백엔드 검색 1순위)의 길이로 대신 표시한다.
    return resolveYoutubeDuration(artist, title);
  }
};

const pendingYoutubeDuration = new Map();
const youtubeDurationNegative = new Map();

function resolveYoutubeDuration(artist, title) {
  if (!title) return Promise.resolve(0);
  const key = getKey(artist, title);
  const retryAfter = youtubeDurationNegative.get(key);
  if (retryAfter && retryAfter > Date.now()) return Promise.resolve(0);
  if (pendingYoutubeDuration.has(key)) return pendingYoutubeDuration.get(key);

  const task = enqueueLookup(async () => {
    try {
      const { searchYoutube } = await import('./youtube');
      const results = await searchYoutube(`${artist || ''} ${title}`.trim());
      const sec = Number(results?.[0]?.durationSec || results?.[0]?.duration || 0);
      if (sec > 0) {
        durationMap[key] = sec;
        persistDurations();
        return sec;
      }
      youtubeDurationNegative.set(key, Date.now() + NEGATIVE_CACHE_TTL_MS);
      return 0;
    } catch (e) {
      youtubeDurationNegative.set(key, Date.now() + NEGATIVE_CACHE_TTL_MS);
      return 0;
    } finally {
      pendingYoutubeDuration.delete(key);
    }
  });
  pendingYoutubeDuration.set(key, task);
  return task;
}

/**
 * 국내 음원 검색(Bugs·FLO)에서 같은 가수의 같은 곡 표지를 찾는다.
 * 첫 결과를 그대로 쓰지 않고 가수·제목을 확인하며, MR·노래방·연주 음반은 뺀다.
 */
function pickDomesticMatch(tracks, artist, title) {
  const wantTitle = normalizeText(title);
  const wantArtist = normalizeText(artist);
  const wantsVariant = VARIANT_PATTERN.test(title || '');
  if (!wantTitle) return null;

  let best = null;
  let bestScore = -Infinity;
  for (const t of tracks || []) {
    const art = t?.artwork || t?.thumbnail;
    if (!isUsableArtwork(art)) continue;
    const rawTitle = t.custom_title || '';
    if (!wantsVariant && (VARIANT_PATTERN.test(rawTitle) || VARIANT_ALBUM_PATTERN.test(t.album || ''))) continue;
    const gotTitle = normalizeText(rawTitle);
    const gotArtist = normalizeText(t.custom_artist);
    if (wantArtist && !(gotArtist && (gotArtist.includes(wantArtist) || wantArtist.includes(gotArtist)))) continue;

    let score;
    if (gotTitle === wantTitle) score = 10;
    else if (gotTitle && (gotTitle.startsWith(wantTitle) || wantTitle.startsWith(gotTitle))) score = 4;
    else continue;
    if (score > bestScore) {
      bestScore = score;
      best = art;
    }
  }
  return best;
}

/** failed: 검색 자체가 실패(빈 응답·오류)해 잠시 뒤 다시 찾아야 하는 경우 */
async function lookupDomesticArtwork(artist, title) {
  try {
    const { searchDomesticTracks } = await import('./itunes');
    const tracks = await searchDomesticTracks(`${artist || ''} ${title}`.trim(), 10);
    const artwork = pickDomesticMatch(tracks, artist, title);
    if (artwork) return { artwork, failed: false };

    // 'Pt. 2'처럼 음원 사이트와 표기가 다르면 검색이 0건이라, 'Part' 표기를 빼고 다시 찾는다
    const baseTitle = title.replace(/\s*\b(part|pt)\b\.?\s*\d+\s*$/i, '').trim();
    if (baseTitle && baseTitle !== title.trim()) {
      const more = await searchDomesticTracks(`${artist || ''} ${baseTitle}`.trim(), 10);
      const retried = pickDomesticMatch(more, artist, title);
      if (retried) return { artwork: retried, failed: false };
      if (more?.length) return { artwork: null, failed: false };
    }
    return { artwork: null, failed: !tracks || tracks.length === 0 };
  } catch (e) {
    console.warn('Failed to fetch domestic artwork:', e);
    return { artwork: null, failed: true };
  }
}

export const thumbnailCache = {
  get(artist, title) {
    if (!title) return null;
    const key = getKey(artist, title);
    const url = cacheMap[key];
    if (isUsableArtwork(url)) return url;
    if (url) {
      delete cacheMap[key];
      persistCache();
    }
    return null;
  },
  
  set(artist, title, url, retryAfterMs = NEGATIVE_CACHE_TTL_MS) {
    if (!title) return;
    const key = getKey(artist, title);

    // 실패값은 localStorage에 영구 보관하지 않는다. 일시적인 네트워크/API 오류가
    // 다음 방문에서도 앨범 커버를 막지 않도록, 메모리에서만 잠시 재시도를 막는다.
    if (!isUsableArtwork(url)) {
      delete cacheMap[key];
      negativeCache.set(key, Date.now() + retryAfterMs);
      persistCache();
      return;
    }

    negativeCache.delete(key);
    cacheMap[key] = url;
    persistCache();
  },

  /**
   * 동일 곡은 하나의 Promise를 공유하고, 서로 다른 곡도 최대 두 개만 조회한다.
   * 목록을 열 때 수십 개의 iTunes 요청이 동시에 발생하는 것을 방지한다.
   */
  async resolve(artist, title) {
    if (!title) return null;

    const cached = this.get(artist, title);
    if (cached) return cached;

    const key = getKey(artist, title);
    const retryAfter = negativeCache.get(key);
    if (retryAfter && retryAfter > Date.now()) return null;
    if (retryAfter) negativeCache.delete(key);

    const pending = pendingLookups.get(key);
    if (pending) return pending;

    let transient = false;
    const lookup = enqueueLookup(async () => {
      try {
        const { supabase } = await import('../contexts/AuthContext');
        if (supabase) {
          // 같은 곡 행이 여러 개일 수 있어 가장 최근 행을 본다 (maybeSingle은 행이 2개 이상이면 오류)
          const { data, error } = await supabase
            .from('lyric_caches')
            .select('raw_lrc')
            .eq('artist', artist?.trim() || '')
            .eq('title', title.trim())
            .order('created_at', { ascending: false })
            .limit(1);

          const rawLrc = !error ? data?.[0]?.raw_lrc : null;
          const artworkMatch = rawLrc
            ? rawLrc.match(/^\[artwork:(https?:\/\/[^\]]+)\]/)
            : null;
          if (artworkMatch?.[1]) {
            this.set(artist, title, artworkMatch[1]);
            return artworkMatch[1];
          }
        }

        // 한글 가수·제목은 국내 음원 검색(한글 표기 그대로)이 가수까지 확인할 수 있어 먼저 찾는다.
        // iTunes는 국내 가수를 영문명(버즈 → Buzz)으로 두어 가수를 확인하지 못하는 경우가 많다.
        const korean = hasHangul(artist) || hasHangul(title);
        if (korean) {
          const domestic = await lookupDomesticArtwork(artist, title);
          if (domestic.failed) transient = true;
          if (domestic.artwork) {
            this.set(artist, title, domestic.artwork);
            return domestic.artwork;
          }
        }

        const meta = await lookupItunesMeta(artist, title, { queued: false });
        // 가수를 확인하지 못한 결과(버즈 ↔ Buzz처럼 표기가 달라 제목만 맞은 곡)는 다른 가수의 커버곡일 수 있어 표지로 쓰지 않는다
        if (meta?.artwork && meta.artistMatched) {
          this.set(artist, title, meta.artwork);
          return meta.artwork;
        }
        if (itunesBlockedUntil > Date.now()) transient = true;

        if (!korean) {
          const domestic = await lookupDomesticArtwork(artist, title);
          if (domestic.failed) transient = true;
          if (domestic.artwork) {
            this.set(artist, title, domestic.artwork);
            return domestic.artwork;
          }
        }

        return null;
      } catch (error) {
        console.warn('Failed to fetch album art for thumbnail:', error);
        transient = true;
        return null;
      } finally {
        pendingLookups.delete(key);
      }
    });

    pendingLookups.set(key, lookup);
    const result = await lookup;
    // 막힘·오류로 못 찾은 곡은 1분 뒤, 정말 없는 곡은 10분 뒤에 다시 찾는다
    if (!result) this.set(artist, title, null, transient ? TRANSIENT_RETRY_MS : NEGATIVE_CACHE_TTL_MS);
    return result;
  }
};
