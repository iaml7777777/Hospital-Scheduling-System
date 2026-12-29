import { RosterViewService } from '../../services/roster-view.service';
import { IconComponent } from '../icon/icon.component';
import { Component, inject, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DataService } from '../../services/data.service';
import { AuthService } from '../../services/auth.service';
import { WORK_TIME_RULES, getCycleNormalHours } from '../../services/legal-limits';
import { getRestPeriods } from '../../services/rest-cycle';
import { RuleCheckerService } from '../../services/rule-checker.service';
import { Nurse, Shift, ScheduleCell } from '../../models/schedule.models';

@Component({
  selector: 'app-statistics',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="card" style="margin-bottom: 20px;">
        <div class="stat-header">
          <div>
            <h2 class="page-heading">
              <app-icon name="chart" size="22" />
              排班統計與公平度分析報表
            </h2>
            <p class="page-desc">
              提供同仁各班班數、時數、最長連續出勤統計，及夜班、假日班公平度長條圖與週期工時合規檢核表。
            </p>
          </div>

          <div class="filter-group">
            <label>護理單位：</label>
            <select [(ngModel)]="selectedUnitId" [disabled]="!auth.isAdmin()">
              <option *ngFor="let u of units()" [ngValue]="u.unit_id">{{ u.code }} - {{ u.name }}</option>
            </select>

            <label style="margin-left: 10px;">月份：</label>
            <select [(ngModel)]="selectedYear" aria-label="統計年份">
              <option *ngFor="let y of view.years()" [ngValue]="y">{{ y }}年</option>
            </select>
            <select [(ngModel)]="selectedMonth" aria-label="統計月份">
              <option *ngFor="let m of [1,2,3,4,5,6,7,8,9,10,11,12]" [ngValue]="m">{{ m }}月</option>
            </select>
          </div>
        </div>
      </div>

      @if (!scheduleCells().length) {
        <div class="card empty-report">
          <app-icon name="calendar" size="32" />
          <h3>{{ currentSchedule() ? '尚無可統計的班格' : '尚未建立班表' }}</h3>
          <p>{{ view.year() }} 年 {{ view.month() }} 月目前沒有排班資料，請選擇其他月份或先建立班表。</p>
        </div>
      } @else {
      <!-- Fairness Visual Charts Grid -->
      <div class="charts-grid">
        <div class="card" *ngFor="let chart of charts()">
          <div class="card-header">
            <h3>
              <app-icon [name]="chart.icon" size="18" [style.color]="chart.color" />
              {{ chart.title }}
            </h3>
          </div>

          <div class="chart-legend">
            <span class="legend-key"><i class="key-bar"></i>接近平均</span>
            <span class="legend-key"><i class="key-bar uneven"></i>與平均相差 2.5 班以上</span>
            <span class="legend-key"><i class="key-line"></i>平均 {{ chart.avg.toFixed(1) }} 班</span>
          </div>

          <div class="bar-chart">
            <div class="bar-row" *ngFor="let item of chart.data" [title]="item.name + '：' + item.count + ' 班'">
              <span class="bar-name">{{ item.name }}</span>
              <div class="bar-track">
                <div
                  class="bar-fill"
                  [class.uneven]="item.isUnfair"
                  [style.width.%]="getBarPercent(item.count, chart.max)"
                ></div>
                <div class="avg-line" [style.left.%]="getBarPercent(chart.avg, chart.max)"></div>
              </div>
              <strong class="bar-value">{{ item.count }}</strong>
              <span class="bar-note">{{ item.isUnfair ? (item.count > chart.avg ? '偏多' : '偏少') : '' }}</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Individual Details Table -->
      <div class="card">
        <div class="card-header">
          <h3>個人班次與工時統計表</h3>
          <span class="badge badge-neutral">在職同仁共 {{ nurseStatsList().length }} 人</span>
        </div>

        <div class="table-responsive">
          <table class="data-table card-table">
            <thead>
              <tr>
                <th>員工編號</th>
                <th>姓名</th>
                <th>層級</th>
                <th>白班 (D)</th>
                <th>小夜 (E)</th>
                <th>大夜 (N)</th>
                <th>休假天數</th>
                <th>假日出勤</th>
                <th>總工時</th>
                <th>最長連上</th>
                <th>合規判定</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let r of nurseStatsList()">
                <td data-label="員工編號">#{{ r.nurse.emp_no }}</td>
                <td class="card-title"><strong>{{ r.nurse.name }}</strong></td>
                <td data-label="層級">{{ r.nurse.level }}</td>
                <td data-label="白班 (D)">{{ r.dCount }}</td>
                <td data-label="小夜 (E)">{{ r.eCount }}</td>
                <td data-label="大夜 (N)">{{ r.nCount }}</td>
                <td data-label="休假天數">{{ r.offCount }} 日</td>
                <td data-label="假日出勤">{{ r.weekendCount }}</td>
                <td data-label="總工時">
                  <strong>{{ r.totalHours }} 小時</strong>
                  <span style="color: var(--text-muted); white-space: nowrap;"> / {{ r.nurse.max_month_hours }}h</span>
                </td>
                <td data-label="最長連上">{{ r.maxConsecutive }} 天</td>
                <td data-label="合規判定">
                  <span *ngIf="r.problems.length === 0; else problemBadge">合格</span>
                  <ng-template #problemBadge>
                    <span class="badge badge-danger" [title]="r.problems.join('\n')">需檢討 ({{ r.problems.length }} 項)</span>
                  </ng-template>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Four-Week Cycle Work Time & Rest Days Table (FR-42) -->
      <div class="card">
        <div class="card-header">
          <h3>
            <app-icon name="shield" size="20" />
            法定週期例假、休息日與工時檢核表
          </h3>
          <div class="cycle-controls" *ngIf="activeCycle() as cycle">
            <span class="badge badge-primary">{{ cycle.rule.name }}</span>
            <select [ngModel]="cycle.start" (ngModelChange)="selectedCycle.set($event)" aria-label="法定週期">
              <option *ngFor="let c of cycles()" [ngValue]="c.start">{{ c.start }} ~ {{ c.end }}</option>
            </select>
          </div>
        </div>

        <p class="cycle-note">
          依單位設定的工時制與週期起始日計算，可橫跨前後月份。特休、國定假日與其他假別不計入例假與休息日。
        </p>

        <div class="table-responsive" *ngIf="activeCycle() as cycle">
          <table class="data-table card-table cycle-table">
            <thead>
              <tr>
                <th>同仁姓名</th>
                <th>例假 (應 ≥ {{ cycle.regularRequired }})</th>
                <th>休息日</th>
                <th>例休合計 (應 ≥ {{ cycle.restRequired }})</th>
                <th>排定工時 (正常工時上限 {{ cycle.normalHours }} 小時)</th>
                <th>尚無班表</th>
                <th>勞基法 §36 判定</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let r of cycleRows()">
                <td class="card-title"><strong>{{ r.name }}</strong></td>
                <td [attr.data-label]="'例假 (應 ≥ ' + cycle.regularRequired + ')'">{{ r.regularDays }} 日</td>
                <td data-label="休息日">{{ r.restDays - r.regularDays }} 日</td>
                <td [attr.data-label]="'例休合計 (應 ≥ ' + cycle.restRequired + ')'"><strong>{{ r.restDays }} 日</strong></td>
                <td [attr.data-label]="'排定工時 (上限 ' + cycle.normalHours + ')'">{{ r.hours }} 小時</td>
                <td data-label="尚無班表">{{ r.unknown }} 天</td>
                <td data-label="勞基法 §36 判定">
                  <span [class]="cycleBadges[r.status].css">{{ cycleBadges[r.status].text }}</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      }
    </div>
  `,
  styles: [`
    .empty-report { color: #475569; text-align: center; padding-block: 44px; }
    .cycle-controls {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .cycle-note {
      font-size: 0.82rem;
      color: var(--text-muted);
      margin-bottom: 12px;
    }

    .stat-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;

      .filter-group {
        display: flex;
        align-items: center;
        gap: 8px;

        label {
          font-size: 0.85rem;
          color: #475569;
          font-weight: 500;
        }
      }
    }

    .charts-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-bottom: 20px;
    }

    .chart-legend {
      display: flex;
      flex-wrap: wrap;
      gap: 6px 16px;
      margin-bottom: 14px;
      font-size: 0.8125rem;
      color: var(--text-muted);

      .legend-key { display: inline-flex; align-items: center; gap: 6px; }
      .key-bar { width: 12px; height: 12px; border-radius: 3px; background: #0284c7; }
      .key-bar.uneven { background: #d97706; }
      .key-line { height: 14px; border-left: 2px dashed #475569; }
    }

    .bar-chart { display: grid; gap: 6px; }

    .bar-row {
      display: grid;
      grid-template-columns: 5em minmax(0, 1fr) 1.6em 2.2em;
      align-items: center;
      gap: 8px;
      font-size: 0.875rem;
      line-height: 1.3;

      .bar-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .bar-track { position: relative; height: 14px; background: #f1f5f9; }
      .bar-fill { height: 100%; border-radius: 0 4px 4px 0; background: #0284c7; }
      .bar-fill.uneven { background: #d97706; }
      /* 上下多出一點，讓各列的平均線連成一條 */
      .avg-line { position: absolute; top: -6px; bottom: -6px; border-left: 2px dashed #475569; }
      .bar-value { text-align: right; }
      .bar-note { font-size: 0.8125rem; color: #92400e; }
    }
    @media(max-width: 1050px) {
      .charts-grid { grid-template-columns: minmax(0,1fr); }
      .stat-header .filter-group, .cycle-controls { flex-wrap: wrap; }
      .stat-header .filter-group select, .cycle-controls select { max-width: 100%; }
    }
  `],
})
export class StatisticsComponent {
  readonly view = inject(RosterViewService);
  readonly auth = inject(AuthService);
  private dataService = inject(DataService);
  private ruleChecker = inject(RuleCheckerService);

  readonly selectedUnitId = this.view.unitId;
  readonly selectedYear = this.view.year;
  readonly selectedMonth = this.view.month;

  units = computed(() => this.dataService.units());

  unitNurses = computed(() =>
    this.dataService.nurses().filter((n) => n.unit_id === this.selectedUnitId() && n.is_active)
  );

  unitShifts = computed(() =>
    this.dataService.shifts().filter((s) => s.unit_id === this.selectedUnitId() && s.is_active)
  );

  currentSchedule = computed(() =>
    this.dataService
      .schedules()
      .find((s) => s.unit_id === this.selectedUnitId() && s.year === this.selectedYear() && s.month === this.selectedMonth())
  );

  readonly scheduleCells = computed(() => {
    const id = this.currentSchedule()?.schedule_id;
    return id === undefined
      ? []
      : this.dataService.scheduleCells().filter((c) => c.schedule_id === id);
  });

  /** 與班表管理相同的檢核結果 */
  private evaluation = computed(() => {
    const sched = this.currentSchedule();
    return sched ? this.ruleChecker.evaluate(sched, this.scheduleCells()) : null;
  });

  nurseStatsList = computed(() => {
    const evaluation = this.evaluation();
    const nurses = this.unitNurses();
    const shifts = this.dataService.shifts();
    const holidays = this.dataService.holidays();
    const cells = this.scheduleCells();

    // 各單位都可能有同代碼的班別，只能在目前單位的班別裡找
    const unitShifts = this.unitShifts();
    const dShift = unitShifts.find((s) => s.code === 'D')?.shift_id;
    const eShift = unitShifts.find((s) => s.code === 'E')?.shift_id;
    const nShift = unitShifts.find((s) => s.code === 'N')?.shift_id;

    return nurses.map((nurse) => {
      const nCells = cells.filter((c) => c.nurse_id === nurse.nurse_id);
      let dCount = 0;
      let eCount = 0;
      let nCount = 0;
      let offCount = 0;
      let weekendCount = 0;
      let totalHours = 0;

      for (const cell of nCells) {
        const isWk = this.ruleChecker.getDayType(cell.work_date, holidays) !== 'W';
        if (cell.shift_id) {
          const shift = shifts.find((s) => s.shift_id === cell.shift_id);
          totalHours += shift?.work_hours || 8;
          if (isWk) weekendCount++;

          if (cell.shift_id === dShift) dCount++;
          else if (cell.shift_id === eShift) eCount++;
          else if (cell.shift_id === nShift) nCount++;
        } else {
          offCount++;
        }
      }

      return {
        nurse,
        dCount,
        eCount,
        nCount,
        nightTotal: eCount + nCount,
        offCount,
        weekendCount,
        totalHours,
        maxConsecutive: evaluation?.personStats.get(nurse.nurse_id)?.maxConsecutive ?? 0,
        problems: (evaluation?.violations ?? [])
          .filter((v) => v.severity === 'H' && v.nurse_id === nurse.nurse_id)
          .map((v) => v.message),
      };
    });
  });

  // --- 法定週期 (FR-42) ---
  /** 使用者選的週期起日；選的週期不在本月時改用預設 */
  selectedCycle = signal<string | null>(null);
  readonly cycleBadges = {
    ok: { css: '', text: '合規' },
    pending: { css: 'badge badge-neutral', text: '尚未排完' },
    short: { css: 'badge badge-danger', text: '例休不足' },
  };

  private monthContext = computed(() => {
    const unit = this.units().find((u) => u.unit_id === this.selectedUnitId());
    return unit
      ? this.ruleChecker.createMonthContext(unit, this.selectedYear(), this.selectedMonth())
      : null;
  });

  cycles = computed(() => {
    const context = this.monthContext();
    const unit = this.units().find((u) => u.unit_id === this.selectedUnitId());
    if (!context || !unit) return [];

    const isIn = (dates: string[], date: string) => date >= dates[0] && date <= dates[dates.length - 1];
    return context.restPeriods
      .filter((p) => p.kind === 'rest')
      .map((period) => {
        const start = period.dates[0];
        const end = period.dates[period.dates.length - 1];
        // 週期可能從上個月開始，要取整個週期內的每一段例假，不只本月的部分
        const restPeriods = getRestPeriods(unit, start, end);
        return {
          start,
          end,
          dates: period.dates,
          restPeriods,
          daysInMonth: period.dates.filter((date) => isIn(context.dates, date)).length,
          rule: WORK_TIME_RULES[unit.work_time_system],
          restRequired: period.required,
          regularRequired: restPeriods
            .filter((p) => p.kind === 'regular')
            .reduce((sum, p) => sum + p.required, 0),
          normalHours: getCycleNormalHours(unit.work_time_system),
        };
      });
  });

  /** 預設顯示本月天數最多的週期 */
  activeCycle = computed(() => {
    const cycles = this.cycles();
    const longest = [...cycles].sort((a, b) => b.daysInMonth - a.daysInMonth)[0];
    return cycles.find((c) => c.start === this.selectedCycle()) ?? longest ?? null;
  });

  cycleRows = computed(() => {
    const context = this.monthContext();
    const cycle = this.activeCycle();
    if (!context || !cycle) return [];

    return this.unitNurses().map((nurse) => {
      const cells = new Map(
        this.scheduleCells()
          .filter((c) => c.nurse_id === nurse.nurse_id)
          .map((c) => [c.work_date, c])
      );
      const statuses = this.ruleChecker.getRestStatuses(
        { ...context, restPeriods: cycle.restPeriods },
        nurse.nurse_id,
        cells
      );
      const rest = statuses.find((s) => s.period.kind === 'rest')!;
      const regular = statuses.filter((s) => s.period.kind === 'regular');
      const hours = cycle.dates.reduce((sum, date) => {
        const cell = cells.get(date) ?? context.neighborCells.get(`${nurse.nurse_id}_${date}`);
        return sum + this.ruleChecker.getCellHours(cell);
      }, 0);
      const isShort = statuses.some((s) => s.missing > 0);
      const status: 'ok' | 'pending' | 'short' = isShort ? 'short' : rest.unknown > 0 ? 'pending' : 'ok';
      return {
        name: nurse.name,
        regularDays: regular.reduce((sum, s) => sum + s.counted, 0),
        restDays: rest.counted,
        unknown: rest.unknown,
        hours,
        status,
      };
    });
  });

  charts = computed(() => {
    const dates = this.monthContext()?.dates ?? [];
    const list = this.nurseStatsList();
    const sharesNights = list.filter(
      (i) => dates.length > 0 && this.ruleChecker.sharesNightShifts(i.nurse, dates)
    );
    return [
      {
        title: '夜班分配公平度',
        icon: 'moon' as const,
        color: '#6366f1',
        ...this.toChart(sharesNights.map((i) => ({ name: i.nurse.name, count: i.nightTotal })), 10),
      },
      {
        title: '例假日與國定假日出勤公平度',
        icon: 'holiday' as const,
        color: '#0d9488',
        ...this.toChart(list.map((i) => ({ name: i.nurse.name, count: i.weekendCount })), 8),
      },
    ];
  });

  /** 由多到少排列；minScale 是橫條滿格時至少代表的班數，避免班數很少時差距被放大 */
  private toChart(items: { name: string; count: number }[], minScale: number) {
    const avg = items.length > 0 ? items.reduce((sum, i) => sum + i.count, 0) / items.length : 0;
    return {
      avg,
      max: Math.max(...items.map((i) => i.count), minScale),
      data: items
        .map((i) => ({ ...i, isUnfair: Math.abs(i.count - avg) >= 2.5 }))
        .sort((a, b) => b.count - a.count),
    };
  }

  getBarPercent(val: number, max: number): number {
    return max > 0 ? Math.min(100, Math.max(0, (val / max) * 100)) : 0;
  }
}
