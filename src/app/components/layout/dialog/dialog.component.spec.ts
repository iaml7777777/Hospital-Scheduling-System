import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DialogService } from '../../../services/dialog.service';
import { clickButton, settle, typeInto } from '../../../testing/test-helpers';
import { DialogComponent } from './dialog.component';

describe('DialogComponent', () => {
  let dialog: DialogService;
  let fixture: ComponentFixture<DialogComponent>;
  const el = (): HTMLElement => fixture.nativeElement;
  const box = () => el().querySelector('dialog')!;

  beforeEach(async () => {
    // 測試環境沒有實作 showModal
    HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    HTMLDialogElement.prototype.close = function () { this.open = false; };
    dialog = TestBed.inject(DialogService);
    fixture = TestBed.createComponent(DialogComponent);
    await settle(fixture);
  });

  it('按確定回傳 true，按取消或 Esc 回傳 false', async () => {
    const ask = async (reply: () => unknown) => {
      const answer = dialog.confirm('確定要公布嗎？', { confirmText: '公布' });
      await settle(fixture);
      expect(box().open).toBe(true);
      expect(box().textContent).toContain('確定要公布嗎？');
      await reply();
      await settle(fixture);
      expect(box().open).toBe(false);
      return answer;
    };
    expect(await ask(() => clickButton(fixture, '公布'))).toBe(true);
    expect(await ask(() => clickButton(fixture, '取消'))).toBe(false);
    expect(await ask(() => box().dispatchEvent(new Event('cancel')))).toBe(false);
  });

  it('會覆蓋資料的動作預設停在取消，一般詢問停在確定', async () => {
    const focused = () => box().querySelector('[autofocus]')?.textContent?.trim();
    void dialog.confirm('重設？', { danger: true });
    await settle(fixture);
    expect(focused()).toBe('取消');
    dialog.answer(null);
    void dialog.confirm('公布？');
    await settle(fixture);
    expect(focused()).toBe('確定');
  });

  it('同時有兩個訊息時依序顯示', async () => {
    const order: string[] = [];
    void dialog.alert('第一則').then(() => order.push('第一則'));
    void dialog.alert('第二則').then(() => order.push('第二則'));
    await settle(fixture);
    expect(box().textContent).toContain('第一則');
    expect(box().textContent).not.toContain('取消');
    await clickButton(fixture, '知道了');
    expect(box().textContent).toContain('第二則');
    expect(order).toEqual(['第一則']);
    await clickButton(fixture, '知道了');
    expect(order).toEqual(['第一則', '第二則']);
  });

  it('欄位不合規定時留在視窗並說明原因', async () => {
    const answer = dialog.form([{ key: 'password', label: '新密碼', required: true, minLength: 6 }]);
    await settle(fixture);
    const input = box().querySelector('input')!;
    await clickButton(fixture, '確定');
    expect(box().textContent).toContain('請填寫新密碼');
    await typeInto(fixture, input, '12345');
    await clickButton(fixture, '確定');
    expect(box().textContent).toContain('至少需要 6 個字元');
    expect(box().open).toBe(true);
    await typeInto(fixture, input, '123456');
    await clickButton(fixture, '確定');
    expect(await answer).toEqual({ password: '123456' });
  });

  it('成功訊息不擋住操作，可以手動關閉，也會自動消失', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    dialog.toast('已儲存');
    dialog.toast('已解鎖');
    expect(dialog.current()).toBeNull();
    fixture.detectChanges();
    expect(el().querySelector('[role=status]')!.textContent).toContain('已儲存');
    el().querySelector<HTMLButtonElement>('.toast button')!.click();
    expect(dialog.toasts().map((t) => t.message)).toEqual(['已解鎖']);
    vi.advanceTimersByTime(5000);
    expect(dialog.toasts()).toEqual([]);
    vi.useRealTimers();
  });
});
