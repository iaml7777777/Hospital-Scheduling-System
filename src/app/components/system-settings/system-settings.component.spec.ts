import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DataService } from '../../services/data.service';
import { DialogService } from '../../services/dialog.service';
import { OFFICIAL_HOLIDAYS } from '../../services/official-holidays';
import {
  answerDialogs,
  clickButton,
  installMemoryStorage,
  pickOption,
  settle,
  signInAs,
  typeInto,
} from '../../testing/test-helpers';
import { SystemSettingsComponent } from './system-settings.component';

describe('SystemSettingsComponent', () => {
  let data: DataService;
  let fixture: ComponentFixture<SystemSettingsComponent>;
  let dialogs: ReturnType<typeof answerDialogs>;
  const find = (selector: string) => fixture.nativeElement.querySelector(selector);
  const lastAlert = () => dialogs.alerts.at(-1);

  const open = async (tab: string) => {
    fixture = TestBed.createComponent(SystemSettingsComponent);
    await settle(fixture);
    await clickButton(fixture, tab);
  };

  beforeEach(() => {
    installMemoryStorage();
    data = TestBed.inject(DataService);
    dialogs = answerDialogs();
    signInAs('admin');
  });

  describe('國定假日', () => {
    const dates = () => data.holidays().map((h) => h.holiday_date);

    it('按儲存前不影響排班使用的假日', async () => {
      await open('國定假日');
      await typeInto(fixture, find('[aria-label="假日日期"]'), '2026-01-09');
      expect(dates()).toEqual(OFFICIAL_HOLIDAYS.map((h) => h.holiday_date));
      await clickButton(fixture, '儲存國定假日');
      expect(dates()).toContain('2026-01-09');
      expect(dates()).not.toContain('2026-01-01');
    });

    it('缺少日期、名稱或日期重複時不儲存', async () => {
      await open('國定假日');
      const before = data.holidays();
      await clickButton(fixture, '新增假日');
      await clickButton(fixture, '儲存國定假日');
      expect(lastAlert()).toContain('都要填寫日期與名稱');

      await typeInto(fixture, find('[aria-label="假日日期"]'), '2026-10-10');
      await typeInto(fixture, find('[aria-label="節日名稱"]'), '院慶');
      await clickButton(fixture, '儲存國定假日');
      expect(lastAlert()).toContain('2026-10-10 重複出現');
      expect(data.holidays()).toBe(before);
    });

    it('新增的補假日存成補假，並依日期排序', async () => {
      await open('國定假日');
      await clickButton(fixture, '新增假日');
      await typeInto(fixture, find('[aria-label="假日日期"]'), '2026-07-01');
      await typeInto(fixture, find('[aria-label="節日名稱"]'), '院慶補假');
      await pickOption(fixture, find('[aria-label="假日類型"]'), '補假日');
      await clickButton(fixture, '儲存國定假日');
      expect(data.holidays().find((h) => h.holiday_date === '2026-07-01')).toEqual({
        holiday_date: '2026-07-01',
        name: '院慶補假',
        is_makeup_workday: false,
        is_substitute: true,
      });
      expect(dates()).toEqual([...dates()].sort());
    });

    it('帶入官方假日時取代同年份的資料，保留其他年份', async () => {
      const row = (holiday_date: string) => ({
        holiday_date,
        name: '舊',
        is_makeup_workday: false,
      });
      data.saveHolidays([row('2025-10-10'), row('2026-02-14')]);
      await open('國定假日');
      await clickButton(fixture, '新增假日'); // 沒有填寫的空白列不能擋住儲存
      await clickButton(fixture, '帶入官方假日');
      expect(dates()).toHaveLength(2); // 按儲存前不寫入
      await clickButton(fixture, '儲存國定假日');
      expect(dates()).toEqual(['2025-10-10', ...OFFICIAL_HOLIDAYS.map((h) => h.holiday_date)]);
    });
  });

  describe('帳號', () => {
    /** 代替使用者填寫視窗內的欄位；null 代表按取消 */
    const fillForm = (answer: Record<string, string> | null) =>
      vi.spyOn(TestBed.inject(DialogService), 'form').mockResolvedValue(answer);
    const account = (login: string) => data.userAccounts().find((u) => u.login === login);
    afterEach(() => vi.restoreAllMocks());

    it('新增帳號，顯示名稱留空時使用帳號名稱', async () => {
      await open('帳號與權限');
      fillForm({ login: ' user9 ', name: '' });
      await clickButton(fixture, '新增帳號');
      expect(account('user9')).toMatchObject({ display_name: 'user9', role: 'H', must_change_pw: true });
      expect(lastAlert()).toContain('user123');
      expect(find('tbody').textContent).toContain('user9');
    });

    it('重設密碼，按取消時不變更', async () => {
      await open('帳號與權限');
      const before = data.userAccounts();
      fillForm(null);
      await clickButton(fixture, '重設密碼');
      await clickButton(fixture, '新增帳號');
      expect(data.userAccounts()).toEqual(before);
      fillForm({ password: 'changed1' });
      await clickButton(fixture, '重設密碼'); // 第一列是 admin
      expect(account('admin')).toMatchObject({ password_hash: 'changed1', must_change_pw: true });
    });
  });

  it('參數按儲存才寫入，且存成文字', async () => {
    await open('排班規則');
    const value = () =>
      data
        .systemParams()
        .find((p) => p.param_key === fixture.componentInstance.paramRows[0].param_key)!.param_value;
    const before = value();
    fixture.componentInstance.paramRows[0].param_value = 5 as unknown as string;
    expect(value()).toBe(before);
    await clickButton(fixture, '儲存參數設定');
    expect(value()).toBe('5');
  });

  it('法定限制值顯示各工時制的名稱', async () => {
    await open('法定限制');
    const text = find('tbody').textContent;
    expect(text).toContain('一般工時制');
    expect(text).toContain('四週');
    expect(text).not.toContain('G週');
    expect(text).not.toContain('BR-L8');
  });
});
