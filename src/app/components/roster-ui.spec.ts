import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Schedule } from '../models/schedule.models';
import { DataService } from '../services/data.service';
import { RosterViewService } from '../services/roster-view.service';
import { clickButton, installMemoryStorage, makeCell, settle, signInAs } from '../testing/test-helpers';
import { IconComponent } from './icon/icon.component';
import { MyScheduleComponent } from './my-schedule/my-schedule.component';
import { OverviewComponent } from './overview/overview.component';
import { ScheduleViewComponent } from './schedule/schedule-view.component';
import { LeaveRequestsComponent } from './leave-requests/leave-requests.component';
import { NurseListComponent } from './nurses/nurse-list.component';
import { StatisticsComponent } from './statistics/statistics.component';
import { SystemSettingsComponent } from './system-settings/system-settings.component';
import { UnitSettingsComponent } from './unit-settings/unit-settings.component';
import { SwapRequestsComponent } from './swap-requests/swap-requests.component';

describe('跨頁班表狀態與圖示', () => {
  let data: DataService;
  const schedule = { schedule_id: 1, unit_id: 1, year: 2026, month: 12, status: 'D' } as Schedule;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-30T16:30:00Z') });
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    data = TestBed.inject(DataService);
    signInAs('user1');
  });
  afterEach(() => vi.useRealTimers());

  it('尚未建立時只有一個排班入口，不顯示草稿、分數或統計', async () => {
    const fixture = TestBed.createComponent(ScheduleViewComponent);
    await settle(fixture);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.textContent).toContain('尚未建立班表');
    expect(el.textContent).not.toMatch(/100 分|草稿編排中|必須修正 0 件/);
    expect(el.querySelector('.metrics-grid')).toBeNull();
    expect([...el.querySelectorAll('button')].filter(b => b.textContent?.includes('開始自動排班'))).toHaveLength(1);
    const stats = TestBed.createComponent(StatisticsComponent);
    await settle(stats);
    expect(stats.nativeElement.textContent).toContain('尚未建立班表');
    expect(stats.nativeElement.querySelector('table')).toBeNull();
    expect(stats.nativeElement.querySelector('select').disabled).toBe(true);
  });

  it('空班表不沿用舊的 100 分，也不能公布', async () => {
    data.saveSchedule({ ...schedule, quality_score: 100, hard_count: 0 }, [], []);
    const summary = TestBed.createComponent(OverviewComponent);
    const fixture = TestBed.createComponent(ScheduleViewComponent);
    await settle(fixture);
    expect(summary.componentInstance.getScheduleQuality(1)).toBe('待檢核');
    expect(fixture.nativeElement.querySelector('.pending-check').textContent).toContain('待檢核');
    expect(fixture.nativeElement.textContent).not.toContain('100 分');
    expect(fixture.componentInstance.canPublish()).toBe(false);
  });

  it('班表格子用單字顯示假別，全名、釘選與未知狀態寫在說明', async () => {
    const [first, second] = data.nurses().filter((n) => n.unit_id === 1);
    const off = (['R', 'S', 'H', 'A', 'O'] as const).map((type, i) => makeCell(1, first.nurse_id, `2026-12-0${i + 1}`, null, type));
    const cells = [...off, makeCell(1, second.nurse_id, '2026-12-01', 2)].map((c, i) => ({ ...c, is_pinned: i === 1 }));
    data.saveSchedule(schedule, cells, []);
    const fixture = TestBed.createComponent(ScheduleViewComponent);
    await settle(fixture);
    const rows = fixture.nativeElement.querySelectorAll('.month-grid tbody tr');
    const badges = (row: Element) => [...row.querySelectorAll<HTMLElement>('.grid-cell > .off-badge, .grid-cell > .shift-badge')];
    expect(badges(rows[0]).slice(0, 6).map((b) => b.textContent!.trim())).toEqual(['例', '休', '國', '特', '假', '?']);
    const titles = [...rows[0].querySelectorAll('.grid-cell')].slice(0, 6).map((c) => (c as HTMLElement).title);
    expect(titles[0]).toContain('例假');
    expect(titles[1]).toMatch(/休息日.*已釘選/);
    expect(titles[5]).toContain('班別待確認');
    expect(badges(rows[1])[0].style.color).toBe('rgb(15, 23, 42)'); // 橘底用深色字
  });

  it('畫面上不出現需求編號、規則代號或參數代碼', async () => {
    signInAs('admin');
    data.saveSchedule(schedule, [makeCell(1, 2, '2026-12-01', 1), makeCell(1, 2, '2026-12-02', 3)], []);
    const texts: string[] = [];
    const collect = async (type: Type<unknown>, tabs: string[] = ['']) => {
      const fixture = TestBed.createComponent(type);
      await settle(fixture);
      for (const tab of tabs) {
        if (tab) await clickButton(fixture, tab);
        texts.push(fixture.nativeElement.textContent);
      }
    };
    for (const page of [OverviewComponent, ScheduleViewComponent, LeaveRequestsComponent, SwapRequestsComponent, StatisticsComponent]) {
      await collect(page);
    }
    await collect(NurseListComponent, ['', '編輯 / 偏好']);
    for (const page of [UnitSettingsComponent, SystemSettingsComponent]) {
      await collect(page, ['1. ', '2. ', '3. ', '4. ', '5. ']);
    }
    expect(texts).toHaveLength(17);
    for (const text of texts) expect(text).not.toMatch(/\b(UI|FR|BR)-\w|LEGAL_LIMIT|§6\.3|\b[a-z]+_[a-z_]+\b/);
  });

  it('換班查無來源或只有單邊資料時，保留來源與原因，僅已確認的休假顯示休', async () => {
    const fixture = TestBed.createComponent(SwapRequestsComponent);
    await settle(fixture);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelectorAll('.nurse-swap-info .badge-warning')).toHaveLength(2);
    expect(el.querySelector('.source-link')?.getAttribute('href')).toContain('period=2026-10');
    expect(el.textContent).toContain('找不到對應的班表');
    const approve = [...el.querySelectorAll('button')].find(b => b.textContent?.includes('核准對調'));
    expect(approve?.disabled).toBe(true);
    data.saveSchedule({ ...schedule, month: 10 }, [makeCell(1, 5, '2026-10-28', null)], []);
    await settle(fixture);
    expect(el.querySelector('.shift-badge')?.textContent).toBe('休');
    expect(el.querySelector('.nurse-swap-info .badge-warning')?.textContent).toBe('班表待確認');
    expect(approve?.disabled).toBe(true);
  });

  it('以台北日期為準，切頁及更新單位設定後保留管理員選擇', async () => {
    signInAs('admin');
    const view = TestBed.inject(RosterViewService);
    expect(view.today()).toBe('2026-12-01');
    expect(view.time()).toBe('00:30');
    view.selectUnit(2);
    view.month.set(10);
    data.saveUnit({ ...data.units()[1] });
    const stats = TestBed.createComponent(StatisticsComponent);
    await settle(stats);
    expect(stats.componentInstance.selectedUnitId()).toBe(2);
    expect(stats.componentInstance.selectedMonth()).toBe(10);
    expect(view.isThisMonth()).toBe(false);
    signInAs('user1');
    expect(view.unitId()).toBe(1);
  });

  it('近期七天含今天稍後的班，缺班格不計入休假', async () => {
    signInAs('nurse1');
    data.saveSchedule({ ...schedule, status: 'P' }, [
      makeCell(1, 2, '2026-12-01', 1), makeCell(1, 2, '2026-12-02', null),
    ], []);
    const fixture = TestBed.createComponent(MyScheduleComponent);
    await settle(fixture);
    const page = fixture.componentInstance;
    expect(page.week()).toHaveLength(7);
    expect(page.nextShift()?.date).toBe('2026-12-01');
    expect(page.personalStats().offDays).toBe(1);
    expect(page.week()[2].label).toBe('班表待確認');
    expect(fixture.nativeElement.querySelectorAll('.agenda-row')).toHaveLength(7);
  });

  it('跨年時跳過已開始的班，下一個月的草稿不列入下一班', async () => {
    vi.setSystemTime(new Date('2026-12-31T05:00:00Z'));
    signInAs('nurse1');
    data.saveSchedule({ ...schedule, status: 'P' }, [makeCell(1, 2, '2026-12-31', 1)], []);
    const january = { ...schedule, year: 2027, month: 1, schedule_id: 2 };
    const cells = [makeCell(2, 2, '2027-01-01', 1)];
    data.saveSchedule(january, cells, []);
    const fixture = TestBed.createComponent(MyScheduleComponent);
    await settle(fixture);
    const page = fixture.componentInstance;
    expect(page.nextShift()).toBeNull();
    expect(page.week()[1].label).toBe('尚未公布');
    data.saveSchedule({ ...january, status: 'P' }, cells, []);
    expect(page.nextShift()?.date).toBe('2027-01-01');
    expect(page.week()[1].shift?.shift_id).toBe(1);
  });

  it('警示與資訊符號有實心點，出勤和休假有不同圖形', () => {
    const fixture = TestBed.createComponent(IconComponent);
    const el: HTMLElement = fixture.nativeElement;
    const render = (name: string) => {
      fixture.componentRef.setInput('name', name);
      fixture.detectChanges();
      return el.querySelector('path')?.getAttribute('d');
    };
    for (const icon of ['warning', 'alert', 'info']) {
      render(icon);
      expect(el.querySelector('circle[fill="currentColor"]')).not.toBeNull();
    }
    expect(render('work')).not.toBe(render('rest'));
    expect(el.querySelector('circle')).toBeNull();
    expect(el.getAttribute('aria-hidden')).toBe('true');
  });
});

