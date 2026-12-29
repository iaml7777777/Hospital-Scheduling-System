import { TestBed } from '@angular/core/testing';
import { ScheduleCell } from '../models/schedule.models';
import { installMemoryStorage } from '../testing/test-helpers';
import { DataService } from './data.service';
import { SchedulerService } from './scheduler.service';

describe('SchedulerService', () => {
  let data: DataService;
  let scheduler: SchedulerService;
  const generate = (month = 10, year = 2026, seed?: number, keepPinned = false) =>
    scheduler.generateSchedule(data.units()[0], year, month, keepPinned, seed);
  const cellOf = (cells: ScheduleCell[], nurseId: number, date: string) =>
    cells.find((c) => c.nurse_id === nurseId && c.work_date === date)!;
  const setParam = (key: string, value: string) =>
    data.saveSystemParams(
      data.systemParams().map((p) => (p.param_key === key ? { ...p, param_value: value } : p)),
    );

  beforeEach(() => {
    installMemoryStorage();
    data = TestBed.inject(DataService);
    scheduler = TestBed.inject(SchedulerService);
  });

  it.each([
    [2026, 10],
    [2026, 12],
    [2027, 1],
    [2027, 4],
  ])(
    '示範資料在 %i 年 %i 月排得出沒有硬性違規的班表',
    (year, month) => {
      for (const seed of [undefined, 1, 2]) {
        expect(generate(month, year, seed).result.hardCount).toBe(0);
      }
    },
    30000,
  );

  it('春節人力確實不足時，違規只集中在缺人，不犧牲法定例休', () => {
    const { result } = generate(2, 2027); // 週期內全部人力少 3 人日
    const hardRules = result.violations.filter((v) => v.severity === 'H').map((v) => v.rule_code);
    expect(hardRules.length).toBeGreaterThan(0);
    expect(hardRules.length).toBeLessThanOrEqual(3);
    expect(new Set(hardRules)).toEqual(new Set(['BR-H1']));
  });

  it('申報不宜夜間的同仁在期間內不排夜班', () => {
    data.saveProtections(6, [
      {
        protection_id: 1,
        nurse_id: 6,
        protection_type: 'H',
        start_date: '2026-10-01',
        end_date: '2026-10-31',
      },
    ]);
    const { cells, result } = generate();
    expect(new Set(cells.filter((c) => c.nurse_id === 6).map((c) => c.shift_id))).toEqual(
      new Set([1, null]),
    );
    expect(result.hardCount).toBe(0);
  });

  it('國定假日當天休假標為 H，補假日休假標為例假或休息日', () => {
    const { cells } = generate();
    const offTypesOn = (date: string) => [
      ...new Set(cells.filter((c) => c.work_date === date && !c.shift_id).map((c) => c.off_type)),
    ];
    expect(offTypesOn('2026-10-10')).toEqual(['H']);
    expect(offTypesOn('2026-10-09')).not.toContain('H');
  });

  it('每天每班的資深人數都達到需求', () => {
    const { cells } = generate();
    const seniors = new Set(
      data
        .nurses()
        .filter((n) => n.can_lead)
        .map((n) => n.nurse_id),
    );
    for (const cell of cells.filter((c) => c.nurse_id === 1)) {
      const weekday = new Date(`${cell.work_date}T00:00:00`).getDay();
      if (weekday === 0 || weekday === 6) continue;
      if (data.holidays().some((h) => h.holiday_date === cell.work_date)) continue;
      for (const demand of data.staffingDemands().filter((d) => d.day_type === 'W')) {
        const actual = cells.filter(
          (c) =>
            c.work_date === cell.work_date &&
            c.shift_id === demand.shift_id &&
            seniors.has(c.nurse_id),
        ).length;
        expect(actual).toBeGreaterThanOrEqual(demand.senior_required);
      }
    }
  });

  it('相同種子產生相同班表，不同種子產生不同班表', () => {
    const roster = (seed: number) => generate(10, 2026, seed).cells.map((c) => c.shift_id);
    const first = roster(5);
    expect(roster(5)).toEqual(first);
    expect(roster(6)).not.toEqual(first);
  });

  it('採用系統參數的迭代次數', () => {
    setParam('max_iterations', '1');
    expect(generate().result.hardCount).toBeGreaterThan(0);
  });

  it('保留核准的休假與指定班別', () => {
    const request = { reason: '', status: 'A' as const, created_by: 1, created_at: '' };
    data.leaveRequests.set([
      { ...request, leave_id: 1, nurse_id: 2, leave_date: '2026-10-13', leave_type: 'L' },
      {
        ...request,
        leave_id: 2,
        nurse_id: 6,
        leave_date: '2026-10-14',
        leave_type: 'S',
        shift_id: 2,
      },
    ]);
    const { cells, result } = generate();
    expect(cellOf(cells, 2, '2026-10-13')).toMatchObject({ shift_id: null, off_type: 'A' });
    expect(cellOf(cells, 6, '2026-10-14').shift_id).toBe(2);
    expect(result.hardCount).toBe(0);
  });

  it('保留釘選時，釘選的格子不變', () => {
    const { schedule, cells, result } = generate();
    const working = cells.filter((c) => c.shift_id !== null).slice(0, 5);
    data.saveSchedule(
      schedule,
      cells.map((c) => (working.includes(c) ? { ...c, is_pinned: true } : c)),
      result.violations,
    );

    const next = generate(10, 2026, 77, true).cells;
    for (const cell of working) {
      expect(cellOf(next, cell.nurse_id, cell.work_date)).toMatchObject({
        shift_id: cell.shift_id,
        is_pinned: true,
      });
    }
    expect(next.map((c) => c.shift_id)).not.toEqual(cells.map((c) => c.shift_id));
  });

  it('需求為 0 的班別當天不排人', () => {
    data.saveDailyDemands(1, [
      { shift_id: 1, demand_date: '2026-10-06', required: 0, senior_required: 0 },
    ]);
    const { cells } = generate();
    expect(cells.some((c) => c.work_date === '2026-10-06' && c.shift_id === 1)).toBe(false);
  });

  it('連續排三個月，銜接處與跨月週期都沒有硬性違規', () => {
    for (const month of [10, 11, 12]) {
      const { schedule, cells, result } = generate(month);
      expect(result.hardCount).toBe(0);
      const schedule_id = month;
      data.saveSchedule(
        { ...schedule, schedule_id },
        cells.map((c) => ({ ...c, schedule_id })),
        result.violations,
      );
    }
  }, 30000);

  it('核准特休不佔用法定例休天數', () => {
    data.leaveRequests.set(
      ['2026-10-13', '2026-10-14', '2026-10-20', '2026-10-21'].map((leave_date, i) => ({
        leave_id: i + 1,
        nurse_id: 6,
        leave_date,
        leave_type: 'L' as const,
        reason: '',
        status: 'A' as const,
        created_by: 1,
        created_at: '',
      })),
    );
    const { cells, result } = generate();
    expect(result.hardCount).toBe(0);
    const rests = cells.filter(
      (c) =>
        c.nurse_id === 6 &&
        c.work_date >= '2026-10-12' &&
        (c.off_type === 'R' || c.off_type === 'S'),
    );
    // 10/12 起的四週週期在本月有 20 天，按比例應先休 6 日，不含 4 日特休
    expect(rests.length).toBeGreaterThanOrEqual(6);
  });

  it('重新排出的班表一律是草稿', () => {
    const { schedule, cells, result } = generate();
    data.saveSchedule({ ...schedule, status: 'P' }, cells, result.violations);
    expect(generate().schedule.status).toBe('D');
  });
});
