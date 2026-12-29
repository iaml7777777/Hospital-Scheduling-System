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
import { NurseListComponent } from './nurse-list.component';

describe('NurseListComponent', () => {
  let data: DataService;
  let fixture: ComponentFixture<NurseListComponent>;
  const editNurse = async (nurseId: number) => {
    fixture.componentInstance.openEditModal(data.nurses().find((n) => n.nurse_id === nurseId)!);
    await settle(fixture);
  };

  beforeEach(async () => {
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    data = TestBed.inject(DataService);
    signInAs('admin');
    fixture = TestBed.createComponent(NurseListComponent);
    await settle(fixture);
  });

  it('儲存時保留表單上沒有的欄位', async () => {
    const before = {
      ...data.nurses().find((n) => n.nurse_id === 3)!,
      resign_date: '2027-01-31',
      contracted_hours: 160,
    };
    data.saveNurse(before);
    await editNurse(3);
    await clickButton(fixture, '儲存人員資料與偏好');
    expect(data.nurses().find((n) => n.nurse_id === 3)).toEqual(before);
  });

  it('偏好的班別與星期存成數字，「每天」存成 null', async () => {
    await editNurse(3);
    await clickButton(fixture, '新增一項偏好設定');
    const selects = () => fixture.nativeElement.querySelectorAll('.pref-item-card select');
    await pickOption(fixture, selects()[1], '大夜班');
    await pickOption(fixture, selects()[2], '每週日');
    await clickButton(fixture, '儲存人員資料與偏好');
    const saved = () => data.preferences().find((p) => p.nurse_id === 3);
    expect(saved()).toMatchObject({ shift_id: 3, weekday: 0 });

    await editNurse(3);
    await pickOption(fixture, selects()[2], '每天');
    await clickButton(fixture, '儲存人員資料與偏好');
    expect(saved()?.weekday).toBeNull();
  });

  it('管理員切換單位後，清單換成該單位的人員', async () => {
    data.saveNurse({ ...data.nurses()[1], nurse_id: 99, unit_id: 2, name: '測試加護' });
    await pickOption(
      fixture,
      fixture.nativeElement.querySelector('.header-controls select'),
      'ICU',
    );
    const names = fixture.nativeElement.querySelector('tbody').textContent;
    expect(names).toContain('測試加護');
    expect(names).not.toContain('王美玲');
  });

  it('新增人員時，月工時上限採用系統設定的預設值', async () => {
    data.saveSystemParams(
      data
        .systemParams()
        .map((p) => (p.param_key === 'default_max_month_hours' ? { ...p, param_value: '176' } : p)),
    );
    fixture.componentInstance.openCreateModal();
    expect(fixture.componentInstance.currentForm.max_month_hours).toBe(176);
  });

  it('夜間保護沒有填完整起訖日時不儲存，也不會自動填成整年', async () => {
    const dialogs = answerDialogs();
    const form = () => fixture.componentInstance.protectionForm;
    const saved = () => data.nurseProtections().filter((p) => p.nurse_id === 3);
    await editNurse(3);

    Object.assign(form(), { type: 'H', startDate: '2026-10-01', endDate: '' });
    await fixture.componentInstance.saveNurse();
    Object.assign(form(), { startDate: '2026-10-31', endDate: '2026-10-01' });
    await fixture.componentInstance.saveNurse();
    expect(dialogs.alerts).toHaveLength(2);
    expect(saved()).toEqual([]);

    Object.assign(form(), { startDate: '2026-10-01', endDate: '2026-10-31' });
    await fixture.componentInstance.saveNurse();
    expect(saved()).toMatchObject([
      { protection_type: 'H', start_date: '2026-10-01', end_date: '2026-10-31' },
    ]);
  });

  it('月工時上限填 0 時改成預設值，看過說明後才儲存', async () => {
    const dialogs = answerDialogs();
    await editNurse(3);
    fixture.componentInstance.currentForm.max_month_hours = 0;
    await clickButton(fixture, '儲存人員資料與偏好');
    expect(dialogs.alerts).toHaveLength(1);
    expect(dialogs.alerts[0]).toContain('184 小時');
    expect(data.nurses().find((n) => n.nurse_id === 3)!.max_month_hours).toBe(184);
  });

  it('清單只用標籤標示需要注意的同仁', async () => {
    const row = (name: string) =>
      [...fixture.nativeElement.querySelectorAll('tbody tr')].find((r) => (r as Element).textContent!.includes(name)) as Element;
    const badges = (name: string) => [...row(name).querySelectorAll('.badge')].map((b) => b.textContent!.trim());
    expect(badges('林家瑜')).toEqual([]);
    expect(badges('郭欣儒')).toEqual(['不可排夜班', '妊娠保護']);
    expect(row('林家瑜').textContent).toContain('在職');
  });
});
