import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DataService } from '../../services/data.service';
import {
  answerDialogs,
  clickButton,
  installMemoryStorage,
  makeCell,
  settle,
  signInAs,
} from '../../testing/test-helpers';
import { Schedule } from '../../models/schedule.models';
import { SwapRequestsComponent } from './swap-requests.component';

describe('SwapRequestsComponent 核准換班', () => {
  let data: DataService;
  let fixture: ComponentFixture<SwapRequestsComponent>;
  const shiftOf = (nurseId: number, date: string) =>
    data.scheduleCells().find((c) => c.nurse_id === nurseId && c.work_date === date)?.shift_id;

  // 示範資料的換班單：5 號 10/28 與 6 號 10/29，狀態為「對方已同意」
  const open = async (withSchedule: boolean, change?: () => void) => {
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    data = TestBed.inject(DataService);
    answerDialogs();
    // 兩人資歷相同，換班才不會影響資深人力
    data.saveNurse({ ...data.nurses().find((n) => n.nurse_id === 5)!, can_lead: false });
    if (withSchedule) {
      const schedule = {
        schedule_id: 1,
        unit_id: 1,
        year: 2026,
        month: 10,
        status: 'P',
      } as Schedule;
      data.saveSchedule(
        schedule,
        [
          makeCell(1, 5, '2026-10-28', 1),
          makeCell(1, 5, '2026-10-29', null),
          makeCell(1, 6, '2026-10-28', null),
          makeCell(1, 6, '2026-10-29', 2),
        ],
        [],
      );
    }
    change?.();
    signInAs('user1');
    fixture = TestBed.createComponent(SwapRequestsComponent);
    await settle(fixture);
  };

  it('核准後，申請人原本要換掉的那天休假，改上對方的班', async () => {
    await open(true);
    await clickButton(fixture, '核准對調');
    expect(shiftOf(5, '2026-10-28')).toBeNull();
    expect(shiftOf(5, '2026-10-29')).toBe(2);
    expect(shiftOf(6, '2026-10-28')).toBe(1);
    expect(shiftOf(6, '2026-10-29')).toBeNull();
    expect(data.swapRequests()[0].status).toBe('A');
    // 清單仍顯示當初交換的班別
    const badges = fixture.nativeElement.querySelectorAll('.nurse-swap-info .shift-badge');
    expect(Array.from<HTMLElement>(badges).map((b) => b.textContent?.trim())).toEqual(['D', 'E']);
  });

  it('找不到班表時不能核准', async () => {
    await open(false);
    expect(fixture.nativeElement.textContent).toContain('無法對調');
    fixture.componentInstance.onApproveSwap(data.swapRequests()[0]);
    expect(data.swapRequests()[0].status).toBe('G');
  });

  describe('對調後會違規或班表狀態不對時，不能核准', () => {
    const editNurse = (id: number, changes: object) =>
      data.saveNurse({ ...data.nurses().find((n) => n.nurse_id === id)!, ...changes });
    const addCell = (nurseId: number, date: string, shiftId: number) =>
      data.saveScheduleCells([...data.scheduleCells(), makeCell(1, nurseId, date, shiftId)]);

    it.each<[string, () => void, string]>([
      // 6 號接下 10/28 白班前，10/27 才上小夜班，中間只休息 8 小時
      ['休息時間不足', () => addCell(6, '2026-10-27', 2), '休息間隔僅 8 小時'],
      ['資深人力不足', () => editNurse(5, { can_lead: true }), '資深人員不足'],
      ['不可值夜', () => editNurse(5, { can_night: false }), '不可排夜班'],
      ['班表是草稿', () => data.updateScheduleStatus(1, 'D'), '不是「已公布」狀態'],
      ['班表已結案', () => data.updateScheduleStatus(1, 'C'), '不是「已公布」狀態'],
    ])('%s', async (_name, change, reason) => {
      await open(true, change);
      expect(fixture.nativeElement.querySelector('.law-alert-text').textContent).toContain(reason);
      fixture.componentInstance.onApproveSwap(data.swapRequests()[0]);
      expect(data.swapRequests()[0].status).toBe('G');
      expect(shiftOf(5, '2026-10-28')).toBe(1);
    });
  });
});
