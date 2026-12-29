import { TestBed } from '@angular/core/testing';
import { OffType, ProtectionType, Schedule, Unit, Violation } from '../models/schedule.models';
import { installMemoryStorage, makeCell } from '../testing/test-helpers';
import { DataService } from './data.service';
import { addDays } from './rest-cycle';
import { RuleCheckerService, findNewHardViolations } from './rule-checker.service';

describe('RuleCheckerService', () => {
  const NURSE = 2;
  let data: DataService;
  let checker: RuleCheckerService;
  const schedule = (month: number) =>
    ({ schedule_id: month, unit_id: 1, year: 2026, month, status: 'P' }) as Schedule;

  /** 從 start 起逐日排班：D、E、N 為班別，其他字元為假別 */
  const save = (start: string, pattern: string) => {
    const month = Number(start.slice(5, 7));
    const existing = data.scheduleCells().filter((c) => c.schedule_id === month);
    const cells = [...pattern].map((code, i) => {
      const shiftId = 'DEN'.indexOf(code) + 1;
      return makeCell(month, NURSE, addDays(start, i), shiftId || null, code as OffType);
    });
    data.saveSchedule(schedule(month), [...existing, ...cells], []);
  };
  const check = (month: number, rule: string): Violation[] =>
    checker
      .evaluate(
        schedule(month),
        data.scheduleCells().filter((c) => c.schedule_id === month),
      )
      .violations.filter((v) => v.nurse_id === NURSE && v.rule_code === rule);

  beforeEach(() => {
    installMemoryStorage();
    data = TestBed.inject(DataService);
    checker = TestBed.inject(RuleCheckerService);
  });

  describe('跨月檢查', () => {
    it('上月底小夜班接本月 1 日白班，標示在 1 日', () => {
      save('2026-09-30', 'E');
      save('2026-10-01', 'D');
      expect(check(10, 'BR-H3')).toMatchObject([{ work_date: '2026-10-01', shift_code: 'D' }]);
    });

    it('下月已有班表時，月底也要銜接，標示在本月最後一天', () => {
      save('2026-10-31', 'E');
      save('2026-11-01', 'D');
      expect(check(10, 'BR-H3')).toMatchObject([{ work_date: '2026-10-31', shift_code: 'E' }]);
    });

    it('連續上班天數累計前後月份', () => {
      save('2026-09-27', 'DDDD');
      save('2026-10-01', 'DD');
      expect(check(10, 'BR-H4')).toEqual([]); // 共 6 天
      save('2026-10-03', 'D');
      expect(check(10, 'BR-H4')[0].message).toContain('7 天');
    });

    it('上月底的連班在本月 1 日休假時不算進本月', () => {
      save('2026-09-24', 'DDDDDDD');
      save('2026-10-01', 'RD');
      expect(check(10, 'BR-H4')).toEqual([]);
    });
  });

  describe('法定例假與休息日', () => {
    // 四週週期 2026-09-14 ~ 2026-10-11，每二週一段，各 2 例假、2 休息日
    const twoWeeks = 'DDDDDSRDDDDDSR';
    const saveCycle = (days: string) => {
      save('2026-09-14', days.slice(0, 17));
      save('2026-10-01', days.slice(17));
    };

    it('剛好 8 日時合格', () => {
      saveCycle(twoWeeks + twoWeeks);
      expect(check(10, 'BR-L3').filter((v) => v.severity === 'H')).toEqual([]);
    });

    it.each(['A', 'H', 'O'])('休息日換成其他假別 (%s) 時不計入', (offType) => {
      saveCycle(twoWeeks + twoWeeks.replace('S', offType));
      const [violation, ...others] = check(10, 'BR-L3').filter((v) => v.severity === 'H');
      expect(others).toEqual([]);
      expect(violation.message).toContain('2026-09-14 ~ 2026-10-11 的例假與休息日只有 7 日');
    });

    it('合計足夠但二週內例假不到 2 日時不合格', () => {
      saveCycle(twoWeeks + twoWeeks.replace('R', 'S'));
      const [violation] = check(10, 'BR-L3').filter((v) => v.severity === 'H');
      expect(violation.message).toContain('2026-09-28 ~ 2026-10-11 的例假只有 1 日');
    });

    it('沒有上月班表時不誤判違規，只在確定來不及時才算', () => {
      save('2026-10-01', 'DDDDDSRDDDD');
      expect(check(10, 'BR-L3').filter((v) => v.severity === 'H')).toEqual([]);
    });
  });

  describe('勞基法夜間工作與工時', () => {
    const updateUnit = (changes: Partial<Unit>) =>
      data.saveUnit({ ...data.units().find((u) => u.unit_id === 1)!, ...changes });
    const protect = (protection_type: ProtectionType) =>
      data.saveProtections(NURSE, [
        {
          protection_id: 1,
          nurse_id: NURSE,
          protection_type,
          start_date: '2026-10-02',
          end_date: '2026-10-31',
        },
      ]);

    it.each<[ProtectionType, string]>([
      ['P', '§49 第5項'],
      ['B', '§49 第5項'],
      ['H', '§49 第3項'],
    ])('保護類型 %s 在期間內排夜班時違規', (type, lawRef) => {
      protect(type);
      save('2026-10-01', 'NRN');
      const violations = check(10, 'BR-L7');
      expect(violations).toMatchObject([{ work_date: '2026-10-03', severity: 'H' }]);
      expect(violations[0].law_ref).toContain(lawRef);
    });

    it('女性排夜班本身不算違規', () => {
      save('2026-10-01', 'NN');
      expect(data.nurses().find((n) => n.nurse_id === NURSE)!.sex).toBe('F');
      expect([...check(10, 'BR-L7'), ...check(10, 'BR-L8')]).toEqual([]);
    });

    it('整月受夜間保護的同仁不列入夜班公平度', () => {
      const nurse = data.nurses().find((n) => n.nurse_id === NURSE)!;
      expect(checker.sharesNightShifts(nurse, ['2026-10-05', '2026-10-06'])).toBe(true);
      protect('H');
      expect(checker.sharesNightShifts(nurse, ['2026-10-05', '2026-10-06'])).toBe(false);
    });

    it.each([
      [12, 0],
      [12.5, 1],
    ])('單日 %d 小時的班有 %d 項超時違規', (work_hours, count) => {
      data.saveShift({ ...data.shifts().find((x) => x.shift_id === 1)!, work_hours });
      save('2026-10-01', 'D');
      expect(check(10, 'BR-L1')).toHaveLength(count);
    });

    it('當月延長工時上限為 46 小時，經同意後為 54 小時', () => {
      // 一般工時制每日 8 小時，13 天各延長 4 小時，共 52 小時
      data.saveShift({ ...data.shifts().find((x) => x.shift_id === 1)!, work_hours: 12 });
      updateUnit({ work_time_system: 'G', overtime_54_approved: false });
      save('2026-10-01', 'DRDRDRDRDRDRDRDRDRDRDRDRD');
      expect(check(10, 'BR-L12')[0].message).toContain('52 小時，超過上限 46 小時');
      updateUnit({ overtime_54_approved: true });
      expect(check(10, 'BR-L12')).toEqual([]);
    });

    it('彈性工時沒有在本月 1 日前取得同意時違規，一般工時制不需要', () => {
      const violations = () =>
        checker.evaluate(schedule(10), []).violations.filter((v) => v.rule_code === 'BR-L2');
      expect(violations()).toEqual([]);
      updateUnit({ lm_approval_date: '2026-10-02' });
      expect(violations()[0].message).toContain('晚於本月 1 日');
      updateUnit({ lm_approval_date: '' });
      expect(violations()[0].message).toContain('尚未登錄');
      updateUnit({ work_time_system: 'G' });
      expect(violations()).toEqual([]);
    });

    it('同一班別未連續滿最少天數就換班時提醒，天數依單位設定', () => {
      save('2026-10-01', 'DDERNNRDD');
      expect(check(10, 'BR-G3')).toMatchObject([{ severity: 'S', penalty: 15 }]);
      updateUnit({ min_same_shift_days: 3 });
      expect(check(10, 'BR-G3')).toMatchObject([{ penalty: 30 }]);
      updateUnit({ min_same_shift_days: 1 });
      expect(check(10, 'BR-G3')).toEqual([]);
    });

    it('每週換班次數上限可設為 0', () => {
      const nurse = data.nurses().find((n) => n.nurse_id === NURSE)!;
      data.saveNurse({ ...nurse, shift_change_consent: false });
      save('2026-10-01', 'DDEE');
      expect(check(10, 'BR-S7')).toEqual([]);
      updateUnit({ max_shift_changes_week: 0 });
      expect(check(10, 'BR-S7')).toHaveLength(1);
    });

    it('補假日不是同仁的國定假日', () => {
      expect(checker.isNationalHoliday('2026-10-10')).toBe(true);
      expect(checker.isNationalHoliday('2026-10-09')).toBe(false);
    });
  });

  describe('findNewHardViolations', () => {
    const shortage = (penalty: number, severity: 'H' | 'S' = 'H'): Violation => ({
      rule_code: 'BR-H1',
      severity,
      work_date: '2026-10-01',
      shift_id: 1,
      message: '',
      penalty,
    });

    it('只回報新增或變嚴重的硬性違規', () => {
      expect(findNewHardViolations([shortage(800)], [shortage(800)])).toEqual([]);
      expect(findNewHardViolations([shortage(1600)], [shortage(800)])).toEqual([]);
      expect(findNewHardViolations([shortage(800)], [shortage(1600)])).toHaveLength(1);
      expect(findNewHardViolations([], [shortage(800)])).toHaveLength(1);
      expect(findNewHardViolations([], [shortage(800, 'S')])).toEqual([]);
    });
  });
});
