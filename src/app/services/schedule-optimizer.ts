import { countNormalHours } from './legal-limits';
import {
  REST_BEHIND_PENALTY,
  REST_SHORTAGE_PENALTY,
  RestKind,
  SHORT_STREAK_PENALTY,
  measureRest,
} from './rest-cycle';
import type { ParamConfig } from './rule-checker.service';

/** 班表以代號表示：0 = 休假，1 起依序對應 shifts */
export const OFF = 0;

export interface Score {
  /** 必須修正的件數 */
  hard: number;
  /** 總扣分 */
  penalty: number;
}

export interface RosterNurse {
  canLead: boolean;
  /** 是否納入夜班公平度 */
  sharesNights: boolean;
  maxMonthHours: number;
  requiredOffDays: number;
  shiftChangeConsent: boolean;
  /** 上月底與下月初連續上班的天數 */
  previousRun: number;
  nextRun: number;
  /** [代號] 1 日與上月最後一班、月底與下月第一班之間的休息時數 */
  restAfterPrevious: number[];
  restBeforeNext: number[];
  /** [法定週期] 本月以外已計入的休假天數，以及還沒有班表的天數 */
  restOutside: { counted: number; unknown: number }[];
  /** [法定週期] 本月 1 日以前累計的正常工時 */
  normalHoursBefore: number[];
}

/** 一段與本月重疊的法定週期 */
export interface RosterRestPeriod {
  kind: RestKind;
  days: number;
  required: number;
}

export interface RosterShift {
  workHours: number;
  isNight: boolean;
}

export interface RosterProblem {
  dayCount: number;
  nurses: RosterNurse[];
  shifts: RosterShift[];
  /** [日][代號] 需求人數與其中的資深人數 */
  required: number[][];
  seniorRequired: number[][];
  /** [日] 是否為假日 */
  isDayOff: boolean[];
  /** [前一天代號][當天代號] 兩班之間的休息時數 */
  restHours: number[][];
  /** [人][日][代號] 單格規則 (資格、休假、偏好) 的違規與扣分 */
  cellScores: Score[][][];
  /** [人][日] 可以排的代號；只有一個時代表該格固定不動 */
  choices: number[][][];
  restPeriods: RosterRestPeriod[];
  /** [人][日] 這天休假時，會計入哪幾段法定週期 (restPeriods 的索引) */
  restCredits: number[][][];
  /** [日] 計算正常工時的週期 (restPeriods 的索引) */
  hoursPeriod: number[];
  normalHourLimits: { dailyNormalHours: number; cycleNormalHours: number };
  overtimeLimit: number;
  minSameShiftDays: number;
  maxShiftChangesPerWeek: number;
  zeroDemandIsHard: boolean;
  params: ParamConfig;
}

/** 可重現的亂數 (NFR-03)：相同種子一定產生相同班表 */
export class SeededRandom {
  private seed: number;

  constructor(seed: number) {
    this.seed = seed % 2147483647;
    if (this.seed <= 0) this.seed += 2147483646;
  }

  /** [0, 1) 的小數 */
  next(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed - 1) / 2147483646;
  }

  /** 0 到 count - 1 的整數 */
  below(count: number): number {
    return Math.floor(this.next() * count);
  }
}

/** 搜尋時每件「必須修正」額外加的分數，讓引擎優先消除硬性違規 */
const HARD_WEIGHT = 1000;
const START_TEMPERATURE = 400;
const END_TEMPERATURE = 8;
/** 仍有硬性違規時，最多換起點重找幾次 */
const MAX_ATTEMPTS = 3;
const MAX_SWAP_DAYS = 5;

interface NurseScore extends Score {
  nights: number;
  holidayShifts: number;
}

/**
 * 以模擬退火找出扣分最低的班表。
 *
 * 每次只重算被改動的人與日期，不必重跑整份檢核。計分必須與 RuleCheckerService 一致，
 * 由 schedule-optimizer.spec.ts 以隨機班表逐一比對；修改檢核規則時兩邊要一起改。
 */
export class RosterOptimizer {
  private readonly nurseCount: number;
  private readonly dayCount: number;
  /** 每人每天的代號，索引為 人 * 天數 + 日 */
  private roster: Uint8Array;
  /** [日][代號] 實到人數與資深人數 */
  private staff: number[][] = [];
  private seniors: number[][] = [];
  private nurseScores: NurseScore[] = [];
  private dayScores: Score[] = [];
  private fairnessPenalty = 0;
  private hard = 0;
  private penalty = 0;
  /** 計算單人分數時，各法定週期的休假天數與正常工時 (重複使用以節省時間) */
  private readonly restCounts: number[];
  private readonly normalHours: number[];

  constructor(private readonly problem: RosterProblem) {
    this.nurseCount = problem.nurses.length;
    this.dayCount = problem.dayCount;
    this.roster = new Uint8Array(this.nurseCount * this.dayCount);
    this.restCounts = new Array<number>(problem.restPeriods.length).fill(0);
    this.normalHours = [...this.restCounts];
  }

  get score(): Score {
    return { hard: this.hard, penalty: this.penalty + this.fairnessPenalty };
  }

  codeAt(nurse: number, day: number): number {
    return this.roster[nurse * this.dayCount + day];
  }

  /** 載入一份完整班表並重新計分 */
  load(roster: ArrayLike<number>): void {
    this.roster = Uint8Array.from(roster);
    const codes = this.problem.shifts.length + 1;
    this.staff = Array.from({ length: this.dayCount }, () => new Array<number>(codes).fill(0));
    this.seniors = Array.from({ length: this.dayCount }, () => new Array<number>(codes).fill(0));
    for (let n = 0; n < this.nurseCount; n++) {
      for (let d = 0; d < this.dayCount; d++) this.count(n, d, this.codeAt(n, d), 1);
    }

    this.nurseScores = this.problem.nurses.map((_, n) => this.scoreNurse(n));
    this.dayScores = this.staff.map((_, d) => this.scoreDay(d));
    this.fairnessPenalty = this.scoreFairness();
    const parts: Score[] = [...this.nurseScores, ...this.dayScores];
    this.hard = parts.reduce((sum, s) => sum + s.hard, 0);
    this.penalty = parts.reduce((sum, s) => sum + s.penalty, 0);
  }

  /**
   * 搜尋最佳班表，結果留在此物件中。
   * deadline 只是避免畫面卡住的保險；一旦觸發，結果就會受電腦速度影響。
   */
  solve(random: SeededRandom, iterations: number, deadline: number): Score {
    const freeCells: number[] = [];
    const start = new Uint8Array(this.roster.length);
    this.problem.choices.forEach((days, n) =>
      days.forEach((choices, d) => {
        const cell = n * this.dayCount + d;
        start[cell] = choices[0];
        if (choices.length > 1) freeCells.push(cell);
      }),
    );

    this.load(start);
    let best = this.roster.slice();
    let bestScore = this.score;
    if (freeCells.length === 0) return bestScore;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      this.load(start);
      for (let i = 0; i < iterations; i++) {
        if (i % 1000 === 0 && performance.now() > deadline) break;
        const temperature =
          START_TEMPERATURE * Math.pow(END_TEMPERATURE / START_TEMPERATURE, i / iterations);
        if (!this.tryMove(this.pickMove(freeCells, random), temperature, random)) continue;

        const score = this.score;
        if (
          score.hard < bestScore.hard ||
          (score.hard === bestScore.hard && score.penalty < bestScore.penalty)
        ) {
          bestScore = score;
          best = this.roster.slice();
        }
      }
      if (bestScore.hard === 0 || performance.now() > deadline) break;
    }

    this.load(best);
    return this.score;
  }

  /** 產生一個小調整：改一格，或讓兩個人互換連續幾天的班。回傳 [格子, 新代號] 清單 */
  private pickMove(freeCells: number[], random: SeededRandom): [number, number][] {
    const cell = freeCells[random.below(freeCells.length)];
    const nurse = Math.floor(cell / this.dayCount);
    const day = cell % this.dayCount;

    if (this.nurseCount === 1 || random.next() < 0.4) {
      const choices = this.problem.choices[nurse][day];
      return [[cell, choices[random.below(choices.length)]]];
    }

    const other = (nurse + 1 + random.below(this.nurseCount - 1)) % this.nurseCount;
    const lastDay = Math.min(this.dayCount, day + 1 + random.below(MAX_SWAP_DAYS));
    const moves: [number, number][] = [];
    for (let d = day; d < lastDay; d++) {
      const mine = this.codeAt(nurse, d);
      const theirs = this.codeAt(other, d);
      if (
        mine !== theirs &&
        this.problem.choices[nurse][d].includes(theirs) &&
        this.problem.choices[other][d].includes(mine)
      ) {
        moves.push([nurse * this.dayCount + d, theirs], [other * this.dayCount + d, mine]);
      }
    }
    return moves;
  }

  /** 套用調整；變差太多就復原並回傳 false */
  private tryMove(moves: [number, number][], temperature: number, random: SeededRandom): boolean {
    const undo: [number, number][] = [];
    const nurses = new Set<number>();
    const days = new Set<number>();
    for (const [cell, code] of moves) {
      if (this.roster[cell] === code) continue;
      undo.push([cell, this.roster[cell]]);
      nurses.add(Math.floor(cell / this.dayCount));
      days.add(cell % this.dayCount);
      this.setCell(cell, code);
    }
    if (undo.length === 0) return false;

    const before = { hard: this.hard, penalty: this.penalty, fairness: this.fairnessPenalty };
    const oldNurses = [...nurses].map((n) => [n, this.nurseScores[n]] as const);
    const oldDays = [...days].map((d) => [d, this.dayScores[d]] as const);

    for (const [n, old] of oldNurses) {
      const score = this.scoreNurse(n);
      this.nurseScores[n] = score;
      this.hard += score.hard - old.hard;
      this.penalty += score.penalty - old.penalty;
    }
    for (const [d, old] of oldDays) {
      const score = this.scoreDay(d);
      this.dayScores[d] = score;
      this.hard += score.hard - old.hard;
      this.penalty += score.penalty - old.penalty;
    }
    this.fairnessPenalty = this.scoreFairness();

    const change =
      (this.hard - before.hard) * HARD_WEIGHT +
      (this.penalty - before.penalty) +
      (this.fairnessPenalty - before.fairness);
    if (change <= 0 || random.next() < Math.exp(-change / temperature)) return true;

    for (const [cell, code] of undo) this.setCell(cell, code);
    for (const [n, old] of oldNurses) this.nurseScores[n] = old;
    for (const [d, old] of oldDays) this.dayScores[d] = old;
    this.hard = before.hard;
    this.penalty = before.penalty;
    this.fairnessPenalty = before.fairness;
    return false;
  }

  private setCell(cell: number, code: number): void {
    const nurse = Math.floor(cell / this.dayCount);
    const day = cell % this.dayCount;
    this.count(nurse, day, this.roster[cell], -1);
    this.count(nurse, day, code, 1);
    this.roster[cell] = code;
  }

  private count(nurse: number, day: number, code: number, amount: number): void {
    this.staff[day][code] += amount;
    if (this.problem.nurses[nurse].canLead) this.seniors[day][code] += amount;
  }

  /** 個人規則：對應檢核器的 BR-H3~H6、BR-L3、BR-L12、BR-G2、BR-G3、BR-S2、BR-S6、BR-S7 與單格規則 */
  private scoreNurse(n: number): NurseScore {
    const { shifts, restHours, restPeriods, isDayOff, params } = this.problem;
    const nurse = this.problem.nurses[n];
    const cellScores = this.problem.cellScores[n];
    const restCredits = this.problem.restCredits[n];
    const { hoursPeriod, normalHourLimits } = this.problem;
    const { restCounts, normalHours } = this;
    for (let p = 0; p < restCounts.length; p++) {
      restCounts[p] = nurse.restOutside[p].counted;
      normalHours[p] = nurse.normalHoursBefore[p];
    }
    const lastDay = this.dayCount - 1;
    let hard = 0;
    let penalty = 0;
    let offDays = 0;
    let hours = 0;
    let overtime = 0;
    let nights = 0;
    let holidayShifts = 0;
    let run = nurse.previousRun;
    let longestRun = 0;
    let isolatedOff = 0;
    let shiftChanges = 0;
    let shortStreaks = 0;
    let sameShiftStreak = 0;
    let lastShift = OFF;
    let yesterday = OFF;

    for (let d = 0; d <= lastDay; d++) {
      const code = this.codeAt(n, d);
      hard += cellScores[d][code].hard;
      penalty += cellScores[d][code].penalty;

      if (code === OFF) {
        offDays++;
        run = 0;
        for (const p of restCredits[d]) restCounts[p]++;
        if (yesterday !== OFF && d < lastDay && this.codeAt(n, d + 1) !== OFF) isolatedOff++;
      } else {
        const shift = shifts[code - 1];
        hours += shift.workHours;
        const p = hoursPeriod[d];
        const normal = countNormalHours(shift.workHours, normalHours[p], normalHourLimits);
        normalHours[p] += normal;
        overtime += shift.workHours - normal;
        if (shift.isNight) nights++;
        if (isDayOff[d]) holidayShifts++;
        run++;
        if (run > longestRun) longestRun = run;
        const rest = d === 0 ? nurse.restAfterPrevious[code] : restHours[yesterday][code];
        if (rest < params.min_rest_hours) {
          hard++;
          penalty += params.w_rest_hours;
        } else if (rest < 12) {
          penalty += 15;
        }
        if (lastShift === code) {
          sameShiftStreak++;
        } else {
          if (lastShift !== OFF) {
            if (shiftChanges > 0 && sameShiftStreak < this.problem.minSameShiftDays) shortStreaks++;
            shiftChanges++;
          }
          sameShiftStreak = 1;
          lastShift = code;
        }
      }
      yesterday = code;
    }

    if (yesterday !== OFF) {
      longestRun = Math.max(longestRun, run + nurse.nextRun);
      const rest = nurse.restBeforeNext[yesterday];
      if (rest < params.min_rest_hours) {
        hard++;
        penalty += params.w_rest_hours;
      } else if (rest < 12) {
        penalty += 15;
      }
    }
    for (let p = 0; p < restCounts.length; p++) {
      const { missing, behind } = measureRest(
        restPeriods[p],
        restCounts[p],
        nurse.restOutside[p].unknown,
      );
      if (missing > 0) hard++;
      penalty += REST_SHORTAGE_PENALTY * missing + REST_BEHIND_PENALTY * behind;
    }

    if (longestRun > params.max_consecutive_days) {
      hard++;
      penalty += params.w_consecutive * (longestRun - params.max_consecutive_days);
    }
    if (offDays < nurse.requiredOffDays) {
      hard++;
      penalty += params.w_consecutive * (nurse.requiredOffDays - offDays);
    }
    if (hours > nurse.maxMonthHours) {
      hard++;
      penalty += params.w_work_hours * ((hours - nurse.maxMonthHours) / 8);
    }
    // 與檢核器相同，先消除小數累加的誤差
    overtime = Math.round(overtime * 100) / 100;
    if (overtime > this.problem.overtimeLimit) {
      hard++;
      penalty += params.w_work_hours * ((overtime - this.problem.overtimeLimit) / 8);
    }
    penalty += SHORT_STREAK_PENALTY * shortStreaks;
    if (nights > params.max_night_shifts_suggested) {
      penalty += 50 * (nights - params.max_night_shifts_suggested);
    }
    if (isolatedOff >= 3) penalty += params.w_isolated_off * isolatedOff;
    if (
      !nurse.shiftChangeConsent &&
      (shiftChanges / this.dayCount) * 7 > this.problem.maxShiftChangesPerWeek
    ) {
      penalty += 40;
    }
    return { hard, penalty, nights, holidayShifts };
  }

  /** 每日人力規則：對應檢核器的 BR-H1、BR-H2、BR-S1 */
  private scoreDay(d: number): Score {
    const { params, zeroDemandIsHard } = this.problem;
    let hard = 0;
    let penalty = 0;
    for (let code = 1; code <= this.problem.shifts.length; code++) {
      const required = this.problem.required[d][code];
      const actual = this.staff[d][code];
      if (actual < required) {
        hard++;
        penalty += params.w_staffing * (required - actual);
      } else if (actual > required) {
        if (required > 0) {
          penalty += params.w_overstaffing * (actual - required);
        } else if (zeroDemandIsHard) {
          hard++;
          penalty += params.w_staffing * actual;
        }
      }

      const seniorShortage = this.problem.seniorRequired[d][code] - this.seniors[d][code];
      if (seniorShortage > 0) {
        hard++;
        penalty += params.w_senior * seniorShortage;
      }
    }
    return { hard, penalty };
  }

  /** 公平度：對應檢核器的 BR-S3 (夜班) 與 BR-S4 (假日班) */
  private scoreFairness(): number {
    const { nurses, params } = this.problem;
    let nightTotal = 0;
    let nightNurses = 0;
    let holidayTotal = 0;
    for (let n = 0; n < nurses.length; n++) {
      holidayTotal += this.nurseScores[n].holidayShifts;
      if (!nurses[n].sharesNights) continue;
      nightTotal += this.nurseScores[n].nights;
      nightNurses++;
    }

    let penalty = 0;
    for (let n = 0; n < nurses.length; n++) {
      const holidayGap = Math.abs(this.nurseScores[n].holidayShifts - holidayTotal / nurses.length);
      if (holidayGap >= 2.5) penalty += params.w_holiday_fairness * holidayGap;
      if (!nurses[n].sharesNights) continue;
      const nightGap = Math.abs(this.nurseScores[n].nights - nightTotal / nightNurses);
      if (nightGap >= 2.5) penalty += params.w_night_fairness * nightGap;
    }
    return penalty;
  }
}
