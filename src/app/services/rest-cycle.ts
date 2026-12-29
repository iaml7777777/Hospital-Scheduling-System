import { OffType, Unit } from '../models/schedule.models';
import { WORK_TIME_RULES } from './legal-limits';

/** rest = 例假加休息日合計；regular = 只算例假 */
export type RestKind = 'rest' | 'regular';

/** 沒有設定週期起始日時，以週一為起點 (1970-01-05) */
const DEFAULT_CYCLE_START = '1970-01-05';

/** 每少一天的扣分：確定不足，以及進度落後 */
export const REST_SHORTAGE_PENALTY = 1000;
export const REST_BEHIND_PENALTY = 100;
/** 同一班別未連續滿最少天數就換班，每次的扣分 */
export const SHORT_STREAK_PENALTY = 15;

/** 一段法定週期，可能橫跨前後月份 */
export interface RestPeriod {
  kind: RestKind;
  dates: string[];
  required: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const toDayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;

export function addDays(date: string, days: number): string {
  return new Date((toDayNumber(date) + days) * DAY_MS).toISOString().slice(0, 10);
}

/** 與 firstDate ~ lastDate 重疊的所有法定週期 */
export function getRestPeriods(unit: Unit, firstDate: string, lastDate: string): RestPeriod[] {
  const configured = toDayNumber(unit.cycle_start_date);
  const cycleStart = Number.isNaN(configured) ? toDayNumber(DEFAULT_CYCLE_START) : configured;
  const rules = WORK_TIME_RULES[unit.work_time_system] ?? WORK_TIME_RULES['4'];

  return (['rest', 'regular'] as const).flatMap((kind) => {
    const { days, required } = rules[kind];
    const periods: RestPeriod[] = [];
    const offset = Math.floor((toDayNumber(firstDate) - cycleStart) / days) * days;
    let start = addDays(firstDate, cycleStart + offset - toDayNumber(firstDate));
    while (start <= lastDate) {
      const first = start;
      periods.push({
        kind,
        required,
        dates: Array.from({ length: days }, (_, i) => addDays(first, i)),
      });
      start = addDays(start, days);
    }
    return periods;
  });
}

/** 特休、國定假日與其他假別不算法定例假或休息日 */
export function countsAsRest(kind: RestKind, offType: OffType | null | undefined): boolean {
  return offType === 'R' || (kind === 'rest' && offType === 'S');
}

/**
 * 判斷一段週期的休假是否足夠。unknown 是還沒有班表的天數。
 * - missing：就算 unknown 全部休假仍不足的天數，確定違法。
 * - behind：依正常比例排下去會不足的天數，代表把太多休假留給後面的月份。
 */
export function measureRest(
  period: Pick<RestPeriod, 'kind' | 'required'> & { days: number },
  counted: number,
  unknown: number,
): { missing: number; behind: number } {
  const missing = Math.max(0, period.required - counted - unknown);
  if (missing > 0 || period.kind === 'regular') return { missing, behind: 0 };
  const expectedLater = Math.round((unknown * period.required) / period.days);
  return { missing, behind: Math.max(0, period.required - counted - expectedLater) };
}
