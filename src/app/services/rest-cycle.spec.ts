import { Unit, WorkTimeSystem } from '../models/schedule.models';
import { addDays, countsAsRest, getRestPeriods, measureRest } from './rest-cycle';

const unit = (system: WorkTimeSystem, start = '2026-01-05') =>
  ({ work_time_system: system, cycle_start_date: start }) as Unit;
const ranges = (u: Unit, kind: string) =>
  getRestPeriods(u, '2026-10-01', '2026-10-31')
    .filter((p) => p.kind === kind)
    .map((p) => `${p.dates[0]}~${p.dates.at(-1)} ${p.required}`);

describe('rest-cycle', () => {
  it('四週制：每四週 8 日例假與休息日，每二週 2 日例假', () => {
    expect(ranges(unit('4'), 'rest')).toEqual([
      '2026-09-14~2026-10-11 8',
      '2026-10-12~2026-11-08 8',
    ]);
    expect(ranges(unit('4'), 'regular')).toEqual([
      '2026-09-28~2026-10-11 2',
      '2026-10-12~2026-10-25 2',
      '2026-10-26~2026-11-08 2',
    ]);
  });

  it.each<[WorkTimeSystem, number, number, number]>([
    ['G', 7, 2, 7],
    ['2', 14, 4, 7],
    ['8', 56, 16, 7],
  ])('%s 制的週期長度與天數', (system, days, required, regularDays) => {
    const periods = getRestPeriods(unit(system), '2026-10-01', '2026-10-31');
    expect(periods.find((p) => p.kind === 'rest')).toMatchObject({ required });
    expect(periods.find((p) => p.kind === 'rest')!.dates).toHaveLength(days);
    expect(periods.find((p) => p.kind === 'regular')).toMatchObject({ required: 1 });
    expect(periods.find((p) => p.kind === 'regular')!.dates).toHaveLength(regularDays);
  });

  it('起始日在本月之後或沒有設定時，仍能推算週期', () => {
    expect(ranges(unit('4', '2026-11-09'), 'rest')).toEqual(ranges(unit('4'), 'rest'));
    expect(ranges(unit('G', ''), 'rest')[0]).toBe('2026-09-28~2026-10-04 2'); // 週一開始
  });

  it('特休、國定假日與其他假別不計入', () => {
    expect((['R', 'S', 'H', 'A', 'O', null] as const).map((t) => countsAsRest('rest', t))).toEqual([
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(countsAsRest('regular', 'S')).toBe(false);
  });

  it('區分確定不足與進度落後', () => {
    const period = { kind: 'rest', required: 8, days: 28 } as const;
    expect(measureRest(period, 7, 0)).toEqual({ missing: 1, behind: 0 });
    expect(measureRest(period, 5, 2)).toEqual({ missing: 1, behind: 0 });
    expect(measureRest(period, 3, 7)).toEqual({ missing: 0, behind: 3 }); // 剩 7 天，正常再排 2 日
    expect(measureRest(period, 6, 7)).toEqual({ missing: 0, behind: 0 });
  });

  it('日期加減可跨月跨年', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });
});
