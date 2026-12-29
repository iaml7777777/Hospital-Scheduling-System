import { TestBed } from '@angular/core/testing';
import { installMemoryStorage } from '../testing/test-helpers';
import { Schedule, Violation } from '../models/schedule.models';
import { DataService } from './data.service';

describe('DataService 載入舊版存成文字的資料', () => {
  const load = (saved: Record<string, unknown>) => {
    const items = Object.entries(saved).map(([k, v]) => [`hospital_sched_${k}`, v]);
    installMemoryStorage({ hospital_sched_initialized: true, ...Object.fromEntries(items) });
    return TestBed.inject(DataService);
  };
  const schedule = (id: number, month: unknown) => ({
    schedule_id: id,
    unit_id: 1,
    year: 2026,
    month,
  });

  it('把編號與星期轉回數字，其他文字不變', () => {
    const data = load({
      leaveRequests: [{ leave_id: 9, nurse_id: '4', shift_id: '2', reason: '123' }],
      preferences: [
        { pref_id: 1, nurse_id: 3, shift_id: '2', weekday: '0' },
        { pref_id: 2, nurse_id: 3, shift_id: 1, weekday: 'null' },
      ],
    });
    expect(data.leaveRequests()[0]).toMatchObject({ nurse_id: 4, shift_id: 2, reason: '123' });
    expect(data.preferences().map((p) => p.weekday)).toEqual([0, null]);
    expect(data.preferences()[0].shift_id).toBe(2);
  });

  it('月份為文字的班表可以重新找到', () => {
    const data = load({ schedules: [schedule(1, 10), schedule(2, '11')] });
    expect(data.schedules().map((s) => s.month)).toEqual([10, 11]);
  });

  it('同月份已有正常班表時，不刪除也不讓重複的那份蓋過去', () => {
    const data = load({ schedules: [schedule(2, '10'), schedule(1, 10)] });
    expect(data.schedules()).toHaveLength(2);
    expect(data.schedules().find((s) => s.month === 10)?.schedule_id).toBe(1);
  });
});

describe('DataService 儲存檢核結果', () => {
  it('重複儲存同一份班表時不累積違規紀錄，也不影響其他班表', () => {
    installMemoryStorage();
    const data = TestBed.inject(DataService);
    const violation = (message: string) =>
      ({ rule_code: 'BR-H1', severity: 'H', message, penalty: 1 }) as Violation;
    const schedule = (schedule_id: number) => ({ schedule_id }) as Schedule;

    data.violations.set([violation('舊版沒有班表編號的紀錄')]);
    data.saveSchedule(schedule(1), [], [violation('甲')]);
    data.saveSchedule(schedule(2), [], [violation('乙')]);
    data.saveSchedule(schedule(1), [], [violation('丙')]);
    expect(data.violations().map((v) => [v.schedule_id, v.message])).toEqual([
      [2, '乙'],
      [1, '丙'],
    ]);
  });
});
