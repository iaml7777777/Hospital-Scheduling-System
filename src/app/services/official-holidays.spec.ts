import { OFFICIAL_HOLIDAYS } from './official-holidays';

describe('OFFICIAL_HOLIDAYS', () => {
  const weekday = (date: string) => new Date(`${date}T00:00:00`).getDay();
  const isWeekend = (date: string) => weekday(date) === 0 || weekday(date) === 6;
  const datesOf = (year: string, isSubstitute: boolean) =>
    OFFICIAL_HOLIDAYS.filter(
      (h) => h.holiday_date.startsWith(year) && !!h.is_substitute === isSubstitute,
    ).map((h) => h.holiday_date);

  it('依日期排序且沒有重複', () => {
    const dates = OFFICIAL_HOLIDAYS.map((h) => h.holiday_date);
    expect(dates).toEqual([...new Set(dates)].sort());
  });

  // 2027 年多一天：2028-01-01 是星期六，補假在 2027-12-31
  it.each([
    ['2026', 0],
    ['2027', 1],
  ])('%s 年落在週末的國定假日都有補假，補假都在平日', (year, extra) => {
    const substitutes = datesOf(year, true);
    expect(substitutes).toHaveLength(datesOf(year, false).filter(isWeekend).length + extra);
    expect(substitutes.filter(isWeekend)).toEqual([]);
  });
});
