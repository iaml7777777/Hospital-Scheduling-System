import { afterNextRender, computed, DestroyRef, inject, Injectable, linkedSignal, signal, untracked } from '@angular/core';
import { AuthService } from './auth.service';
import { DataService } from './data.service';

const hospitalDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
});

const hospitalTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** 跨頁共用檢視條件，不覆寫班表或示範資料。 */
@Injectable({ providedIn: 'root' })
export class RosterViewService {
  private readonly auth = inject(AuthService);
  private readonly data = inject(DataService);
  private readonly now = signal(new Date());
  readonly today = computed(() => hospitalDate.format(this.now()));
  readonly time = computed(() => hospitalTime.format(this.now()));
  readonly year = signal(Number(this.today().slice(0, 4)));
  readonly month = signal(Number(this.today().slice(5, 7)));
  readonly unitId = linkedSignal(() => this.auth.currentUser()?.unit_id ?? untracked(() => this.data.units()[0]?.unit_id) ?? 1);
  readonly period = computed(() => this.year() + '-' + String(this.month()).padStart(2, '0'));
  readonly isThisMonth = computed(() => this.today().startsWith(this.period()));
  readonly years = computed(() => {
    const current = Number(this.today().slice(0, 4));
    return [...new Set([2026, 2027, current - 1, current, current + 1, this.year(),
      ...this.data.schedules().map(s => s.year)])].sort((a, b) => a - b);
  });

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const timer = setInterval(() => this.now.set(new Date()), 60_000);
      destroy.onDestroy(() => clearInterval(timer));
    });
  }

  selectUnit(id: number): void {
    if (this.auth.canAccessUnit(id) && this.data.units().some(u => u.unit_id === id)) {
      this.unitId.set(id);
    }
  }

  showToday(): void {
    this.year.set(Number(this.today().slice(0, 4)));
    this.month.set(Number(this.today().slice(5, 7)));
  }
}
