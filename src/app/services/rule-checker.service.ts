import { Injectable, inject } from '@angular/core';
import {
  Unit,
  Shift,
  Nurse,
  ScheduleCell,
  StaffingDemand,
  DailyDemand,
  LeaveRequest,
  Preference,
  NurseProtection,
  Holiday,
  Violation,
  SystemParam,
  DayType,
  Schedule,
} from '../models/schedule.models';
import { DataService } from './data.service';
import {
  MAX_DAILY_HOURS,
  MAX_MONTHLY_OVERTIME,
  MAX_MONTHLY_OVERTIME_AGREED,
  MIN_REST_HOURS,
  WORK_TIME_RULES,
  countNormalHours,
  getCycleNormalHours,
} from './legal-limits';
import {
  REST_BEHIND_PENALTY,
  REST_SHORTAGE_PENALTY,
  SHORT_STREAK_PENALTY,
  RestPeriod,
  addDays,
  countsAsRest,
  getRestPeriods,
  measureRest,
} from './rest-cycle';
import { SwapPair, applySwap, getSwapConflict } from './swap.util';

export interface ParamConfig {
  min_rest_hours: number;
  max_consecutive_days: number;
  min_monthly_off_days: number;
  default_max_month_hours: number;
  max_night_shifts_suggested: number;
  w_approved_leave: number;
  w_staffing: number;
  w_rest_hours: number;
  w_senior: number;
  w_consecutive: number;
  w_work_hours: number;
  w_overstaffing: number;
  w_night_fairness: number;
  w_holiday_fairness: number;
  w_preference: number;
  w_isolated_off: number;
  max_iterations: number;
  max_time_seconds: number;
}

/** 單格規則需要的資料，由 createCellRuleContext 建立 */
export interface CellRuleContext {
  unit: Unit;
  params: ParamConfig;
  shiftMap: Map<number, Shift>;
  protections: NurseProtection[];
  preferences: Preference[];
  approvedLeaves: LeaveRequest[];
}

/** 跨月規則需要的資料：與本月重疊的法定週期，以及前後月份已排的班 */
export interface MonthContext {
  dates: string[];
  restPeriods: RestPeriod[];
  /** 鍵為「人員編號_日期」，不含本月 */
  neighborCells: Map<string, ScheduleCell>;
}

/** 某人在一段法定週期內的例休天數；unknown 是還沒有班表的天數 */
export interface RestStatus {
  period: RestPeriod;
  counted: number;
  unknown: number;
  missing: number;
  behind: number;
}

/** 某人在本月前後緊鄰的上班情形；沒有班表時視為沒有上班 */
export interface MonthEdges {
  previousShift: Shift | null;
  nextShift: Shift | null;
  /** 上月底與下月初連續上班的天數 */
  previousRun: number;
  nextRun: number;
}

export interface CheckResult {
  violations: Violation[];
  hardCount: number;
  softCount: number;
  totalPenalty: number;
  qualityScore: number;
  personStats: Map<
    number,
    {
      nurseId: number;
      workDays: number;
      offDays: number;
      nightShifts: number;
      weekendShifts: number;
      totalHours: number;
      maxConsecutive: number;
    }
  >;
  dailyStaffing: Map<
    string,
    Map<
      number,
      {
        shiftId: number;
        required: number;
        actual: number;
        seniorRequired: number;
        seniorActual: number;
      }
    >
  >;
}

/** 要存回班表主檔的檢核結果 */
export function toScheduleScores(
  result: CheckResult
): Pick<Schedule, 'hard_count' | 'soft_count' | 'total_penalty' | 'quality_score'> {
  return {
    hard_count: result.hardCount,
    soft_count: result.softCount,
    total_penalty: result.totalPenalty,
    quality_score: result.qualityScore,
  };
}

/** 調整後新增或變嚴重的「必須修正」項目 */
export function findNewHardViolations(before: Violation[], after: Violation[]): Violation[] {
  const keyOf = (v: Violation) => [v.rule_code, v.nurse_id, v.work_date, v.shift_id].join('_');
  const sumByKey = (violations: Violation[]) => {
    const sums = new Map<string, number>();
    for (const v of violations) {
      if (v.severity === 'H') sums.set(keyOf(v), (sums.get(keyOf(v)) ?? 0) + v.penalty);
    }
    return sums;
  };
  const oldSums = sumByKey(before);
  const newSums = sumByKey(after);
  return after.filter(
    (v) => v.severity === 'H' && newSums.get(keyOf(v))! > (oldSums.get(keyOf(v)) ?? 0)
  );
}

@Injectable({
  providedIn: 'root',
})
export class RuleCheckerService {
  private dataService = inject(DataService);

  /** 以班表所屬的單位與月份檢核 cells */
  evaluate(schedule: Pick<Schedule, 'unit_id' | 'year' | 'month'>, cells: ScheduleCell[]): CheckResult {
    const { unit_id, year, month } = schedule;
    const unit = this.dataService.units().find((u) => u.unit_id === unit_id);
    if (!unit) throw new Error(`找不到班表所屬的單位：${unit_id}`);
    return this.evaluateSchedule(
      unit,
      year,
      month,
      cells,
      this.dataService.nurses().filter((n) => n.unit_id === unit_id && n.is_active),
      this.dataService.shifts().filter((s) => s.unit_id === unit_id && s.is_active),
      new Date(year, month, 0).getDate()
    );
  }

  /** 檢查換班能不能成立，會用完整規則檢核對調後的班表。可以時回傳 null，否則回傳原因 (FR-40) */
  getSwapProblem(swap: SwapPair): string | null {
    const schedule = this.dataService.schedules().find((s) => s.schedule_id === swap.schedule_id);
    if (!schedule) return '找不到對應的班表，無法對調';
    if (schedule.status !== 'P') return '班表不是「已公布」狀態，不能換班';

    const cells = this.dataService.scheduleCells().filter((c) => c.schedule_id === swap.schedule_id);
    const conflict = getSwapConflict(cells, swap);
    if (conflict) return conflict;

    const problems = findNewHardViolations(
      this.evaluate(schedule, cells).violations,
      this.evaluate(schedule, applySwap(cells, swap)).violations
    );
    return problems.length > 0 ? problems.map((v) => v.message).join('；') : null;
  }

  /**
   * Evaluates all rules on a monthly schedule
   */
  evaluateSchedule(
    unit: Unit,
    year: number,
    month: number,
    cells: ScheduleCell[],
    nurses: Nurse[],
    shifts: Shift[],
    daysInMonth: number
  ): CheckResult {
    const violations: Violation[] = [];
    let totalPenalty = 0;

    // Load active settings and weights
    const cellRules = this.createCellRuleContext(unit, shifts);
    const params = cellRules.params;
    const holidays = this.dataService.holidays();
    const staffingDemands = this.dataService.staffingDemands();
    const dailyDemands = this.dataService.dailyDemands();
    const monthContext = this.createMonthContext(unit, year, month);

    // BR-L2: 彈性工時須先經工會或勞資會議同意
    const system = unit.work_time_system;
    const approvalDate = unit.lm_approval_date;
    if (system !== 'G' && (!approvalDate || approvalDate > monthContext.dates[0])) {
      totalPenalty += 2000;
      violations.push({
        rule_code: 'BR-L2',
        severity: 'H',
        message:
          `單位採用${WORK_TIME_RULES[system].name}，但` +
          (approvalDate ? `同意日期 ${approvalDate} 晚於本月 1 日` : '尚未登錄工會或勞資會議的同意日期') +
          '，請到「單位與班別」設定',
        penalty: 2000,
        law_ref: '勞動基準法 §30、§30-1',
      });
    }

    // Build lookup maps
    const activeNurses = nurses.filter((n) => n.unit_id === unit.unit_id && n.is_active);
    const nurseMap = new Map(nurses.map((n) => [n.nurse_id, n]));
    const shiftMap = cellRules.shiftMap;

    // Group cells by date and by nurse
    const cellsByDate = new Map<string, ScheduleCell[]>();
    const cellsByNurse = new Map<number, ScheduleCell[]>();

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = this.formatDate(year, month, day);
      cellsByDate.set(dateStr, []);
    }

    for (const nurse of activeNurses) {
      cellsByNurse.set(nurse.nurse_id, []);
    }

    for (const cell of cells) {
      if (cellsByDate.has(cell.work_date)) {
        cellsByDate.get(cell.work_date)!.push(cell);
      }
      if (cellsByNurse.has(cell.nurse_id)) {
        cellsByNurse.get(cell.nurse_id)!.push(cell);
      }
    }

    // Sort cells for each nurse by date
    for (const [, nCells] of cellsByNurse) {
      nCells.sort((a, b) => a.work_date.localeCompare(b.work_date));
    }

    // 1. Staffing Demand Evaluation (BR-H1, BR-H2, BR-S1, BR-G1)
    const dailyStaffing = new Map<string, Map<number, any>>();

    for (let day = 1; day <= daysInMonth; day++) {
      const dateStr = this.formatDate(year, month, day);
      const dayType = this.getDayType(dateStr, holidays);
      const dayCells = cellsByDate.get(dateStr) || [];
      const shiftCounts = new Map<number, { actual: number; seniorActual: number }>();

      for (const shift of shifts) {
        if (!shift.is_active || shift.unit_id !== unit.unit_id) continue;
        shiftCounts.set(shift.shift_id, { actual: 0, seniorActual: 0 });
      }

      for (const cell of dayCells) {
        if (cell.shift_id && shiftCounts.has(cell.shift_id)) {
          const entry = shiftCounts.get(cell.shift_id)!;
          entry.actual++;
          const nurse = nurseMap.get(cell.nurse_id);
          if (nurse?.can_lead) {
            entry.seniorActual++;
          }
        }
      }

      const dayShiftMap = new Map<number, any>();
      dailyStaffing.set(dateStr, dayShiftMap);

      for (const shift of shifts) {
        if (!shift.is_active || shift.unit_id !== unit.unit_id) continue;
        const req = this.getDemandRequirement(shift.shift_id, dateStr, dayType, staffingDemands, dailyDemands);
        const actualEntry = shiftCounts.get(shift.shift_id) || { actual: 0, seniorActual: 0 };

        dayShiftMap.set(shift.shift_id, {
          shiftId: shift.shift_id,
          required: req.required,
          actual: actualEntry.actual,
          seniorRequired: req.seniorRequired,
          seniorActual: actualEntry.seniorActual,
        });

        // BR-H1: 人力不足
        if (actualEntry.actual < req.required) {
          const shortage = req.required - actualEntry.actual;
          const penalty = params.w_staffing * shortage;
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-H1',
            severity: 'H',
            work_date: dateStr,
            shift_id: shift.shift_id,
            shift_code: shift.code,
            message: `${dateStr} ${shift.name} 人力不足：需求 ${req.required} 人，實際僅 ${actualEntry.actual} 人 (缺 ${shortage} 人)`,
            penalty,
          });
        }

        // BR-S1: 人力超編
        if (actualEntry.actual > req.required && req.required > 0) {
          const surplus = actualEntry.actual - req.required;
          const penalty = params.w_overstaffing * surplus;
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-S1',
            severity: 'S',
            work_date: dateStr,
            shift_id: shift.shift_id,
            shift_code: shift.code,
            message: `${dateStr} ${shift.name} 人力超編：需求 ${req.required} 人，實際 ${actualEntry.actual} 人`,
            penalty,
          });
        }

        // Unit rule: zero_demand_hard
        if (req.required === 0 && actualEntry.actual > 0 && unit.zero_demand_hard) {
          const penalty = params.w_staffing * actualEntry.actual;
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-H1',
            severity: 'H',
            work_date: dateStr,
            shift_id: shift.shift_id,
            shift_code: shift.code,
            message: `${dateStr} 單位設定需求為 0 不得排班，但 ${shift.name} 排了 ${actualEntry.actual} 人`,
            penalty,
          });
        }

        // BR-H2: 該班無資深人員
        if (req.seniorRequired > 0 && actualEntry.seniorActual < req.seniorRequired) {
          const penalty = params.w_senior * (req.seniorRequired - actualEntry.seniorActual);
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-H2',
            severity: 'H',
            work_date: dateStr,
            shift_id: shift.shift_id,
            shift_code: shift.code,
            message: `${dateStr} ${shift.name} 資深人員不足：需求 ${req.seniorRequired} 人，實際 ${actualEntry.seniorActual} 人`,
            penalty,
          });
        }
      }
    }

    // 2. Individual Nurse Rules Evaluation
    const personStats = new Map<
      number,
      {
        nurseId: number;
        workDays: number;
        offDays: number;
        nightShifts: number;
        weekendShifts: number;
        totalHours: number;
        maxConsecutive: number;
      }
    >();

    const nightShiftCounts: number[] = [];
    const weekendShiftCounts: number[] = [];

    for (const nurse of activeNurses) {
      const nCells = cellsByNurse.get(nurse.nurse_id) || [];

      let workDays = 0;
      let offDays = 0;
      let nightShifts = 0;
      let weekendShifts = 0;
      let totalHours = 0;
      const edges = this.getMonthEdges(monthContext, nurse.nurse_id);
      let consecutiveWork = edges.previousRun; // 接續上月底的連續上班
      let maxConsecutive = 0;

      // Track shift history for rest hours, flowers shifts, single-day off
      const shiftSequence: { date: string; shift: Shift | null; cell: ScheduleCell }[] = [];

      for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = this.formatDate(year, month, day);
        const cell = nCells.find((c) => c.work_date === dateStr);
        const shift = cell?.shift_id ? shiftMap.get(cell.shift_id) || null : null;
        shiftSequence.push({ date: dateStr, shift, cell: cell! });

        const dayType = this.getDayType(dateStr, holidays);
        const isWeekendOrHoliday = dayType === 'R' || dayType === 'H';

        if (shift) {
          workDays++;
          totalHours += shift.work_hours;
          consecutiveWork++;
          if (consecutiveWork > maxConsecutive) {
            maxConsecutive = consecutiveWork;
          }

          if (shift.is_night) {
            nightShifts++;
          }

          if (isWeekendOrHoliday) {
            weekendShifts++;
          }
        } else {
          // Off day
          offDays++;
          consecutiveWork = 0;
        }

        for (const violation of this.checkCell(cellRules, nurse, dateStr, shift)) {
          totalPenalty += violation.penalty;
          violations.push(violation);
        }
      }

      // 月底仍在上班時，接續下月初的連續上班
      if (shiftSequence[daysInMonth - 1].shift) {
        maxConsecutive = Math.max(maxConsecutive, consecutiveWork + edges.nextRun);
      }

      // Check shift intervals: BR-H3 / BR-L5 (連續休息不足 11 小時)，包含與前後月份的銜接
      const lastDate = monthContext.dates[daysInMonth - 1];
      const restChain: { date: string; shift: Shift | null }[] = [
        { date: addDays(monthContext.dates[0], -1), shift: edges.previousShift },
        ...shiftSequence,
        { date: addDays(lastDate, 1), shift: edges.nextShift },
      ];
      for (let i = 0; i < restChain.length - 1; i++) {
        const curr = restChain[i];
        const next = restChain[i + 1];
        const flagged = next.date > lastDate ? curr : next; // 標示在本月的格子上

        if (curr.shift && next.shift) {
          const restHours = this.calculateRestHours(curr.shift, next.shift);
          if (restHours < params.min_rest_hours) {
            // Hard violation (勞基法 §34 第2項)
            totalPenalty += params.w_rest_hours;
            violations.push({
              rule_code: 'BR-H3',
              severity: 'H',
              nurse_id: nurse.nurse_id,
              nurse_name: nurse.name,
              work_date: flagged.date,
              shift_id: flagged.shift!.shift_id,
              shift_code: flagged.shift!.code,
              message: `${nurse.name} 於 ${curr.date}(${curr.shift.code}) 接 ${next.date}(${next.shift.code})，休息間隔僅 ${restHours} 小時 (< ${params.min_rest_hours} 小時)`,
              penalty: params.w_rest_hours,
              law_ref: '勞動基準法 §34 第2項',
            });
          } else if (restHours < 12.0) {
            // BR-G2: 指引建議休息達 12 小時 (軟規則)
            totalPenalty += 15;
            violations.push({
              rule_code: 'BR-G2',
              severity: 'S',
              nurse_id: nurse.nurse_id,
              nurse_name: nurse.name,
              work_date: flagged.date,
              shift_id: flagged.shift!.shift_id,
              shift_code: flagged.shift!.code,
              message: `${nurse.name} 於 ${curr.date}(${curr.shift.code}) 接 ${next.date}(${next.shift.code})，休息時間 ${restHours} 小時未達衛福部指引建議的 12 小時`,
              penalty: 15,
            });
          }
        }
      }

      // BR-H4: 連續上班超過上限
      if (maxConsecutive > params.max_consecutive_days) {
        const penalty = params.w_consecutive * (maxConsecutive - params.max_consecutive_days);
        totalPenalty += penalty;
        violations.push({
          rule_code: 'BR-H4',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 最長連續上班達 ${maxConsecutive} 天，超過上限 ${params.max_consecutive_days} 天`,
          penalty,
          law_ref: '勞動基準法 §36',
        });
      }

      // BR-H5: 月休天數不足
      const reqOffDays = Math.max(nurse.monthly_off_days, params.min_monthly_off_days);
      if (offDays < reqOffDays) {
        const shortage = reqOffDays - offDays;
        const penalty = params.w_consecutive * shortage;
        totalPenalty += penalty;
        violations.push({
          rule_code: 'BR-H5',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 當月休假 ${offDays} 天，未達應休 ${reqOffDays} 天 (缺 ${shortage} 天)`,
          penalty,
        });
      }

      // BR-H6: 月工時超過上限
      if (totalHours > nurse.max_month_hours) {
        const overtime = totalHours - nurse.max_month_hours;
        const penalty = params.w_work_hours * (overtime / 8);
        totalPenalty += penalty;
        violations.push({
          rule_code: 'BR-H6',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 當月總工時 ${totalHours} 小時，超過個人上限 ${nurse.max_month_hours} 小時`,
          penalty,
        });
      }

      // BR-L3: 法定週期內的例假與休息日，週期可能橫跨前後月份
      const ownCells = new Map(nCells.map((c) => [c.work_date, c]));
      for (const status of this.getRestStatuses(monthContext, nurse.nurse_id, ownCells)) {
        const { period, counted, unknown, missing, behind } = status;
        const label = period.kind === 'regular' ? '例假' : '例假與休息日';
        const range = `${period.dates[0]} ~ ${period.dates[period.dates.length - 1]}`;
        if (missing > 0) {
          const penalty = REST_SHORTAGE_PENALTY * missing;
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-L3',
            severity: 'H',
            nurse_id: nurse.nurse_id,
            nurse_name: nurse.name,
            message:
              `${nurse.name} 於法定週期 ${range} 的${label}只有 ${counted} 日，未達法定 ${period.required} 日` +
              (unknown > 0 ? `，其餘 ${unknown} 天全部休假仍不足` : ' (特休、國定假日不計入)'),
            penalty,
            law_ref: '勞動基準法 §36',
          });
        } else if (behind > 0) {
          const penalty = REST_BEHIND_PENALTY * behind;
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-L3',
            severity: 'S',
            nurse_id: nurse.nurse_id,
            nurse_name: nurse.name,
            message: `${nurse.name} 於法定週期 ${range} 已排${label} ${counted} 日，尚未排班的 ${unknown} 天內還要再排 ${period.required - counted} 日，休假偏少`,
            penalty,
            law_ref: '勞動基準法 §36',
          });
        }
      }

      // BR-L12: 每月延長工時
      const overtime = this.getOvertimeHours(unit, monthContext, nurse.nurse_id, ownCells);
      const overtimeLimit = this.getOvertimeLimit(unit);
      if (overtime > overtimeLimit) {
        const penalty = params.w_work_hours * ((overtime - overtimeLimit) / 8);
        totalPenalty += penalty;
        violations.push({
          rule_code: 'BR-L12',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 當月延長工時 ${overtime} 小時，超過上限 ${overtimeLimit} 小時`,
          penalty,
          law_ref: '勞動基準法 §32 第2項',
        });
      }

      // BR-S2: 每月夜班數超過上限
      if (nightShifts > params.max_night_shifts_suggested) {
        const penalty = 50 * (nightShifts - params.max_night_shifts_suggested);
        totalPenalty += penalty;
        violations.push({
          rule_code: 'BR-S2',
          severity: 'S',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 當月夜班 ${nightShifts} 班，超過建議上限 ${params.max_night_shifts_suggested} 班`,
          penalty,
        });
      }

      // BR-S6: 單日零星休假 (前後都上班的孤立休假 >= 3 次)
      let isolatedOffCount = 0;
      for (let i = 1; i < shiftSequence.length - 1; i++) {
        if (!shiftSequence[i].shift && shiftSequence[i - 1].shift && shiftSequence[i + 1].shift) {
          isolatedOffCount++;
        }
      }
      if (isolatedOffCount >= 3) {
        const penalty = params.w_isolated_off * isolatedOffCount;
        totalPenalty += penalty;
        violations.push({
          rule_code: 'BR-S6',
          severity: 'S',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 單日零星休假達 ${isolatedOffCount} 次，易造成身心疲憊，建議連續安排休假`,
          penalty,
        });
      }

      // BR-G3 / BR-S7: 花花班檢查 (一週內三班並存或頻繁換班)
      let currentShiftId: number | null = null;
      let sameShiftStreak = 0;
      let shiftChanges = 0;
      let shortStreaks = 0;
      const minSameShiftDays = unit.min_same_shift_days ?? 2;
      for (const item of shiftSequence) {
        if (item.shift) {
          if (currentShiftId === null) {
            currentShiftId = item.shift.shift_id;
            sameShiftStreak = 1;
          } else if (item.shift.shift_id === currentShiftId) {
            sameShiftStreak++;
          } else {
            // Shift changed。本月第一段可能從上月延續而來，不判斷長短
            if (shiftChanges > 0 && sameShiftStreak < minSameShiftDays) shortStreaks++;
            shiftChanges++;
            currentShiftId = item.shift.shift_id;
            sameShiftStreak = 1;
          }
        }
      }

      if (shortStreaks > 0) {
        const penalty = SHORT_STREAK_PENALTY * shortStreaks;
        totalPenalty += penalty;
        violations.push({
          rule_code: 'BR-G3',
          severity: 'S',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 有 ${shortStreaks} 次同一班別未連續滿 ${minSameShiftDays} 天就換班，作息變動較大`,
          penalty,
        });
      }

      const weeklyShiftChanges = (shiftChanges / daysInMonth) * 7;
      if (weeklyShiftChanges > (unit.max_shift_changes_week ?? 1) && !nurse.shift_change_consent) {
        totalPenalty += 40;
        violations.push({
          rule_code: 'BR-S7',
          severity: 'S',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          message: `${nurse.name} 班次更換頻率較高 (未登錄本人同意每週輪替超過一次)`,
          penalty: 40,
          law_ref: '勞動基準法 §34 第1項',
        });
      }

      // Record nurse stats
      personStats.set(nurse.nurse_id, {
        nurseId: nurse.nurse_id,
        workDays,
        offDays,
        nightShifts,
        weekendShifts,
        totalHours,
        maxConsecutive,
      });

      if (this.sharesNightShifts(nurse, monthContext.dates)) {
        nightShiftCounts.push(nightShifts);
      }
      weekendShiftCounts.push(weekendShifts);
    }

    // 3. Fairness Rules Evaluation (BR-S3, BR-S4)
    if (nightShiftCounts.length > 0) {
      const avgNight = nightShiftCounts.reduce((a, b) => a + b, 0) / nightShiftCounts.length;
      for (const nurse of activeNurses) {
        if (!this.sharesNightShifts(nurse, monthContext.dates)) continue;
        const stats = personStats.get(nurse.nurse_id);
        if (stats && Math.abs(stats.nightShifts - avgNight) >= 2.5) {
          const penalty = params.w_night_fairness * Math.abs(stats.nightShifts - avgNight);
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-S3',
            severity: 'S',
            nurse_id: nurse.nurse_id,
            nurse_name: nurse.name,
            message: `${nurse.name} 夜班數 (${stats.nightShifts}) 與平均值 (${avgNight.toFixed(1)}) 差距 ≥ 2.5 班，夜班分配不均`,
            penalty,
          });
        }
      }
    }

    if (weekendShiftCounts.length > 0) {
      const avgWeekend = weekendShiftCounts.reduce((a, b) => a + b, 0) / weekendShiftCounts.length;
      for (const nurse of activeNurses) {
        const stats = personStats.get(nurse.nurse_id);
        if (stats && Math.abs(stats.weekendShifts - avgWeekend) >= 2.5) {
          const penalty = params.w_holiday_fairness * Math.abs(stats.weekendShifts - avgWeekend);
          totalPenalty += penalty;
          violations.push({
            rule_code: 'BR-S4',
            severity: 'S',
            nurse_id: nurse.nurse_id,
            nurse_name: nurse.name,
            message: `${nurse.name} 假日班數 (${stats.weekendShifts}) 與平均值 (${avgWeekend.toFixed(1)}) 差距 ≥ 2.5 班，假日分配不均`,
            penalty,
          });
        }
      }
    }

    // Calculate indicators
    const hardCount = violations.filter((v) => v.severity === 'H').length;
    const softCount = violations.filter((v) => v.severity === 'S').length;

    let qualityScore = 100;
    if (hardCount > 0 || softCount > 0) {
      qualityScore = Math.max(0, Math.round(100 - (hardCount * 20 + softCount * 2 + totalPenalty / 300)));
    }

    return {
      violations,
      hardCount,
      softCount,
      totalPenalty: Math.round(totalPenalty * 10) / 10,
      qualityScore,
      personStats,
      dailyStaffing,
    };
  }

  createMonthContext(unit: Unit, year: number, month: number): MonthContext {
    const dayCount = new Date(year, month, 0).getDate();
    const dates = Array.from({ length: dayCount }, (_, i) => this.formatDate(year, month, i + 1));
    const firstDate = dates[0];
    const lastDate = dates[dayCount - 1];
    // 最長的法定週期是八週，前後各看 60 天就足夠
    const from = addDays(firstDate, -60);
    const to = addDays(lastDate, 60);

    const neighborCells = new Map<string, ScheduleCell>();
    for (const cell of this.dataService.scheduleCells()) {
      const date = cell.work_date;
      if (date < from || date > to || (date >= firstDate && date <= lastDate)) continue;
      neighborCells.set(`${cell.nurse_id}_${date}`, cell);
    }
    return { dates, restPeriods: getRestPeriods(unit, firstDate, lastDate), neighborCells };
  }

  /** 某人在各段法定週期的例休天數。cells 是本月班表，鍵為日期；前後月份取自已存的班表 */
  getRestStatuses(
    { restPeriods, neighborCells }: MonthContext,
    nurseId: number,
    cells: Map<string, ScheduleCell>
  ): RestStatus[] {
    return restPeriods.map((period) => {
      let counted = 0;
      let unknown = 0;
      for (const date of period.dates) {
        const cell = cells.get(date) ?? neighborCells.get(`${nurseId}_${date}`);
        if (!cell) unknown++;
        else if (cell.shift_id === null && countsAsRest(period.kind, cell.off_type)) counted++;
      }
      const days = period.dates.length;
      return { period, counted, unknown, ...measureRest({ ...period, days }, counted, unknown) };
    });
  }

  /** 班表格的排定工時；休假為 0 */
  getCellHours(cell: ScheduleCell | undefined): number {
    if (!cell?.shift_id) return 0;
    return this.dataService.shifts().find((s) => s.shift_id === cell.shift_id)?.work_hours ?? 0;
  }

  /** 本月延長工時：每日或每週期超過正常工時的部分，依日期順序累計 */
  private getOvertimeHours(
    unit: Unit,
    { dates, restPeriods, neighborCells }: MonthContext,
    nurseId: number,
    cells: Map<string, ScheduleCell>
  ): number {
    const limits = this.getNormalHourLimits(unit);
    let overtime = 0;
    for (const period of restPeriods.filter((p) => p.kind === 'rest')) {
      let normalHours = 0;
      for (const date of period.dates) {
        const hours = this.getCellHours(cells.get(date) ?? neighborCells.get(`${nurseId}_${date}`));
        const normal = countNormalHours(hours, normalHours, limits);
        normalHours += normal;
        if (date >= dates[0] && date <= dates[dates.length - 1]) overtime += hours - normal;
      }
    }
    return Math.round(overtime * 100) / 100;
  }

  getNormalHourLimits(unit: Unit): { dailyNormalHours: number; cycleNormalHours: number } {
    return {
      dailyNormalHours: WORK_TIME_RULES[unit.work_time_system].dailyNormalHours,
      cycleNormalHours: getCycleNormalHours(unit.work_time_system),
    };
  }

  getOvertimeLimit(unit: Unit): number {
    return unit.overtime_54_approved ? MAX_MONTHLY_OVERTIME_AGREED : MAX_MONTHLY_OVERTIME;
  }

  /** 是否納入夜班公平度：不可值夜，或這段期間受夜間保護的人不列入比較 */
  sharesNightShifts(nurse: Nurse, dates: string[]): boolean {
    const isProtected = this.dataService
      .nurseProtections()
      .some(
        (p) =>
          p.nurse_id === nurse.nurse_id &&
          p.start_date <= dates[dates.length - 1] &&
          p.end_date >= dates[0]
      );
    return nurse.can_night && !isProtected;
  }

  getMonthEdges({ dates, neighborCells }: MonthContext, nurseId: number): MonthEdges {
    const shiftIdOn = (date: string) => neighborCells.get(`${nurseId}_${date}`)?.shift_id;
    const shiftOn = (date: string) =>
      this.dataService.shifts().find((s) => s.shift_id === shiftIdOn(date)) ?? null;
    const countRun = (date: string, step: number) => {
      let run = 0;
      while (shiftIdOn(addDays(date, step * run))) run++;
      return run;
    };

    const previousDate = addDays(dates[0], -1);
    const nextDate = addDays(dates[dates.length - 1], 1);
    return {
      previousShift: shiftOn(previousDate),
      nextShift: shiftOn(nextDate),
      previousRun: countRun(previousDate, -1),
      nextRun: countRun(nextDate, 1),
    };
  }

  createCellRuleContext(unit: Unit, shifts: Shift[]): CellRuleContext {
    return {
      unit,
      params: this.getParamMap(),
      shiftMap: new Map(shifts.map((s) => [s.shift_id, s])),
      protections: this.dataService.nurseProtections(),
      preferences: this.dataService.preferences(),
      approvedLeaves: this.dataService.leaveRequests().filter((r) => r.status === 'A'),
    };
  }

  /**
   * 只看單一格子就能判定的規則：夜班資格、母性保護、單日工時、核准休假、個人偏好。
   * 自動排班也用它決定每個人每天可以排哪些班。
   */
  checkCell(ctx: CellRuleContext, nurse: Nurse, dateStr: string, shift: Shift | null): Violation[] {
    const { unit, params, shiftMap } = ctx;
    const violations: Violation[] = [];

    if (shift) {
      // BR-H8: 排到不可值夜人員
      if (shift.is_night && !nurse.can_night) {
        violations.push({
          rule_code: 'BR-H8',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          work_date: dateStr,
          shift_id: shift.shift_id,
          shift_code: shift.code,
          message: `${nurse.name} 於 ${dateStr} 排定夜班(${shift.code})，違反「不可排夜班」限制`,
          penalty: params.w_staffing,
        });
      }

      // BR-L7: 夜間保護 (22:00-06:00)。妊娠、哺乳期間禁止；因健康或正當理由申報不宜夜間者不得強制
      const protection = ctx.protections.find(
        (p) => p.nurse_id === nurse.nurse_id && dateStr >= p.start_date && dateStr <= p.end_date
      );
      if (protection && this.isNightWindowShift(shift)) {
        const isMaternity = protection.protection_type !== 'H';
        const reason = isMaternity ? '妊娠/哺乳保護期間' : '因健康或正當理由申報不宜夜間工作期間';
        violations.push({
          rule_code: 'BR-L7',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          work_date: dateStr,
          shift_id: shift.shift_id,
          shift_code: shift.code,
          message: `${nurse.name} 於 ${dateStr} ${reason}排入夜間班次(${shift.name} ${shift.start_time}-${shift.end_time})`,
          penalty: 2000,
          law_ref: isMaternity ? '勞動基準法 §49 第5項' : '勞動基準法 §49 第3項',
        });
      }

      // BR-L1: 每日工時上限，正常工時加延長工時 (勞基法 §32)
      if (shift.work_hours > MAX_DAILY_HOURS) {
        violations.push({
          rule_code: 'BR-L1',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          work_date: dateStr,
          shift_id: shift.shift_id,
          shift_code: shift.code,
          message: `${nurse.name} 於 ${dateStr} 單日排定工時 ${shift.work_hours} 小時超過法定上限 ${MAX_DAILY_HOURS} 小時`,
          penalty: 2000,
          law_ref: '勞動基準法 §32 第2項',
        });
      }
    }

    // BR-H7: 已核准休假被佔用
    const leave = ctx.approvedLeaves.find(
      (l) => l.nurse_id === nurse.nurse_id && l.leave_date === dateStr
    );
    if (leave) {
      if ((leave.leave_type === 'L' || leave.leave_type === 'P') && shift) {
        violations.push({
          rule_code: 'BR-H7',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          work_date: dateStr,
          shift_id: shift?.shift_id,
          message: `${nurse.name} 於 ${dateStr} 已核准休假/預休，但被排班(${shift.code})`,
          penalty: params.w_approved_leave,
        });
      } else if (leave.leave_type === 'S' && (!shift || shift.shift_id !== leave.shift_id)) {
        const expectedShift = shiftMap.get(leave.shift_id || 0);
        violations.push({
          rule_code: 'BR-H7',
          severity: 'H',
          nurse_id: nurse.nurse_id,
          nurse_name: nurse.name,
          work_date: dateStr,
          message: `${nurse.name} 於 ${dateStr} 已核准指定班別(${expectedShift?.name || '指定班'})，但實際排為 ${shift ? shift.name : '休假'}`,
          penalty: params.w_approved_leave,
        });
      }
    }

    // BR-S5: 個人排班偏好檢查
    for (const pref of ctx.preferences) {
      if (pref.nurse_id !== nurse.nurse_id) continue;
      const dateObj = new Date(dateStr);
      const weekday = dateObj.getDay();
      const matchWeekday = pref.weekday === null || pref.weekday === undefined || pref.weekday === weekday;
      if (matchWeekday) {
        let prefViolated = false;
        let reasonMsg = '';
        if (pref.pref_type === 'F' && pref.shift_id && shift && shift.shift_id !== pref.shift_id) {
          const wanted = shiftMap.get(pref.shift_id)?.name;
          prefViolated = true;
          reasonMsg = `期望固定班別(${wanted})未滿足`;
        } else if (pref.pref_type === 'X' && pref.shift_id && shift?.shift_id === pref.shift_id) {
          const avoided = shiftMap.get(pref.shift_id)?.name;
          prefViolated = true;
          reasonMsg = `排入不排班別(${avoided})`;
        } else if (pref.pref_type === 'O' && shift) {
          prefViolated = true;
          reasonMsg = `固定星期休未滿足(被排班)`;
        }

        if (prefViolated) {
          const isHard = unit.pref_as_hard;
          const penalty = isHard ? params.w_staffing : params.w_preference * (pref.strength / 10);
          violations.push({
            rule_code: 'BR-S5',
            severity: isHard ? 'H' : 'S',
            nurse_id: nurse.nurse_id,
            nurse_name: nurse.name,
            work_date: dateStr,
            message: `${nurse.name} 於 ${dateStr} 個人排班偏好未滿足：${reasonMsg}`,
            penalty,
          });
        }
      }
    }

    return violations;
  }

  /**
   * Calculates the rest hours between shift on day d and shift on day d+1.
   * e.g., shift1: 16:00 - 00:00 (ends 24:00 on day d)
   * shift2: 08:00 - 16:00 (starts 08:00 on day d+1)
   * rest = (24 + 8) - 24 = 8 hours.
   */
  calculateRestHours(shift1: Shift, shift2: Shift): number {
    const endH1 = this.timeToHours(shift1.end_time);
    let startH1 = this.timeToHours(shift1.start_time);
    let actualEndH1 = endH1;
    if (endH1 <= startH1) {
      // Over midnight
      actualEndH1 = endH1 + 24;
    }

    const startH2 = this.timeToHours(shift2.start_time);
    // Next day start time from shift1 day 00:00 is 24 + startH2
    const nextDayStart = 24 + startH2;
    const rest = nextDayStart - actualEndH1;
    return Math.max(0, rest);
  }

  /**
   * Checks if a shift overlaps with 22:00 - 06:00 (Night work under labor law §49)
   */
  isNightWindowShift(shift: Shift): boolean {
    const start = this.timeToHours(shift.start_time);
    let end = this.timeToHours(shift.end_time);
    if (end <= start) end += 24;

    // Window 1: 22:00 (22) to 24:00 (24)
    // Window 2: 00:00 (24) to 06:00 (30) or 00:00 (0) to 06:00 (6)
    // Overlap if max(start, 22) < min(end, 30) or start < 6
    if (start < 6) return true;
    if (end > 22) return true;
    return false;
  }

  private timeToHours(timeStr: string): number {
    const parts = timeStr.split(':').map(Number);
    return parts[0] + (parts[1] || 0) / 60;
  }

  /** 該日該班的需求人數；自動排班與檢核共用，避免兩邊算出不同結果 */
  getDemandRequirement(
    shiftId: number,
    dateStr: string,
    dayType: DayType,
    staffingDemands: StaffingDemand[],
    dailyDemands: DailyDemand[]
  ): { required: number; seniorRequired: number } {
    // Check daily demand first
    const daily = dailyDemands.find((d) => d.shift_id === shiftId && d.demand_date === dateStr);
    if (daily !== undefined && daily.required !== undefined) {
      return { required: daily.required, seniorRequired: daily.senior_required || 0 };
    }

    // Fall back to day_type demand
    const std = staffingDemands.find((s) => s.shift_id === shiftId && s.day_type === dayType);
    if (std) {
      return { required: std.required, seniorRequired: std.senior_required };
    }

    return { required: 0, seniorRequired: 0 };
  }

  /** 勞工的國定假日，不含行政機關補假日 */
  isNationalHoliday(dateStr: string): boolean {
    return this.dataService
      .holidays()
      .some((h) => h.holiday_date === dateStr && !h.is_makeup_workday && !h.is_substitute);
  }

  getDayType(dateStr: string, holidays: Holiday[]): DayType {
    const holiday = holidays.find((h) => h.holiday_date === dateStr);
    if (holiday) {
      return holiday.is_makeup_workday ? 'W' : 'H';
    }
    const d = new Date(dateStr);
    const day = d.getDay();
    if (day === 0 || day === 6) {
      return 'R'; // Weekend
    }
    return 'W';
  }

  private formatDate(year: number, month: number, day: number): string {
    const m = String(month).padStart(2, '0');
    const d = String(day).padStart(2, '0');
    return `${year}-${m}-${d}`;
  }

  getParamMap(): ParamConfig {
    const params = this.dataService.systemParams();
    const map: ParamConfig = {
      min_rest_hours: MIN_REST_HOURS,
      max_consecutive_days: 6,
      min_monthly_off_days: 8,
      default_max_month_hours: 184,
      max_night_shifts_suggested: 10,
      w_approved_leave: 1000,
      w_staffing: 800,
      w_rest_hours: 700,
      w_senior: 600,
      w_consecutive: 500,
      w_work_hours: 400,
      w_overstaffing: 100,
      w_night_fairness: 60,
      w_holiday_fairness: 40,
      w_preference: 30,
      w_isolated_off: 15,
      max_iterations: 200000,
      max_time_seconds: 20,
    };
    for (const p of params) {
      const num = parseFloat(p.param_value);
      if (!isNaN(num) && p.param_key in map) {
        (map as any)[p.param_key] = num;
      }
    }
    map.min_rest_hours = Math.max(map.min_rest_hours, MIN_REST_HOURS); // 院內設定只能更嚴
    return map;
  }
}
