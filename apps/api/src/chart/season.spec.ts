import {
  activeOccasions,
  titleMatchesOccasion,
  isInSeason,
  monthDayInKst,
  parseMonthDay,
  seasonLengthDays,
  seasonOf,
} from './season';

const at = (iso: string) => Date.parse(iso);

describe('season', () => {
  it('accepts only MM-DD', () => {
    expect(parseMonthDay('12-01')).toBe('12-01');
    expect(parseMonthDay(' 02-14 ')).toBe('02-14');
    expect(parseMonthDay('2026-12-01')).toBeNull();
    expect(parseMonthDay('13-01')).toBeNull();
    expect(parseMonthDay('12-32')).toBeNull();
    expect(parseMonthDay(null)).toBeNull();
    expect(seasonOf('12-01', '')).toBeNull();
  });

  it('uses Korean time', () => {
    // 11/30 15:00 UTC = 12/1 00:00 KST
    expect(monthDayInKst(at('2026-11-30T15:00:00Z'))).toBe('12-01');
    expect(monthDayInKst(at('2026-11-30T14:59:00Z'))).toBe('11-30');
  });

  it('checks a window inside one year', () => {
    const xmas = { start: '12-01', end: '12-26' };
    expect(isInSeason(xmas, at('2026-12-02T03:00:00Z'))).toBe(true);
    expect(isInSeason(xmas, at('2026-12-26T10:00:00Z'))).toBe(true);
    expect(isInSeason(xmas, at('2026-12-27T10:00:00Z'))).toBe(false);
    expect(isInSeason(xmas, at('2026-07-01T00:00:00Z'))).toBe(false);
  });

  it('checks a window that crosses the new year', () => {
    const winter = { start: '12-20', end: '01-05' };
    expect(isInSeason(winter, at('2026-12-31T00:00:00Z'))).toBe(true);
    expect(isInSeason(winter, at('2027-01-03T00:00:00Z'))).toBe(true);
    expect(isInSeason(winter, at('2027-01-10T00:00:00Z'))).toBe(false);
    expect(seasonLengthDays(winter)).toBeGreaterThan(
      seasonLengthDays({ start: '02-14', end: '02-14' }),
    );
  });

  it('picks the occasion for today, most specific first', () => {
    const ids = (iso: string) => activeOccasions(at(iso)).map((o) => o.id);
    expect(ids('2026-12-02T03:00:00Z')).toEqual(['christmas']);
    expect(ids('2026-12-30T03:00:00Z')).toEqual(['winter']);
    expect(ids('2027-02-10T03:00:00Z')).toEqual(['valentine', 'winter']);
    expect(ids('2026-07-10T03:00:00Z')).toEqual(['summer']);
  });

  it('matches titles by keyword', () => {
    const [xmas] = activeOccasions(at('2026-12-02T03:00:00Z'));
    expect(titleMatchesOccasion('Last Christmas', xmas)).toBe(true);
    expect(titleMatchesOccasion('크리스마스니까', xmas)).toBe(true);
    expect(titleMatchesOccasion('좋은 날', xmas)).toBe(false);
  });
});
