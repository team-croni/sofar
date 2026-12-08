/**
 * YouTube 검색 결과 중 "원곡 음원"을 고르는 점수 규칙과 재생 가능 여부 판별.
 * 서비스 코드와 떨어뜨려 두어 단위 테스트로 규칙을 확인할 수 있게 한다.
 */

/** 채널 배지: 'artist' = 공식 아티스트 채널(음표 배지, 예전 Topic 음원 포함), 'verified' = 일반 인증 채널 */
export type ChannelBadge = 'artist' | 'verified' | '';

/** 3D/8D/공간음향 등 원곡을 가공한 변형 오디오 영상 판별 패턴 */
export const SPATIAL_AUDIO_PATTERN =
  /(\b(3|4|8|9|16|360)\s*d\b|spatial audio|binaural|dolby atmos|use (ear|head)phones|이어폰\s*(을\s*)?(착용|필수|권장|끼고)|입체\s*음향|공간\s*음향)/;

const STOP_WORDS = new Set([
  'official',
  'audio',
  'mv',
  'm/v',
  'topic',
  'feat',
  'ft',
  'prod',
  'lyrics',
  '가사',
  '음원',
  'music',
  'video',
]);

/** 방송·라이브·커버·연주 등 원곡이 아닌 영상에 붙는 말 */
export const PENALTY_KEYWORDS = [
  // 방송 / 예능 / 웹콘텐츠
  '비긴어게인',
  '비긴어게임',
  'beginagain',
  'begin again',
  '킬링보이스',
  'killingvoice',
  'killing voice',
  '딩고',
  'dingo',
  '복면가왕',
  '스케치북',
  'sketchbook',
  '슈가맨',
  'sugarman',
  '불후의명곡',
  '불후의 명곡',
  '싱어게인',
  'singagain',
  '쇼미더머니',
  'smtm',
  '슈퍼스타k',
  '슈스케',
  '리무진서비스',
  '더시즌즈',
  'the seasons',
  '오날오밤',
  '아티스트',
  '드라이브',
  '미스터트롯',
  '미스트롯',
  '사랑의 콜센타',
  '뽕숭아학당',
  '국가가 부른다',
  '바람의 언덕',
  '판타스틱 듀오',
  'fantastic duo',
  '판듀',
  '아는 형님',
  'knowing bros',
  'tvpp',
  '뮤뱅',
  '음중',
  'music bank',
  'music core',
  'inkigayo',
  'm countdown',
  'show champion',
  '쇼챔',
  '방송원본',
  // 라디오 / 방송국 채널 (제목에 'live'가 없어도 방송 라이브 영상)
  '라디오',
  'radio',
  '보이는 라디오',
  '보이는라디오',
  '뮤직쇼',
  '컬투쇼',
  '두시탈출',
  '정오의 희망곡',
  '배철수',
  '볼륨을 높여요',
  'power fm',
  'fm4u',
  'kbs kong',
  'kbs kpop',
  'kbs world tv',
  'mbc kpop',
  'sbs kpop',
  'mbcradio',
  'mbckpop',
  'kbskpop',
  'sbskpop',
  'music camp',
  '음악캠프',
  // 라이브 / 무대 / 행사 / 버스킹
  'stage',
  'live',
  '무대',
  '직캠',
  'fancam',
  'stagemix',
  '스테이지믹스',
  '교차편집',
  '교차 편집',
  '라이브',
  'concert',
  '콘서트',
  '페스티벌',
  'festival',
  'busking',
  '버스킹',
  'tour',
  '월드투어',
  'empty arena',
  'performance',
  '퍼포먼스',
  'unplugged',
  'session',
  'clip', // live clip, special clip
  '@', // '곡명' @ 행사·방송명
  'stage cam',
  // 다른 버전 / 커버 / 연주 / 노래방 / 쇼츠 / 모음
  'teaser',
  '티저',
  'preview',
  '미리듣기',
  'snippet',
  'cover',
  '커버',
  'ai cover',
  'parody',
  '패러디',
  'shorts',
  '방송',
  '엠카',
  '뮤직뱅크',
  '음악중심',
  '인기가요',
  'remix',
  '리믹스',
  'mix', // island mix, stage mix …
  'remake',
  '리메이크',
  'mashup',
  '매시업',
  'medley',
  '메들리',
  'acoustic',
  '어쿠스틱',
  'karaoke',
  '가라오케',
  'カラオケ',
  'zzang karaoke',
  'zzangkaraoke',
  'megatunez',
  'sing king',
  'karafun',
  '노래방',
  'mr',
  'inst',
  'instrumental',
  '반주',
  '편곡',
  '연주',
  'piano',
  '피아노',
  'guitar',
  '기타',
  'reaction',
  '리액션',
  'challenge',
  '챌린지',
  'dance practice',
  '안무영상',
  '안무 연습',
  'cheering',
  '응원법',
  '1시간',
  '10시간',
  '1hour',
  '1 hour',
  'hours',
  'loop',
  '연속재생',
  'full album',
  '전곡',
  'playlist',
  '플레이리스트',
  '노래모음',
  '노래 모음',
  'tiktok',
  'reverb',
  'bass boosted',
  'daycore',
  'demo',
  '여자키',
  '남자키',
  '키 낮춤',
];

/** 원곡을 변형한 버전 표기 */
export const VERSION_PENALTY_KEYWORDS = [
  'slowed',
  'speed up',
  'speedup',
  'sped up',
  'nightcore',
  '8d audio',
  '16d audio',
  'tv size',
  'extended',
  'female ver',
  'male ver',
  '여자 버전',
  '남자 버전',
];

/**
 * 뮤직비디오 표기. MV는 인트로·아웃트로·효과음이 붙어 원곡보다 길거나 시작점이 달라
 * 가사 싱크가 어긋나기 쉬우므로, 공식 채널이 올렸어도 음원·가사 영상보다 뒤로 미룬다.
 */
const MUSIC_VIDEO_PATTERN =
  /(^|[^a-z])(mv|m\/v)([^a-z]|$)|music video|뮤직\s*비디오|뮤비|official video|performance video|special video|visualizer/;

export function isMusicVideo(title: string): boolean {
  return MUSIC_VIDEO_PATTERN.test((title || '').toLowerCase());
}

/**
 * 소속사·유통사 공식 채널. 이 채널이 올린 음원·가사 영상은 원곡 음원을 그대로 쓴 공식 영상이다.
 * (아티스트 배지가 없어 일반 업로더와 구분되지 않으므로 이름으로 알아본다)
 */
export const OFFICIAL_LABEL_CHANNELS = [
  '안테나',
  'antenna',
  'stone music',
  'smtown',
  'jyp entertainment',
  'hybe labels',
  'yg entertainment',
  'starshiptv',
  'starship',
  'pledis',
  'cube entertainment',
  'fnc entertainment',
  'woollim',
  'rbw',
  'mystic story',
  '미스틱스토리',
  'kakao entertainment',
  'the black label',
  'big hit',
  'bighit',
  'source music',
  'belift lab',
  'ador',
  'koz entertainment',
  'p nation',
  'amoeba culture',
  '아메바컬쳐',
  'magic strawberry',
  '매직스트로베리',
  'happy robot',
  'evermore music',
  'music&new',
  'dreamus',
  'warner music korea',
  'sony music korea',
  'universal music korea',
  'ist entertainment',
  'wake one',
  'mnh entertainment',
  'mpmg',
  'ostfm',
  'cj enm music',
];

export function isOfficialLabelChannel(channel: string): boolean {
  const c = (channel || '').toLowerCase();
  return OFFICIAL_LABEL_CHANNELS.some((kw) => hasKeyword(c, kw));
}

/**
 * 원곡 가수를 따로 적는 커버·노래방 앨범 표기.
 * 예: "After You've Gone (넘쳐흘러) (By M.C The Max(엠씨더맥스))", "(Originally Performed by …)", "(원곡: …)"
 * 노래방 음원은 Topic 채널로 올라와 제목에 'karaoke'가 없는 경우가 많다.
 */
const COVER_CREDIT_PATTERN =
  /\(\s*by\s|originally performed by|made famous by|as made famous|in the style of|원곡\s*[:：]|\(\s*원곡|원곡\s*가수/;

/** "Short Ver.2", "Winter Ver.", "어쿠스틱 버전"처럼 어떤 버전이든 버전 표기가 붙은 제목 */
const GENERIC_VERSION_PATTERN = /(^|[^a-z])(ver|version)([^a-z]|$)|버전/;

const ASCII_ONLY = /^[ -~]+$/;
const keywordRegexCache = new Map<string, RegExp>();

/**
 * 키워드가 들어 있는지. 영문 키워드는 단어 단위로만 본다
 * ('live'가 'alive'·'deliver'에, 'mr'이 'mrs'에, 'inst'가 'instagram'에 걸리지 않도록).
 * 한글 키워드는 띄어쓰기가 일정하지 않으므로 그대로 포함 여부를 본다.
 */
export function hasKeyword(text: string, keyword: string): boolean {
  if (!text || !keyword) return false;
  // 한글 키워드, '@'처럼 글자가 없는 기호 키워드는 포함 여부만 본다
  if (!ASCII_ONLY.test(keyword) || !/[a-z0-9]/.test(keyword))
    return text.includes(keyword);
  let re = keywordRegexCache.get(keyword);
  if (!re) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`);
    keywordRegexCache.set(keyword, re);
  }
  return re.test(text);
}

/** 검색어에서 곡명·가수명 토큰을 뽑는다 (괄호 안 부가 정보와 흔한 말 제외) */
export function queryTokens(searchQuery: string): string[] {
  return (searchQuery || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[\-_/\\#,.\+~]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 1 && !STOP_WORDS.has(t));
}

const normalize = (s: string) => s.replace(/[\-_/\\#,.\+~]/g, ' ');

/** 원곡이 아닌 버전임을 드러내는 표기가 있는지 (검색어 자체에 있는 표기는 제외) */
export function isNonOriginalVersion(
  title: string,
  channel: string,
  searchQuery = '',
): boolean {
  const t = title.toLowerCase();
  const c = channel.toLowerCase();
  const q = searchQuery.toLowerCase();
  const hit = (kw: string) =>
    !(q && hasKeyword(q, kw)) && (hasKeyword(t, kw) || hasKeyword(c, kw));
  if (PENALTY_KEYWORDS.some(hit) || VERSION_PENALTY_KEYWORDS.some(hit))
    return true;
  if (COVER_CREDIT_PATTERN.test(t) && !COVER_CREDIT_PATTERN.test(q))
    return true;
  return GENERIC_VERSION_PATTERN.test(t) && !GENERIC_VERSION_PATTERN.test(q);
}

export interface AudioCandidateInput {
  title: string;
  channel: string;
  badge?: ChannelBadge;
  targetDurationSec?: number;
  candidateDurationSec?: number;
  searchQuery?: string;
}

/**
 * 원곡 음원일수록 높은 점수.
 * - 검색어 토큰이 제목(+채널명)에 얼마나 들어 있는지
 * - 공식 아티스트 채널·Topic 채널 우대 (일반 업로더가 제목에 'Official Audio'를 써도 우대하지 않음)
 * - 기대 재생시간과의 차이
 * - 방송·라이브·커버·버전 표기 감점
 * - 소속사·유통사 공식 채널의 음원·가사 영상 우대, 다른 가수의 Topic 채널 감점
 * - 뮤직비디오 감점 (원곡과 길이·시작점이 달라 가사 싱크가 어긋나기 쉬움)
 */
export function scoreAudioCandidate(input: AudioCandidateInput): number {
  const title = (input.title || '').toLowerCase();
  const channel = (input.channel || '').toLowerCase();
  const cleanSearchQuery = (input.searchQuery || '').toLowerCase();
  const target = input.targetDurationSec || 0;
  const candidateDuration = input.candidateDurationSec || 0;
  const badge = input.badge || '';

  let score = 0;
  // 방송·라이브·커버·버전 표기가 있으면 공식 채널이 올렸어도 원곡 음원이 아니다
  const nonOriginal = isNonOriginalVersion(title, channel, cleanSearchQuery);
  let inChannelTokens = 0;
  let titleHasAllTokens = false;

  // 0) 검색어 토큰 매칭. 공식 채널 음원은 제목에 가수명이 없으므로 채널명에 든 토큰도 함께 센다.
  const tokens = queryTokens(cleanSearchQuery);
  if (tokens.length > 0) {
    const normalizedTitle = normalize(title);
    const normalizedChannel = normalize(channel);
    let inTitle = 0;
    let inChannel = 0;
    let covered = 0;
    tokens.forEach((token) => {
      const t = normalizedTitle.includes(token);
      // 'M.C the MAX'의 'm'·'c'처럼 한 글자 영문 토큰은 채널명 아무 데나 걸리므로 채널 비교에서 뺀다
      const c =
        !(token.length < 2 && ASCII_ONLY.test(token)) &&
        normalizedChannel.includes(token);
      if (t) inTitle++;
      if (c) inChannel++;
      if (t || c) covered++;
    });

    if (inTitle === 0) {
      // 곡명이 제목에 전혀 없으면 같은 가수의 다른 곡일 가능성이 크다
      score -= 5000;
    } else {
      const ratio = covered / tokens.length;
      if (ratio >= 0.8) score += 4500;
      else if (ratio >= 0.5) score += 2500;
      else score += inTitle * 1000;
    }
    if (inChannel > 0) score += inChannel * 800;
    inChannelTokens = inChannel;
    titleHasAllTokens = inTitle === tokens.length;
  }

  // 1) 채널 신뢰도 (원곡이 아닌 영상에는 주지 않는다: 공식 채널의 안무·라이브·리믹스 영상이 이기지 않도록)
  const isTopic =
    channel.endsWith('- topic') ||
    channel.endsWith(' topic') ||
    channel === 'topic';
  // Topic 채널 이름은 가수 이름이다. 한글 가수명인데 검색어와 겹치지 않으면 같은 제목의 다른 가수 곡이다.
  const topicArtist = isTopic
    ? normalize(channel.replace(/\s*-?\s*topic$/, '')).trim()
    : '';
  const topicArtistMatches =
    !isTopic ||
    inChannelTokens > 0 ||
    (topicArtist !== '' && normalize(cleanSearchQuery).includes(topicArtist));
  const isOtherArtistTopic =
    isTopic && !topicArtistMatches && /[가-힣]/.test(topicArtist);
  const isMV = isMusicVideo(title);
  const isLabel = !isTopic && isOfficialLabelChannel(channel);
  const isOfficialChannel =
    !nonOriginal && !isOtherArtistTopic && (badge !== '' || isTopic || isLabel);
  if (!nonOriginal) {
    if (isOtherArtistTopic) score -= 2000;
    else if (isTopic) score += topicArtistMatches ? 3000 : 1500;
    else if (isLabel && !isMV) score += 2000;
    else if (badge === 'artist') {
      // 아티스트 본인 음원은 보통 제목에 가수명이 없다. 채널명이 검색어와 다르고 제목에 가수명까지
      // 모두 들어 있으면 다른 가수가 자기 채널에 올린 커버일 가능성이 있어 조금만 우대한다.
      score += inChannelTokens === 0 && titleHasAllTokens ? 1000 : 3000;
    } else if (badge === 'verified') score += 300;
  }

  // 2) 'audio'·'음원' 표기 (공식 채널일 때만 크게 우대: 재업로드 채널이 같은 말을 흔히 쓴다)
  const isSpatialVariant = SPATIAL_AUDIO_PATTERN.test(title);
  if (
    !isSpatialVariant &&
    (/\baudio\b/.test(title) || title.includes('음원'))
  ) {
    score += isOfficialChannel ? 1200 : 400;
  }
  // 뮤직비디오는 공식이어도 감점 (가사 싱크가 어긋나기 쉬움)
  if (isMV) score -= 2000;

  // 3) 재생시간
  if (target > 0 && candidateDuration > 0) {
    const delta = Math.abs(target - candidateDuration);
    if (delta <= 3) score += 1500;
    else if (delta <= 7) score += 800;
    else if (delta <= 15) score += 300;
    else if (delta <= 45)
      score -= 1500; // MV 인트로·편집본·다른 녹음
    else score -= 4000; // 라이브·풀앨범·교차편집 등 사실상 다른 영상
  } else if (candidateDuration > 0) {
    // 기대 길이를 모를 때: 노래 한 곡으로 보기 힘든 길이는 감점
    if (candidateDuration > 600 || candidateDuration < 60) score -= 1500;
  }

  // 4) 방송·라이브·커버·버전 표기 감점
  if (nonOriginal) score -= 5000;

  // 5) 3D/8D/입체음향 (원곡과 길이가 같아 재생시간으로는 걸러지지 않음)
  if (
    isSpatialVariant &&
    !(cleanSearchQuery && SPATIAL_AUDIO_PATTERN.test(cleanSearchQuery))
  ) {
    score -= 4000;
  }

  return score;
}

/**
 * 기대 재생시간을 모를 때, 검색 결과에서 원곡 길이를 추정한다.
 * 같은 곡의 가사 영상·음원 재업로드는 원곡과 길이가 같으므로, 곡명이 맞고 변형 표기가 없는
 * 후보들 중 길이가 ±3초 안으로 모인 가장 큰 무리(2개 이상)의 길이를 쓴다. 없으면 0.
 */
export function consensusDuration(
  candidates: { title: string; channel: string; durationSec?: number }[],
  searchQuery: string,
): number {
  const tokens = queryTokens(searchQuery);
  const durations = candidates
    .filter((c) => {
      if (!c.durationSec || c.durationSec < 60 || c.durationSec > 600)
        return false;
      if (isNonOriginalVersion(c.title || '', c.channel || '', searchQuery))
        return false;
      if (tokens.length === 0) return true;
      const t = normalize((c.title || '').toLowerCase());
      const ch = normalize((c.channel || '').toLowerCase());
      const covered = tokens.filter(
        (tok) => t.includes(tok) || ch.includes(tok),
      ).length;
      return covered / tokens.length >= 0.5;
    })
    .map((c) => c.durationSec as number);

  let best: number[] = [];
  for (const d of durations) {
    const group = durations.filter((x) => Math.abs(x - d) <= 3);
    if (group.length > best.length) best = group;
  }
  if (best.length < 2) return 0;
  const sorted = [...best].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** 검색 결과(videoRenderer)의 채널 배지 */
export function channelBadgeOf(videoRenderer: any): ChannelBadge {
  const styles: string[] = (videoRenderer?.ownerBadges || [])
    .map((b: any) => b?.metadataBadgeRenderer?.style || '')
    .filter(Boolean);
  if (styles.some((s) => s.includes('VERIFIED_ARTIST'))) return 'artist';
  if (styles.some((s) => s.includes('VERIFIED'))) return 'verified';
  return '';
}

/**
 * 외부(임베드) 재생 가능 여부.
 * - 'ok': 재생 가능
 * - 'blocked': 소유자가 외부 재생을 막았거나(playableInEmbed=false) 영상이 없어짐(ERROR). 다시 쓰면 안 된다
 * - 'unplayable': 재생 불가지만 지역 제한 등 서버 위치에 따라 다를 수 있음
 * - 'unknown': 판단할 수 없음 (로그인 요구·봇 확인 페이지 등). 차단으로 보지 않는다
 */
export type Playability = 'ok' | 'blocked' | 'unplayable' | 'unknown';

/** YouTube watch 페이지 HTML에서 재생 가능 여부를 읽는다 */
export function parsePlayability(html: string): Playability {
  if (!html) return 'unknown';
  const idx = html.indexOf('"playabilityStatus":{');
  if (idx < 0) return 'unknown';
  const segment = html.slice(idx, idx + 4000);
  const status = /"status":"([A-Z_]+)"/.exec(segment)?.[1];
  const embeddable = /"playableInEmbed":(true|false)/.exec(segment)?.[1];
  if (status === 'OK') return embeddable === 'false' ? 'blocked' : 'ok';
  if (status === 'ERROR') return 'blocked';
  if (status === 'UNPLAYABLE')
    return embeddable === 'false' ? 'blocked' : 'unplayable';
  return 'unknown';
}

export const isYoutubeVideoId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(id);

/** 프런트와 같은 규칙으로 트랙의 검색어 키를 만든다 */
export function trackQueryKey(t: {
  searchQuery?: string;
  custom_artist?: string;
  custom_title?: string;
}): string {
  return (
    t.searchQuery || `${t.custom_artist || ''} ${t.custom_title || ''}`
  ).trim();
}
