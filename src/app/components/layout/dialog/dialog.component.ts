import { Component, ElementRef, afterRenderEffect, inject, signal, viewChild } from '@angular/core';
import { DialogAnswer, DialogField, DialogService } from '../../../services/dialog.service';
import { IconComponent } from '../../icon/icon.component';

/** 全站共用的提示視窗與成功訊息，只在 App 放一次 */
@Component({
  selector: 'app-dialog',
  imports: [IconComponent],
  template: `
    <!-- Esc 只關閉這個視窗，不連帶關掉底下正在編輯的視窗 -->
    <dialog
      #box
      aria-labelledby="dialog-title"
      aria-describedby="dialog-message"
      (cancel)="dialog.answer(null)"
      (keydown.escape)="$event.stopPropagation()"
    >
      @if (dialog.current(); as request) {
        <form novalidate (submit)="submit($event, request.fields)">
          <h3 id="dialog-title" [class.danger]="request.danger">
            <app-icon [name]="request.danger ? 'warning' : 'info'" size="20" />
            {{ request.title }}
          </h3>
          <p id="dialog-message">{{ request.message }}</p>

          @for (field of request.fields; track field.key) {
            <div class="form-group">
              <label [attr.for]="'dialog-' + field.key">{{ field.label }}{{ field.required ? ' *' : '' }}</label>
              <input
                type="text"
                autocomplete="off"
                [id]="'dialog-' + field.key"
                [name]="field.key"
                [value]="field.value ?? ''"
                [placeholder]="field.placeholder ?? ''"
                [attr.autofocus]="$first ? '' : null"
                [attr.aria-invalid]="!!errors()[field.key]"
                [attr.aria-describedby]="'dialog-note-' + field.key"
              />
              <div class="hint" [id]="'dialog-note-' + field.key" [class.error]="errors()[field.key]">
                {{ errors()[field.key] || field.hint }}
              </div>
            </div>
          }

          <div class="actions">
            @if (request.cancelText) {
              <button
                type="button"
                class="btn btn-secondary"
                [attr.autofocus]="request.danger ? '' : null"
                (click)="dialog.answer(null)"
              >{{ request.cancelText }}</button>
            }
            <button
              type="submit"
              class="btn"
              [class]="request.danger ? 'btn-danger' : 'btn-primary'"
              [attr.autofocus]="request.danger || request.fields.length ? null : ''"
            >{{ request.confirmText }}</button>
          </div>
        </form>
      }
    </dialog>

    <div class="toasts" role="status">
      @for (toast of dialog.toasts(); track toast.id) {
        <div class="toast">
          <app-icon name="check" size="18" />
          <span>{{ toast.message }}</span>
          <button type="button" aria-label="關閉訊息" (click)="dialog.closeToast(toast.id)">
            <app-icon name="close" size="14" />
          </button>
        </div>
      }
    </div>
  `,
  styles: [`
    dialog {
      width: min(460px, calc(100vw - 24px));
      max-height: 90dvh;
      margin: auto;
      padding: 24px;
      border: 0;
      border-radius: 12px;
      color: var(--text-main);
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.2);

      &::backdrop { background: rgba(15, 23, 42, 0.5); }
    }

    h3 {
      display: flex;
      align-items: center;
      gap: 8px;
      font-size: 1.15rem;
      font-weight: 600;

      app-icon { color: var(--primary-text); }
      &.danger app-icon { color: var(--danger-text); }
    }

    p { margin: 12px 0 20px; font-size: 0.9375rem; line-height: 1.6; white-space: pre-line; overflow-wrap: anywhere; }
    p:empty { margin: 0 0 12px; }

    .hint.error { color: var(--danger-text); }
    .actions { display: flex; justify-content: flex-end; gap: 10px; }

    .toasts {
      position: fixed;
      top: 72px;
      right: 24px;
      z-index: 1100;
      display: grid;
      gap: 10px;
      width: min(400px, calc(100vw - 24px));
      pointer-events: none;
    }

    .toast {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 12px 14px;
      border: 1px solid #a7f3d0;
      border-left: 4px solid #047857;
      border-radius: 8px;
      background: #fff;
      font-size: 0.875rem;
      box-shadow: 0 10px 20px -5px rgba(0, 0, 0, 0.2);
      pointer-events: auto;

      app-icon { color: #047857; margin-top: 1px; }
      span { flex: 1; }
      button { padding: 4px; line-height: 0; }
      button app-icon { color: var(--text-muted); margin: 0; }
    }

    @media (max-width: 620px) { .toasts { top: 64px; right: 12px; } }
  `],
})
export class DialogComponent {
  protected readonly dialog = inject(DialogService);
  protected readonly errors = signal<Record<string, string>>({});
  private readonly box = viewChild.required<ElementRef<HTMLDialogElement>>('box');

  constructor() {
    afterRenderEffect(() => {
      const request = this.dialog.current();
      const box = this.box().nativeElement;
      this.errors.set({});
      // 換下一個視窗時重新開啟，焦點才會移到新視窗的按鈕或輸入框
      if (box.open) box.close();
      if (request) box.showModal();
    });
  }

  protected submit(event: Event, fields: DialogField[]): void {
    event.preventDefault();
    const data = new FormData(event.target as HTMLFormElement);
    const answer: DialogAnswer = {};
    const errors: Record<string, string> = {};
    for (const field of fields) {
      const value = String(data.get(field.key) ?? '');
      answer[field.key] = value;
      if (field.required && !value.trim()) errors[field.key] = `請填寫${field.label}`;
      else if (field.minLength && value.length < field.minLength) {
        errors[field.key] = `至少需要 ${field.minLength} 個字元`;
      }
    }
    this.errors.set(errors);
    if (Object.keys(errors).length === 0) this.dialog.answer(answer);
  }
}
