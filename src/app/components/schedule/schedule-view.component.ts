import { RosterViewService } from '../../services/roster-view.service';
import { IconComponent } from '../icon/icon.component';
import { Component, ElementRef, inject, OnInit, signal, computed, effect, untracked } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { DataService } from '../../services/data.service';
import { DialogService } from '../../services/dialog.service';
import { AuthService } from '../../services/auth.service';
import { SchedulerService } from '../../services/scheduler.service';
import {
  CheckResult,
  RuleCheckerService,
  findNewHardViolations,
  toScheduleScores,
} from '../../services/rule-checker.service';
import { ExportService } from '../../services/export.service';
import { TextOnPipe } from '../../services/text-on.pipe';
import {
  Unit,
  Shift,
  Nurse,
  Schedule,
  ScheduleCell,
  Violation,
  OffType,
} from '../../models/schedule.models';

/** 班表格子內的休假簡稱（格子窄，只放一個字） */
const OFF_LABELS: Record<OffType, { code: string; name: string }> = {
  R: { code: '例', name: '例假' },
  S: { code: '休', name: '休息日' },
  H: { code: '國', name: '國定假日' },
  A: { code: '特', name: '特休' },
  O: { code: '假', name: '其他假別' },
};

@Component({
  selector: 'app-schedule-view',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule, TextOnPipe],
  template: `
    <div class="page-container">
      <!-- Toolbar & Filters -->
      <div class="card" style="margin-bottom: 16px; padding: 16px 20px;">
        <h2 class="page-heading">
          <app-icon name="calendar" size="22" />
          班表管理
        </h2>
        <p class="page-desc">選擇單位與月份後自動排班，檢核無誤即可公布給同仁查看。</p>
        <div class="toolbar-wrapper">
          <div class="filter-controls">
            <!-- Unit Selection -->
            <div class="control-item">
              <label>護理單位：</label>
              <select [(ngModel)]="selectedUnitId" [disabled]="!auth.isAdmin()">
                <option *ngFor="let u of units()" [ngValue]="u.unit_id">{{ u.code }} - {{ u.name }}</option>
              </select>
            </div>

            <!-- Year Selection -->
            <div class="control-item">
              <label>年份：</label>
              <select [(ngModel)]="selectedYear">
                <option *ngFor="let y of view.years()" [ngValue]="y">{{ y }} 年</option>
              </select>
            </div>

            <!-- Month Selection -->
            <div class="control-item">
              <label>月份：</label>
              <select [(ngModel)]="selectedMonth">
                <option *ngFor="let m of [1,2,3,4,5,6,7,8,9,10,11,12]" [ngValue]="m">{{ m }} 月</option>
              </select>
            </div>

            <!-- Pin retention checkbox -->
            <div class="control-checkbox" *ngIf="hasCells()">
              <label>
                <input type="checkbox" [(ngModel)]="keepPinned" />
                <span>排班時保留釘選格</span>
              </label>
            </div>
          </div>

          <!-- Schedule Actions -->
          <div class="action-buttons" *ngIf="hasCells()">
            <!-- Start / Re-schedule button -->
            <button
              class="btn btn-primary"
              (click)="onAutoSchedule()"
              [disabled]="isLocked() || isSolving"
              [title]="isLocked() ? '已公布或結案的班表不能重新排班；已公布的請先退回草稿' : ''"
            >
              <app-icon name="start" size="16" />
              <span>{{ hasCells() ? '重新自動排班' : '開始自動排班' }}</span>
            </button>

            <!-- Re-check rules only -->
            <button
              class="btn btn-secondary"
              (click)="onRecheck()"
              [disabled]="!hasCells()"
              title="不改班，以現行規則重新檢核"
            >
              <app-icon name="check" size="16" />
              <span>重新檢核</span>
            </button>

            <!-- Publish Schedule -->
            <button
              *ngIf="currentSchedule()?.status === 'D'"
              class="btn btn-success"
              (click)="onPublish()"
              [disabled]="!canPublish()"
              [title]="canPublish() ? '公布班表供人員查看' : '必須修正違規數需為 0 才可公布'"
            >
              <app-icon name="publish" size="16" />
              <span>公布班表</span>
            </button>

            <!-- Rollback to Draft -->
            <button
              *ngIf="currentSchedule()?.status === 'P'"
              class="btn btn-warning"
              (click)="onRollbackDraft()"
            >
              退回草稿
            </button>

            <!-- Close Schedule -->
            <button
              *ngIf="currentSchedule()?.status === 'P'"
              class="btn btn-secondary"
              (click)="onCloseSchedule()"
            >
              月底結案
            </button>

            <!-- Export CSV -->
            <button
              class="btn btn-outline-primary"
              (click)="onExportCsv()"
              [disabled]="!hasCells()"
              title="匯出符合 Excel 中文編碼之 CSV 報表"
            >
              <app-icon name="download" size="16" />
              <span>匯出 CSV</span>
            </button>
          </div>
        </div>
      </div>

      <!-- 4 Core Indicators & Status Banner -->
      @if (currentSchedule() && !lastResult()) {
        <div class="card pending-check" role="status"><app-icon name="clock" size="20" /> 待檢核 · 尚未取得有效檢核結果</div>
      }
      @if (hasCells() && lastResult(); as result) {
      <div class="metrics-grid">
        <!-- Must Fix (Hard count) -->
        <div class="metric-card" [class.danger-border]="result.hardCount > 0">
          <div class="metric-icon" [ngClass]="result.hardCount > 0 ? 'red' : 'green'">
            <app-icon [name]="result.hardCount ? 'alert' : 'check'" size="24" />
          </div>
          <div class="metric-info">
            <div class="metric-value" [style.color]="result.hardCount > 0 ? 'var(--danger-text)' : 'var(--success-text)'">
              {{ result.hardCount }} 件
            </div>
            <div class="metric-label">必須修正 (硬性規則/法規)</div>
          </div>
        </div>

        <!-- Suggestions (Soft count) -->
        <div class="metric-card">
          <div class="metric-icon" [ngClass]="result.softCount ? 'amber' : 'neutral'">
            <app-icon [name]="result.softCount ? 'warning' : 'check'" size="24" />
          </div>
          <div class="metric-info">
            <div class="metric-value">{{ result.softCount }} 件</div>
            <div class="metric-label">建議調整 (軟性規則/公平度)</div>
          </div>
        </div>

        <!-- Quality Score -->
        <div class="metric-card">
          <div class="metric-icon purple">
            <app-icon name="star" size="24" />
          </div>
          <div class="metric-info">
            <div class="metric-value">{{ result.qualityScore }} 分</div>
            <div class="metric-label">班表品質指數</div>
          </div>
        </div>

        <!-- Nurses count & Status -->
        <div class="metric-card">
          <div class="metric-icon blue">
            <app-icon name="staff" size="24" />
          </div>
          <div class="metric-info">
            <div class="metric-value">{{ unitNurses().length }} 人</div>
            <div class="metric-label">
              狀態：
              <span class="badge" [ngClass]="scheduleStatusBadge()">{{ scheduleStatusText() }}</span>
            </div>
          </div>
        </div>
      </div>

      }
      <!-- Main Schedule Grid Table -->
      <div class="card month-grid-card" style="padding: 12px; margin-bottom: 20px;">
        <div class="grid-legend" *ngIf="hasCells()">
          <div class="legend-items">
            <span class="legend-title">班別圖例：</span>
            <span *ngFor="let s of unitShifts()" class="legend-badge" [style.background]="s.color" [style.color]="s.color | textOn">
              {{ s.code }} ({{ s.name }} {{ s.start_time }}-{{ s.end_time }})
            </span>
            <span *ngFor="let off of offLegend" class="legend-desc">
              <span class="off-badge">{{ off.code }}</span>{{ off.name }}
            </span>
            <span class="legend-desc"><i class="day-swatch" style="background: var(--weekend)"></i>週末</span>
            <span class="legend-desc"><i class="day-swatch" style="background: var(--holiday)"></i>國定假日與補假日</span>
            <span class="legend-desc">
              <app-icon name="pin" style="color:#6d28d9" /> 已釘選
            </span>
            <span class="legend-desc" style="color: var(--danger-text); font-weight: 600;">
              <app-icon name="alert" /> 必須修正
            </span>
          </div>
          <div class="grid-tip"><app-icon name="info" /> 點擊任何格子可手動調整班別或釘選</div>
        </div>

        <!-- Matrix Container -->
        <div class="matrix-container month-grid-container" *ngIf="hasCells(); else emptyGrid">
          <table class="schedule-matrix month-grid">
            <thead>
              <tr>
                <th class="sticky-col">護理人員 ({{ unitNurses().length }})</th>
                <th
                  *ngFor="let day of daysArray()"
                  [class.col-weekend]="isWeekend(day)"
                  [class.col-holiday]="isHoliday(day)"
                >
                  <div class="day-num">{{ day }}</div>
                  <div class="day-name">{{ getWeekdayName(day) }}</div>
                </th>
                <th class="sum-col">上班</th>
                <th class="sum-col">休假</th>
                <th class="sum-col">夜班</th>
                <th class="sum-col">總<br />工時</th>
                <th class="sum-col">最長<br />連上</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let nurse of unitNurses()">
                <!-- Sticky Nurse Column -->
                <td
                  class="sticky-col"
                  [attr.data-spot]="'n' + nurse.nurse_id"
                  [class.located]="locatedSpot() === 'n' + nurse.nurse_id"
                >
                  <div class="nurse-row-header">
                    <div class="nurse-line">
                      <span class="nurse-name">{{ nurse.name }}</span>
                      <span class="nurse-level-tag">{{ nurse.level }}</span>
                    </div>
                    <div class="nurse-line">
                      <span class="nurse-emp">#{{ nurse.emp_no }}</span>
                      <span *ngIf="nurse.can_lead" class="lead-tag" title="可帶班資深人員">資深</span>
                      <span *ngIf="!nurse.can_night" class="no-night-tag" title="不可排夜班">無夜</span>
                    </div>
                  </div>
                </td>

                <!-- Day Cells -->
                <td
                  *ngFor="let day of daysArray()"
                  class="grid-cell"
                  [attr.data-spot]="'n' + nurse.nurse_id + '/' + day"
                  [class.located]="locatedSpot() === 'n' + nurse.nurse_id + '/' + day"
                  [class.col-weekend]="isWeekend(day)"
                  [class.col-holiday]="isHoliday(day)"
                  [class.has-violation]="violationReason(nurse.nurse_id, day)"
                  [attr.title]="cellTitle(nurse.nurse_id, day)"
                  tabindex="0" (keydown.enter)="openCellModal(nurse, day)"
                  (click)="openCellModal(nurse, day)"
                >
                  <span *ngIf="isCellPinned(nurse.nurse_id, day)" class="cell-marker pinned" title="已釘選">
                    <app-icon name="pin" size="12" /><span class="sr-only">已釘選</span>
                  </span>
                  <span *ngIf="violationReason(nurse.nurse_id, day) as reason" class="cell-marker conflict">
                    <app-icon name="alert" size="12" /><span class="sr-only">{{ reason }}</span>
                  </span>

                  <!-- Shift / Off Display -->
                  <ng-container *ngIf="getCellShift(nurse.nurse_id, day) as shift; else offBlock">
                    <span class="shift-badge" [style.background]="shift.color" [style.color]="shift.color | textOn">
                      {{ shift.code }}
                    </span>
                  </ng-container>
                  <ng-template #offBlock>
                    <span class="off-badge">{{ getCellOff(nurse.nurse_id, day).code }}</span>
                  </ng-template>
                </td>

                <!-- Nurse Stats Columns -->
                <td class="sum-col"><strong>{{ getNurseStat(nurse.nurse_id, 'workDays') }}</strong></td>
                <td class="sum-col">{{ getNurseStat(nurse.nurse_id, 'offDays') }}</td>
                <td class="sum-col">
                  <span [style.color]="getNurseStat(nurse.nurse_id, 'nightShifts') > 10 ? 'var(--danger-text)' : 'inherit'">
                    {{ getNurseStat(nurse.nurse_id, 'nightShifts') }}
                  </span>
                </td>
                <td class="sum-col">{{ getNurseStat(nurse.nurse_id, 'totalHours') }}h</td>
                <td class="sum-col">
                  <span [style.color]="getNurseStat(nurse.nurse_id, 'maxConsecutive') > 6 ? 'var(--danger-text)' : 'inherit'">
                    {{ getNurseStat(nurse.nurse_id, 'maxConsecutive') }}天
                  </span>
                </td>
              </tr>

              <!-- Daily Staffing Demand vs Actual Footer Rows -->
              <tr *ngFor="let shift of unitShifts()" class="staffing-stat-row">
                <td class="sticky-col stat-header">
                  <span class="shift-mini-dot" [style.background]="shift.color"></span>
                  {{ shift.name }} 實到/需求
                </td>
                <td
                  *ngFor="let day of daysArray()"
                  [attr.data-spot]="'s' + shift.shift_id + '/' + day"
                  [class.located]="locatedSpot() === 's' + shift.shift_id + '/' + day"
                  [class.col-weekend]="isWeekend(day)"
                  [class.col-holiday]="isHoliday(day)"
                  [class.shortage-cell]="isDailyShiftShortage(shift.shift_id, day)"
                >
                  <span class="stat-actual">{{ getDailyShiftActual(shift.shift_id, day) }}</span>
                  <span class="stat-sep">/</span>
                  <span class="stat-req">{{ getDailyShiftRequired(shift.shift_id, day) }}</span>
                </td>
                <td colspan="5" style="background: #f8fafc;"></td>
              </tr>
            </tbody>
          </table>
        </div>

        <ng-template #emptyGrid>
          <div class="empty-state">
            <app-icon name="calendar" size="48" style="color:#94a3b8" />
            <h3>{{ currentSchedule() ? '尚無班格資料' : '尚未建立班表' }}</h3>
            <p>{{ selectedYear() }} 年 {{ selectedMonth() }} 月 · {{ isLocked() ? '請聯絡管理員確認班表資料。' : '建立草稿後，系統會檢核並顯示班表品質。' }}</p>
            <button *ngIf="!isLocked()" class="btn btn-primary" [disabled]="isSolving" (click)="onAutoSchedule()">
              <app-icon name="start" /> {{ isSolving ? '正在排班…' : '開始自動排班' }}
            </button>
          </div>
        </ng-template>
      </div>

      <!-- Violations & Suggestions Panel -->
      <div class="card" *ngIf="sortedViolations().length > 0">
        <div class="card-header">
          <h3>
            <app-icon name="alert" size="20" />
            排班檢核結果清單 (共 {{ sortedViolations().length }} 項)
          </h3>
          <span class="list-hint">「必須修正」在前，再依扣分由高到低。點選項目可跳到班表上的位置。</span>
        </div>

        <div class="violations-list">
          <button
            type="button"
            *ngFor="let item of sortedViolations()"
            class="violation-row"
            [ngClass]="item.v.severity === 'H' ? 'viol-hard' : 'viol-soft'"
            [disabled]="!item.spot"
            (click)="locate(item.spot)"
          >
            <span class="badge" [ngClass]="item.v.severity === 'H' ? 'badge-danger' : 'badge-warning'">
              {{ item.v.severity === 'H' ? '必須修正' : '建議調整' }}
            </span>
            <span class="viol-content">
              {{ item.v.message }}
              <span class="law-tag" *ngIf="item.v.law_ref">法條依據：{{ item.v.law_ref }}</span>
            </span>
            <span class="penalty-tag">扣 {{ item.v.penalty }} 分</span>
            <span class="viol-go"><ng-container *ngIf="item.spot">查看位置 <app-icon name="next" size="14" /></ng-container></span>
          </button>
        </div>
      </div>

      <!-- UI-04a Cell Edit Popover / Modal -->
      <div class="modal-overlay" (document:keydown.escape)="closeCellModal()" *ngIf="editingCell()" (click)="closeCellModal()">
        <div class="modal-content" (click)="$event.stopPropagation()">
          <div class="card-header">
            <h3>
              調整班別格：{{ editingNurse()?.name }} ({{ editingCell()?.work_date }})
            </h3>
            <button class="btn btn-sm" (click)="closeCellModal()" aria-label="關閉視窗"><app-icon name="close" /></button>
          </div>

          <form (ngSubmit)="saveCellModal()">
            <div class="form-group">
              <label>指定班別或休假：</label>
              <div class="shift-options-grid">
                <!-- Option Off -->
                <label class="shift-option" [class.selected]="tempShiftId === null">
                  <input type="radio" [value]="null" [(ngModel)]="tempShiftId" name="shiftOpt" />
                  <span class="opt-label">休假 (OFF)</span>
                </label>

                <!-- Shifts -->
                <label
                  *ngFor="let s of unitShifts()"
                  class="shift-option"
                  [class.selected]="tempShiftId === s.shift_id"
                  [style.border-color]="tempShiftId === s.shift_id ? s.color : '#e2e8f0'"
                >
                  <input type="radio" [value]="s.shift_id" [(ngModel)]="tempShiftId" name="shiftOpt" />
                  <span class="shift-mini-dot" [style.background]="s.color"></span>
                  <span class="opt-label">{{ s.code }} ({{ s.name }})</span>
                </label>
              </div>
            </div>

            <!-- Off Type if off selected -->
            <div class="form-group" *ngIf="tempShiftId === null">
              <label>休假類型 (勞基法標註假別)：</label>
              <select [(ngModel)]="tempOffType" name="offType">
                <option value="R">例假 (法定強制)</option>
                <option value="S">休息日</option>
                <option value="H">國定假日</option>
                <option value="A">特別休假 (特休)</option>
                <option value="O">其他假別 (婚、喪、病、事假等)</option>
              </select>
            </div>

            @if (editingCell(); as cell) {
              @if (violationReason(cell.nurse_id, +cell.work_date.slice(-2)); as reason) {
                <p class="cell-problem"><app-icon name="alert" /> {{ reason }}</p>
              }
            }
            <!-- Pinning Checkbox -->
            <div class="form-group">
              <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                <input type="checkbox" [(ngModel)]="tempIsPinned" name="isPinned" />
                <strong>釘選此格子 (重新排班時保持不動)</strong>
              </label>
            </div>

            <!-- Emergency Reason (FR-35, 勞基法 §40) -->
            <div class="form-group">
              <label>因天災、突發事件出勤理由 (選填，供 §40 報請主管機關核備)：</label>
              <input type="text" [(ngModel)]="tempEmergencyReason" name="emergencyReason" placeholder="例如: 颱風天大量傷患緊急動員" />
            </div>

            <div class="modal-footer">
              <button type="button" class="btn btn-secondary" (click)="closeCellModal()">取消</button>
              <button type="submit" class="btn btn-primary">儲存並即時檢核</button>
            </div>
          </form>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .toolbar-wrapper {
      margin-top: 14px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
    }

    .filter-controls {
      display: flex;
      align-items: center;
      gap: 14px;
      flex-wrap: wrap;

      .control-item {
        display: flex;
        align-items: center;
        gap: 6px;

        label {
          font-size: 0.85rem;
          font-weight: 500;
          color: #475569;
        }
      }

      .control-checkbox {
        display: flex;
        align-items: center;
        font-size: 0.85rem;
        color: #334155;
        cursor: pointer;
        user-select: none;

        label {
          display: flex;
          align-items: center;
          gap: 6px;
          cursor: pointer;
        }
      }
    }

    .action-buttons {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }

    .metrics-grid {
      margin-bottom: 16px;

      .metric-card {
        background: #fff;
        border: 1px solid var(--border-color);
        border-radius: 10px;
        padding: 14px 18px;
        display: flex;
        align-items: center;
        gap: 14px;

        &.danger-border {
          border-color: var(--danger);
          background: #fffbfa;
        }

        .metric-icon {
          width: 44px;
          height: 44px;
          border-radius: 10px;
          display: flex;
          align-items: center;
          justify-content: center;

          &.neutral { background: #f1f5f9; color: #475569; }
          &.red { background: #fee2e2; color: #dc2626; }
          &.green { background: #d1fae5; color: #059669; }
          &.amber { background: #fef3c7; color: #d97706; }
          &.purple { background: #ede9fe; color: #7c3aed; }
          &.blue { background: #e0f2fe; color: #0284c7; }
        }

        .metric-value {
          font-size: 1.25rem;
          font-weight: 700;
          line-height: 1.2;
        }

        .metric-label {
          font-size: 0.78rem;
          color: var(--text-muted);
          margin-top: 2px;
        }
      }
    }

    .grid-legend {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 6px 8px 12px 8px;
      font-size: 0.8rem;
      flex-wrap: wrap;
      gap: 10px;

      .legend-items {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }

      .legend-badge {
        color: #fff;
        padding: 2px 8px;
        border-radius: 4px;
        font-size: 0.75rem;
        font-weight: 600;
      }

      .legend-desc { display: inline-flex; align-items: center; gap: 4px; }
      .day-swatch { width: 18px; height: 18px; border: 1px solid var(--border-hover); border-radius: 4px; }

      .grid-tip {
        color: var(--primary-text);
        font-weight: 500;
      }
    }

    .nurse-row-header {
      font-size: 0.75rem;
      line-height: 1.2;
      white-space: nowrap;

      .nurse-line { display: flex; align-items: center; gap: 3px; }
      .nurse-name { font-weight: 600; font-size: 0.88rem; color: #0f172a; margin-right: 2px; }
      .nurse-emp { color: var(--text-muted); }
      .nurse-level-tag, .lead-tag, .no-night-tag { padding: 0 3px; border-radius: 3px; }
      .nurse-level-tag { background: #f1f5f9; color: #475569; }
      .lead-tag { background: #dbeafe; color: #1d4ed8; }
      .no-night-tag { background: #fce7f3; color: #be185d; }
    }

    .day-num {
      font-size: 0.88rem;
      font-weight: 700;
    }

    .day-name { font-size: 0.75rem; }

    .staffing-stat-row {
      background: #f8fafc;
      font-size: 0.75rem;
      white-space: nowrap;

      .stat-header {
        font-weight: 600;
        color: #475569;
      }

      .shift-mini-dot { margin-right: 2px; }
      .stat-actual { font-weight: 700; color: #0f172a; }
      .stat-sep { color: var(--text-muted); }
      .stat-req { color: var(--text-muted); }

      .shortage-cell {
        background: #fee2e2 !important;
        .stat-actual { color: var(--danger-text); }
      }
    }

    .shift-mini-dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      display: inline-block;
    }

    .empty-state {
      padding: 60px 20px;
      text-align: center;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;

      h3 { font-size: 1.15rem; color: #334155; }
      p { font-size: 0.88rem; color: var(--text-muted); max-width: 460px; margin-bottom: 8px; }
    }

    .violations-list {
      display: flex;
      flex-direction: column;
      gap: 8px;

      .violation-row {
        display: flex;
        align-items: center;
        gap: 14px;
        width: 100%;
        padding: 10px 14px;
        border-radius: 8px;
        text-align: left;
        color: var(--text-main);

        &:disabled { cursor: default; }
        &:hover:not(:disabled) { filter: brightness(0.97); }

        &.viol-hard {
          background: #fef2f2;
          border-left: 4px solid var(--danger);
        }

        &.viol-soft {
          background: #fffbeb;
          border-left: 4px solid var(--warning);
        }

        .viol-content { flex: 1; font-size: 0.875rem; font-weight: 500; }
        .law-tag { display: block; margin-top: 3px; font-size: 0.75rem; font-weight: 400; color: #475569; }
        .penalty-tag { font-size: 0.8125rem; font-weight: 600; color: var(--text-muted); white-space: nowrap; }
        .viol-go { min-width: 84px; font-size: 0.8125rem; color: var(--primary-text); white-space: nowrap; }
      }
    }

    .list-hint { font-size: 0.8125rem; color: var(--text-muted); }

    .shift-options-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 8px;
      margin-top: 6px;

      .shift-option {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 10px;
        border: 1px solid var(--border-color);
        border-radius: 8px;
        cursor: pointer;
        transition: all 0.15s;

        &.selected {
          background: #f0fdf4;
          border-width: 2px;
        }

        .opt-label {
          font-size: 0.85rem;
          font-weight: 500;
        }
      }
    }
    .shift-mini-dot { flex: 0 0 8px; }
    .shift-options-grid .shift-option { margin: 0; min-height: 46px; border-width: 2px; }
    .pending-check { color: #475569; }
    .cell-problem { color: #991b1b; font-size: 14px; margin: 12px 0; }
    @media(max-width: 680px) {
      .empty-state { padding: 30px 4px; }
      .filter-controls { gap: 10px; min-width: 0; }
      .filter-controls .control-item { min-width: 0; max-width: 100%; }
      .filter-controls .control-item label { flex: none; }
      .filter-controls .control-item select { min-width: 0; min-height: 38px; }
      .violations-list .violation-row { flex-wrap: wrap; }
      .violations-list .violation-row .viol-content { flex: 1 0 100%; order: 1; }
      .violations-list .penalty-tag { margin-left: auto; }
    }
    @media(max-width: 390px) { .shift-options-grid { grid-template-columns: 1fr; } }
  `],
})
export class ScheduleViewComponent implements OnInit {
  readonly view = inject(RosterViewService);
  auth = inject(AuthService);
  private dataService = inject(DataService);
  private dialog = inject(DialogService);
  private scheduler = inject(SchedulerService);
  private ruleChecker = inject(RuleCheckerService);
  private exportService = inject(ExportService);
  private route = inject(ActivatedRoute);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly selectedUnitId = this.view.unitId;
  readonly selectedYear = this.view.year;
  readonly selectedMonth = this.view.month;
  readonly offLegend = Object.values(OFF_LABELS);
  keepPinned = true;
  isSolving = false;

  // Active schedule state
  currentSchedule = signal<Schedule | null>(null);
  cells = signal<ScheduleCell[]>([]);
  violations = signal<Violation[]>([]);
  lastResult = signal<CheckResult | null>(null);

  // Cell editing state
  editingCell = signal<ScheduleCell | null>(null);
  editingNurse = signal<Nurse | null>(null);
  tempShiftId: number | null = null;
  tempOffType: OffType = 'R';
  tempIsPinned = false;
  tempEmergencyReason = '';

  units = computed(() => this.dataService.units());

  unitNurses = computed(() =>
    this.dataService.nurses().filter((n) => n.unit_id === this.selectedUnitId() && n.is_active)
  );

  unitShifts = computed(() =>
    this.dataService.shifts().filter((s) => s.unit_id === this.selectedUnitId() && s.is_active)
  );

  hasCells = computed(() => this.cells().length > 0);
  /** 已公布或結案的班表不能重新自動排班 */
  isLocked = computed(() => ['P', 'C'].includes(this.currentSchedule()?.status ?? 'D'));
  /** 「必須修正」在前，再依扣分由高到低；spot 是該項目在班表上的位置，全月性的項目沒有 */
  sortedViolations = computed(() =>
    [...this.violations()]
      .sort((a, b) =>
        a.severity === b.severity ? b.penalty - a.penalty : a.severity === 'H' ? -1 : 1
      )
      .map((v) => ({ v, spot: this.findSpot(v) }))
  );
  /** 從檢核清單點過來的位置，在班表上以藍框標示 */
  locatedSpot = signal<string | null>(null);

  private readonly cellProblems = computed(() => {
    const reasons = new Map<string, string>();
    for (const v of this.violations()) {
      if (v.severity !== 'H' || !v.nurse_id || !v.work_date) continue;
      const key = v.nurse_id + '/' + v.work_date;
      reasons.set(key, [reasons.get(key), v.message].filter(Boolean).join('；'));
    }
    return reasons;
  });

  daysInMonth = computed(() => new Date(this.selectedYear(), this.selectedMonth(), 0).getDate());
  daysArray = computed(() => Array.from({ length: this.daysInMonth() }, (_, i) => i + 1));

  ngOnInit(): void {
    this.route.queryParams.subscribe(p => {
      if (p['unitId']) this.view.selectUnit(Number(p['unitId']));
      const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(p['period'] ?? '');
      if (match && this.view.years().includes(+match[1])) {
        this.selectedYear.set(+match[1]);
        this.selectedMonth.set(+match[2]);
      }
    });
  }

  constructor() {
    effect(() => {
      this.selectedUnitId();
      this.view.period();
      untracked(() => this.loadScheduleData());
    });
  }

  loadScheduleData(): void {
    this.locatedSpot.set(null);
    const sched = this.dataService
      .schedules()
      .find((s) => s.unit_id === this.selectedUnitId() && s.year === this.selectedYear() && s.month === this.selectedMonth());

    if (sched) {
      this.currentSchedule.set(sched);
      const schedCells = this.dataService
        .scheduleCells()
        .filter((c) => c.schedule_id === sched.schedule_id);
      this.cells.set(schedCells);

      if (!schedCells.length) {
        this.lastResult.set(null);
        this.violations.set([]);
        return;
      }
      // Re-evaluate to get person stats & violations
      const res = this.ruleChecker.evaluate(sched, schedCells);
      this.lastResult.set(res);
      this.violations.set(res.violations);
    } else {
      this.currentSchedule.set(null);
      this.cells.set([]);
      this.violations.set([]);
      this.lastResult.set(null);
    }
  }



  onAutoSchedule(): void {
    const unit = this.dataService.units().find((u) => u.unit_id === this.selectedUnitId());
    if (!unit || this.isLocked() || this.isSolving) return;
    const period = this.view.period();

    this.isSolving = true;
    setTimeout(() => {
      if (period !== this.view.period() || unit.unit_id !== this.selectedUnitId() || this.isLocked()) {
        this.isSolving = false;
        return;
      }
      const { schedule, cells, result } = this.scheduler.generateSchedule(
        unit,
        this.selectedYear(),
        this.selectedMonth(),
        this.keepPinned
      );

      this.currentSchedule.set(schedule);
      this.cells.set(cells);
      this.violations.set(result.violations);
      this.lastResult.set(result);

      // Save to DataService
      this.dataService.saveSchedule(schedule, cells, result.violations);
      this.isSolving = false;
    }, 150);
  }

  onRecheck(): void {
    const schedule = this.currentSchedule();
    if (!schedule || !this.hasCells()) return;
    this.applyResult(schedule, this.cells(), this.ruleChecker.evaluate(schedule, this.cells()));
  }

  /** 更新畫面並儲存；已結案的班表只更新畫面，不改動封存的資料 */
  private applyResult(schedule: Schedule, cells: ScheduleCell[], result: CheckResult): void {
    this.cells.set(cells);
    this.lastResult.set(result);
    this.violations.set(result.violations);
    if (schedule.status === 'C') return;

    const updated: Schedule = { ...schedule, ...toScheduleScores(result) };
    this.currentSchedule.set(updated);
    this.dataService.saveSchedule(updated, cells, result.violations);
  }

  canPublish(): boolean {
    return this.currentSchedule()?.status === 'D' && this.hasCells() && this.lastResult()?.hardCount === 0 && !this.isSolving;
  }

  async onPublish(): Promise<void> {
    if (!this.canPublish()) {
      this.dialog.alert('請先完成草稿檢核並清除所有必須修正的項目。');
      return;
    }
    const unit = this.units().find(u => u.unit_id === this.selectedUnitId());
    const confirmed = await this.dialog.confirm(
      `確定公布「${unit?.name}」${this.selectedYear()} 年 ${this.selectedMonth()} 月班表？\n\n該單位同仁可查看個人班表並申請換班。公布後仍可手動調整，重新自動排班前需先退回草稿。`,
      { title: '公布班表', confirmText: '公布' }
    );
    if (confirmed) {
      this.dataService.updateScheduleStatus(this.currentSchedule()!.schedule_id, 'P');
      this.loadScheduleData();
    }
  }

  async onRollbackDraft(): Promise<void> {
    const confirmed = await this.dialog.confirm(
      '確定要退回為草稿狀態嗎？退回後護理同仁將暫時無法查看。',
      { title: '退回草稿', confirmText: '退回草稿' }
    );
    if (confirmed) {
      this.dataService.updateScheduleStatus(this.currentSchedule()!.schedule_id, 'D');
      this.loadScheduleData();
    }
  }

  async onCloseSchedule(): Promise<void> {
    const confirmed = await this.dialog.confirm(
      '結案後班表將轉為唯讀封存，不可再修改格子或受理換班。確定要結案嗎？',
      { title: '月底結案', confirmText: '結案', danger: true }
    );
    if (confirmed) {
      this.dataService.updateScheduleStatus(this.currentSchedule()!.schedule_id, 'C');
      this.loadScheduleData();
    }
  }

  onExportCsv(): void {
    const unit = this.dataService.units().find((u) => u.unit_id === this.selectedUnitId());
    if (!unit || !this.currentSchedule()) return;

    this.exportService.exportScheduleToCsv(
      unit,
      this.currentSchedule()!,
      this.cells(),
      this.unitNurses(),
      this.unitShifts(),
      this.daysInMonth()
    );
  }

  // --- Grid Cell Display Helpers ---

  formatDate(day: number): string {
    const m = String(this.selectedMonth()).padStart(2, '0');
    const d = String(day).padStart(2, '0');
    return `${this.selectedYear()}-${m}-${d}`;
  }

  isWeekend(day: number): boolean {
    const d = new Date(this.selectedYear(), this.selectedMonth() - 1, day);
    const w = d.getDay();
    return w === 0 || w === 6;
  }

  isHoliday(day: number): boolean {
    const dateStr = this.formatDate(day);
    return this.dataService.holidays().some((h) => h.holiday_date === dateStr && !h.is_makeup_workday);
  }

  getWeekdayName(day: number): string {
    const d = new Date(this.selectedYear(), this.selectedMonth() - 1, day);
    const names = ['日', '一', '二', '三', '四', '五', '六'];
    return names[d.getDay()];
  }

  getCell(nurseId: number, day: number): ScheduleCell | undefined {
    const dateStr = this.formatDate(day);
    return this.cells().find((c) => c.nurse_id === nurseId && c.work_date === dateStr);
  }

  getCellShift(nurseId: number, day: number): Shift | null {
    const cell = this.getCell(nurseId, day);
    if (!cell || cell.shift_id === null) return null;
    return this.unitShifts().find((s) => s.shift_id === cell.shift_id) || null;
  }

  getCellOff(nurseId: number, day: number): { code: string; name: string } {
    const cell = this.getCell(nurseId, day);
    if (!cell || cell.shift_id !== null || !cell.off_type) return { code: '?', name: '班別待確認' };
    return OFF_LABELS[cell.off_type];
  }

  /** 滑鼠停留時的說明：格子內只有簡稱，這裡補上全名、釘選與違規原因 */
  cellTitle(nurseId: number, day: number): string {
    const name = this.getCellShift(nurseId, day)?.name ?? this.getCellOff(nurseId, day).name;
    const pinned = this.isCellPinned(nurseId, day) ? '已釘選' : null;
    return [name, pinned, this.violationReason(nurseId, day)].filter(Boolean).join('；');
  }

  /** 有同仁與日期時指向那一格，只有同仁時指向姓名，人力問題指向下方的實到/需求 */
  private findSpot(v: Violation): string | null {
    const day = v.work_date?.startsWith(this.view.period()) ? '/' + Number(v.work_date.slice(-2)) : '';
    if (v.nurse_id) return 'n' + v.nurse_id + day;
    return v.shift_id && day ? 's' + v.shift_id + day : null;
  }

  locate(spot: string | null): void {
    const target = this.host.nativeElement.querySelector<HTMLElement>(`[data-spot="${spot}"]`);
    if (!target) return;
    this.locatedSpot.set(spot);
    target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    target.focus({ preventScroll: true });
  }

  isCellPinned(nurseId: number, day: number): boolean {
    const cell = this.getCell(nurseId, day);
    return cell?.is_pinned ?? false;
  }

  violationReason(nurseId: number, day: number): string | undefined {
    return this.cellProblems().get(nurseId + '/' + this.formatDate(day));
  }

  getNurseStat(nurseId: number, field: string): number {
    const stat = this.lastResult()?.personStats.get(nurseId);
    if (!stat) return 0;
    return (stat as any)[field] || 0;
  }

  // --- Daily Staffing stats ---
  getDailyShiftActual(shiftId: number, day: number): number {
    const dateStr = this.formatDate(day);
    const stat = this.lastResult()?.dailyStaffing.get(dateStr)?.get(shiftId);
    return stat?.actual || 0;
  }

  getDailyShiftRequired(shiftId: number, day: number): number {
    const dateStr = this.formatDate(day);
    const stat = this.lastResult()?.dailyStaffing.get(dateStr)?.get(shiftId);
    return stat?.required || 0;
  }

  isDailyShiftShortage(shiftId: number, day: number): boolean {
    const act = this.getDailyShiftActual(shiftId, day);
    const req = this.getDailyShiftRequired(shiftId, day);
    return act < req;
  }

  scheduleStatusBadge(): string {
    const st = this.currentSchedule()?.status;
    if (!st) return 'badge-neutral';
    if (st === 'P') return 'badge-success';
    if (st === 'C') return 'badge-purple';
    return 'badge-warning';
  }

  scheduleStatusText(): string {
    const st = this.currentSchedule()?.status;
    if (!st) return '尚未排班';
    if (st === 'P') return '已公布';
    if (st === 'C') return '已結案';
    return '草稿';
  }

  // --- UI-04a Cell Modal Actions ---

  openCellModal(nurse: Nurse, day: number): void {
    if (this.currentSchedule()?.status === 'C') {
      this.dialog.alert('班表已結案，無法手動調整！');
      return;
    }

    const cell = this.getCell(nurse.nurse_id, day);
    if (!cell) return;

    this.locatedSpot.set(null);
    this.editingNurse.set(nurse);
    this.editingCell.set(cell);
    this.tempShiftId = cell.shift_id;
    this.tempOffType = cell.off_type || 'R';
    this.tempIsPinned = cell.is_pinned;
    this.tempEmergencyReason = cell.emergency_reason || '';
  }

  closeCellModal(): void {
    this.editingCell.set(null);
    this.editingNurse.set(null);
  }

  async saveCellModal(): Promise<void> {
    const cell = this.editingCell();
    const schedule = this.currentSchedule();
    if (!cell || !schedule) return;

    const edited: ScheduleCell = {
      ...cell,
      shift_id: this.tempShiftId,
      off_type: this.tempShiftId === null ? this.tempOffType : null,
      is_pinned: this.tempIsPinned,
      emergency_reason: this.tempEmergencyReason.trim(),
    };
    const cells = this.cells().map((c) => (c === cell ? edited : c));
    const result = this.ruleChecker.evaluate(schedule, cells);
    if (schedule.status === 'P' && !(await this.canEditPublished(schedule, edited, result))) return;

    this.applyResult(schedule, cells, result);
    this.closeCellModal();
  }

  /** 已公布的班表不可改成違規；填寫天災、突發事件理由的出勤 (勞基法 §40) 經確認後例外 */
  private async canEditPublished(
    schedule: Schedule,
    edited: ScheduleCell,
    result: CheckResult
  ): Promise<boolean> {
    const before = this.ruleChecker.evaluate(schedule, this.cells());
    const added = findNewHardViolations(before.violations, result.violations);
    if (added.length === 0) return true;

    const list = added.map((v) => `・${v.message}`).join('\n');
    if (edited.shift_id !== null && edited.emergency_reason) {
      return this.dialog.confirm(`這項緊急出勤會產生以下違規，確定要記錄嗎？\n${list}`, {
        title: '記錄緊急出勤',
        confirmText: '仍要記錄',
        danger: true,
      });
    }
    await this.dialog.alert(
      `班表已公布，這項調整會產生違規：\n${list}\n\n如需大幅調整，請先退回草稿。`,
      '尚未儲存'
    );
    return false;
  }
}
