/**
 * 계절·기념일 큐레이션의 노출 기간.
 * 매년 반복되도록 연도 없이 'MM-DD'로 저장한다 (예: 12-01 ~ 12-26).
 * 시작이 끝보다 늦으면 해를 넘기는 기간이다 (예: 12-20 ~ 01-05).
 * 날짜는 한국 시간 기준으로 판단한다.
 */

const MONTH_DAY = /^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/** 'MM-DD' 형식이면 그대로, 아니면 null */
export function parseMonthDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  return MONTH_DAY.test(v) ? v : null;
}

/** 한국 시간 기준 오늘의 'MM-DD' */
export function monthDayInKst(now: number): string {
  const kst = new Date(now + 9 * 3600 * 1000);
  const mm = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(kst.getUTCDate()).padStart(2, '0');
  return `${mm}-${dd}`;
}

export interface SeasonWindow {
  start: string;
  end: string;
}

/** 시작·끝이 둘 다 맞는 형식일 때만 기간으로 본다 */
export function seasonOf(start: unknown, end: unknown): SeasonWindow | null {
  const s = parseMonthDay(start);
  const e = parseMonthDay(end);
  return s && e ? { start: s, end: e } : null;
}

export function isInSeason(season: SeasonWindow, now: number): boolean {
  const today = monthDayInKst(now);
  if (season.start <= season.end) {
    return today >= season.start && today <= season.end;
  }
  return today >= season.start || today <= season.end;
}

/** 기간 길이(일, 대략). 여러 기간이 겹치면 짧은(더 특별한) 쪽을 먼저 쓴다 */
export function seasonLengthDays(season: SeasonWindow): number {
  const toDay = (md: string) => {
    const [m, d] = md.split('-').map(Number);
    return (m - 1) * 31 + d;
  };
  const diff = toDay(season.end) - toDay(season.start);
  return diff >= 0 ? diff + 1 : diff + 12 * 31 + 1;
}

/**
 * 날짜에 따라 자동으로 보여 주는 계절·기념일 곡 목록.
 * 관리자가 따로 만들지 않아도 기간이 되면 홈 곡 목록에 한 줄 생긴다.
 * - queries: Deezer 플레이리스트 검색어. 여러 플레이리스트에 함께 담긴 곡으로 채운다
 * - keywords: sofar에 이미 있는 곡(차트·플레이리스트) 중 제목에 들어 있으면 함께 넣는다 (국내 곡)
 * 기간이 겹치면 짧은(더 특별한) 쪽을 먼저 쓴다.
 */
export interface SeasonalOccasion {
  id: string;
  title: string;
  season: SeasonWindow;
  queries: string[];
  keywords: string[];
}

export const SEASONAL_OCCASIONS: SeasonalOccasion[] = [
  {
    id: 'christmas',
    title: '크리스마스 곡',
    season: { start: '12-01', end: '12-25' },
    queries: ['크리스마스 캐롤', 'christmas'],
    keywords: [
      'christmas',
      'xmas',
      '크리스마스',
      '캐럴',
      '캐롤',
      'carol',
      'santa',
      '산타',
      'jingle',
      'mistletoe',
      'silent night',
    ],
  },
  {
    id: 'valentine',
    title: '발렌타인데이에 듣는 곡',
    season: { start: '02-07', end: '02-14' },
    queries: ['발렌타인데이', 'valentine love songs'],
    keywords: ['valentine', '발렌타인'],
  },
  {
    id: 'halloween',
    title: '할로윈 분위기',
    season: { start: '10-24', end: '10-31' },
    queries: ['halloween'],
    keywords: ['halloween', '할로윈'],
  },
  {
    id: 'winter',
    title: '겨울에 듣기 좋은 곡',
    season: { start: '12-26', end: '02-28' },
    queries: ['겨울 노래', 'winter songs'],
    keywords: ['winter', '겨울', 'snow', '첫눈', '눈사람', 'december'],
  },
  {
    id: 'spring',
    title: '봄에 듣기 좋은 곡',
    season: { start: '03-01', end: '05-31' },
    queries: ['봄 노래', 'spring songs'],
    keywords: ['spring', '봄날', '봄이', '봄바람', '벚꽃', 'cherry blossom'],
  },
  {
    id: 'summer',
    title: '여름 노래',
    season: { start: '06-01', end: '08-31' },
    queries: ['여름 노래', 'summer hits'],
    keywords: ['summer', '여름', '바캉스', 'beach'],
  },
  {
    id: 'autumn',
    title: '가을 감성 곡',
    season: { start: '09-01', end: '11-30' },
    queries: ['가을 노래', 'autumn songs'],
    keywords: ['autumn', '가을', '낙엽', 'october', 'november'],
  },
];

/** 오늘(한국 시간) 해당하는 기념일·계절. 기간이 짧은 것부터 */
export function activeOccasions(now: number): SeasonalOccasion[] {
  return SEASONAL_OCCASIONS.filter((o) => isInSeason(o.season, now)).sort(
    (a, b) => seasonLengthDays(a.season) - seasonLengthDays(b.season),
  );
}

/** 곡 제목에 기념일 키워드가 들어 있는지 (대소문자 무시) */
export function titleMatchesOccasion(
  title: string | null | undefined,
  occasion: Pick<SeasonalOccasion, 'keywords'>,
): boolean {
  const t = (title || '').toLowerCase();
  return Boolean(t) && occasion.keywords.some((k) => t.includes(k));
}
