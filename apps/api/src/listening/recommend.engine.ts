/**
 * 홈 추천 엔진 (hybrid-v1)
 *
 * 외부 의존성이 없는 순수 함수 모음이다. 서비스는 데이터만 모아 넘기고,
 * 점수 계산은 전부 여기서 한다. 알고리즘을 바꿀 때는 이 파일과 ALGO_VERSION만 바꾼다.
 *
 * 신호
 * 1) 함께 담김: 사용자가 좋아한 곡이 들어 있는 플레이리스트의 다른 곡 (곡 → 플레이리스트 → 곡)
 * 2) 비슷한 곡: 좋아한 곡과 비슷한 곡 (Last.fm 유사곡)
 * 3) 아티스트 취향: 최근에 오래 들은 아티스트일수록 높게
 * 4) 인기도: sofar 실시간 차트 순위
 * 감상 기록이 적을수록 개인화 자리를 줄이고 인기곡으로 채운다. 한 곡만 제대로 들어도 바로 반영된다. 같은 아티스트는 2곡까지만 넣고,
 * 새로 공유된 플레이리스트와 인기곡 몇 개를 섞어 새로운 음악도 만나게 한다.
 */

import {
  SeasonWindow,
  seasonLengthDays,
  titleMatchesOccasion,
} from '../chart/season';
import { LtrFeatureValues, LtrWeights, scoreWithWeights } from './ltr';
import {
  Arm,
  ArmStats,
  allocateSlots,
  createRng,
  sampleArmThetas,
  spreadEvenly,
} from './bandit';

export const ALGO_VERSION = 'hybrid-v1';
/** 2단계: 후보 출처(팔) 비율을 Thompson sampling으로 정하는 버전 */
export const ALGO_BANDIT = 'hybrid-v2-bandit';
/** 3단계: 밴딧 배분 + 학습한 가중치로 곡 순위 */
export const ALGO_LTR = 'hybrid-v3-ltr';
/**
 * 감상 기록이 거의 없는 사용자(인기 위주)는 A/B 갈래와 상관없이 같은 추천을 받으므로 따로 표시한다.
 * (예전에는 hybrid-v1로 기록돼 v1 성과에 새 방문자가 섞였다)
 */
export const ALGO_COLD = 'cold-start';

export interface HistoryRow {
  track_key: string;
  title?: string | null;
  artist?: string | null;
  listened_sec?: number | null;
  completion?: number | null;
  is_skip?: boolean | null;
  end_reason?: string | null;
  /** 재생을 시작한 방식: search | click | skip_button | auto | resume (예전 기록은 없음) */
  trigger?: string | null;
  started_at: string;
}

export interface SignalRow {
  title?: string | null;
  artist?: string | null;
  at?: string | null;
  weight: number;
}

export interface CandidateTrack {
  custom_title?: string;
  custom_artist?: string;
  searchQuery?: string;
  [key: string]: unknown;
}

export interface CandidatePlaylist {
  id: string;
  kind: 'curated' | 'shared';
  /** 'admin' | 'curation_feed' 등 큐레이션 출처 */
  source?: string | null;
  /** sofar 플레이리스트 중 홈 '추천' 탭에 들어가는 것 (추천 분류 · '추천 탭에도 노출' · 외부 피드) */
  recommendTab?: boolean;
  title: string;
  /** 계절·기념일 큐레이션의 노출 기간. 기간 밖 플레이리스트는 서비스가 미리 뺀다 */
  season?: SeasonWindow | null;
  ownerId?: string | null;
  /** 익명('익명의 리스너')으로 공유한 플레이리스트. 팔로우 가산점·이유를 붙이지 않는다 (채널과 연결되지 않게) */
  anonymous?: boolean;
  createdAt?: string | null;
  tracks: CandidateTrack[];
  [key: string]: unknown;
}

export interface SimilarGroup {
  /** 기준이 된 곡의 키 */
  seedKey: string;
  tracks: Array<CandidateTrack & { match?: number }>;
}

export interface Seed {
  key: string;
  title: string;
  artist: string;
  affinity: number;
}

/** 날짜에 맞춰 자동으로 만드는 계절·기념일 곡 목록의 재료 (예: 12월 '크리스마스 곡') */
export interface SeasonalInput {
  id: string;
  title: string;
  /** sofar에 있는 곡 중 제목에 이 단어가 들어 있으면 함께 넣는다 */
  keywords: string[];
  /** Last.fm 태그 인기곡 (인기 순) */
  tracks: CandidateTrack[];
}

export interface NotInterested {
  tracks: string[];
  playlists: string[];
  artists: string[];
}

export interface PlaylistStats {
  likes: number;
  /** 최근 14일 좋아요: 새 플레이리스트를 먼저 띄우는 데 쓴다 */
  likes_14d: number;
  viewers_30d: number;
  listeners_30d: number;
  share_visitors_30d: number;
}

/**
 * 플레이리스트의 사회적 반응 점수.
 * 행동마다 무게를 다르게 주고(좋아요 > 실제 감상·공유 유입 > 조회, 최근 좋아요 가산), log로 눌러서
 * 숫자가 큰 소수 플레이리스트가 독식하지 않게 한다. 집계 자체가 '사람 수'라 반복 클릭은 의미가 없다.
 */
export function socialScoreOf(stats?: PlaylistStats): number {
  if (!stats) return 0;
  return Math.log1p(
    3 * stats.likes +
      2 * stats.likes_14d +
      2 * stats.listeners_30d +
      2 * stats.share_visitors_30d +
      0.5 * stats.viewers_30d,
  );
}

export interface EngineInput {
  now: number;
  /** 같은 날·같은 사용자에게는 같은 결과를 주기 위한 시드 */
  seed: string;
  userId?: string | null;
  history: HistoryRow[];
  /** 즐겨찾기, 내 플레이리스트에 담은 곡 등 감상 외 신호 */
  signals: SignalRow[];
  playlists: CandidatePlaylist[];
  /** 인기 순서대로 정렬된 곡 */
  popular: CandidateTrack[];
  /** 좋아한 곡별 비슷한 곡 (없으면 생략) */
  similar?: SimilarGroup[];
  /** 같은 곡을 들은 리스너들이 함께 들은 곡 (4단계, 협업 필터링). match = 코사인 유사도 */
  cf?: SimilarGroup[];
  /** 사용자가 '관심 없음'으로 표시한 곡 키·플레이리스트 ID·아티스트 */
  notInterested?: NotInterested;
  /** 오늘 해당하는 계절·기념일 (기간이 짧은 것부터). 관리자가 기간을 정한 플레이리스트가 없을 때 쓴다 */
  occasions?: SeasonalInput[];
  /** 공개 플레이리스트별 반응 집계 (본인 제외, 사람 수 기준) */
  playlistStats?: Record<string, PlaylistStats>;
  /** 사용자가 팔로우하는 채널(사용자 ID). 그 채널의 공유 플레이리스트를 앞쪽에 둔다 */
  followedOwners?: string[];
  /** 있으면 밴딧 모드: 팔별 노출·보상 집계로 곡 자리를 나눈다 */
  bandit?: { stats: Partial<Record<Arm, ArmStats>> };
  /** 있으면 고정 가중치 대신 학습한 가중치로 곡 점수를 낸다 (3단계) */
  learnedWeights?: LtrWeights;
  trackLimit?: number;
  playlistLimit?: number;
}

export interface RecommendationItem {
  id: string;
  type: 'track' | 'playlist';
  itemId: string;
  playlistKind?: 'curated' | 'shared';
  reason: string;
  score: number;
  /** 곡이 나온 후보 출처 (밴딧 학습과 성과 비교에 쓴다) */
  arm?: Arm;
  /** 점수 재료 (0~1). 서버가 학습 데이터로 남기고, 응답에서는 뺀다 */
  features?: LtrFeatureValues;
  track?: CandidateTrack;
  playlist?: CandidatePlaylist;
}

/** 홈에 한 줄로 보여 줄 추천 목록. itemIds는 items의 id를 가리킨다 */
export interface RecommendationShelf {
  id: string;
  title: string;
  type: 'track' | 'playlist';
  itemIds: string[];
}

export interface EngineOutput {
  algo: string;
  coldStart: boolean;
  items: RecommendationItem[];
  /** 홈에 보여 줄 순서대로 나눈 목록 */
  shelves: RecommendationShelf[];
  /**
   * 목록에만 쓰인 곡·플레이리스트 (items에 없는 것).
   * items는 밴딧·학습이 기준으로 삼는 '내보낸 추천'이라 따로 둔다
   */
  shelfItems: RecommendationItem[];
  /** 밴딧 모드에서 팔별로 나눈 곡 자리 수 */
  armQuotas?: Record<Arm, number>;
}

const DAY_MS = 24 * 3600 * 1000;
const HALF_LIFE_DAYS = 21;
const MAX_PER_ARTIST = 2;
const COLD_START_MASS = 0.3;

export function normalizeText(value?: string | null): string {
  return (value || '').trim().toLowerCase();
}

/** 차트(chart.service getTrackKey)와 같은 규칙으로 곡 키를 만든다. */
export function trackKeyOf(track: {
  custom_title?: string | null;
  custom_artist?: string | null;
  searchQuery?: string | null;
}): string {
  const title = normalizeText(track.custom_title);
  const artist = normalizeText(track.custom_artist);
  if (title && artist) return `${title}_${artist}`;
  return normalizeText(track.searchQuery);
}

/** 피처링 등을 떼고 주 아티스트만 남긴다. "IU (Feat. X)" → "iu" */
export function artistKeyOf(artist?: string | null): string {
  return normalizeText(artist)
    .replace(/\$/g, 's')
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .split(/,|&| x | feat\.?| ft\.?|\//)[0]
    .trim();
}

/**
 * 같은 노래인지 판단하는 키. 피처링·괄호 표기와 공동 아티스트 차이를 무시한다.
 * "Timber" / "Pitbull & Kesha" 와 "Timber" / "Pitbull" → 같은 노래
 */
export function songIdentityOf(
  title?: string | null,
  artist?: string | null,
): string {
  const t = normalizeText(title)
    .replace(/\(.*?\)|\[.*?\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return t ? `${t}_${artistKeyOf(artist)}` : '';
}

/**
 * 마지막 글자에 받침이 있는지 판단해 조사를 고른다.
 * withJosa('좋은 날', '이', '가') → '좋은 날이', withJosa('Butter', '와', '과') → 'Butter와'
 */
export function withJosa(
  word: string,
  withBatchim: string,
  withoutBatchim: string,
): string {
  const trimmed = word.replace(/[\s)\]}'"!?.,~]+$/u, '');
  const last = trimmed.charAt(trimmed.length - 1);
  let hasBatchim = false;
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) {
    hasBatchim = (code - 0xac00) % 28 !== 0;
  } else if (/[0-9]/.test(last)) {
    hasBatchim = '013678'.includes(last);
  } else if (/[a-z]/i.test(last)) {
    const lower = trimmed.toLowerCase();
    hasBatchim = /(ng|[lmnkpbt])$/.test(lower);
  }
  return `${word}${hasBatchim ? withBatchim : withoutBatchim}`;
}

/** 시드 문자열로 0~1 사이의 고정 난수를 만든다 (FNV-1a). */
export function seededUnit(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 0xffffffff;
}

function decay(ageMs: number): number {
  const days = Math.max(0, ageMs) / DAY_MS;
  return Math.pow(0.5, days / HALF_LIFE_DAYS);
}

/**
 * 재생을 시작한 방식별 무게: 사용자가 직접 고를수록 취향을 더 강하게 반영한다.
 * 자동으로 넘어온 곡도 끝까지 들으면 '싫지 않다'는 신호라 빼지 않고 약하게만 반영한다.
 */
export const TRIGGER_WEIGHT: Record<string, number> = {
  search: 1.3,
  click: 1.0,
  resume: 1.0,
  skip_button: 0.8,
  auto: 0.5,
};

/**
 * 한 번의 재생이 취향에 주는 영향.
 * - 끝까지 들으면 크고, 30초 이상 들으면 최소 0.5
 * - 직접 다음 곡으로 넘긴 경우만 감점 (탭 닫기·재생 오류는 취향이 아니므로 무시)
 *   자동으로 나온 곡을 넘긴 경우는 내가 고른 곡이 아니므로 절반만 감점
 * - 위 값에 재생을 시작한 방식별 무게(TRIGGER_WEIGHT)를 곱한다
 */
export function engagementOf(row: HistoryRow): number {
  if (row.end_reason === 'error') return 0;
  const listened = row.listened_sec || 0;
  if (row.is_skip && (row.end_reason || 'switched') === 'switched') {
    return row.trigger === 'auto' ? -0.15 : -0.3;
  }
  if (listened < 10) return 0;
  const completion =
    typeof row.completion === 'number' && !Number.isNaN(row.completion)
      ? row.completion
      : Math.min(1, listened / 200);
  let value = Math.max(listened >= 30 ? 0.5 : 0.15, Math.min(1, completion));
  if (row.end_reason === 'ended') value += 0.2;
  return value * (TRIGGER_WEIGHT[row.trigger || ''] ?? 1);
}

interface Profile {
  trackAff: Map<string, number>;
  trackTitle: Map<string, string>;
  trackArtist: Map<string, string>;
  artistAff: Map<string, number>;
  artistName: Map<string, string>;
  /** 이미 아는 곡(songIdentityOf 기준): 들은 적 있거나 즐겨찾기·내 플레이리스트에 있는 곡 */
  known: Set<string>;
  positiveMass: number;
}

export function buildProfile(input: EngineInput): Profile {
  const trackAff = new Map<string, number>();
  const trackTitle = new Map<string, string>();
  const trackArtist = new Map<string, string>();
  const artistAff = new Map<string, number>();
  const artistName = new Map<string, string>();
  const known = new Set<string>();
  let positiveMass = 0;

  const add = (
    key: string,
    title: string | null | undefined,
    artist: string | null | undefined,
    weight: number,
  ) => {
    if (!key) return;
    trackAff.set(key, (trackAff.get(key) || 0) + weight);
    if (title && !trackTitle.has(key)) trackTitle.set(key, title);
    if (artist && !trackArtist.has(key)) trackArtist.set(key, artist);
    const aKey = artistKeyOf(artist);
    // 한 곡을 넘겼다고 그 아티스트를 싫어한다고 보지 않는다
    if (aKey && weight > 0) {
      artistAff.set(aKey, (artistAff.get(aKey) || 0) + weight);
      if (artist && !artistName.has(aKey)) artistName.set(aKey, artist.trim());
    }
    if (weight > 0) positiveMass += weight;
  };

  for (const row of input.history) {
    const at = Date.parse(row.started_at);
    const age = Number.isNaN(at) ? 0 : input.now - at;
    const w = decay(age) * engagementOf(row);
    add(row.track_key, row.title, row.artist, w);
    if (engagementOf(row) > 0) {
      known.add(songIdentityOf(row.title, row.artist) || row.track_key);
    }
  }

  for (const signal of input.signals) {
    const key = trackKeyOf({
      custom_title: signal.title,
      custom_artist: signal.artist,
    });
    const at = signal.at ? Date.parse(signal.at) : NaN;
    const w = (Number.isNaN(at) ? 1 : decay(input.now - at)) * signal.weight;
    add(key, signal.title, signal.artist, w);
    const identity = songIdentityOf(signal.title, signal.artist);
    if (identity) known.add(identity);
  }

  // '관심 없음'으로 표시한 곡의 아티스트는 취향 점수를 조금 깎는다
  for (const artist of input.notInterested?.artists || []) {
    const aKey = artistKeyOf(artist);
    if (aKey) artistAff.set(aKey, (artistAff.get(aKey) || 0) - 0.4);
  }

  return {
    trackAff,
    trackTitle,
    trackArtist,
    artistAff,
    artistName,
    known,
    positiveMass,
  };
}

/** 비슷한 곡을 찾을 기준 곡: 취향 점수가 높은 순 */
export function pickSeeds(
  input: Pick<EngineInput, 'now' | 'history' | 'signals'>,
  limit = 5,
): Seed[] {
  const profile = buildProfile({
    ...input,
    seed: '',
    playlists: [],
    popular: [],
  });
  return Array.from(profile.trackAff.entries())
    .filter(
      ([key, aff]) =>
        aff > 0 && profile.trackTitle.has(key) && profile.trackArtist.has(key),
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([key, affinity]) => ({
      key,
      title: profile.trackTitle.get(key) as string,
      artist: profile.trackArtist.get(key) as string,
      affinity,
    }));
}

function maxPositive(values: Iterable<number>): number {
  let max = 0;
  for (const v of values) if (v > max) max = v;
  return max;
}

interface TrackCandidate {
  key: string;
  track: CandidateTrack;
  artistKey: string;
  cooc: number;
  bestPlaylist?: { rel: number; seedKey?: string };
  sim: number;
  bestSim?: { v: number; seedKey: string };
  cf: number;
  bestCf?: { v: number; seedKey: string };
  personal: number;
  artist: number;
  pop: number;
  score: number;
  reason: string;
  arm: Arm;
  features: LtrFeatureValues;
}

/** 팔로우한 채널 플레이리스트의 가산점. 같은 채널의 n번째(점수순)는 FOLLOW_BOOST / n로 줄여, 한 채널이 목록을 독차지하지 않게 한다 */
export const FOLLOW_BOOST = 0.6;
/** 팔로우한 채널의 플레이리스트를 '새 플레이리스트'로 보는 기간 */
const FOLLOW_FRESH_DAYS = 14;

const authorNameOf = (pl: CandidatePlaylist) =>
  typeof pl.author === 'string' && pl.author.trim() ? pl.author.trim() : null;

export function recommend(input: EngineInput): EngineOutput {
  const trackLimit = input.trackLimit ?? 16;
  const playlistLimit = input.playlistLimit ?? 8;
  const profile = buildProfile(input);
  const coldStart = profile.positiveMass < COLD_START_MASS;
  const jitter = (id: string) =>
    (seededUnit(`${input.seed}:${id}`) - 0.5) * 0.08;

  const artistMax = maxPositive(profile.artistAff.values()) || 1;
  const artistScore = (aKey: string) =>
    Math.max(0, profile.artistAff.get(aKey) || 0) / artistMax;

  // 1) 플레이리스트 관련도: 내가 좋아한 곡·아티스트가 얼마나 들어 있는가
  const playlistRel = new Map<string, { rel: number; seedKey?: string }>();
  for (const pl of input.playlists) {
    let seedSum = 0;
    let topSeed: { key: string; aff: number } | undefined;
    const artistsSeen = new Set<string>();
    let artistSum = 0;
    for (const t of pl.tracks) {
      const key = trackKeyOf(t);
      const aff = Math.max(0, profile.trackAff.get(key) || 0);
      if (aff > 0) {
        seedSum += aff;
        if (!topSeed || aff > topSeed.aff) topSeed = { key, aff };
      }
      const aKey = artistKeyOf(t.custom_artist);
      if (aKey && !artistsSeen.has(aKey)) {
        artistsSeen.add(aKey);
        artistSum += artistScore(aKey);
      }
    }
    const size = Math.max(1, pl.tracks.length);
    const rel = (seedSum + 0.5 * artistSum) / Math.sqrt(size);
    playlistRel.set(pl.id, { rel, seedKey: topSeed?.key });
  }

  // 2) 인기도
  const popScore = new Map<string, number>();
  input.popular.forEach((t, i) => {
    const key = trackKeyOf(t);
    if (!key || popScore.has(key)) return;
    popScore.set(key, 1 - i / Math.max(1, input.popular.length));
  });

  // 3) 곡 후보 모으기
  const candidates = new Map<string, TrackCandidate>();
  const touch = (t: CandidateTrack): TrackCandidate | undefined => {
    const key = trackKeyOf(t);
    if (!key) return undefined;
    let c = candidates.get(key);
    if (!c) {
      const artistKey = artistKeyOf(t.custom_artist);
      c = {
        key,
        track: t,
        artistKey,
        cooc: 0,
        sim: 0,
        cf: 0,
        personal: 0,
        artist: artistScore(artistKey),
        pop: popScore.get(key) || 0,
        score: 0,
        reason: '',
        arm: 'popular',
        features: { cooc: 0, sim: 0, artist: 0, pop: 0, cf: 0 },
      };
      candidates.set(key, c);
    }
    return c;
  };

  for (const pl of input.playlists) {
    const info = playlistRel.get(pl.id);
    for (const t of pl.tracks) {
      const c = touch(t);
      if (!c || !info) continue;
      c.cooc += info.rel;
      // 자기 자신이 시드인 경우는 이유로 쓰지 않는다
      if (
        info.rel > 0 &&
        info.seedKey &&
        info.seedKey !== c.key &&
        (!c.bestPlaylist || info.rel > c.bestPlaylist.rel)
      ) {
        c.bestPlaylist = info;
      }
    }
  }
  input.popular.forEach((t) => touch(t));

  for (const group of input.similar || []) {
    const seedAff = Math.max(0, profile.trackAff.get(group.seedKey) || 0);
    if (seedAff <= 0) continue;
    for (const t of group.tracks) {
      const c = touch(t);
      if (!c) continue;
      const v = seedAff * (typeof t.match === 'number' ? t.match : 0.5);
      c.sim += v;
      if (!c.bestSim || v > c.bestSim.v)
        c.bestSim = { v, seedKey: group.seedKey };
    }
  }

  // 계절·기념일 태그 인기곡도 후보로 넣어 점수 재료(아티스트 취향·인기)를 같이 계산한다
  for (const occasion of input.occasions || []) {
    for (const t of occasion.tracks) touch(t);
  }

  for (const group of input.cf || []) {
    const seedAff = Math.max(0, profile.trackAff.get(group.seedKey) || 0);
    if (seedAff <= 0) continue;
    for (const t of group.tracks) {
      const c = touch(t);
      if (!c) continue;
      const v = seedAff * (typeof t.match === 'number' ? t.match : 0.5);
      c.cf += v;
      if (!c.bestCf || v > c.bestCf.v) c.bestCf = { v, seedKey: group.seedKey };
    }
  }

  const coocMax =
    maxPositive(Array.from(candidates.values(), (c) => c.cooc)) || 1;
  const cfMax = maxPositive(Array.from(candidates.values(), (c) => c.cf)) || 1;
  const simMax =
    maxPositive(Array.from(candidates.values(), (c) => c.sim)) || 1;

  for (const c of candidates.values()) {
    const cooc = c.cooc / coocMax;
    const sim = c.sim / simMax;
    const cf = c.cf / cfMax;
    c.features = { cooc, sim, artist: c.artist, pop: c.pop, cf };
    if (coldStart) {
      c.score = c.pop + 0.3 * cooc + jitter(c.key);
      c.reason = '지금 sofar에서 인기';
      c.arm = 'popular';
      continue;
    }
    const parts = [
      { kind: 'cooc', v: 0.35 * cooc },
      { kind: 'sim', v: 0.35 * sim },
      { kind: 'artist', v: 0.3 * c.artist },
      { kind: 'cf', v: 0.35 * cf },
    ];
    c.personal = parts.reduce((sum, part) => sum + part.v, 0);
    c.score = input.learnedWeights
      ? scoreWithWeights(input.learnedWeights, c.features) + jitter(c.key)
      : c.personal + 0.15 * c.pop + jitter(c.key);
    const top = parts.sort((a, b) => b.v - a.v)[0].kind;
    c.arm =
      c.personal <= 0
        ? 'popular'
        : top === 'sim'
          ? 'similar'
          : top === 'artist'
            ? 'artist'
            : top === 'cf'
              ? 'cf'
              : 'cooc';
    const coocSeed = c.bestPlaylist?.seedKey
      ? profile.trackTitle.get(c.bestPlaylist.seedKey)
      : undefined;
    const simSeed = c.bestSim
      ? profile.trackTitle.get(c.bestSim.seedKey)
      : undefined;
    const cfSeed = c.bestCf
      ? profile.trackTitle.get(c.bestCf.seedKey)
      : undefined;
    if (top === 'cf' && cfSeed) {
      c.reason = `'${cfSeed}' 리스너들이 함께 들은 곡`;
    } else if (top === 'sim' && simSeed) {
      c.reason = `${withJosa(`'${simSeed}'`, '과', '와')} 비슷한 곡`;
    } else if (top === 'artist' && c.artist > 0 && c.track.custom_artist) {
      const name = profile.artistName.get(c.artistKey) || c.track.custom_artist;
      c.reason = `자주 듣는 ${name}의 곡`;
    } else if (top === 'cooc' && coocSeed) {
      c.reason = `${withJosa(`'${coocSeed}'`, '과', '와')} 함께 담긴 곡`;
    } else {
      c.reason = '지금 sofar에서 인기';
    }
  }

  // 4) 곡 선택: 이미 아는 곡·넘긴 곡 제외, 아티스트 다양성 유지
  const pickedTracks: TrackCandidate[] = [];
  const perArtist = new Map<string, number>();
  const pickedKeys = new Set<string>();
  const identity = (c: TrackCandidate) =>
    songIdentityOf(c.track.custom_title, c.track.custom_artist) || c.key;
  const hiddenTracks = new Set(input.notInterested?.tracks || []);
  const canPick = (c: TrackCandidate) => {
    if (hiddenTracks.has(c.key)) return false;
    if (pickedKeys.has(identity(c))) return false;
    if (profile.known.has(identity(c))) return false;
    if ((profile.trackAff.get(c.key) || 0) < 0) return false;
    if (c.artistKey && (perArtist.get(c.artistKey) || 0) >= MAX_PER_ARTIST) {
      return false;
    }
    return true;
  };
  const pick = (c: TrackCandidate) => {
    pickedTracks.push(c);
    pickedKeys.add(identity(c));
    if (c.artistKey)
      perArtist.set(c.artistKey, (perArtist.get(c.artistKey) || 0) + 1);
  };

  // 취향 정보가 많을수록 개인화 자리를 늘리고, 나머지는 인기곡으로 채운다
  const confidence = coldStart
    ? 0
    : Math.min(0.85, 0.4 + profile.positiveMass * 0.2);
  const personalSorted = Array.from(candidates.values())
    .filter((c) => c.personal > 0)
    .sort((a, b) => b.score - a.score);
  const popularFirst = Array.from(candidates.values())
    .filter((c) => c.pop > 0)
    .sort(
      (a, b) => b.pop + jitter(`p${b.key}`) - (a.pop + jitter(`p${a.key}`)),
    );
  const pickAsPopular = (c: TrackCandidate) => {
    c.reason = '지금 sofar에서 인기';
    c.arm = 'popular';
    pick(c);
  };

  let armQuotas: Record<Arm, number> | undefined;
  const useBandit = Boolean(input.bandit) && !coldStart;

  if (useBandit) {
    // 2단계(밴딧): 팔마다 보상 비율을 뽑아 자리를 나눈다.
    // 개인화 팔(cooc·similar·artist·cf)은 취향 신뢰도만큼, 인기 팔은 나머지만큼 가중한다.
    const rng = createRng(`${input.seed}:bandit`);
    const thetas = sampleArmThetas(input.bandit?.stats || {}, rng);
    const pools: Record<Arm, TrackCandidate[]> = {
      cooc: personalSorted.filter((c) => c.arm === 'cooc'),
      similar: personalSorted.filter((c) => c.arm === 'similar'),
      artist: personalSorted.filter((c) => c.arm === 'artist'),
      cf: personalSorted.filter((c) => c.arm === 'cf'),
      popular: popularFirst,
    };
    const available = {
      cooc: pools.cooc.filter(canPick).length,
      similar: pools.similar.filter(canPick).length,
      artist: pools.artist.filter(canPick).length,
      cf: pools.cf.filter(canPick).length,
      popular: pools.popular.filter(canPick).length,
    };
    armQuotas = allocateSlots(
      trackLimit,
      {
        cooc: thetas.cooc * confidence,
        similar: thetas.similar * confidence,
        artist: thetas.artist * confidence,
        cf: thetas.cf * confidence,
        popular: thetas.popular * (1 - confidence),
      },
      available,
    );
    const byArm: Record<Arm, TrackCandidate[]> = {
      cooc: [],
      similar: [],
      artist: [],
      cf: [],
      popular: [],
    };
    const armOrder = (Object.keys(thetas) as Arm[]).sort(
      (x, y) => thetas[y] - thetas[x],
    );
    for (const arm of armOrder) {
      for (const c of pools[arm]) {
        if (byArm[arm].length >= armQuotas[arm]) break;
        if (!canPick(c)) continue;
        if (arm === 'popular') pickAsPopular(c);
        else pick(c);
        byArm[arm].push(c);
      }
    }
    // 아티스트 제한 등으로 못 채운 자리는 점수 순 → 인기 순으로 채운다
    const leftovers: TrackCandidate[] = [];
    for (const c of personalSorted) {
      if (pickedTracks.length >= trackLimit) break;
      if (canPick(c)) {
        pick(c);
        leftovers.push(c);
      }
    }
    for (const c of popularFirst) {
      if (pickedTracks.length >= trackLimit) break;
      if (canPick(c)) {
        pickAsPopular(c);
        leftovers.push(c);
      }
    }
    // 한 팔이 앞자리를 독차지하지 않게 고르게 펼친다 (위치 효과로 학습이 치우치지 않게)
    const spread = spreadEvenly([
      ...armOrder.map((arm) => byArm[arm]),
      leftovers,
    ]);
    pickedTracks.splice(0, pickedTracks.length, ...spread);
  } else {
    const personalSlots = Math.round(trackLimit * confidence);
    for (const c of personalSorted) {
      if (pickedTracks.length >= personalSlots) break;
      if (canPick(c)) pick(c);
    }
    for (const c of popularFirst) {
      if (pickedTracks.length >= trackLimit) break;
      if (canPick(c)) pickAsPopular(c);
    }
  }

  // 5) 플레이리스트 선택
  const relMax =
    maxPositive(Array.from(playlistRel.values(), (v) => v.rel)) || 1;
  const hiddenPlaylists = new Set(input.notInterested?.playlists || []);
  const ownedOut = input.playlists.filter(
    (pl) =>
      pl.tracks.length > 0 &&
      !hiddenPlaylists.has(pl.id) &&
      !(input.userId && pl.ownerId && pl.ownerId === input.userId),
  );
  const statsOf = (pl: CandidatePlaylist) => input.playlistStats?.[pl.id];
  const socialMax =
    maxPositive(ownedOut.map((pl) => socialScoreOf(statsOf(pl)))) || 1;
  const popInPlaylist = (pl: CandidatePlaylist) => {
    let sum = 0;
    for (const t of pl.tracks) sum += popScore.get(trackKeyOf(t)) || 0;
    return sum / Math.sqrt(Math.max(1, pl.tracks.length));
  };
  const popPlMax = maxPositive(ownedOut.map(popInPlaylist)) || 1;

  // 팔로우한 채널의 공유 플레이리스트 (익명 공유는 채널과 연결하지 않으므로 제외)
  const followedOwners = new Set(input.followedOwners || []);
  const isFollowedPlaylist = (pl: CandidatePlaylist) =>
    pl.kind === 'shared' &&
    !pl.anonymous &&
    !!pl.ownerId &&
    followedOwners.has(pl.ownerId);

  const baseScored = ownedOut.map((pl) => {
    const info = playlistRel.get(pl.id);
    const rel = (info?.rel || 0) / relMax;
    const pop = popInPlaylist(pl) / popPlMax;
    const social = socialScoreOf(statsOf(pl)) / socialMax;
    const score = coldStart
      ? 0.5 * pop + 0.5 * social + jitter(pl.id) * 3
      : 0.6 * rel + 0.2 * pop + 0.2 * social + jitter(pl.id);
    let reason = '많이 듣는 플레이리스트';
    if (!coldStart && rel > 0.15 && info?.seedKey) {
      const seedTitle = profile.trackTitle.get(info.seedKey);
      if (seedTitle)
        reason = `${withJosa(`'${seedTitle}'`, '이', '가')} 담긴 플레이리스트`;
    } else if (social > 0.6 && (statsOf(pl)?.likes || 0) > 0) {
      reason = '리스너들이 좋아하는 플레이리스트';
    }
    return { pl, score, reason };
  });

  // 팔로우 가산점: 채널별로 점수순 n번째 플레이리스트에 FOLLOW_BOOST / n
  if (followedOwners.size > 0) {
    const byOwner = new Map<string, typeof baseScored>();
    for (const s of baseScored) {
      if (!isFollowedPlaylist(s.pl)) continue;
      const list = byOwner.get(s.pl.ownerId as string) || [];
      list.push(s);
      byOwner.set(s.pl.ownerId as string, list);
    }
    for (const list of byOwner.values()) {
      list
        .sort((a, b) => b.score - a.score)
        .forEach((s, i) => {
          s.score += FOLLOW_BOOST / (i + 1);
          const name = authorNameOf(s.pl);
          if (name) s.reason = `팔로우하는 ${name}님의 플레이리스트`;
        });
    }
  }
  const scoredPlaylists = baseScored.sort((a, b) => b.score - a.score);

  const pickedPlaylists: {
    pl: CandidatePlaylist;
    score: number;
    reason: string;
  }[] = [];
  const pickedPlIds = new Set<string>();
  // 새로 공유된 플레이리스트 자리: 만든 사람에게도 노출 기회를 준다
  const freshSlots = Math.min(2, Math.max(1, Math.round(playlistLimit * 0.2)));
  for (const s of scoredPlaylists) {
    if (pickedPlaylists.length >= playlistLimit - freshSlots) break;
    pickedPlaylists.push(s);
    pickedPlIds.add(s.pl.id);
  }
  // 팔로우한 채널의 새 플레이리스트가 먼저, 그다음 최근 좋아요를 받은 것, 그다음 최근에 공유/추가된 순
  const isFollowedFresh = (pl: CandidatePlaylist) =>
    isFollowedPlaylist(pl) &&
    input.now - (Date.parse(pl.createdAt || '') || 0) <
      FOLLOW_FRESH_DAYS * DAY_MS;
  const fresh = ownedOut
    .filter((pl) => isRecommendTabPlaylist(pl) && !pickedPlIds.has(pl.id))
    .sort(
      (a, b) =>
        Number(isFollowedFresh(b)) - Number(isFollowedFresh(a)) ||
        (statsOf(b)?.likes_14d || 0) - (statsOf(a)?.likes_14d || 0) ||
        (Date.parse(b.createdAt || '') || 0) -
          (Date.parse(a.createdAt || '') || 0),
    );
  const freshReason = (pl: CandidatePlaylist) => {
    const name = authorNameOf(pl);
    if (isFollowedFresh(pl) && name)
      return `팔로우하는 ${name}님의 새 플레이리스트`;
    if ((statsOf(pl)?.likes_14d || 0) > 0)
      return '요즘 좋아요를 받는 플레이리스트';
    return pl.kind === 'curated'
      ? '새로 추가된 큐레이션'
      : '새로 공유된 플레이리스트';
  };
  for (const pl of fresh) {
    if (pickedPlaylists.length >= playlistLimit) break;
    pickedPlaylists.push({ pl, score: 0, reason: freshReason(pl) });
    pickedPlIds.add(pl.id);
  }
  for (const s of scoredPlaylists) {
    if (pickedPlaylists.length >= playlistLimit) break;
    if (pickedPlIds.has(s.pl.id)) continue;
    pickedPlaylists.push(s);
    pickedPlIds.add(s.pl.id);
  }

  // 6) 섞어서 내보내기: 플레이리스트 1개 뒤에 곡 2개
  const trackItems: RecommendationItem[] = pickedTracks.map((c) => ({
    id: `track:${c.key}`,
    type: 'track',
    itemId: c.key,
    reason: c.reason,
    arm: c.arm,
    features: c.features,
    score: Number(c.score.toFixed(4)),
    track: c.track,
  }));
  const playlistItems: RecommendationItem[] = pickedPlaylists.map((s) => ({
    id: `${s.pl.kind}:${s.pl.id}`,
    type: 'playlist',
    itemId: s.pl.id,
    playlistKind: s.pl.kind,
    reason: s.reason,
    score: Number(s.score.toFixed(4)),
    playlist: s.pl,
  }));

  const items: RecommendationItem[] = [];
  let ti = 0;
  let pi = 0;
  while (ti < trackItems.length || pi < playlistItems.length) {
    if (pi < playlistItems.length) items.push(playlistItems[pi++]);
    for (let k = 0; k < 2 && ti < trackItems.length; k++)
      items.push(trackItems[ti++]);
  }

  const { shelves, shelfItems } = buildShelves({
    freshReason,
    coldStart,
    profile,
    candidates,
    similar: input.similar || [],
    cf: input.cf || [],
    pickedTracks,
    popularFirst,
    scoredPlaylists,
    fresh,
    hiddenTracks,
    hiddenPlaylists,
    playlists: input.playlists,
    occasions: input.occasions || [],
    items,
    statsOf,
  });

  return {
    algo: coldStart
      ? ALGO_COLD
      : useBandit && input.learnedWeights
        ? ALGO_LTR
        : useBandit
          ? ALGO_BANDIT
          : ALGO_VERSION,
    coldStart,
    items,
    shelves,
    shelfItems,
    ...(armQuotas ? { armQuotas } : {}),
  };
}

const SHELF_MIN_TRACKS = 4;
const SHELF_MAX = 12;
/** 홈에 보여 줄 곡 목록 최대 수 (너무 많으면 복잡해 보인다) */
const MAX_TRACK_SHELVES = 5;
/** 추천 플레이리스트(사용자 공유): 취향순 앞자리 수, 그 뒤에 끼우는 새 플레이리스트 수, 전체 최대 수 */
const LISTENER_TOP = 8;
const LISTENER_FRESH = 4;
const LISTENER_MAX = 16;
/** 공유·외부 피드 플레이리스트가 이보다 적으면 sofar 플레이리스트(장르·테마)를 취향순으로 채운다. 웹은 12개 미만이면 장르 탭을 먼저 연다 (MIN_RECOMMENDED_DEFAULT) */
const LISTENER_FILL_MIN = 12;

interface ShelfContext {
  coldStart: boolean;
  profile: Profile;
  candidates: Map<string, TrackCandidate>;
  similar: SimilarGroup[];
  cf: SimilarGroup[];
  pickedTracks: TrackCandidate[];
  popularFirst: TrackCandidate[];
  scoredPlaylists: { pl: CandidatePlaylist; score: number; reason: string }[];
  fresh: CandidatePlaylist[];
  hiddenTracks: Set<string>;
  hiddenPlaylists: Set<string>;
  /** 전체 플레이리스트 후보 (계절 플레이리스트를 찾는 데 쓴다) */
  playlists: CandidatePlaylist[];
  occasions: SeasonalInput[];
  /** 섞인 추천 목록 (바꾸지 않는다) */
  items: RecommendationItem[];
  statsOf: (pl: CandidatePlaylist) => PlaylistStats | undefined;
  /** '새 플레이리스트' 자리의 추천 이유 (팔로우한 채널의 새 것 → 최근 좋아요 → 새로 공유/추가) */
  freshReason: (pl: CandidatePlaylist) => string;
}

const isRecommendTabPlaylist = (pl: CandidatePlaylist) =>
  pl.kind === 'shared' ||
  (pl.kind === 'curated' &&
    (pl.recommendTab === true || pl.source === 'curation_feed'));

/**
 * 홈에 보여 줄 목록(선반)을 나눈다. 앞에 올수록 클릭으로 이어질 가능성이 큰 목록이다.
 *
 * 곡 목록 (최대 5줄, 같은 종류는 2줄까지)
 *   개인화: 자주 듣는 아티스트 → 계절·기념일(기간 중일 때) → 가장 좋아한 곡과 비슷한 곡
 *           → 취향 저격 믹스 → 지금 인기(안 들어 본 곡) → 두 번째 아티스트 → 두 번째 기준 곡
 *   감상 기록이 없으면: 계절·기념일 → 지금 인기
 * 플레이리스트 목록('listeners', 홈 플레이리스트 섹션의 '추천' 탭):
 *   사용자가 공유한 플레이리스트와, sofar 플레이리스트 중 추천 분류·'추천 탭에도 노출'·외부 피드 큐레이션(curation_feed). 취향순 앞 8개 → 새로 공유/추가된 것 4개 → 나머지 취향순
 *   (sofar가 직접 만든 플레이리스트는 장르·테마 탭에 있으므로 보통은 넣지 않는다.
 *   단, 위 플레이리스트가 LISTENER_FILL_MIN개보다 적으면 취향순으로 뒤에 채운다)
 *
 * 앞 목록에 나온 곡은 뒤 목록에 다시 넣지 않는다. 너무 짧은 목록은 만들지 않는다.
 * 목록에만 쓰인 곡·플레이리스트는 shelfItems로 따로 돌려준다 (items는 그대로 둔다).
 */
function buildShelves(ctx: ShelfContext): {
  shelves: RecommendationShelf[];
  shelfItems: RecommendationItem[];
} {
  const { profile, candidates } = ctx;
  const itemById = new Map(ctx.items.map((item) => [item.id, item]));
  const shelfItems: RecommendationItem[] = [];
  const usedTracks = new Set<string>();
  const usedPlaylists = new Set<string>();
  const identity = (c: TrackCandidate) =>
    songIdentityOf(c.track.custom_title, c.track.custom_artist) || c.key;
  const notDisliked = (c: TrackCandidate) =>
    !ctx.hiddenTracks.has(c.key) && (profile.trackAff.get(c.key) || 0) >= 0;
  const isNew = (c: TrackCandidate) => !profile.known.has(identity(c));

  const trackItem = (c: TrackCandidate, reason: string, arm?: Arm) => {
    const id = `track:${c.key}`;
    let item = itemById.get(id);
    if (!item) {
      item = {
        id,
        type: 'track',
        itemId: c.key,
        reason,
        arm,
        features: c.features,
        score: Number(c.score.toFixed(4)),
        track: c.track,
      };
      itemById.set(id, item);
      shelfItems.push(item);
    }
    return item;
  };
  const playlistItem = (pl: CandidatePlaylist, reason: string, score = 0) => {
    const id = `${pl.kind}:${pl.id}`;
    let item = itemById.get(id);
    if (!item) {
      item = {
        id,
        type: 'playlist',
        itemId: pl.id,
        playlistKind: pl.kind,
        reason,
        score: Number(score.toFixed(4)),
        playlist: pl,
      };
      itemById.set(id, item);
      shelfItems.push(item);
    }
    return item;
  };

  /** 후보 중에서 아직 안 쓴 곡을 골라 목록을 만든다 (아티스트당 최대 perArtist곡) */
  const trackShelf = (
    id: string,
    title: string,
    pool: TrackCandidate[],
    toItem: (c: TrackCandidate) => RecommendationItem,
    perArtist = MAX_PER_ARTIST,
  ): RecommendationShelf | null => {
    const chosen: TrackCandidate[] = [];
    const seen = new Set<string>();
    const artistCount = new Map<string, number>();
    for (const c of pool) {
      if (chosen.length >= SHELF_MAX) break;
      const key = identity(c);
      if (usedTracks.has(key) || seen.has(key) || !notDisliked(c)) continue;
      if (c.artistKey && (artistCount.get(c.artistKey) || 0) >= perArtist)
        continue;
      chosen.push(c);
      seen.add(key);
      if (c.artistKey)
        artistCount.set(c.artistKey, (artistCount.get(c.artistKey) || 0) + 1);
    }
    if (chosen.length < SHELF_MIN_TRACKS) return null;
    for (const key of seen) usedTracks.add(key);
    return {
      id,
      title,
      type: 'track',
      itemIds: chosen.map((c) => toItem(c).id),
    };
  };

  const playlistShelf = (
    id: string,
    title: string,
    pool: { pl: CandidatePlaylist; reason: string; score?: number }[],
    limit: number,
  ): RecommendationShelf | null => {
    const chosen: typeof pool = [];
    for (const s of pool) {
      if (chosen.length >= limit) break;
      if (usedPlaylists.has(s.pl.id)) continue;
      usedPlaylists.add(s.pl.id);
      chosen.push(s);
    }
    if (chosen.length === 0) return null;
    return {
      id,
      title,
      type: 'playlist',
      itemIds: chosen.map((s) => playlistItem(s.pl, s.reason, s.score).id),
    };
  };

  // 자주 듣는 아티스트: 아직 안 들어 본 곡을 먼저, 이미 아는 곡으로 채운다
  const topArtists = Array.from(profile.artistAff.entries())
    .filter(([key, aff]) => key && aff > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const artistShelf = (artistKey: string) => {
    const name = profile.artistName.get(artistKey);
    if (!name) return null;
    const pool = Array.from(candidates.values())
      .filter((c) => c.artistKey === artistKey)
      .sort(
        (a, b) =>
          Number(isNew(b)) - Number(isNew(a)) ||
          b.score + b.pop - (a.score + a.pop),
      );
    return trackShelf(
      `artist:${artistKey}`,
      `자주 듣는 ${name}의 곡`,
      pool,
      (c) => trackItem(c, `자주 듣는 ${name}의 곡`, 'artist'),
      SHELF_MAX,
    );
  };

  // 좋아한 곡과 비슷한 곡: Last.fm 유사곡 + 같은 곡을 들은 리스너들이 함께 들은 곡
  const bySeed = new Map<string, Map<string, number>>();
  for (const group of [...ctx.similar, ...ctx.cf]) {
    const scores = bySeed.get(group.seedKey) || new Map<string, number>();
    for (const t of group.tracks) {
      const key = trackKeyOf(t);
      if (!key) continue;
      const v = typeof t.match === 'number' ? t.match : 0.5;
      scores.set(key, Math.max(scores.get(key) || 0, v));
    }
    bySeed.set(group.seedKey, scores);
  }
  // 외부 데이터가 없거나 적어도 채워지도록, 좋아한 곡과 같은 플레이리스트에 담긴 곡을 약하게(0.4) 더한다.
  // 외부(Deezer 라디오)·함께 들은 곡보다 뒤에 오고, 여러 플레이리스트에 같이 담길수록 조금씩 올라간다
  for (const pl of ctx.playlists) {
    const keys = pl.tracks.map((t) => trackKeyOf(t)).filter(Boolean);
    const seedsHere = keys.filter((k) => (profile.trackAff.get(k) || 0) > 0);
    if (seedsHere.length === 0) continue;
    for (const seedKey of seedsHere) {
      const scores = bySeed.get(seedKey) || new Map<string, number>();
      for (const key of keys) {
        if (key === seedKey) continue;
        const prev = scores.get(key) || 0;
        scores.set(
          key,
          prev >= 0.4 ? Math.max(prev, Math.min(0.49, prev + 0.03)) : 0.4,
        );
      }
      bySeed.set(seedKey, scores);
    }
  }
  const topSeeds = Array.from(profile.trackAff.entries())
    .filter(
      ([key, aff]) => aff > 0 && bySeed.has(key) && profile.trackTitle.has(key),
    )
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([key]) => key);
  const similarShelf = (seedKey: string) => {
    const seedTitle = profile.trackTitle.get(seedKey) as string;
    const scores = bySeed.get(seedKey) as Map<string, number>;
    const pool = Array.from(scores.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([key]) => candidates.get(key))
      .filter(
        (c): c is TrackCandidate => Boolean(c) && isNew(c as TrackCandidate),
      )
      .filter((c) => c.key !== seedKey);
    const title = `${withJosa(`'${seedTitle}'`, '과', '와')} 비슷한 곡`;
    return trackShelf(`similar:${seedKey}`, title, pool, (c) =>
      trackItem(c, title, c.cf > c.sim ? 'cf' : 'similar'),
    );
  };

  const shelves: RecommendationShelf[] = [];
  const push = (shelf: RecommendationShelf | null) => {
    if (shelf) shelves.push(shelf);
  };
  const nextArtist = () => {
    while (topArtists.length > 0) {
      const shelf = artistShelf(topArtists.shift()![0]);
      if (shelf) return shelf;
    }
    return null;
  };
  const nextSimilar = () => {
    while (topSeeds.length > 0) {
      const shelf = similarShelf(topSeeds.shift()!);
      if (shelf) return shelf;
    }
    return null;
  };

  const popularPool = ctx.popularFirst.filter(isNew);
  const popularShelf = () =>
    trackShelf('popular', '지금 sofar에서 인기', popularPool, (c) =>
      trackItem(c, '지금 sofar에서 인기', 'popular'),
    );
  const freshPool = ctx.fresh.map((pl) => ({
    pl,
    reason: ctx.freshReason(pl),
  }));

  const listenerShelf = () => {
    const scored = ctx.scoredPlaylists.filter((s) =>
      isRecommendTabPlaylist(s.pl),
    );
    const pool = [
      ...scored.slice(0, LISTENER_TOP),
      ...freshPool.slice(0, LISTENER_FRESH),
      ...scored.slice(LISTENER_TOP),
      ...freshPool.slice(LISTENER_FRESH),
    ];
    // 공유된 플레이리스트가 아직 적으면 목록이 비어 보이지 않도록 sofar 플레이리스트를 취향순으로 뒤에 채운다
    const listenerCount = new Set(pool.map((s) => s.pl.id)).size;
    const fill =
      listenerCount < LISTENER_FILL_MIN
        ? ctx.scoredPlaylists
            .filter(
              (s) =>
                !isRecommendTabPlaylist(s.pl) &&
                !s.pl.season &&
                !usedPlaylists.has(s.pl.id),
            )
            .slice(0, LISTENER_FILL_MIN - listenerCount)
        : [];
    return playlistShelf(
      'listeners',
      '추천 플레이리스트',
      [...pool, ...fill],
      LISTENER_MAX,
    );
  };

  // 계절·기념일: 기간 중인 sofar 큐레이션(크리스마스 등). 겹치면 기간이 짧은(더 특별한) 것부터.
  // 곡 순서는 자주 듣는 아티스트 → 안 들어 본 곡 → 원래 순서로 사람마다 다르게 보여 준다.
  // 밴딧 팔이 아니라서 arm은 비워 둔다 (팔별 성과 집계에서 빠진다)
  const seasonal = ctx.playlists
    .filter(
      (pl) =>
        pl.kind === 'curated' && pl.season && !ctx.hiddenPlaylists.has(pl.id),
    )
    .sort(
      (a, b) =>
        seasonLengthDays(a.season as SeasonWindow) -
        seasonLengthDays(b.season as SeasonWindow),
    );
  const seasonShelf = () => {
    for (const pl of seasonal) {
      const ranked = pl.tracks
        .map((t, i) => ({ c: candidates.get(trackKeyOf(t)), i }))
        .filter((x): x is { c: TrackCandidate; i: number } => Boolean(x.c))
        .sort(
          (a, b) =>
            b.c.artist - a.c.artist ||
            Number(isNew(b.c)) - Number(isNew(a.c)) ||
            a.i - b.i,
        )
        .map((x) => x.c);
      const shelf = trackShelf(`season:${pl.id}`, pl.title, ranked, (c) =>
        trackItem(c, pl.title),
      );
      if (shelf) return shelf;
    }
    // 관리자 플레이리스트가 없으면 날짜에 맞춰 자동으로: sofar에 있는 곡 중 제목이 맞는 곡 + Last.fm 태그 인기곡.
    // 순서: 자주 듣는 아티스트 → sofar에 있는 곡(국내 곡이 많다) → 인기 → 태그 순위
    for (const occasion of ctx.occasions) {
      const pool = new Map<
        string,
        { c: TrackCandidate; local: boolean; i: number }
      >();
      for (const c of candidates.values()) {
        if (titleMatchesOccasion(c.track.custom_title, occasion)) {
          pool.set(c.key, { c, local: true, i: 0 });
        }
      }
      occasion.tracks.forEach((t, i) => {
        const c = candidates.get(trackKeyOf(t));
        if (c && !pool.has(c.key)) pool.set(c.key, { c, local: false, i });
      });
      const ranked = Array.from(pool.values())
        .sort(
          (a, b) =>
            b.c.artist - a.c.artist ||
            Number(b.local) - Number(a.local) ||
            b.c.pop - a.c.pop ||
            a.i - b.i,
        )
        .map((x) => x.c);
      const shelf = trackShelf(
        `season:${occasion.id}`,
        occasion.title,
        ranked,
        (c) => trackItem(c, occasion.title),
      );
      if (shelf) return shelf;
    }
    return null;
  };

  const mixShelf = () =>
    trackShelf(
      'mix',
      '취향 저격 추천',
      ctx.pickedTracks.filter((c) => c.arm !== 'popular'),
      (c) => trackItem(c, c.reason, c.arm),
    );

  // 우선순위대로 만들다가 5줄이 차면 멈춘다. 비거나 너무 짧은 목록은 건너뛴다
  const plan = ctx.coldStart
    ? [seasonShelf, popularShelf]
    : [
        nextArtist,
        seasonShelf,
        nextSimilar,
        mixShelf,
        popularShelf,
        nextArtist,
        nextSimilar,
      ];
  for (const make of plan) {
    if (shelves.length >= MAX_TRACK_SHELVES) break;
    push(make());
  }
  push(listenerShelf());
  return { shelves, shelfItems };
}
