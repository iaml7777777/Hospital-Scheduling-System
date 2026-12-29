import { RosterViewService } from '../../services/roster-view.service';
import { IconComponent } from '../icon/icon.component';
import { Component, inject, OnInit, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { addDays } from '../../services/rest-cycle';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { TextOnPipe } from '../../services/text-on.pipe';
import { DataService } from '../../services/data.service';
import { DialogService } from '../../services/dialog.service';
import { RuleCheckerService } from '../../services/rule-checker.service';
import { Shift, Nurse, ScheduleCell, Schedule } from '../../models/schedule.models';

interface CalendarDay {
  date: Date;
  dateStr: string;
  dayNumber: number;
  isCurrentMonth: boolean;
  isWeekend: boolean;
  isHoliday: boolean;
  holidayName?: string;
  shift: Shift | null;
  cell: ScheduleCell | null;
}

@Component({
  selector: 'app-my-schedule',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, TextOnPipe],
  template: `
    <div class="page-container">
      <!-- Header Banner -->
      <div class="card" style="margin-bottom: 20px;">
        <div class="my-header">
          <div>
            <h2 class="page-heading">
              <app-icon name="calendar" size="22" />
              我的個人排班月曆
            </h2>
            <p class="page-desc">
              {{ currentNurse()?.name }} 護理師 ({{ currentNurse()?.level }}) |
              所屬單位：{{ currentUnit()?.name }} ({{ currentUnit()?.code }})
            </p>
          </div>

          <div class="month-selector">
            <button class="btn btn-secondary btn-sm" (click)="changeMonth(-1)"><app-icon name="previous" /> 上個月</button>
            <span class="current-month-text">{{ selectedYear() }} 年 {{ selectedMonth() }} 月</span>
            <button class="btn btn-secondary btn-sm" (click)="changeMonth(1)">下個月 <app-icon name="next" /></button>
          </div>
        </div>
      </div>

      @if (view.isThisMonth() && isSchedulePublished()) {
        <section class="agenda card" aria-label="近期班表">
          <div class="agenda-title"><strong>今日與未來六天</strong><button type="button" class="btn btn-sm btn-secondary"
            (click)="monthOpen.set(!monthOpen())" [attr.aria-expanded]="monthOpen()">{{ monthOpen() ? '收合月曆' : '完整月曆' }}</button></div>
          @if (nextShift(); as next) {
            <div class="upcoming">下一班 · {{ next.date.slice(5) }} {{ next.shift.name }} {{ next.shift.start_time }}–{{ next.shift.end_time }}</div>
          }
          @for (item of week(); track item.date) {
            <div class="agenda-row">
              <b>{{ $first ? '今天' : item.date.slice(5) }}　{{ item.weekday }}</b>
              @if (item.shift; as shift) {
                <span>{{ shift.name }}　{{ shift.start_time }}–{{ shift.end_time }}</span>
              } @else { <span>{{ item.label }}</span> }
            </div>
          }
        </section>
      } @else if (!view.isThisMonth()) {
        <button class="btn btn-outline-primary today-link" (click)="view.showToday()">回到本月</button>
      }
      <!-- Notice when schedule is draft or not yet created -->
      <div *ngIf="!isSchedulePublished()" class="card draft-notice">
        <div class="notice-icon">
          <app-icon name="clock" size="36" style="color:#d97706" />
        </div>
        <div>
          <h3>{{ selectedYear() }} 年 {{ selectedMonth() }} 月{{ currentSchedule() ? '班表編排中' : '尚未建立班表' }}</h3>
          <p>
            班表公布後，即可在這裡查看個人班次及申請換班。
          </p>
        </div>
      </div>

      <!-- Published Schedule Content -->
      <ng-container *ngIf="isSchedulePublished()">
        <!-- Personal Monthly Statistics (FR-26) -->
        <div class="metrics-grid">
          <div class="metric-card">
            <div class="metric-icon blue">
              <app-icon name="work" size="24" />
            </div>
            <div class="metric-info">
              <div class="metric-value">{{ personalStats().workDays }} 天</div>
              <div class="metric-label">當月上班總天數</div>
            </div>
          </div>

          <div class="metric-card">
            <div class="metric-icon green">
              <app-icon name="rest" size="24" />
            </div>
            <div class="metric-info">
              <div class="metric-value">{{ personalStats().offDays }} 天</div>
              <div class="metric-label">當月休假總天數</div>
            </div>
          </div>

          <div class="metric-card">
            <div class="metric-icon purple">
              <app-icon name="moon" size="24" />
            </div>
            <div class="metric-info">
              <div class="metric-value">{{ personalStats().nightShifts }} 班</div>
              <div class="metric-label">夜班次數 (小夜+大夜)</div>
            </div>
          </div>

          <div class="metric-card">
            <div class="metric-icon amber">
              <app-icon name="clock" size="24" />
            </div>
            <div class="metric-info">
              <div class="metric-value">{{ personalStats().totalHours }} 小時</div>
              <div class="metric-label">當月總工時 (上限 {{ currentNurse()?.max_month_hours || 184 }}h)</div>
            </div>
          </div>
        </div>

        <!-- Monthly Calendar View -->
        <div class="card calendar-card" [class.month-hidden]="view.isThisMonth() && !monthOpen()">
          <!-- Weekday Headers -->
          <div class="calendar-header-grid">
            <div class="weekday weekend">星期日 (Sun)</div>
            <div class="weekday">星期一 (Mon)</div>
            <div class="weekday">星期二 (Tue)</div>
            <div class="weekday">星期三 (Wed)</div>
            <div class="weekday">星期四 (Thu)</div>
            <div class="weekday">星期五 (Fri)</div>
            <div class="weekday weekend">星期六 (Sat)</div>
          </div>

          <!-- Calendar Days Grid -->
          <div class="calendar-days-grid">
            <div
              *ngFor="let day of calendarDays()"
              class="cal-day-cell"
              [class.not-current-month]="!day.isCurrentMonth"
              [class.is-weekend]="day.isWeekend"
              [class.is-holiday]="day.isHoliday"
            >
              <div class="cal-day-top">
                <span class="cal-day-num">{{ day.dayNumber }}<span class="agenda-weekday"> 日 · {{ weekdays[day.date.getDay()] }}</span></span>
                <span *ngIf="day.holidayName" class="holiday-pill">{{ day.holidayName }}</span>
              </div>

              <!-- Shift Card or Off Card -->
              <div class="cal-shift-content" *ngIf="day.isCurrentMonth">
                <ng-container *ngIf="day.shift; else offDayBlock">
                  <div class="shift-card" [style.border-left-color]="day.shift.color">
                    <div class="shift-name-row">
                      <span class="shift-code-tag" [style.background]="day.shift.color" [style.color]="day.shift.color | textOn">
                        {{ day.shift.code }}
                      </span>
                      <strong>{{ day.shift.name }}</strong>
                    </div>
                    <div class="shift-time">{{ day.shift.start_time }} - {{ day.shift.end_time }}</div>
                    <div class="shift-hours">工時：{{ day.shift.work_hours }}h</div>

                    <!-- UI-11a "找人換班" Button on Work Days -->
                    <button
                      *ngIf="canRequestSwap(day.dateStr)"
                      class="btn btn-outline-primary btn-sm swap-btn"
                      (click)="openSwapModal(day)"
                    >
                      找人換班
                    </button>
                  </div>
                </ng-container>

                <ng-template #unknownDay><span class="badge badge-neutral">班表待確認</span></ng-template>
                <ng-template #offDayBlock>
                  <div class="off-day-card" *ngIf="day.cell?.off_type && day.cell?.shift_id === null; else unknownDay">
                    <span class="off-title">休假</span>
                    <span class="off-sub">{{ getOffTypeLabel(day.cell?.off_type) }}</span>
                  </div>
                </ng-template>
              </div>
            </div>
          </div>
        </div>
      </ng-container>

      <!-- UI-11a Swap Request Modal -->
      <div class="modal-overlay" *ngIf="swapTargetDay()" (click)="closeSwapModal()">
        <div class="modal-content" (click)="$event.stopPropagation()">
          <div class="card-header">
            <h3>
              <app-icon name="swap" size="20" />
              提出換班申請
            </h3>
            <button class="btn btn-sm" (click)="closeSwapModal()" aria-label="關閉視窗"><app-icon name="close" /></button>
          </div>

          <div class="swap-form-info">
            <div class="info-row">
              <span class="label">您欲調換的班別：</span>
              <strong>
                {{ swapTargetDay()?.dateStr }} - {{ swapTargetDay()?.shift?.name }} ({{ swapTargetDay()?.shift?.code }})
              </strong>
            </div>
          </div>

          <form (ngSubmit)="submitSwapRequest()">
            <div class="form-group">
              <label>想跟哪位同仁換班？ *</label>
              <select [(ngModel)]="selectedColleagueId" name="colleague" required (change)="onColleagueChange()">
                <option [ngValue]="null">-- 請選擇同仁 --</option>
                <option *ngFor="let n of colleagues()" [ngValue]="n.nurse_id">
                  {{ n.name }} (#{{ n.emp_no }} - {{ n.level }})
                </option>
              </select>
            </div>

            <div class="form-group" *ngIf="selectedColleagueId()">
              <label>對方的哪一天班別？ *</label>
              <select [(ngModel)]="selectedColleagueDate" name="colleagueDate" required>
                <option value="">-- 請選擇日期班別 --</option>
                <option *ngFor="let s of colleagueAvailableShifts()" [value]="s.work_date">
                  {{ s.work_date }} - {{ s.shiftName }} ({{ s.shiftCode }})
                </option>
              </select>
              <div class="hint" *ngIf="colleagueAvailableShifts().length === 0">
                這位同仁沒有可以跟您對調的班別 (雙方須能在對方的上班日接手，且對調後不得違反排班規則)，請改選其他同仁。
              </div>
            </div>

            <div class="form-group">
              <label>換班事由 *</label>
              <textarea
                [(ngModel)]="swapReason"
                name="reason"
                required
                rows="3"
                placeholder="請輸入換班事由 (例如: 10/28 家中有事需調班)"
              ></textarea>
            </div>

            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" (click)="closeSwapModal()">取消</button>
              <button
                type="submit"
                class="btn btn-primary"
                [disabled]="!selectedColleagueId() || !selectedColleagueDate || !swapReason"
              >
                送出申請 (待對方同意)
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .my-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;

      .month-selector {
        display: flex;
        align-items: center;
        gap: 12px;

        .current-month-text {
          font-weight: 700;
          font-size: 1.05rem;
          color: #0f172a;
        }
      }
    }

    .draft-notice {
      display: flex;
      align-items: center;
      gap: 20px;
      background: #fffbeb;
      border: 1px solid #fef3c7;
      padding: 24px;

      h3 {
        font-size: 1.15rem;
        color: #92400e;
        margin-bottom: 6px;
      }

      p {
        font-size: 0.88rem;
        color: #b45309;
        line-height: 1.5;
      }
    }

    .metrics-grid {
      margin-bottom: 20px;

      .metric-card {
        background: #fff;
        border: 1px solid var(--border-color);
        border-radius: 10px;
        padding: 16px;
        display: flex;
        align-items: center;
        gap: 14px;

        .metric-icon {
          width: 44px;
          height: 44px;
          border-radius: 10px;
          display: flex;
          align-items: center;
          justify-content: center;

          &.blue { background: #e0f2fe; color: #0284c7; }
          &.green { background: #d1fae5; color: #059669; }
          &.purple { background: #ede9fe; color: #7c3aed; }
          &.amber { background: #fef3c7; color: #d97706; }
        }

        .metric-value {
          font-size: 1.25rem;
          font-weight: 700;
          color: #0f172a;
        }

        .metric-label {
          font-size: 0.78rem;
          color: var(--text-muted);
          margin-top: 2px;
        }
      }
    }

    .calendar-card {
      padding: 0;
      overflow: hidden;
    }

    .calendar-header-grid {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      background: #f1f5f9;
      border-bottom: 1px solid var(--border-color);

      .weekday {
        padding: 12px;
        text-align: center;
        font-size: 0.82rem;
        font-weight: 600;
        color: #475569;

        &.weekend {
          color: var(--danger-text);
        }
      }
    }

    .calendar-days-grid {
      display: grid;
      grid-template-columns: repeat(7, 1fr);
      background: var(--border-color);
      gap: 1px;

      .cal-day-cell {
        background: #fff;
        min-height: 120px;
        padding: 8px;
        display: flex;
        flex-direction: column;

        &.not-current-month {
          background: #fafafa;
          opacity: 0.4;
        }

        &.is-weekend {
          background: #f1f5fa;
        }

        &.is-holiday {
          background: #fff1f2;
        }

        .cal-day-top {
          display: flex;
          justify-content: space-between;
          align-items: center;
          margin-bottom: 6px;

          .cal-day-num {
            font-weight: 700;
            font-size: 0.88rem;
            color: #1e293b;
          }

          .holiday-pill {
            font-size: 0.75rem;
            color: #be123c;
            background: #ffe4e6;
            padding: 1px 4px;
            border-radius: 3px;
          }
        }

        .cal-shift-content {
          flex: 1;
        }

        .shift-card {
          background: #f8fafc;
          border: 1px solid #e2e8f0;
          border-left: 4px solid #0284c7;
          border-radius: 6px;
          padding: 8px;
          font-size: 0.78rem;

          .shift-name-row {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-bottom: 4px;

            .shift-code-tag {
              color: #fff;
              font-weight: 700;
              padding: 1px 5px;
              border-radius: 3px;
              font-size: 0.75rem;
            }
          }

          .shift-time {
            color: var(--text-muted);
            margin-bottom: 2px;
          }

          .shift-hours {
            color: #475569;
            font-weight: 500;
            margin-bottom: 6px;
          }

          .swap-btn {
            width: 100%;
            padding: 3px 6px;
            font-size: 0.75rem;
          }
        }

        .off-day-card {
          background: #f1f5f9;
          border-radius: 6px;
          padding: 12px 8px;
          text-align: center;
          display: flex;
          flex-direction: column;
          gap: 2px;

          .off-title {
            font-weight: 600;
            color: var(--text-muted);
            font-size: 0.82rem;
          }

          .off-sub {
            font-size: 0.75rem;
            color: var(--text-muted);
          }
        }
      }
    }

    .swap-form-info {
      background: #f0f9ff;
      border: 1px solid #bae6fd;
      padding: 12px;
      border-radius: 8px;
      margin-bottom: 16px;
      font-size: 0.85rem;

      .info-row {
        color: #0369a1;
      }
    }

    .today-link { margin-bottom: 12px; }
    .agenda, .agenda-weekday { display: none; }
    @media (max-width: 1024px) {
      .agenda { display: block; }
      .agenda-title, .agenda-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
      .upcoming { padding: 10px; margin: 10px 0; color: #075985; background: #e0f2fe; border-radius: 8px; font-size: 14px; }
      .agenda-row { font-size: 14px; padding: 11px 0; border-bottom: 1px solid #e2e8f0; }
      .agenda-row:last-child { border: 0; padding-bottom: 0; }
      .agenda-row span { color: #475569; text-align: right; }
      .my-header { flex-direction: column; align-items: stretch; gap: 12px; }
      .my-header .month-selector { justify-content: space-between; gap: 3px; flex-wrap: wrap; }
      .my-header .month-selector .current-month-text { font-size: 15px; }
      .month-selector button { padding-inline: 6px; min-height: 38px; }
      .month-hidden, .calendar-header-grid, .calendar-days-grid .cal-day-cell.not-current-month { display: none; }
      .agenda-weekday { display: inline; }
      .calendar-days-grid { grid-template-columns: 1fr; }
      .calendar-days-grid .cal-day-cell {
        min-height: auto; display: grid; grid-template-columns: 34% 1fr; align-items: center;
        .cal-day-top { flex-direction: column; align-items: start; }
        .shift-card .swap-btn { min-height: 36px; }
      }
      .draft-notice { gap: 10px; }
      .draft-notice h3 { font-size: 16px; }
    }
  `],
})
export class MyScheduleComponent implements OnInit {
  readonly view = inject(RosterViewService);
  private auth = inject(AuthService);
  private dataService = inject(DataService);
  private dialog = inject(DialogService);
  private ruleChecker = inject(RuleCheckerService);

  readonly selectedYear = this.view.year;
  readonly selectedMonth = this.view.month;

  // Swap modal
  swapTargetDay = signal<CalendarDay | null>(null);
  selectedColleagueId = signal<number | null>(null);
  selectedColleagueDate = '';
  swapReason = '';

  currentNurse = computed(() => {
    const user = this.auth.currentUser();
    if (!user?.nurse_id) return null;
    return this.dataService.nurses().find((n) => n.nurse_id === user.nurse_id) || null;
  });

  currentUnit = computed(() => {
    const nurse = this.currentNurse();
    if (!nurse) return null;
    return this.dataService.units().find((u) => u.unit_id === nurse.unit_id) || null;
  });

  currentSchedule = computed(() => {
    const unit = this.currentUnit();
    if (!unit) return null;
    return (
      this.dataService
        .schedules()
        .find((s) => s.unit_id === unit.unit_id && s.year === this.selectedYear() && s.month === this.selectedMonth()) ||
      null
    );
  });

  isSchedulePublished = computed(() => {
    const s = this.currentSchedule();
    return s?.status === 'P' || s?.status === 'C';
  });

  colleagues = computed(() => {
    const nurse = this.currentNurse();
    if (!nurse) return [];
    return this.dataService
      .nurses()
      .filter((n) => n.unit_id === nurse.unit_id && n.nurse_id !== nurse.nurse_id && n.is_active);
  });

  private readonly route = inject(ActivatedRoute);
  readonly weekdays = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
  readonly monthOpen = signal(false);

  ngOnInit(): void {
    const period = this.route.snapshot.queryParamMap.get('period');
    if (period && /^\d{4}-(0[1-9]|1[0-2])$/.test(period)) {
      this.selectedYear.set(+period.slice(0, 4));
      this.selectedMonth.set(+period.slice(5));
    }
  }

  private readonly publishedCells = computed(() => {
    const nurse = this.currentNurse();
    const ids = new Set(this.dataService.schedules()
      .filter(s => s.unit_id === nurse?.unit_id && (s.status === 'P' || s.status === 'C'))
      .map(s => s.schedule_id));
    return this.dataService.scheduleCells().filter(c => c.nurse_id === nurse?.nurse_id && ids.has(c.schedule_id));
  });

  readonly week = computed(() => Array.from({ length: 7 }, (_, i) => {
    const date = addDays(this.view.today(), i);
    const cell = this.publishedCells().find(c => c.work_date === date);
    const shift = this.dataService.shifts().find(s => s.shift_id === cell?.shift_id);
    const published = this.dataService.schedules().some(s =>
      s.unit_id === this.currentNurse()?.unit_id && s.year === +date.slice(0, 4)
      && s.month === +date.slice(5, 7) && (s.status === 'P' || s.status === 'C'));
    const label = cell?.shift_id === null && cell.off_type ? this.getOffTypeLabel(cell.off_type)
      : published ? '班表待確認' : '尚未公布';
    return { date, weekday: this.weekdays[new Date(date).getUTCDay()], shift, label };
  }));

  readonly nextShift = computed(() => {
    const today = this.view.today();
    const time = this.view.time();
    const shifts = new Map(this.dataService.shifts().map(s => [s.shift_id, s]));
    const upcoming = this.publishedCells().filter(c => c.work_date >= today && c.shift_id !== null)
      .sort((a, b) => a.work_date.localeCompare(b.work_date));
    for (const cell of upcoming) {
      const shift = cell.shift_id !== null ? shifts.get(cell.shift_id) : undefined;
      if (shift && (cell.work_date > today || shift.start_time > time)) {
        return { date: cell.work_date, shift };
      }
    }
    return null;
  });

  changeMonth(delta: number): void {
    let m = this.selectedMonth() + delta;
    let y = this.selectedYear();
    if (m > 12) {
      m = 1;
      y++;
    } else if (m < 1) {
      m = 12;
      y--;
    }
    this.selectedYear.set(y);
    this.selectedMonth.set(m);
  }

  calendarDays = computed(() => {
    const days: CalendarDay[] = [];
    const year = this.selectedYear();
    const month = this.selectedMonth();

    const firstDay = new Date(year, month - 1, 1);
    const startWeekday = firstDay.getDay(); // 0: Sun
    const totalDays = new Date(year, month, 0).getDate();

    const nurse = this.currentNurse();
    const sched = this.currentSchedule();
    const allCells = sched
      ? this.dataService.scheduleCells().filter((c) => c.schedule_id === sched.schedule_id && c.nurse_id === nurse?.nurse_id)
      : [];
    const shifts = this.dataService.shifts();
    const holidays = this.dataService.holidays();

    // Previous month filler days
    const prevMonthTotalDays = new Date(year, month - 1, 0).getDate();
    for (let i = startWeekday - 1; i >= 0; i--) {
      const dayNum = prevMonthTotalDays - i;
      const d = new Date(year, month - 2, dayNum);
      days.push({
        date: d,
        dateStr: d.toISOString().split('T')[0],
        dayNumber: dayNum,
        isCurrentMonth: false,
        isWeekend: d.getDay() === 0 || d.getDay() === 6,
        isHoliday: false,
        shift: null,
        cell: null,
      });
    }

    // Current month days
    for (let day = 1; day <= totalDays; day++) {
      const d = new Date(year, month - 1, day);
      const mStr = String(month).padStart(2, '0');
      const dStr = String(day).padStart(2, '0');
      const dateStr = `${year}-${mStr}-${dStr}`;

      const hol = holidays.find((h) => h.holiday_date === dateStr && !h.is_makeup_workday);
      const cell = allCells.find((c) => c.work_date === dateStr) || null;
      const shift = cell?.shift_id ? shifts.find((s) => s.shift_id === cell.shift_id) || null : null;

      days.push({
        date: d,
        dateStr,
        dayNumber: day,
        isCurrentMonth: true,
        isWeekend: d.getDay() === 0 || d.getDay() === 6,
        isHoliday: !!hol,
        holidayName: hol?.name,
        shift,
        cell,
      });
    }

    // Next month filler days to complete rows of 7
    const remaining = (7 - (days.length % 7)) % 7;
    for (let i = 1; i <= remaining; i++) {
      const d = new Date(year, month, i);
      days.push({
        date: d,
        dateStr: d.toISOString().split('T')[0],
        dayNumber: i,
        isCurrentMonth: false,
        isWeekend: d.getDay() === 0 || d.getDay() === 6,
        isHoliday: false,
        shift: null,
        cell: null,
      });
    }

    return days;
  });

  personalStats = computed(() => {
    let workDays = 0;
    let offDays = 0;
    let nightShifts = 0;
    let totalHours = 0;

    for (const d of this.calendarDays()) {
      if (!d.isCurrentMonth) continue;
      if (d.shift) {
        workDays++;
        totalHours += d.shift.work_hours;
        if (d.shift.is_night) nightShifts++;
      } else if (d.cell?.shift_id === null && d.cell.off_type) {
        offDays++;
      }
    }

    return { workDays, offDays, nightShifts, totalHours };
  });

  getOffTypeLabel(offType?: string | null): string {
    switch (offType) {
      case 'R': return '法定例假';
      case 'S': return '休息日';
      case 'H': return '國定假日休';
      case 'A': return '特別休假';
      case 'O': return '其他請休';
      default: return '例假';
    }
  }

  canRequestSwap(dateStr: string): boolean {
    const today = this.view.today();
    return dateStr >= today && this.currentSchedule()?.status === 'P';
  }

  openSwapModal(day: CalendarDay): void {
    this.swapTargetDay.set(day);
    this.selectedColleagueId.set(null);
    this.selectedColleagueDate = '';
    this.swapReason = '';
  }

  closeSwapModal(): void {
    this.swapTargetDay.set(null);
  }

  onColleagueChange(): void {
    this.selectedColleagueDate = '';
  }

  colleagueAvailableShifts = computed(() => {
    const cid = this.selectedColleagueId();
    const sched = this.currentSchedule();
    const nurse = this.currentNurse();
    const myDate = this.swapTargetDay()?.dateStr;
    if (!cid || !sched || !nurse || !myDate) return [];

    const shifts = this.dataService.shifts();
    const today = this.view.today();

    const colleagueCells = this.dataService.scheduleCells().filter(
      (c) =>
        c.schedule_id === sched.schedule_id &&
        c.nurse_id === cid &&
        c.shift_id !== null &&
        c.work_date >= today &&
        this.ruleChecker.getSwapProblem({
          schedule_id: sched.schedule_id,
          requester_id: nurse.nurse_id,
          requester_date: myDate,
          target_id: cid,
          target_date: c.work_date,
        }) === null
    );

    return colleagueCells.map((c) => {
      const shift = shifts.find((s) => s.shift_id === c.shift_id);
      return {
        work_date: c.work_date,
        shiftId: c.shift_id,
        shiftName: shift?.name || '班別',
        shiftCode: shift?.code || '班',
      };
    });
  });

  submitSwapRequest(): void {
    const nurse = this.currentNurse();
    const sched = this.currentSchedule();
    const targetDay = this.swapTargetDay();
    const colleagueId = this.selectedColleagueId();
    if (!nurse || !sched || !targetDay || !colleagueId || !this.selectedColleagueDate) return;

    if (!this.canRequestSwap(targetDay.dateStr) ||
        !this.colleagueAvailableShifts().some(c => c.work_date === this.selectedColleagueDate)) {
      this.dialog.alert('可換班日期已變動，請重新選擇。');
      return;
    }
    this.dataService.addSwapRequest({
      schedule_id: sched.schedule_id,
      requester_id: nurse.nurse_id,
      requester_date: targetDay.dateStr,
      target_id: colleagueId,
      target_date: this.selectedColleagueDate,
      reason: this.swapReason,
      status: 'P', // 待對方同意
    });

    this.dialog.toast('換班申請已送出。對方在「換班管理」同意，並由護理長核准後，班表就會對調。');
    this.closeSwapModal();
  }
}
