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
  typeInto,
} from '../../testing/test-helpers';
import { UnitSettingsComponent } from './unit-settings.component';

describe('UnitSettingsComponent', () => {
  // 這些案例驗證 2026 年 10 月的示範班表，與執行測試的當日無關。
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-10-01T04:00:00Z') }); });
  afterEach(() => { vi.useRealTimers(); });

  let data: DataService;
  let fixture: ComponentFixture<UnitSettingsComponent>;
  let dialogs: ReturnType<typeof answerDialogs>;
  const find = (selector: string) => fixture.nativeElement.querySelector(selector);
  const lastAlert = () => dialogs.alerts.at(-1);
  const stored = () =>
    data.dailyDemands().map((d) => [d.shift_id, d.demand_date, d.required, d.senior_required]);

  beforeEach(async () => {
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    data = TestBed.inject(DataService);
    dialogs = answerDialogs();
    signInAs('admin');
    fixture = TestBed.createComponent(UnitSettingsComponent);
    await settle(fixture);
  });

  it('切換單位後載入該單位的資料', async () => {
    await pickOption(fixture, find('.unit-select-wrap select'), 'ICU');
    expect(find('.settings-form-grid input').value).toBe('ICU');
  });

  it('彈性工時沒有填同意日期時，儲存後提醒', async () => {
    await clickButton(fixture, '儲存單位設定');
    expect(dialogs.toasts).toHaveLength(1);
    expect(dialogs.alerts).toEqual([]);
    await typeInto(fixture, find('[aria-label="同意日期"]'), '');
    await clickButton(fixture, '儲存單位設定');
    expect(lastAlert()).toContain('尚未填寫同意日期');
  });

  describe('人力供需驗算', () => {
    const values = () =>
      Array.from<Element>(fixture.nativeElement.querySelectorAll('.calc-val')).map((e) =>
        e.textContent?.trim(),
      );
    const hint = () => find('.calc-hint').textContent;
    const setLead = (id: number, can_lead: boolean) =>
      data.saveNurse({ ...data.nurses().find((n) => n.nurse_id === id)!, can_lead });

    beforeEach(() => clickButton(fixture, '日型態需求與人力驗算'));

    it('示範資料的全部人力與資深人力都足夠', () => {
      expect(values().slice(3, 5)).toEqual(['113 人日', '161 人日']);
      expect(fixture.nativeElement.textContent).toContain('人力充足');
      expect(fixture.nativeElement.querySelector('.badge-success app-icon svg')).not.toBeNull();
    });

    it('資深人力接近需求時顯示偏緊，低於需求時顯示不足', async () => {
      setLead(5, false);
      setLead(14, false);
      await settle(fixture);
      expect(values().slice(3)).toEqual(['113 人日', '115 人日', '101.8%']);
      expect(hint()).toContain('資深人力餘裕只有 1.8%');

      setLead(1, false);
      await settle(fixture);
      expect(hint()).toContain('資深人力不足 21 人日');
    });

    it('依所選月份的實際天數計算，並採用逐日需求', async () => {
      const october = values()[0];
      await pickOption(fixture, find('[aria-label="驗算月份"]'), '2 月');
      expect(values()[0]).not.toBe(october);

      const before = parseInt(values()[0]!, 10);
      const required = data.staffingDemands().find((d) => d.shift_id === 1 && d.day_type === 'W')!;
      data.saveDailyDemands(1, [
        { shift_id: 1, demand_date: '2026-02-03', required: 0, senior_required: 0 },
      ]);
      await settle(fixture);
      expect(parseInt(values()[0]!, 10)).toBe(before - required.required);
    });

    it('整月足夠但春節所在的法定週期不足時提出警告', async () => {
      await pickOption(fixture, find('[aria-label="驗算年份"]'), '2027');
      await pickOption(fixture, find('[aria-label="驗算月份"]'), '2 月');
      expect(hint()).toContain('法定週期 2027-02-01 ~ 2027-02-28');
      expect(hint()).toContain('全部人力不足 3 人日');
      expect(find('.calc-hint').classList).toContain('hint-short');
    });

    it('儲存需求後立即重新計算', async () => {
      const before = parseInt(values()[0]!, 10);
      await typeInto(fixture, find('tbody input'), '99');
      await clickButton(fixture, '儲存需求設定');
      expect(parseInt(values()[0]!, 10)).toBeGreaterThan(before);
      expect(hint()).toContain('全部人力不足');
    });
  });

  describe('逐日人力需求', () => {
    const fillBatch = async (weekday: string, shift: string, count: string) => {
      await pickOption(fixture, find('[aria-label="批次套用的星期"]'), weekday);
      await pickOption(fixture, find('[aria-label="批次套用的班別"]'), shift);
      await typeInto(fixture, find('[aria-label="批次套用的人數"]'), count);
      await clickButton(fixture, '依星期幾批次套用');
    };

    beforeEach(() => clickButton(fixture, '逐日人力需求'));

    it('依星期幾批次套用後儲存，資料真的寫入', async () => {
      await fillBatch('星期一', '白班', '6');
      expect(stored()).toEqual([]); // 按儲存前不寫入
      await clickButton(fixture, '儲存逐日需求');
      expect(stored()).toEqual([
        [1, '2026-10-05', 6, 2],
        [1, '2026-10-12', 6, 2],
        [1, '2026-10-19', 6, 2],
        [1, '2026-10-26', 6, 1], // 補假日，資深需求同假日
      ]);
    });

    it('換月份時顯示該月天數，儲存不影響其他月份', async () => {
      await fillBatch('星期一', '白班', '6');
      await clickButton(fixture, '儲存逐日需求');
      await pickOption(fixture, find('[aria-label="需求月份"]'), '11 月');
      expect(fixture.nativeElement.querySelectorAll('thead th')).toHaveLength(31); // 班別欄 + 30 天
      await fillBatch('星期日', '白班', '0');
      await clickButton(fixture, '儲存逐日需求');
      expect(stored().filter((d) => String(d[1]).startsWith('2026-10'))).toHaveLength(4);
      expect(stored().filter((d) => String(d[1]).startsWith('2026-11'))).toHaveLength(5);

      await pickOption(fixture, find('[aria-label="需求月份"]'), '10 月');
      expect(find('tbody tr td:nth-child(6) input').value).toBe('6'); // 10/5 重新載入
    });

    it('帶入上個月時對齊星期；沒有資料時如實告知', async () => {
      await clickButton(fixture, '帶入上個月需求');
      expect(lastAlert()).toContain('沒有已儲存的逐日需求');

      await fillBatch('星期一', '白班', '6');
      await clickButton(fixture, '儲存逐日需求');
      await pickOption(fixture, find('[aria-label="需求月份"]'), '11 月');
      await clickButton(fixture, '帶入上個月需求');
      await clickButton(fixture, '儲存逐日需求');
      const november = stored().filter((d) => String(d[1]).startsWith('2026-11'));
      expect(november.map((d) => d[1])).toEqual([
        '2026-11-02',
        '2026-11-09',
        '2026-11-16',
        '2026-11-23',
      ]);
    });

    it('人數不是 0 以上的整數時不儲存', async () => {
      await typeInto(fixture, find('tbody td input'), '-1');
      await clickButton(fixture, '儲存逐日需求');
      expect(lastAlert()).toContain('尚未儲存');
      expect(stored()).toEqual([]);
    });
  });
});
