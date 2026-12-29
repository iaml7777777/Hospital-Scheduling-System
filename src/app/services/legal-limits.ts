import { LegalLimit, WorkTimeSystem } from '../models/schedule.models';

/** 每 days 天內至少 required 天 */
interface DayRule {
  days: number;
  required: number;
}

interface WorkTimeRule {
  name: string;
  /** 每日正常工時上限，超過的部分是延長工時 */
  dailyNormalHours: number;
  /** 例假與休息日合計；days 也是計算正常工時的週期長度 */
  rest: DayRule;
  /** 只算例假 */
  regular: DayRule;
  hoursLaw: string;
  restLaw: string;
}

/** 檢核、自動排班與「法定限制值」頁面共用的法定標準；法令修正時改這裡 */
export const WORK_TIME_RULES: Record<WorkTimeSystem, WorkTimeRule> = {
  G: {
    name: '一般工時制',
    dailyNormalHours: 8,
    rest: { days: 7, required: 2 },
    regular: { days: 7, required: 1 },
    hoursLaw: '勞基法 §30 第1項',
    restLaw: '勞基法 §36 第1項',
  },
  '2': {
    name: '二週彈性工時',
    dailyNormalHours: 10,
    rest: { days: 14, required: 4 },
    regular: { days: 7, required: 1 },
    hoursLaw: '勞基法 §30 第2項',
    restLaw: '勞基法 §36 第2項第1款',
  },
  '4': {
    name: '四週彈性工時',
    dailyNormalHours: 10,
    rest: { days: 28, required: 8 },
    regular: { days: 14, required: 2 },
    hoursLaw: '勞基法 §30-1',
    restLaw: '勞基法 §36 第2項第3款',
  },
  '8': {
    name: '八週彈性工時',
    dailyNormalHours: 8,
    rest: { days: 56, required: 16 },
    regular: { days: 7, required: 1 },
    hoursLaw: '勞基法 §30 第3項',
    restLaw: '勞基法 §36 第2項第2款',
  },
};

const WEEKLY_NORMAL_HOURS = 40;
/** 正常工時加延長工時，一日的上限 */
export const MAX_DAILY_HOURS = 12;
export const MIN_REST_HOURS = 11;
export const MAX_MONTHLY_OVERTIME = 46;
/** 經工會或勞資會議同意後的上限 */
export const MAX_MONTHLY_OVERTIME_AGREED = 54;

/** 一個週期內的正常工時上限 */
export function getCycleNormalHours(system: WorkTimeSystem): number {
  return (WEEKLY_NORMAL_HOURS * WORK_TIME_RULES[system].rest.days) / 7;
}

/** 某天的工時中屬於正常工時的部分，其餘是延長工時。normalBefore 是同週期先前累計的正常工時 */
export function countNormalHours(
  hours: number,
  normalBefore: number,
  limits: { dailyNormalHours: number; cycleNormalHours: number },
): number {
  const left = Math.max(0, limits.cycleNormalHours - normalBefore);
  return Math.min(hours, limits.dailyNormalHours, left);
}

const limit = (
  rule_code: string,
  work_time_system: string,
  limit_key: string,
  limit_value: number,
  law_ref: string,
): LegalLimit => ({ rule_code, work_time_system, limit_key, limit_value, law_ref });

export const LEGAL_LIMITS: LegalLimit[] = [
  limit('BR-L1', '*', '每日工時上限，含延長工時 (小時)', MAX_DAILY_HOURS, '勞基法 §32 第2項'),
  ...(Object.keys(WORK_TIME_RULES) as WorkTimeSystem[]).flatMap((system) => {
    const { dailyNormalHours, rest, regular, hoursLaw, restLaw } = WORK_TIME_RULES[system];
    const cycleHours = getCycleNormalHours(system);
    return [
      limit('BR-L12', system, '每日正常工時上限 (小時)', dailyNormalHours, hoursLaw),
      limit('BR-L12', system, `每 ${rest.days} 日正常工時上限 (小時)`, cycleHours, hoursLaw),
      limit('BR-L3', system, `每 ${rest.days} 日例假與休息日下限 (日)`, rest.required, restLaw),
      limit('BR-L3', system, `每 ${regular.days} 日例假下限 (日)`, regular.required, restLaw),
    ];
  }),
  limit('BR-H3', '*', '更換班次的休息下限 (小時)', MIN_REST_HOURS, '勞基法 §34 第2項'),
  limit('BR-L12', '*', '每月延長工時上限 (小時)', MAX_MONTHLY_OVERTIME, '勞基法 §32 第2項'),
  limit(
    'BR-L12',
    '*',
    '每月延長工時上限，經同意調整後 (小時)',
    MAX_MONTHLY_OVERTIME_AGREED,
    '勞基法 §32 第2項',
  ),
];
