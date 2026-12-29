import { Injectable, inject } from '@angular/core';
import { DataService } from './data.service';
import { countNormalHours } from './legal-limits';
import { countsAsRest } from './rest-cycle';
import {
  CheckResult,
  MonthContext,
  RuleCheckerService,
  toScheduleScores,
} from './rule-checker.service';
import { OFF, RosterOptimizer, RosterProblem, Score, SeededRandom } from './schedule-optimizer';
import { Nurse, OffType, Schedule, ScheduleCell, Shift, Unit } from '../models/schedule.models';

/** 排班引擎的輸入，以及把代號還原成班表格所需的資料 */
interface RosterInput {
  problem: RosterProblem;
  nurses: Nurse[];
  shifts: Shift[];
  dates: string[];
  /** 保留釘選的原班表格，鍵為「人員編號_日期」 */
  pinned: Map<string, ScheduleCell>;
  /** [人][日] 休假時固定的假別；null 代表由 toCells 分配例假或休息日 */
  fixedOffTypes: (OffType | null)[][];
  monthContext: MonthContext;
}

@Injectable({
  providedIn: 'root',
})
export class SchedulerService {
  private dataService = inject(DataService);
  private ruleChecker = inject(RuleCheckerService);

  /**
   * Generates a monthly schedule for a unit using optimization algorithm
   */
  generateSchedule(
    unit: Unit,
    year: number,
    month: number,
    keepPinned = false,
    customSeed?: number,
  ): { schedule: Schedule; cells: ScheduleCell[]; result: CheckResult } {
    const existingSchedule = this.dataService
      .schedules()
      .find((s) => s.unit_id === unit.unit_id && s.year === year && s.month === month);
    const scheduleId = existingSchedule ? existingSchedule.schedule_id : Date.now();

    const paramSeed = parseInt(
      this.dataService.systemParams().find((p) => p.param_key === 'random_seed')?.param_value ||
        '42',
      10,
    );
    const seed = customSeed ?? paramSeed + year * 100 + month;

    const pinnedCells = keepPinned
      ? this.dataService.scheduleCells().filter((c) => c.schedule_id === scheduleId && c.is_pinned)
      : [];
    const input = this.buildInput(unit, year, month, pinnedCells);
    const { params } = input.problem;
    const optimizer = new RosterOptimizer(input.problem);
    optimizer.solve(
      new SeededRandom(seed),
      params.max_iterations,
      performance.now() + params.max_time_seconds * 1000,
    );

    const cells = this.toCells(input, (n, d) => optimizer.codeAt(n, d), scheduleId);
    const result = this.ruleChecker.evaluateSchedule(
      unit,
      year,
      month,
      cells,
      input.nurses,
      input.shifts,
      input.dates.length,
    );

    const schedule: Schedule = {
      schedule_id: scheduleId,
      unit_id: unit.unit_id,
      year,
      month,
      status: 'D', // 重新排出的班表一律是草稿，需檢核後再公布
      seed_used: seed,
      ...toScheduleScores(result),
    };

    return { schedule, cells, result };
  }

  /** 把人員、班別、需求與規則整理成排班引擎的輸入 */
  buildInput(
    unit: Unit,
    year: number,
    month: number,
    pinnedCells: ScheduleCell[] = [],
  ): RosterInput {
    const nurses = this.dataService
      .nurses()
      .filter((n) => n.unit_id === unit.unit_id && n.is_active);
    const shifts = this.dataService
      .shifts()
      .filter((s) => s.unit_id === unit.unit_id && s.is_active)
      .sort((a, b) => a.sort_order - b.sort_order);
    const monthContext = this.ruleChecker.createMonthContext(unit, year, month);
    const { dates, restPeriods, neighborCells } = monthContext;
    const pinned = new Map(pinnedCells.map((c) => [`${c.nurse_id}_${c.work_date}`, c]));

    const cellRules = this.ruleChecker.createCellRuleContext(unit, shifts);
    const { params } = cellRules;
    const holidays = this.dataService.holidays();
    const dayTypes = dates.map((date) => this.ruleChecker.getDayType(date, holidays));
    const demands = dates.map((date, d) =>
      shifts.map((s) =>
        this.ruleChecker.getDemandRequirement(
          s.shift_id,
          date,
          dayTypes[d],
          this.dataService.staffingDemands(),
          this.dataService.dailyDemands(),
        ),
      ),
    );
    const required = demands.map((day) => [0, ...day.map((r) => r.required)]);

    // 每一格排入各代號時的單格規則結果，直接由檢核器計算
    const options: (Shift | null)[] = [null, ...shifts];
    const cellScores = nurses.map((nurse) =>
      dates.map((date) =>
        options.map((shift): Score => {
          const violations = this.ruleChecker.checkCell(cellRules, nurse, date, shift);
          return {
            hard: violations.filter((v) => v.severity === 'H').length,
            penalty: violations.reduce((sum, v) => sum + v.penalty, 0),
          };
        }),
      ),
    );
    const choices = nurses.map((nurse, n) =>
      dates.map((date, d) => {
        const pin = pinned.get(`${nurse.nurse_id}_${date}`);
        if (pin) return [shifts.findIndex((s) => s.shift_id === pin.shift_id) + 1];
        return this.findChoices(cellScores[n][d], required[d]);
      }),
    );

    // 特休與國定假日不計入法定例休；釘選的休假保留原本的假別
    const annualLeaves = new Set(
      this.dataService
        .leaveRequests()
        .filter((r) => r.status === 'A' && r.leave_type === 'L')
        .map((r) => `${r.nurse_id}_${r.leave_date}`),
    );
    const fixedOffTypes = nurses.map((nurse) =>
      dates.map((date, d): OffType | null => {
        const key = `${nurse.nurse_id}_${date}`;
        const pin = pinned.get(key);
        if (pin && pin.shift_id === null) return pin.off_type ?? 'O';
        if (annualLeaves.has(key)) return 'A';
        return this.ruleChecker.isNationalHoliday(date) ? 'H' : null;
      }),
    );
    const restCredits = fixedOffTypes.map((offTypes) =>
      dates.map((date, d) =>
        restPeriods.flatMap((period, p) => {
          const counts = offTypes[d] === null || countsAsRest(period.kind, offTypes[d]);
          return counts && period.dates.includes(date) ? [p] : [];
        }),
      ),
    );
    const normalHourLimits = this.ruleChecker.getNormalHourLimits(unit);
    const restBetween = (prev: Shift | null, next: Shift | null) =>
      prev && next ? this.ruleChecker.calculateRestHours(prev, next) : Infinity;

    return {
      nurses,
      shifts,
      dates,
      pinned,
      fixedOffTypes,
      monthContext,
      problem: {
        dayCount: dates.length,
        nurses: nurses.map((n) => {
          const edges = this.ruleChecker.getMonthEdges(monthContext, n.nurse_id);
          return {
            canLead: n.can_lead,
            sharesNights: this.ruleChecker.sharesNightShifts(n, dates),
            maxMonthHours: n.max_month_hours,
            requiredOffDays: Math.max(n.monthly_off_days, params.min_monthly_off_days),
            shiftChangeConsent: n.shift_change_consent,
            previousRun: edges.previousRun,
            nextRun: edges.nextRun,
            restAfterPrevious: options.map((shift) => restBetween(edges.previousShift, shift)),
            restBeforeNext: options.map((shift) => restBetween(shift, edges.nextShift)),
            restOutside: restPeriods.map((period) => {
              const outside = period.dates
                .filter((date) => !dates.includes(date))
                .map((date) => neighborCells.get(`${n.nurse_id}_${date}`));
              return {
                counted: outside.filter(
                  (c) => c?.shift_id === null && countsAsRest(period.kind, c.off_type),
                ).length,
                unknown: outside.filter((c) => !c).length,
              };
            }),
            normalHoursBefore: restPeriods.map((period) =>
              period.dates
                .filter((date) => date < dates[0])
                .reduce((sum, date) => {
                  const cell = neighborCells.get(`${n.nurse_id}_${date}`);
                  const hours = this.ruleChecker.getCellHours(cell);
                  return sum + countNormalHours(hours, sum, normalHourLimits);
                }, 0),
            ),
          };
        }),
        shifts: shifts.map((s) => ({ workHours: s.work_hours, isNight: s.is_night })),
        required,
        seniorRequired: demands.map((day) => [0, ...day.map((r) => r.seniorRequired)]),
        isDayOff: dayTypes.map((t) => t !== 'W'),
        restHours: options.map((prev) => options.map((next) => restBetween(prev, next))),
        restPeriods: restPeriods.map(({ kind, required, dates: periodDates }) => ({
          kind,
          required,
          days: periodDates.length,
        })),
        restCredits,
        hoursPeriod: dates.map((date) =>
          restPeriods.findIndex((p) => p.kind === 'rest' && p.dates.includes(date)),
        ),
        normalHourLimits,
        overtimeLimit: this.ruleChecker.getOvertimeLimit(unit),
        minSameShiftDays: unit.min_same_shift_days ?? 2,
        cellScores,
        choices,
        maxShiftChangesPerWeek: unit.max_shift_changes_week ?? 1,
        zeroDemandIsHard: unit.zero_demand_hard,
        params,
      },
    };
  }

  /** 一格可以排的代號：不違反單格硬性規則，且該班當天有需求 */
  private findChoices(scores: Score[], required: number[]): number[] {
    const codes = scores.map((_, code) => code);
    const legal = codes.filter((code) => scores[code].hard === 0);
    if (legal.length === 0) {
      // 怎麼排都違規 (例如核准指定班別給不可值夜的人)：取扣分最少的，留給檢核結果提醒
      return [codes.reduce((a, b) => (scores[b].penalty < scores[a].penalty ? b : a))];
    }
    // 沒有休假選項代表已核准指定班別，即使當天需求為 0 也要保留
    return legal.includes(OFF) ? legal.filter((code) => code === OFF || required[code] > 0) : legal;
  }

  /** 把每人每天的代號還原成班表格，並分配例假與休息日 */
  toCells(
    input: RosterInput,
    codeAt: (nurse: number, day: number) => number,
    scheduleId: number,
  ): ScheduleCell[] {
    const { nurses, shifts, dates, pinned } = input;
    return nurses.flatMap((nurse, n) => {
      const offTypes = this.assignOffTypes(input, n, (d) => codeAt(n, d) === OFF);
      return dates.map((date, d): ScheduleCell => {
        const pin = pinned.get(`${nurse.nurse_id}_${date}`);
        if (pin) return { ...pin };
        const code = codeAt(n, d);
        return {
          schedule_id: scheduleId,
          nurse_id: nurse.nurse_id,
          work_date: date,
          shift_id: code === OFF ? null : shifts[code - 1].shift_id,
          off_type: code === OFF ? offTypes[d] : null,
          is_pinned: false,
        };
      });
    });
  }

  /** 每段法定週期先指定足夠的例假 (週日優先)，其餘為休息日 */
  private assignOffTypes(
    { nurses, dates, fixedOffTypes, monthContext }: RosterInput,
    n: number,
    isOff: (day: number) => boolean,
  ): OffType[] {
    const offTypes = fixedOffTypes[n].map((type): OffType => type ?? 'S');
    const isSunday = (date: string) => new Date(`${date}T00:00:00`).getDay() === 0;

    for (const period of monthContext.restPeriods.filter((p) => p.kind === 'regular')) {
      let needed = period.required;
      const candidates: number[] = [];
      for (const date of period.dates) {
        const d = dates.indexOf(date);
        const outside = monthContext.neighborCells.get(`${nurses[n].nurse_id}_${date}`);
        if (d < 0) {
          if (outside?.shift_id === null && outside.off_type === 'R') needed--;
        } else if (isOff(d)) {
          if (fixedOffTypes[n][d] === 'R') needed--;
          if (fixedOffTypes[n][d] === null) candidates.push(d);
        }
      }
      candidates.sort((a, b) => Number(isSunday(dates[b])) - Number(isSunday(dates[a])) || a - b);
      for (const d of candidates.slice(0, Math.max(0, needed))) offTypes[d] = 'R';
    }
    return offTypes;
  }
}
