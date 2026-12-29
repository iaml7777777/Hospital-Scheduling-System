import { Holiday } from '../models/schedule.models';

const holiday = (holiday_date: string, name: string): Holiday => ({
  holiday_date,
  name,
  is_makeup_workday: false,
});
const substitute = (holiday_date: string, name: string): Holiday => ({
  ...holiday(holiday_date, `${name}補假`),
  is_substitute: true,
});

/**
 * 國定假日依《紀念日及節日實施條例》第 4、6 條；
 * 補假日依行政院人事行政總處公告的 115、116 年政府行政機關辦公日曆表。
 */
export const OFFICIAL_HOLIDAYS: Holiday[] = [
  holiday('2026-01-01', '開國紀念日'),
  holiday('2026-02-15', '小年夜'),
  holiday('2026-02-16', '農曆除夕'),
  holiday('2026-02-17', '春節初一'),
  holiday('2026-02-18', '春節初二'),
  holiday('2026-02-19', '春節初三'),
  substitute('2026-02-20', '小年夜'),
  substitute('2026-02-27', '和平紀念日'),
  holiday('2026-02-28', '和平紀念日'),
  substitute('2026-04-03', '兒童節'),
  holiday('2026-04-04', '兒童節'),
  holiday('2026-04-05', '清明節'),
  substitute('2026-04-06', '清明節'),
  holiday('2026-05-01', '勞動節'),
  holiday('2026-06-19', '端午節'),
  holiday('2026-09-25', '中秋節'),
  holiday('2026-09-28', '教師節'),
  substitute('2026-10-09', '國慶日'),
  holiday('2026-10-10', '國慶日'),
  holiday('2026-10-25', '臺灣光復暨金門古寧頭大捷紀念日'),
  substitute('2026-10-26', '臺灣光復暨金門古寧頭大捷紀念日'),
  holiday('2026-12-25', '行憲紀念日'),

  holiday('2027-01-01', '開國紀念日'),
  holiday('2027-02-04', '小年夜'),
  holiday('2027-02-05', '農曆除夕'),
  holiday('2027-02-06', '春節初一'),
  holiday('2027-02-07', '春節初二'),
  holiday('2027-02-08', '春節初三'),
  substitute('2027-02-09', '春節初一'),
  substitute('2027-02-10', '春節初二'),
  holiday('2027-02-28', '和平紀念日'),
  substitute('2027-03-01', '和平紀念日'),
  holiday('2027-04-04', '兒童節'),
  holiday('2027-04-05', '清明節'),
  substitute('2027-04-06', '兒童節'),
  substitute('2027-04-30', '勞動節'),
  holiday('2027-05-01', '勞動節'),
  holiday('2027-06-09', '端午節'),
  holiday('2027-09-15', '中秋節'),
  holiday('2027-09-28', '教師節'),
  holiday('2027-10-10', '國慶日'),
  substitute('2027-10-11', '國慶日'),
  holiday('2027-10-25', '臺灣光復暨金門古寧頭大捷紀念日'),
  substitute('2027-12-24', '行憲紀念日'),
  holiday('2027-12-25', '行憲紀念日'),
  substitute('2027-12-31', '2028 年開國紀念日'),
];
