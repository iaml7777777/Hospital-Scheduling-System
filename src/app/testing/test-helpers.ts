import { ComponentFixture, TestBed } from '@angular/core/testing';
import { OffType, ScheduleCell } from '../models/schedule.models';
import { AuthService } from '../services/auth.service';
import { DataService } from '../services/data.service';
import { DialogService } from '../services/dialog.service';

/** 以指定帳號登入，不觸發換頁 */
export function signInAs(login: string): void {
  const user = TestBed.inject(DataService)
    .userAccounts()
    .find((u) => u.login === login);
  if (!user) throw new Error(`找不到帳號：${login}`);
  TestBed.inject(AuthService).currentUser.set(user);
}

/** 等畫面更新完成 */
export async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

/** 像使用者一樣，從下拉選單選出文字包含 label 的選項 */
export async function pickOption(
  fixture: ComponentFixture<unknown>,
  select: HTMLSelectElement,
  label: string,
): Promise<void> {
  const index = Array.from(select.options).findIndex((o) => o.text.includes(label));
  if (index < 0) throw new Error(`找不到選項：${label}`);
  select.selectedIndex = index;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await settle(fixture);
}

/** 按下文字包含 label 的按鈕 */
export async function clickButton(
  fixture: ComponentFixture<unknown>,
  label: string,
): Promise<void> {
  const root = fixture.nativeElement as HTMLElement;
  const button = Array.from(root.querySelectorAll('button')).find((b) =>
    b.textContent?.includes(label),
  );
  if (!button) throw new Error(`找不到按鈕：${label}`);
  button.click();
  await settle(fixture);
}

export async function typeInto(
  fixture: ComponentFixture<unknown>,
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle(fixture);
}

/** 代替使用者回應提示視窗：詢問一律回答 answer，並記下出現過的訊息 */
export function answerDialogs(answer = true) {
  const seen = { alerts: [] as string[], confirms: [] as string[], toasts: [] as string[] };
  Object.assign(TestBed.inject(DialogService), {
    alert: async (message: string, title = '') => void seen.alerts.push(`${title}：${message}`),
    confirm: async (message: string) => {
      seen.confirms.push(message);
      return answer;
    },
    toast: (message: string) => void seen.toasts.push(message),
  });
  return seen;
}

export function makeCell(
  scheduleId: number,
  nurseId: number,
  date: string,
  shiftId: number | null,
  offType: OffType = 'R',
): ScheduleCell {
  return {
    schedule_id: scheduleId,
    nurse_id: nurseId,
    work_date: date,
    shift_id: shiftId,
    off_type: shiftId === null ? offType : null,
    is_pinned: false,
  };
}

/** 用記憶體代替瀏覽器的 localStorage，讓每個測試互不影響 */
export function installMemoryStorage(initial: Record<string, unknown> = {}): void {
  const items = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
      clear: () => items.clear(),
    },
  });
}
