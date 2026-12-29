import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DataService } from '../../services/data.service';
import {
  answerDialogs,
  clickButton,
  installMemoryStorage,
  pickOption,
  settle,
  signInAs,
} from '../../testing/test-helpers';
import { ScheduleViewComponent } from './schedule-view.component';

describe('ScheduleViewComponent 切換單位與月份', () => {
  // 這些案例驗證 2026 年 10 月的示範班表，與執行測試的當日無關。
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T04:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  let data: DataService;
  let fixture: ComponentFixture<ScheduleViewComponent>;
  const select = (index: number): HTMLSelectElement =>
    fixture.nativeElement.querySelectorAll('.filter-controls select')[index];
  const text = (): string => fixture.nativeElement.textContent;
  const dayColumns = (): number => fixture.nativeElement.querySelectorAll('thead .day-num').length;

  const autoSchedule = async () => {
    const before = data.scheduleCells();
    await clickButton(fixture, '自動排班');
    await vi.waitFor(() => expect(data.scheduleCells()).not.toBe(before), { timeout: 15000 });
    await settle(fixture);
  };

  beforeEach(async () => {
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    data = TestBed.inject(DataService);
    signInAs('admin');
    fixture = TestBed.createComponent(ScheduleViewComponent);
    await settle(fixture);
  });

  afterEach(() => vi.restoreAllMocks());

  it('切到 11 月只有 30 天，切回 10 月仍是同一份班表', async () => {
    await autoSchedule();
    expect(dayColumns()).toBe(31);
    const october = data.schedules()[0].schedule_id;

    await pickOption(fixture, select(2), '11 月');
    expect(text()).toContain('尚未建立班表');
    await autoSchedule();
    fixture.componentInstance.loadScheduleData();
    await settle(fixture);
    expect(dayColumns()).toBe(30);
    expect(text()).not.toContain('2026-11-31');

    await pickOption(fixture, select(2), '10 月');
    expect(dayColumns()).toBe(31);
    expect(fixture.componentInstance.currentSchedule()?.schedule_id).toBe(october);
    expect(data.schedules().map((s) => s.month)).toEqual([10, 11]);
  }, 30000);

  it('管理員切換單位後，顯示並排定該單位的人員', async () => {
    data.saveNurse({ ...data.nurses()[1], nurse_id: 99, unit_id: 2, name: '測試加護' });
    await pickOption(fixture, select(0), 'ICU');
    await autoSchedule();
    expect(data.schedules()[0].unit_id).toBe(2);
    expect(text()).toContain('測試加護');
    expect(text()).not.toContain('王美玲');
  }, 30000);

  it('示範資料自動排班後沒有硬性違規，可以公布', async () => {
    const dialogs = answerDialogs();
    await autoSchedule();
    expect(data.schedules()[0].hard_count).toBe(0);
    await clickButton(fixture, '公布班表');
    expect(data.schedules()[0].status).toBe('P');
    expect(text()).toContain('已公布');
    expect(dialogs.confirms).toHaveLength(1);
  }, 30000);

  it('公布前按取消，班表維持草稿', async () => {
    answerDialogs(false);
    await autoSchedule();
    await clickButton(fixture, '公布班表');
    expect(data.schedules()[0].status).toBe('D');
  }, 30000);

  it('檢核清單先列必須修正，再依扣分排序，點選後標示班表上的位置', async () => {
    await autoSchedule();
    const cell = data.scheduleCells().find((c) => c.shift_id === 1)!;
    const day = Number(cell.work_date.slice(8));
    fixture.componentInstance.openCellModal(data.nurses().find((n) => n.nurse_id === cell.nurse_id)!, day);
    fixture.componentInstance.tempShiftId = null;
    await settle(fixture);
    await clickButton(fixture, '儲存並即時檢核');

    const items = fixture.componentInstance.sortedViolations().map((i) => i.v);
    const lastHard = items.map((v) => v.severity).lastIndexOf('H');
    expect(items[0].severity).toBe('H');
    expect(items.slice(0, lastHard + 1).every((v) => v.severity === 'H')).toBe(true);
    const penalties = items.slice(lastHard + 1).map((v) => v.penalty);
    expect(penalties).toEqual([...penalties].sort((a, b) => b - a));

    const scrolled = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrolled;
    const located = () =>
      [...fixture.nativeElement.querySelectorAll('.located')].map((e) => (e as HTMLElement).dataset['spot']);
    await clickButton(fixture, '人力不足'); // 清單上的項目本身就是按鈕
    expect(located()).toEqual([`s1/${day}`]);
    expect(scrolled).toHaveBeenCalledTimes(1);
    await clickButton(fixture, '超過建議上限'); // 全月性的項目指向同仁姓名
    expect(located()).toHaveLength(1);
    expect(located()[0]).toMatch(/^n\d+$/);
  }, 30000);

  describe('班表公布後', () => {
    const cellOf = (nurseId: number, date: string) =>
      data.scheduleCells().find((c) => c.nurse_id === nurseId && c.work_date === date)!;
    /** 打開第一個上班的格子，改成休假或填寫緊急理由後儲存 */
    const editWorkingCell = async (changes: { shiftId: number | null; reason?: string }) => {
      const cell = data.scheduleCells().find((c) => c.shift_id === 1)!;
      const view = fixture.componentInstance;
      const nurse = data.nurses().find((n) => n.nurse_id === cell.nurse_id)!;
      view.openCellModal(nurse, Number(cell.work_date.slice(8)));
      view.tempShiftId = changes.shiftId;
      view.tempEmergencyReason = changes.reason ?? '';
      view.tempIsPinned = true;
      await settle(fixture);
      await clickButton(fixture, '儲存並即時檢核');
      return cellOf(cell.nurse_id, cell.work_date);
    };
    let dialogs: ReturnType<typeof answerDialogs>;

    beforeEach(async () => {
      dialogs = answerDialogs();
      await autoSchedule();
      await clickButton(fixture, '公布班表');
    }, 30000);

    it('不能重新自動排班，退回草稿後才可以', async () => {
      const button = () =>
        Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('重新自動排班'),
        )!;
      expect(button().disabled).toBe(true);
      const before = data.scheduleCells();
      fixture.componentInstance.onAutoSchedule();
      expect(fixture.componentInstance.isSolving).toBe(false);
      expect(data.scheduleCells()).toBe(before);

      await clickButton(fixture, '退回草稿');
      expect(button().disabled).toBe(false);
    });

    it('會造成違規的調整不儲存，並說明原因', async () => {
      const cell = await editWorkingCell({ shiftId: null });
      expect(cell).toMatchObject({ shift_id: 1, is_pinned: false });
      expect(dialogs.alerts.at(-1)).toContain('人力不足');
      expect(data.schedules()[0]).toMatchObject({ status: 'P', hard_count: 0 });
    });

    it('不影響合規的調整可以儲存', async () => {
      const cell = await editWorkingCell({ shiftId: 1 });
      expect(cell).toMatchObject({ shift_id: 1, is_pinned: true });
      expect(dialogs.alerts).toEqual([]);
    });

    it('緊急出勤填寫理由並確認後，可以記錄違規的調整', async () => {
      const confirmed = dialogs.confirms.length;
      const cell = await editWorkingCell({ shiftId: 3, reason: '颱風天緊急動員' });
      expect(cell).toMatchObject({ shift_id: 3, emergency_reason: '颱風天緊急動員' });
      expect(dialogs.confirms).toHaveLength(confirmed + 1);
    });

    it('緊急出勤的違規沒有確認時不儲存，視窗保持開啟', async () => {
      dialogs = answerDialogs(false);
      const cell = await editWorkingCell({ shiftId: 3, reason: '颱風天緊急動員' });
      expect(dialogs.confirms).toHaveLength(1);
      expect(cell.shift_id).toBe(1);
      expect(fixture.componentInstance.editingCell()).not.toBeNull();
    });

    it('退回草稿後可以自由調整', async () => {
      await clickButton(fixture, '退回草稿');
      expect(await editWorkingCell({ shiftId: null })).toMatchObject({ shift_id: null });
      expect(data.schedules()[0].hard_count).toBeGreaterThan(0);
    });
  });
});
