import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DataService } from '../../services/data.service';
import {
  answerDialogs,
  clickButton,
  installMemoryStorage,
  makeCell,
  pickOption,
  settle,
  signInAs,
  typeInto,
} from '../../testing/test-helpers';
import { Schedule } from '../../models/schedule.models';
import { MyScheduleComponent } from './my-schedule.component';

describe('MyScheduleComponent', () => {
  let data: DataService;
  let dialogs: ReturnType<typeof answerDialogs>;
  let fixture: ComponentFixture<MyScheduleComponent>;
  const ME = 2; // nurse1 張佩芬
  const COLLEAGUE = 4; // 李佳燕
  const published = (id: number, month: number) =>
    ({ schedule_id: id, unit_id: 1, year: 2026, month, status: 'P' }) as Schedule;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T04:00:00Z') });
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    data = TestBed.inject(DataService);
    dialogs = answerDialogs();
    data.saveSchedule(
      published(1, 10),
      [
        makeCell(1, ME, '2026-10-06', 1),
        makeCell(1, ME, '2026-10-07', null),
        makeCell(1, ME, '2026-10-08', 1),
        makeCell(1, COLLEAGUE, '2026-10-06', null),
        makeCell(1, COLLEAGUE, '2026-10-07', 1), // 可對調：我 10/7 休假，對方 10/6 休假
        makeCell(1, COLLEAGUE, '2026-10-08', 2), // 不可對調：我 10/8 自己有班
        makeCell(1, ME, '2026-10-09', null),
        makeCell(1, COLLEAGUE, '2026-10-09', 3), // 不可對調：我 10/8 白班後只休息 8 小時
      ],
      [],
    );
    data.saveSchedule(published(2, 11), [makeCell(2, ME, '2026-11-02', 3)], []);
    signInAs('nurse1');
    fixture = TestBed.createComponent(MyScheduleComponent);
    await settle(fixture);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('按下個月後，月曆內容也換成 11 月', async () => {
    expect(fixture.nativeElement.querySelectorAll('.shift-card')).toHaveLength(2);
    await clickButton(fixture, '下個月');
    const days = fixture.nativeElement.querySelectorAll('.cal-day-cell:not(.not-current-month)');
    expect(days).toHaveLength(30);
    const shifts = fixture.nativeElement.querySelectorAll('.shift-card');
    expect(shifts).toHaveLength(1);
    expect(shifts[0].textContent).toContain('大夜班');
  });

  it('只列出可對調的日期，並能送出申請', async () => {
    await clickButton(fixture, '找人換班'); // 第一個上班日 10/6
    await pickOption(
      fixture,
      fixture.nativeElement.querySelector('select[name=colleague]'),
      '李佳燕',
    );

    const dateSelect = fixture.nativeElement.querySelector('select[name=colleagueDate]');
    const dates = Array.from<HTMLOptionElement>(dateSelect.options).slice(1);
    expect(dates.map((o) => o.value)).toEqual(['2026-10-07']);

    await pickOption(fixture, dateSelect, '2026-10-07');
    await typeInto(fixture, fixture.nativeElement.querySelector('textarea'), '家中有事');
    await clickButton(fixture, '送出申請');
    expect(data.swapRequests().at(-1)).toMatchObject({
      requester_id: ME,
      requester_date: '2026-10-06',
      target_id: COLLEAGUE,
      target_date: '2026-10-07',
      status: 'P',
    });
    expect(dialogs.toasts.at(-1)).toContain('換班申請已送出');
  });

  it('改選另一位同仁時，重新計算可對調的日期', async () => {
    await clickButton(fixture, '找人換班');
    const colleague = fixture.nativeElement.querySelector('select[name=colleague]');
    await pickOption(fixture, colleague, '李佳燕');
    await pickOption(fixture, colleague, '陳怡君');
    expect(fixture.nativeElement.querySelector('select[name=colleagueDate]').options).toHaveLength(
      1,
    );
    expect(fixture.nativeElement.textContent).toContain('沒有可以跟您對調的班別');
  });
});
