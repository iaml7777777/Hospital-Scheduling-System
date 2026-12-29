import { TestBed } from '@angular/core/testing';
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
import { LeaveRequestsComponent } from './leave-requests.component';

describe('LeaveRequestsComponent', () => {
  it('護理長代送指定班別時，記到正確的同仁與班別', async () => {
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const data = TestBed.inject(DataService);
    signInAs('user1');
    const fixture = TestBed.createComponent(LeaveRequestsComponent);
    await settle(fixture);
    const find = (selector: string) => fixture.nativeElement.querySelector(selector);

    await pickOption(fixture, find('select[name=targetNurse]'), '李佳燕');
    await pickOption(fixture, find('select[name=leaveType]'), '指定班別');
    await pickOption(fixture, find('select[name=specifiedShift]'), '小夜班');
    await typeInto(fixture, find('textarea'), '測試');
    await clickButton(fixture, '送出申請');

    expect(data.leaveRequests().at(-1)).toMatchObject({ nurse_id: 4, shift_id: 2 });
    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows[rows.length - 1].textContent).toContain('李佳燕');
  });

  it('可以只看已駁回的申請；取消申請前先詢問', async () => {
    installMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const data = TestBed.inject(DataService);
    signInAs('user1');
    data.updateLeaveRequest({ ...data.leaveRequests().find((r) => r.status === 'A')!, status: 'R' });
    const fixture = TestBed.createComponent(LeaveRequestsComponent);
    await settle(fixture);
    await clickButton(fixture, '已駁回 (1)');
    const rows = fixture.nativeElement.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('已駁回');

    const pending = data.leaveRequests().find((r) => r.status === 'P')!;
    const status = () => data.leaveRequests().find((r) => r.leave_id === pending.leave_id)!.status;
    answerDialogs(false);
    await fixture.componentInstance.onCancel(pending);
    expect(status()).toBe('P');
    answerDialogs(true);
    await fixture.componentInstance.onCancel(pending);
    expect(status()).toBe('C');
  });
});
