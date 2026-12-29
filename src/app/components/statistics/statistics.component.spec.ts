import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DataService } from '../../services/data.service';
import { installMemoryStorage, makeCell, pickOption, settle, signInAs } from '../../testing/test-helpers';
import { OffType, Schedule } from '../../models/schedule.models';
import { addDays } from '../../services/rest-cycle';
import { StatisticsComponent } from './statistics.component';

describe('StatisticsComponent', () => {
  // 這些案例驗證 2026 年 10 月的示範班表，與執行測試的當日無關。
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T04:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  const schedule = (id: number, unit: number, month: number) =>
    ({ schedule_id: id, unit_id: unit, year: 2026, month, status: 'D' }) as Schedule;

  it('切換月份與單位後，統計跟著更新', async () => {
    installMemoryStorage();
    signInAs('admin');
    const data = TestBed.inject(DataService);
    data.saveShift({ ...data.shifts()[0], shift_id: 21, unit_id: 2 }); // ICU 也有代碼 D 的白班
    data.saveNurse({ ...data.nurses()[1], nurse_id: 99, unit_id: 2, name: '測試加護' });
    data.saveSchedule(schedule(1, 1, 11), [makeCell(1, 2, '2026-11-02', 1)], []);
    data.saveSchedule(
      schedule(2, 2, 11),
      [makeCell(2, 99, '2026-11-02', 21), makeCell(2, 99, '2026-11-03', 21)],
      [],
    );

    const fixture = TestBed.createComponent(StatisticsComponent);
    await settle(fixture);
    const find = (selector: string) => fixture.nativeElement.querySelector(selector);
    /** 個人統計表中，該同仁的白班、小夜、大夜班數 */
    const shiftCounts = (name: string): string[] => {
      const row = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('tbody tr')).find(
        (r) => r.textContent?.includes(name),
      )!;
      return Array.from(row.querySelectorAll('td'))
        .slice(3, 6)
        .map((td) => td.textContent!.trim());
    };

    await pickOption(fixture, find('[aria-label="統計月份"]'), '11月');
    expect(shiftCounts('張佩芬')).toEqual(['1', '0', '0']);

    await pickOption(fixture, find('select'), 'ICU');
    expect(shiftCounts('測試加護')).toEqual(['2', '0', '0']);
  });

  it('公平度長條圖直接列出班數，由多到少排列，差距大的標示偏多或偏少', async () => {
    installMemoryStorage();
    signInAs('user1');
    const data = TestBed.inject(DataService);
    const nights = (nurseId: number, count: number) =>
      Array.from({ length: count }, (_, i) => makeCell(1, nurseId, addDays('2026-10-05', i), 2));
    data.saveSchedule(schedule(1, 1, 10), [...nights(2, 1), ...nights(3, 9)], []);
    const fixture = TestBed.createComponent(StatisticsComponent);
    await settle(fixture);
    const rows = [...fixture.nativeElement.querySelector('.bar-chart').querySelectorAll('.bar-row')].map((r) =>
      [...(r as HTMLElement).children].map((c) => c.textContent!.trim()).filter(Boolean),
    );
    expect(rows[0]).toEqual(['王美玲', '9', '偏多']);
    expect(rows[1]).toEqual(['張佩芬', '1']);
    expect(rows.at(-1)![1]).toBe('0');
  });

  describe('法定週期檢核表', () => {
    let data: DataService;
    let fixture: ComponentFixture<StatisticsComponent>;
    const NURSE = 2; // 張佩芬
    // 四週週期 2026-09-14 ~ 2026-10-11，10/1 是第 18 天
    const twoWeeks = 'DDDDDSRDDDDDSR';
    const save = (id: number, start: string, pattern: string) =>
      data.saveSchedule(
        schedule(id, 1, id),
        [...pattern].map((code, i) =>
          makeCell(id, NURSE, addDays(start, i), code === 'D' ? 1 : null, code as OffType),
        ),
        [],
      );
    const show = async (cycle: string) => {
      fixture = TestBed.createComponent(StatisticsComponent);
      await settle(fixture);
      await pickOption(
        fixture,
        fixture.nativeElement.querySelector('[aria-label="法定週期"]'),
        cycle,
      );
    };
    const cycleRow = () => {
      const rows: HTMLElement[] = [
        ...fixture.nativeElement.querySelectorAll('.cycle-table tbody tr'),
      ];
      const row = rows.find((r) => r.textContent!.includes('張佩芬'))!;
      return [...row.querySelectorAll('td')].slice(1).map((td) => td.textContent!.trim());
    };

    beforeEach(() => {
      installMemoryStorage();
      data = TestBed.inject(DataService);
      save(9, '2026-09-14', (twoWeeks + twoWeeks).slice(0, 17));
    });

    it('例假與休息日是實際排定的日數，並計入上個月', async () => {
      save(10, '2026-10-01', (twoWeeks + twoWeeks).slice(17));
      await show('2026-09-14');
      expect(cycleRow()).toEqual(['4 日', '4 日', '8 日', '160 小時', '0 天', '合規']);
      const header = fixture.nativeElement.querySelector('.cycle-table thead').textContent;
      expect(header).toContain('例假 (應 ≥ 4)');
      expect(header).toContain('例休合計 (應 ≥ 8)');
    });

    it('特休不計入例休，不足時標示出來', async () => {
      save(10, '2026-10-01', (twoWeeks + twoWeeks).slice(17).replace('S', 'A'));
      await show('2026-09-14');
      expect(cycleRow()).toEqual(['4 日', '3 日', '7 日', '160 小時', '0 天', '例休不足']);
      const problem = fixture.nativeElement.querySelector('.badge-danger[title*="張佩芬"]');
      expect(problem.title).toContain('例假與休息日只有 7 日');
    });

    it('後面的月份還沒有班表時顯示尚未排完，不直接判定合規', async () => {
      save(10, '2026-10-12', 'DDDDDSR');
      await show('2026-10-12');
      expect(cycleRow().slice(2)).toEqual(['2 日', '40 小時', '21 天', '尚未排完']);
    });
  });
});
