import { Injectable, computed, signal } from '@angular/core';

export interface DialogField {
  key: string;
  label: string;
  value?: string;
  placeholder?: string;
  hint?: string;
  required?: boolean;
  minLength?: number;
}

interface DialogOptions {
  title?: string;
  confirmText?: string;
  cancelText?: string;
  /** 會刪除或覆蓋資料的動作：按鈕用紅色，並預設停在「取消」 */
  danger?: boolean;
}

export type DialogAnswer = Record<string, string>;

interface DialogRequest extends Required<DialogOptions> {
  message: string;
  fields: DialogField[];
  resolve: (answer: DialogAnswer | null) => void;
}

const TOAST_MS = 5000;

/** 系統自己的提示視窗，取代瀏覽器內建的 alert、confirm、prompt；畫面在 DialogComponent */
@Injectable({ providedIn: 'root' })
export class DialogService {
  private readonly requests = signal<DialogRequest[]>([]);
  /** 目前顯示的視窗；同時有多個時依序顯示 */
  readonly current = computed<DialogRequest | null>(() => this.requests()[0] ?? null);
  readonly toasts = signal<{ id: number; message: string }[]>([]);
  private nextToastId = 1;

  /** 需要使用者看過才能繼續的訊息 */
  async alert(message: string, title = '提醒'): Promise<void> {
    await this.ask({ message, title, confirmText: '知道了', cancelText: '' });
  }

  async confirm(message: string, options: DialogOptions = {}): Promise<boolean> {
    return (await this.ask({ message, ...options })) !== null;
  }

  /** 取消時回傳 null */
  form(fields: DialogField[], options: DialogOptions & { message?: string } = {}): Promise<DialogAnswer | null> {
    return this.ask({ message: '', ...options, fields });
  }

  /** 操作成功的訊息，幾秒後自動消失，不打斷操作 */
  toast(message: string): void {
    const id = this.nextToastId++;
    this.toasts.update((list) => [...list, { id, message }]);
    setTimeout(() => this.closeToast(id), TOAST_MS);
  }

  closeToast(id: number): void {
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  /** 由視窗呼叫：null 代表取消 */
  answer(value: DialogAnswer | null): void {
    const request = this.current();
    if (!request) return;
    this.requests.update((list) => list.slice(1));
    request.resolve(value);
  }

  private ask(
    options: DialogOptions & { message: string; fields?: DialogField[] },
  ): Promise<DialogAnswer | null> {
    return new Promise((resolve) => {
      this.requests.update((list) => [
        ...list,
        { title: '請確認', confirmText: '確定', cancelText: '取消', danger: false, fields: [], ...options, resolve },
      ]);
    });
  }
}
