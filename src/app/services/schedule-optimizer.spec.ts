import { TestBed } from '@angular/core/testing';
import { Nurse, OffType, Schedule, ScheduleCell, Unit } from '../models/schedule.models';
import { installMemoryStorage, makeCell } from '../testing/test-helpers';
import { DataService } from './data.service';
import { RuleCheckerService } from './rule-checker.service';
import { OFF, RosterOptimizer, SeededRandom } from './schedule-optimizer';
import { SchedulerService } from './scheduler.service';

describe('RosterOptimizer', () => {
  let data: DataService;
  let scheduler: SchedulerService;

  beforeEach(() => {
    installMemoryStorage();
    data = TestBed.inject(DataService);
    scheduler = TestBed.inject(SchedulerService);
  });

  const updateNurse = (id: number, changes: Partial<Nurse>) =>
    data.saveNurse({ ...data.nurses().find((n) => n.nurse_id === id)!, ...changes });

  /** 讓每一條規則都有機會被觸發的資料 */
  const setUpEveryRule = () => {
    updateNurse(3, { can_night: false });
    updateNurse(4, { max_month_hours: 120, monthly_off_days: 12 });
    updateNurse(6, { sex: 'M' });
    // 超過 12 小時的長班，與隔天白班只隔 10.5 小時
    data.saveShift({
      ...data.shifts()[0],
      shift_id: 90,
      code: 'L',
      name: '長班',
      start_time: '08:30',
      end_time: '21:30',
      work_hours: 12.5,
      sort_order: 9,
    });
    data.saveProtections(7, [
      {
        protection_id: 901,
        nurse_id: 7,
        protection_type: 'P',
        start_date: '2026-10-05',
        end_date: '2026-10-20',
      },
    ]);
    data.saveProtections(11, [
      {
        protection_id: 902,
        nurse_id: 11,
        protection_type: 'H',
        start_date: '2026-10-10',
        end_date: '2026-10-31',
      },
    ]);
    data.savePreferences(8, [
      { pref_id: 901, nurse_id: 8, pref_type: 'F', shift_id: 1, weekday: null, strength: 10 },
      { pref_id: 902, nurse_id: 8, pref_type: 'O', shift_id: null, weekday: 3, strength: 5 },
      { pref_id: 903, nurse_id: 8, pref_type: 'X', shift_id: 3, weekday: 1, strength: 8 },
    ]);
    data.saveDailyDemands(1, [
      { shift_id: 1, demand_date: '2026-10-06', required: 0, senior_required: 0 },
      { shift_id: 2, demand_date: '2026-10-07', required: 6, senior_required: 3 },
    ]);
    const request = { leave_id: 901, reason: '', status: 'A', created_by: 1, created_at: '' };
    data.leaveRequests.set([
      { ...request, status: 'A', nurse_id: 9, leave_date: '2026-10-08', leave_type: 'L' },
      {
        ...request,
        status: 'A',
        nurse_id: 10,
        leave_date: '2026-10-09',
        leave_type: 'S',
        shift_id: 2,
      },
    ]);
  };

  const OFF_TYPES: OffType[] = ['R', 'S', 'H', 'A', 'O'];
  const randomCell = (random: SeededRandom, scheduleId: number, nurseId: number, date: string) =>
    makeCell(
      scheduleId,
      nurseId,
      date,
      random.next() < 0.3 ? null : 1 + random.below(3),
      OFF_TYPES[random.below(OFF_TYPES.length)],
    );

  /** 前後月份隨機缺幾格，讓跨月週期同時有已知與未知的天數 */
  const addNeighborMonths = (random: SeededRandom) => {
    for (const [id, month, days] of [
      [801, '09', 30],
      [802, '11', 30],
    ] as const) {
      const cells = data
        .nurses()
        .flatMap((n) =>
          Array.from({ length: days }, (_, i) =>
            randomCell(random, id, n.nurse_id, `2026-${month}-${String(i + 1).padStart(2, '0')}`),
          ),
        )
        .filter(() => random.next() < 0.7);
      data.saveSchedule(
        { schedule_id: id, unit_id: 1, year: 2026, month: Number(month), status: 'P' } as Schedule,
        cells,
        [],
      );
    }
  };

  it.each<[string, Partial<Unit>]>([
    ['四週制', {}],
    ['一般工時制', { work_time_system: 'G' }],
    ['八週制', { work_time_system: '8', cycle_start_date: '2026-09-23' }],
    [
      '二週制與嚴格設定',
      {
        work_time_system: '2',
        zero_demand_hard: true,
        pref_as_hard: true,
        max_shift_changes_week: 0,
        min_same_shift_days: 3,
      },
    ],
  ])('計分與檢核器完全一致（%s）', (_, unitChanges) => {
    setUpEveryRule();
    const checker = TestBed.inject(RuleCheckerService);
    const unit = { ...data.units()[0], ...unitChanges };
    const random = new SeededRandom(7);
    addNeighborMonths(random);
    const pinned = ['2026-10-02', '2026-10-13', '2026-10-24'].flatMap((date) =>
      data.nurses().map((n): ScheduleCell => randomCell(random, 1, n.nurse_id, date)),
    );
    const input = scheduler.buildInput(unit, 2026, 10, pinned);
    const { problem, nurses, shifts, dates } = input;
    const optimizer = new RosterOptimizer(problem);
    const seenRules = new Set<string>();

    for (let round = 0; round < 40; round++) {
      // 休假比例由 10% 到 85%，並偏向延續前一天的班，涵蓋各種疏密的班表
      const offRate = 0.1 + (round % 6) * 0.15;
      let code = OFF;
      const roster = problem.choices.flatMap((days, n) =>
        days.map((choices, d) => {
          if (random.next() < 0.6) {
            code = random.next() < offRate ? OFF : 1 + random.below(shifts.length);
          }
          const isPinned = input.pinned.has(`${nurses[n].nurse_id}_${dates[d]}`);
          return isPinned ? choices[0] : code;
        }),
      );
      optimizer.load(roster);

      const cells = scheduler.toCells(input, (n, d) => optimizer.codeAt(n, d), 1);
      const result = checker.evaluateSchedule(unit, 2026, 10, cells, nurses, shifts, dates.length);
      for (const v of result.violations) {
        seenRules.add(v.rule_code === 'BR-L3' ? `BR-L3${v.severity}` : v.rule_code);
      }

      expect(optimizer.score.hard).toBe(result.hardCount);
      expect(Math.abs(optimizer.score.penalty - result.totalPenalty)).toBeLessThan(0.06);
    }

    // 確認比對真的涵蓋到每一條規則
    const expected = 'G2 G3 H1 H2 H3 H4 H5 H6 H7 H8 L1 L12 L3H L3S L7 S1 S2 S3 S4 S5 S6 S7'.split(
      ' ',
    );
    expect([...seenRules].sort()).toEqual(expected.map((r) => `BR-${r}`).sort());
  });

  it('搜尋過程中的累計分數與重新計算的結果相同', () => {
    const { problem, nurses, dates } = scheduler.buildInput(data.units()[0], 2026, 10);
    const optimizer = new RosterOptimizer(problem);
    const found = optimizer.solve(new SeededRandom(3), 20000, Infinity);

    const fresh = new RosterOptimizer(problem);
    fresh.load(nurses.flatMap((_, n) => dates.map((_, d) => optimizer.codeAt(n, d))));
    expect(fresh.score.hard).toBe(found.hard);
    expect(fresh.score.penalty).toBeCloseTo(found.penalty, 6);
  });

  it('只有固定格時直接回傳原班表，不會卡住', () => {
    const { problem } = scheduler.buildInput(data.units()[0], 2026, 10);
    const choices = problem.choices.map((days) => days.map(() => [OFF]));
    const optimizer = new RosterOptimizer({ ...problem, choices });
    optimizer.solve(new SeededRandom(1), 1000, Infinity);
    expect(optimizer.codeAt(0, 0)).toBe(OFF);
  });
});
