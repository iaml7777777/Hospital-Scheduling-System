import { RosterViewService } from '../../services/roster-view.service';
import { IconComponent } from '../icon/icon.component';
import { Component, inject, computed, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DataService } from '../../services/data.service';
import { DialogService } from '../../services/dialog.service';
import { AuthService } from '../../services/auth.service';
import { getRestPeriods } from '../../services/rest-cycle';
import { RuleCheckerService } from '../../services/rule-checker.service';
import {
  Unit,
  Nurse,
  Shift,
  StaffingDemand,
  DailyDemand,
  DayType,
  WorkTimeSystem,
} from '../../models/schedule.models';

/** 不足 = 一定排不出來；偏緊 = 理論上夠，但沒有餘裕 */
type StaffingStatus = 'short' | 'tight' | 'ok';

interface StaffingLine {
  label: string;
  demand: number;
  supply: number;
  ratio: number;
  status: StaffingStatus;
}

@Component({
  selector: 'app-unit-settings',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="card" style="margin-bottom: 20px;">
        <div class="unit-nav-header">
          <div>
            <h2 class="page-heading">
              <app-icon name="unit" size="22" />
              單位與班別排班設定
            </h2>
            <p class="page-desc">
              維護護理單位工時制度、班別工時、日型態與逐日人力需求、固定週表及排班充足率驗算。
            </p>
          </div>

          <div class="unit-select-wrap">
            <label>當前單位：</label>
            <select [(ngModel)]="selectedUnitId" (change)="onUnitChange()" [disabled]="!auth.isAdmin()">
              <option *ngFor="let u of units()" [ngValue]="u.unit_id">{{ u.code }} - {{ u.name }}</option>
            </select>
          </div>
        </div>

        <!-- Subtabs -->
        <div class="subtabs-bar">
          <button class="subtab-btn" [class.active]="activeTab === 'basic'" (click)="activeTab = 'basic'">
            1. 單位基本與工時制
          </button>
          <button class="subtab-btn" [class.active]="activeTab === 'shifts'" (click)="activeTab = 'shifts'">
            2. 班別與工時推算
          </button>
          <button class="subtab-btn" [class.active]="activeTab === 'demands'" (click)="activeTab = 'demands'">
            3. 日型態需求與人力驗算
          </button>
          <button class="subtab-btn" [class.active]="activeTab === 'daily'" (click)="activeTab = 'daily'">
            4. 逐日人力需求
          </button>
          <button class="subtab-btn" [class.active]="activeTab === 'rules'" (click)="activeTab = 'rules'">
            5. 單位專屬排班規則
          </button>
        </div>
      </div>

      <!-- Tab 1: Unit Basic & Labor Law System -->
      <div class="card" *ngIf="activeTab === 'basic' && currentUnit()">
        <div class="card-header">
          <h3>單位基本資訊與勞基法工時制度設定</h3>
          <button class="btn btn-primary btn-sm" (click)="saveUnitInfo()">儲存單位設定</button>
        </div>

        <div class="settings-form-grid">
          <div class="form-group">
            <label>單位代碼 * (如 T1, ICU)</label>
            <input type="text" [(ngModel)]="unitForm.code" [disabled]="!auth.isAdmin()" />
          </div>
          <div class="form-group">
            <label>單位名稱 *</label>
            <input type="text" [(ngModel)]="unitForm.name" />
          </div>
          <div class="form-group">
            <label>病床登記數 (床)</label>
            <input type="number" [(ngModel)]="unitForm.beds" />
          </div>
          <div class="form-group">
            <label>單位備註說明</label>
            <input type="text" [(ngModel)]="unitForm.note" />
          </div>
        </div>

        <h4 class="sub-section-title" style="margin-top: 20px;">勞動基準法工時制度與勞資會議核備</h4>
        <div class="settings-form-grid">
          <div class="form-group">
            <label>單位工時制度 * (勞基法 §30、§30-1)</label>
            <select [(ngModel)]="unitForm.work_time_system">
              <option value="G">一般工時制度 (每週 40 小時, 每日正常 8 小時)</option>
              <option value="2">二週彈性工時 (§30 第2項)</option>
              <option value="4">四週彈性工時 (§30-1，多數護理病房適用)</option>
              <option value="8">八週彈性工時 (§30 第3項)</option>
            </select>
          </div>

          <div class="form-group">
            <label>工時週期起始日 * (依此切分 7/14/28/56 天週期)</label>
            <input type="date" [(ngModel)]="unitForm.cycle_start_date" />
          </div>

          <div class="form-group">
            <label>工會或勞資會議同意日期 (彈性工時必備核備日)</label>
            <input type="date" [(ngModel)]="unitForm.lm_approval_date" aria-label="同意日期" />
          </div>
        </div>

        <div class="checkbox-box" style="margin-top: 14px;">
          <label class="check-item">
            <input type="checkbox" [(ngModel)]="unitForm.overtime_54_approved" />
            <span><strong>已經工會或勞資會議同意延長工時月上限由 46 小時調整為 54 小時 (勞基法 §32)</strong></span>
          </label>
        </div>
        <p class="section-desc" style="margin: 10px 0 0;">
          女性夜間工作不需另經工會或勞資會議同意 (勞基法 §49 第1項經釋字第 807 號解釋失效)；
          妊娠、哺乳期間仍不得夜間工作，因健康或正當理由不宜夜間者不得強制，請在「護理人員」登錄保護期間。
        </p>
      </div>

      <!-- Tab 2: Shifts & Hours Auto-Calculation -->
      <div class="card" *ngIf="activeTab === 'shifts'">
        <div class="card-header">
          <h3>班別維護與工時自動推算</h3>
          <button class="btn btn-primary btn-sm" (click)="addShift()"><app-icon name="plus" /> 新增班別</button>
        </div>

        <p class="section-desc">
          實際工時留空時自動以上下班時間推算（跨日自動 +24 小時）；若為手動自訂工時將標示 <app-icon name="manual" />。
        </p>

        <table class="data-table">
          <thead>
            <tr>
              <th>代碼</th>
              <th>名稱</th>
              <th>上班時間</th>
              <th>下班時間</th>
              <th>工時 (小時)</th>
              <th>標籤顏色</th>
              <th>屬於夜班</th>
              <th>排序</th>
              <th>啟用</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let s of shifts(); let idx = index">
              <td>
                <input type="text" [(ngModel)]="s.code" style="width: 50px; font-weight: bold;" />
              </td>
              <td>
                <input type="text" [(ngModel)]="s.name" style="width: 100px;" />
              </td>
              <td>
                <input type="time" [(ngModel)]="s.start_time" (change)="calcShiftHours(s)" />
              </td>
              <td>
                <input type="time" [(ngModel)]="s.end_time" (change)="calcShiftHours(s)" />
              </td>
              <td>
                <div style="display: flex; align-items: center; gap: 4px;">
                  <input
                    type="number"
                    step="0.5"
                    [(ngModel)]="s.work_hours"
                    (input)="s.is_manual_hours = true"
                    style="width: 70px;"
                  />
                  <span *ngIf="s.is_manual_hours" style="color: #d97706; font-weight: bold;" title="手動自訂工時"><app-icon name="manual" /></span>
                </div>
              </td>
              <td>
                <input type="color" [(ngModel)]="s.color" style="width: 38px; height: 32px; border: none; cursor: pointer;" />
              </td>
              <td style="text-align: center;">
                <input type="checkbox" [(ngModel)]="s.is_night" />
              </td>
              <td>
                <input type="number" [(ngModel)]="s.sort_order" style="width: 50px;" />
              </td>
              <td style="text-align: center;">
                <input type="checkbox" [(ngModel)]="s.is_active" />
              </td>
              <td>
                <button class="btn btn-outline-primary btn-sm" (click)="saveSingleShift(s)">儲存</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 3: Staffing Demands & Sufficiency Check (FR-09, FR-13) -->
      <div class="card" *ngIf="activeTab === 'demands'">
        <div class="card-header">
          <h3>日型態人力需求設定 (平日 / 例假日 / 國定假日)</h3>
          <button class="btn btn-primary btn-sm" (click)="saveDemands()">儲存需求設定</button>
        </div>

        <table class="data-table" style="margin-bottom: 24px;">
          <thead>
            <tr>
              <th>班別</th>
              <th>平日需求人數</th>
              <th>平日其中資深</th>
              <th>例假日需求人數</th>
              <th>例假日其中資深</th>
              <th>國定假日與補假日需求人數</th>
              <th>國定假日與補假日其中資深</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let s of shifts()">
              <td>
                <span class="shift-mini-dot" [style.background]="s.color"></span>
                <strong>{{ s.name }} ({{ s.code }})</strong>
              </td>
              <td>
                <input type="number" min="0" [(ngModel)]="getDemandModel(s.shift_id, 'W').required" style="width: 70px;" />
              </td>
              <td>
                <input type="number" min="0" [(ngModel)]="getDemandModel(s.shift_id, 'W').senior_required" style="width: 70px;" />
              </td>
              <td>
                <input type="number" min="0" [(ngModel)]="getDemandModel(s.shift_id, 'R').required" style="width: 70px;" />
              </td>
              <td>
                <input type="number" min="0" [(ngModel)]="getDemandModel(s.shift_id, 'R').senior_required" style="width: 70px;" />
              </td>
              <td>
                <input type="number" min="0" [(ngModel)]="getDemandModel(s.shift_id, 'H').required" style="width: 70px;" />
              </td>
              <td>
                <input type="number" min="0" [(ngModel)]="getDemandModel(s.shift_id, 'H').senior_required" style="width: 70px;" />
              </td>
            </tr>
          </tbody>
        </table>

        <!-- FR-13: 檢查人力夠不夠 (Staffing Sufficiency Calculator) -->
        <div class="card" style="background: #f8fafc; border: 1px solid #cbd5e1;">
          <div class="card-header">
            <h3>
              <app-icon name="info" size="20" />
              排班前人力供需驗算：檢查人力夠不夠
            </h3>
            <div class="daily-toolbar">
              <select [(ngModel)]="demandYear" (change)="loadDailyDemandGrid()" aria-label="驗算年份">
                <option *ngFor="let y of view.years()" [ngValue]="y">{{ y }} 年</option>
              </select>
              <select [(ngModel)]="demandMonth" (change)="loadDailyDemandGrid()" aria-label="驗算月份">
                <option *ngFor="let m of [1,2,3,4,5,6,7,8,9,10,11,12]" [ngValue]="m">{{ m }} 月</option>
              </select>
              <span class="badge" [ngClass]="staffingBadges[sufficiency().status].css">
                <app-icon [name]="sufficiency().status === 'ok' ? 'check' : 'warning'" /> {{ staffingBadges[sufficiency().status].text }}
              </span>
            </div>
          </div>

          <div class="calc-results-grid">
            <ng-container *ngFor="let line of sufficiency().lines">
              <div class="calc-item">
                <span class="calc-label">{{ line.label }}需求：</span>
                <span class="calc-val">{{ line.demand }} 人日</span>
              </div>
              <div class="calc-item">
                <span class="calc-label">{{ line.label }}最多可供給：</span>
                <span class="calc-val">{{ line.supply }} 人日</span>
              </div>
              <div class="calc-item">
                <span class="calc-label">{{ line.label }}供需比率：</span>
                <span class="calc-val" [ngClass]="'ratio-' + line.status">
                  {{ line.demand > 0 ? line.ratio.toFixed(1) + '%' : '無需求' }}
                </span>
              </div>
            </ng-container>
          </div>

          <div class="calc-hint" [ngClass]="'hint-' + sufficiency().status">
            <strong>判定結果：</strong>
            {{ sufficiency().message }}
          </div>
        </div>
      </div>

      <!-- Tab 4: Daily Demand Maintenance (UI-09a) -->
      <div class="card" *ngIf="activeTab === 'daily'">
        <div class="card-header">
          <h3>逐日人力需求維護</h3>
          <div class="daily-toolbar">
            <select [(ngModel)]="demandYear" (change)="loadDailyDemandGrid()" aria-label="需求年份">
              <option *ngFor="let y of view.years()" [ngValue]="y">{{ y }} 年</option>
            </select>
            <select [(ngModel)]="demandMonth" (change)="loadDailyDemandGrid()" aria-label="需求月份">
              <option *ngFor="let m of [1,2,3,4,5,6,7,8,9,10,11,12]" [ngValue]="m">{{ m }} 月</option>
            </select>
            <button class="btn btn-secondary btn-sm" (click)="copyFromLastMonth()">帶入上個月需求</button>
            <button class="btn btn-primary btn-sm" (click)="saveDailyDemands()">儲存逐日需求</button>
          </div>
        </div>

        <p class="section-desc">
          逐日需求有設定時優先採用；留空則自動沿用日型態預設值；填 0 代表該日該班完全不開。
          資深人數沿用日型態設定。切換單位或月份前，請先按「儲存逐日需求」。
        </p>

        <div class="daily-toolbar" style="margin-bottom: 12px;">
          <span>每逢</span>
          <select [(ngModel)]="batchWeekday" aria-label="批次套用的星期">
            <option *ngFor="let name of weekdayNames; let w = index" [ngValue]="w">星期{{ name }}</option>
          </select>
          <select [(ngModel)]="batchShiftId" aria-label="批次套用的班別">
            <option [ngValue]="null">全部班別</option>
            <option *ngFor="let s of shifts()" [ngValue]="s.shift_id">{{ s.code }} ({{ s.name }})</option>
          </select>
          <span>需求</span>
          <input type="number" min="0" [(ngModel)]="batchRequired" aria-label="批次套用的人數" />
          <span>人</span>
          <button class="btn btn-secondary btn-sm" (click)="batchApplyWeekday()">依星期幾批次套用</button>
        </div>

        <div class="matrix-container" style="max-height: 400px;">
          <table class="schedule-matrix">
            <thead>
              <tr>
                <th class="sticky-col">班別</th>
                <th *ngFor="let day of demandDays()">
                  <div>{{ demandMonth() }}/{{ day }}</div>
                  <div class="day-name">{{ getDemandWeekdayName(day) }}</div>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let s of shifts()">
                <td class="sticky-col">
                  <span class="shift-mini-dot" [style.background]="s.color"></span>
                  <strong>{{ s.code }} ({{ s.name }})</strong>
                </td>
                <td *ngFor="let day of demandDays()">
                  <input
                    type="number"
                    min="0"
                    [(ngModel)]="dailyDemandGrid[s.shift_id + '_' + day]"
                    placeholder="預設"
                    class="daily-input"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Tab 5: Unit Specific Rules (UI-09c) -->
      <div class="card" *ngIf="activeTab === 'rules' && currentUnit()">
        <div class="card-header">
          <h3>單位專屬排班規則開關</h3>
          <button class="btn btn-primary btn-sm" (click)="saveUnitInfo()">儲存規則設定</button>
        </div>

        <div class="rules-switch-list">
          <label class="rule-switch-card">
            <input type="checkbox" [(ngModel)]="unitForm.pref_as_hard" />
            <div class="rule-text">
              <strong>個人偏好視為硬性限制 (升級為必須修正)</strong>
              <p>勾選後，同仁登記之個人排班偏好若未滿足，將直接判定為硬性違規，班表未修正不得公布。</p>
            </div>
          </label>

          <label class="rule-switch-card">
            <input type="checkbox" [(ngModel)]="unitForm.zero_demand_hard" />
            <div class="rule-text">
              <strong>需求填 0 的班別完全不排人 (升級為硬性限制)</strong>
              <p>勾選後，若人力需求登記為 0 人，該日該班若排入任何人員皆視為必須修正。</p>
            </div>
          </label>

          <div class="form-row" style="margin-top: 16px;">
            <div class="form-group flex-1">
              <label>平均每週最多換班別次數 (防花花班)</label>
              <input type="number" [(ngModel)]="unitForm.max_shift_changes_week" placeholder="未填寫時為 1 次" aria-label="每週最多換班別次數" />
            </div>
            <div class="form-group flex-1">
              <label>同一班別最少連續天數</label>
              <input type="number" [(ngModel)]="unitForm.min_same_shift_days" placeholder="未填寫時為 2 天" aria-label="同一班別最少連續天數" />
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .unit-nav-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      flex-wrap: wrap;
      gap: 16px;
      margin-bottom: 16px;

      .unit-select-wrap {
        display: flex;
        align-items: center;
        gap: 8px;
      }
    }

    .subtabs-bar {
      display: flex;
      gap: 6px;
      border-bottom: 1px solid var(--border-color);
      overflow-x: auto;

      .subtab-btn {
        padding: 8px 14px;
        font-size: 0.85rem;
        font-weight: 500;
        color: var(--text-muted);
        border-bottom: 2px solid transparent;
        white-space: nowrap;

        &:hover {
          color: #0f172a;
        }

        &.active {
          color: var(--primary-text);
          border-bottom-color: var(--primary);
          font-weight: 600;
        }
      }
    }

    .settings-form-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 16px;
    }

    .sub-section-title {
      font-size: 0.95rem;
      font-weight: 600;
      color: #1e293b;
      margin-bottom: 12px;
      padding-bottom: 4px;
      border-bottom: 1px solid var(--border-color);
    }

    .checkbox-box {
      background: #f8fafc;
      padding: 14px;
      border-radius: 8px;
      border: 1px solid var(--border-color);
      display: flex;
      flex-direction: column;
      gap: 10px;

      .check-item {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 0.85rem;
        cursor: pointer;
      }
    }

    .calc-results-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 16px;
      margin-bottom: 14px;

      .calc-item {
        background: #fff;
        padding: 12px;
        border-radius: 8px;
        border: 1px solid #e2e8f0;
        display: flex;
        flex-direction: column;

        .calc-label {
          font-size: 0.78rem;
          color: var(--text-muted);
        }

        .calc-val {
          font-size: 1.15rem;
          font-weight: 700;
          color: #0f172a;

          &.ratio-ok { color: var(--success-text); }
          &.ratio-tight { color: #92400e; }
          &.ratio-short { color: var(--danger-text); }
        }
      }
    }

    .calc-hint {
      padding: 10px 14px;
      border-radius: 6px;
      font-size: 0.85rem;

      &.hint-ok { background: #d1fae5; color: #065f46; border: 1px solid #a7f3d0; }
      &.hint-tight { background: #fef3c7; color: #92400e; border: 1px solid #fde68a; }
      &.hint-short { background: #fee2e2; color: #991b1b; border: 1px solid #fecaca; }
    }

    .daily-toolbar {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 0.85rem;
      color: #475569;

      input { width: 64px; }
    }

    /* 格子窄，拿掉上下箭頭，「預設」才放得下 */
    .schedule-matrix input.daily-input {
      width: 46px;
      padding: 4px 2px;
      text-align: center;
      appearance: textfield;

      &::placeholder { font-size: 0.75rem; color: var(--text-muted); }
      &::-webkit-inner-spin-button, &::-webkit-outer-spin-button { appearance: none; margin: 0; }
    }

    .day-name {
      font-size: 0.75rem;
      color: var(--text-muted);
    }

    .rules-switch-list {
      display: flex;
      flex-direction: column;
      gap: 12px;

      .rule-switch-card {
        display: flex;
        align-items: flex-start;
        gap: 12px;
        background: #f8fafc;
        border: 1px solid var(--border-color);
        padding: 14px;
        border-radius: 8px;
        cursor: pointer;

        input { margin-top: 4px; }

        .rule-text {
          strong { display: block; font-size: 0.9rem; color: #0f172a; margin-bottom: 2px; }
          p { font-size: 0.8rem; color: var(--text-muted); margin: 0; }
        }
      }
    }
    @media(max-width: 800px) {
      .settings-form-grid, .calc-results-grid { grid-template-columns: minmax(0,1fr); }
      .unit-nav-header, .unit-select-wrap, .daily-toolbar { flex-wrap: wrap; gap: 10px; }
      .unit-select-wrap select { max-width: 100%; }
    }
  `],
})
export class UnitSettingsComponent implements OnInit {
  readonly view = inject(RosterViewService);
  auth = inject(AuthService);
  private dataService = inject(DataService);
  private dialog = inject(DialogService);
  private ruleChecker = inject(RuleCheckerService);

  readonly selectedUnitId = this.view.unitId;
  activeTab = 'basic';

  unitForm: Partial<Unit> = {};

  // 逐日需求：格子的鍵為「班別編號_日」，空白 = 沿用日型態
  dailyDemandGrid: Record<string, number | null | undefined> = {};
  readonly demandYear = this.view.year;
  readonly demandMonth = this.view.month;
  demandDays = computed(() =>
    Array.from({ length: this.daysIn(this.demandYear(), this.demandMonth()) }, (_, i) => i + 1)
  );
  readonly weekdayNames = ['日', '一', '二', '三', '四', '五', '六'];
  batchWeekday = 1;
  batchShiftId: number | null = null; // null = 全部班別
  batchRequired: number | null = null;

  units = computed(() => this.dataService.units());
  currentUnit = computed(() => this.dataService.units().find((u) => u.unit_id === this.selectedUnitId()));
  shifts = computed(() => this.dataService.shifts().filter((s) => s.unit_id === this.selectedUnitId()));

  ngOnInit(): void {
    this.onUnitChange();
  }

  onUnitChange(): void {
    const unit = this.currentUnit();
    if (unit) {
      this.unitForm = { ...unit };
    }
    this.batchShiftId = null;
    this.loadDailyDemandGrid();
  }

  saveUnitInfo(): void {
    if (this.currentUnit()) {
      const updated: Unit = {
        ...this.currentUnit()!,
        ...this.unitForm,
      } as Unit;
      this.dataService.saveUnit(updated);
      const isMissingApproval = updated.work_time_system !== 'G' && !updated.lm_approval_date;
      if (isMissingApproval) {
        this.dialog.alert(
          '彈性工時須先經工會或勞資會議同意，尚未填寫同意日期前，班表會列為「必須修正」。',
          '單位設定已儲存'
        );
      } else {
        this.dialog.toast('單位設定已成功更新！');
      }
    }
  }

  // --- Shifts ---
  calcShiftHours(shift: Shift): void {
    if (!shift.is_manual_hours) {
      const [sh, sm] = shift.start_time.split(':').map(Number);
      const [eh, em] = shift.end_time.split(':').map(Number);
      let diff = eh + em / 60 - (sh + sm / 60);
      if (diff <= 0) diff += 24;
      shift.work_hours = Math.round(diff * 10) / 10;
    }
  }

  saveSingleShift(shift: Shift): void {
    this.dataService.saveShift(shift);
    this.dialog.toast(`班別 ${shift.name} 設定已儲存！`);
  }

  addShift(): void {
    const all = this.dataService.shifts();
    const maxId = all.reduce((m, s) => Math.max(m, s.shift_id), 0);
    const newShift: Shift = {
      shift_id: maxId + 1,
      unit_id: this.selectedUnitId(),
      code: 'NEW',
      name: '新班別',
      start_time: '08:00',
      end_time: '16:00',
      work_hours: 8.0,
      is_manual_hours: false,
      color: '#0284c7',
      sort_order: this.shifts().length + 1,
      is_night: false,
      is_active: true,
    };
    this.dataService.saveShift(newShift);
  }

  // --- Demands ---
  getDemandModel(shiftId: number, dayType: DayType): StaffingDemand {
    let d = this.dataService.staffingDemands().find((s) => s.shift_id === shiftId && s.day_type === dayType);
    if (!d) {
      d = { shift_id: shiftId, day_type: dayType, required: 2, senior_required: 1 };
      this.dataService.saveStaffingDemands([...this.dataService.staffingDemands(), d]);
    }
    return d;
  }

  saveDemands(): void {
    // 複製一份，人力驗算才會依新的需求重新計算
    this.dataService.saveStaffingDemands(this.dataService.staffingDemands().map((d) => ({ ...d })));
    this.dialog.toast('日型態人力需求設定已儲存！');
  }

  // --- FR-13 Sufficiency Calculation ---
  readonly staffingBadges: Record<StaffingStatus, { css: string; text: string }> = {
    short: { css: 'badge-danger', text: '一定會出現人力不足' },
    tight: { css: 'badge-warning', text: '人力偏緊' },
    ok: { css: 'badge-success', text: '人力充足' },
  };

  /** 供給是理論上限，未計入連班、夜班資格與休息時數，所以「足夠」不保證一定排得出來 */
  sufficiency = computed(() => {
    const year = this.demandYear();
    const month = this.demandMonth();
    const dayCount = this.demandDays().length;
    const holidays = this.dataService.holidays();
    const params = this.ruleChecker.getParamMap();
    const shifts = this.shifts().filter((s) => s.is_active);
    const nurses = this.dataService
      .nurses()
      .filter((n) => n.unit_id === this.selectedUnitId() && n.is_active);

    const needOn = (date: string) => {
      const dayType = this.ruleChecker.getDayType(date, holidays);
      const needs = shifts.map((s) =>
        this.ruleChecker.getDemandRequirement(
          s.shift_id,
          date,
          dayType,
          this.dataService.staffingDemands(),
          this.dataService.dailyDemands()
        )
      );
      return {
        all: needs.reduce((sum, n) => sum + n.required, 0),
        senior: needs.reduce((sum, n) => sum + n.seniorRequired, 0),
      };
    };
    const sumNeeds = (dates: string[], kind: 'all' | 'senior') =>
      dates.reduce((sum, date) => sum + needOn(date)[kind], 0);
    const monthDates = this.demandDays().map(
      (day) => `${this.monthPrefix(year, month)}${String(day).padStart(2, '0')}`
    );
    const demand = sumNeeds(monthDates, 'all');
    const seniorDemand = sumNeeds(monthDates, 'senior');

    const shiftHours = shifts.length > 0 ? Math.min(...shifts.map((s) => s.work_hours)) : 8;
    const supplyOf = (staff: Nurse[]) =>
      staff.reduce((sum, n) => {
        const offDays = Math.max(n.monthly_off_days, params.min_monthly_off_days);
        const maxShifts = Math.floor(n.max_month_hours / shiftHours);
        return sum + Math.max(0, Math.min(dayCount - offDays, maxShifts));
      }, 0);

    const seniors = nurses.filter((n) => n.can_lead);
    const lines = [
      this.compareStaffing('全部人力', demand, supplyOf(nurses)),
      this.compareStaffing('資深人力', seniorDemand, supplyOf(seniors)),
    ];

    // 國定假日不能抵用法定例休，所以每段法定週期的非國定假日，每人最多上班「天數 - 法定例休」天
    const unit = this.currentUnit();
    const restPeriods =
      unit && dayCount > 0
        ? getRestPeriods(unit, monthDates[0], monthDates[dayCount - 1]).filter((p) => p.kind === 'rest')
        : [];
    const cycleShortages = restPeriods.flatMap((period) => {
      const dates = period.dates.filter((date) => !this.ruleChecker.isNationalHoliday(date));
      const maxShifts = Math.max(0, dates.length - period.required);
      const range = `${period.dates[0]} ~ ${period.dates[period.dates.length - 1]}`;
      return [
        { label: '全部人力', missing: sumNeeds(dates, 'all') - nurses.length * maxShifts },
        { label: '資深人力', missing: sumNeeds(dates, 'senior') - seniors.length * maxShifts },
      ]
        .filter((l) => l.missing > 0)
        .map(
          (l) =>
            `法定週期 ${range} 扣除國定假日與法定例休後，${l.label}不足 ${l.missing} 人日，自動排班一定會出現違規。`
        );
    });
    const short = lines.filter((l) => l.status === 'short');
    const tight = lines.filter((l) => l.status === 'tight');
    const isShort = short.length > 0 || cycleShortages.length > 0;
    const status: StaffingStatus = isShort ? 'short' : tight.length > 0 ? 'tight' : 'ok';

    const messages = [
      ...short.map((l) => `${l.label}不足 ${l.demand - l.supply} 人日，自動排班一定會出現違規。`),
      ...cycleShortages,
      ...tight.map(
        (l) =>
          `${l.label}餘裕只有 ${(l.ratio - 100).toFixed(1)}%，可能因請假或連班限制而排不出來，建議保留 10~15%。`
      ),
    ];
    const message =
      messages.join('') || (demand > 0 ? '人力餘裕達 10% 以上。' : '本月沒有設定人力需求。');

    return { lines, status, message };
  });

  private compareStaffing(label: string, demand: number, supply: number): StaffingLine {
    const ratio = demand > 0 ? (supply / demand) * 100 : Infinity;
    const status = ratio < 100 ? 'short' : ratio < 110 ? 'tight' : 'ok';
    return { label, demand, supply, ratio, status };
  }

  // --- Daily demands ---
  loadDailyDemandGrid(): void {
    const grid: Record<string, number> = {};
    for (const d of this.findDailyDemands(this.demandYear(), this.demandMonth())) {
      grid[`${d.shift_id}_${Number(d.demand_date.slice(8))}`] = d.required;
    }
    this.dailyDemandGrid = grid;
  }

  getDemandWeekdayName(day: number): string {
    return this.weekdayNames[this.weekdayOf(this.demandYear(), this.demandMonth(), day)];
  }

  batchApplyWeekday(): void {
    const required = this.toHeadcount(this.batchRequired);
    if (required === null) {
      this.dialog.alert('請先輸入要套用的需求人數 (0 以上的整數)！');
      return;
    }

    const targetShifts = this.shifts().filter(
      (s) => this.batchShiftId === null || s.shift_id === this.batchShiftId
    );
    for (const day of this.demandDays()) {
      if (this.weekdayOf(this.demandYear(), this.demandMonth(), day) !== this.batchWeekday) continue;
      for (const s of targetShifts) this.dailyDemandGrid[`${s.shift_id}_${day}`] = required;
    }
    this.dialog.alert(
      `已將 ${this.demandMonth()} 月的每個星期${this.weekdayNames[this.batchWeekday]}填為 ${required} 人，請按「儲存逐日需求」完成儲存。`
    );
  }

  /** 以「第幾個星期幾」對應上個月，避免平日的需求落到假日 */
  copyFromLastMonth(): void {
    const year = this.demandYear();
    const month = this.demandMonth();
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    const source = this.findDailyDemands(prevYear, prevMonth);
    if (source.length === 0) {
      this.dialog.alert(`${prevYear} 年 ${prevMonth} 月沒有已儲存的逐日需求，未帶入任何資料。`);
      return;
    }

    const firstWeekday = this.weekdayOf(year, month, 1);
    for (const d of source) {
      const prevDay = Number(d.demand_date.slice(8));
      const weekday = this.weekdayOf(prevYear, prevMonth, prevDay);
      const weekIndex = Math.floor((prevDay - 1) / 7);
      const day = 1 + ((weekday - firstWeekday + 7) % 7) + weekIndex * 7;
      if (day <= this.daysIn(year, month)) {
        this.dailyDemandGrid[`${d.shift_id}_${day}`] = d.required;
      }
    }
    this.dialog.alert(`已帶入 ${prevYear} 年 ${prevMonth} 月的逐日需求，請確認後按「儲存逐日需求」完成儲存。`);
  }

  saveDailyDemands(): void {
    const year = this.demandYear();
    const month = this.demandMonth();
    const demands: DailyDemand[] = [];

    for (const s of this.shifts()) {
      for (const day of this.demandDays()) {
        const value = this.dailyDemandGrid[`${s.shift_id}_${day}`];
        if (value === null || value === undefined) continue;

        const required = this.toHeadcount(value);
        if (required === null) {
          this.dialog.alert(`${month}/${day} ${s.name} 的需求人數必須是 0 以上的整數，尚未儲存！`);
          return;
        }
        const date = `${this.monthPrefix(year, month)}${String(day).padStart(2, '0')}`;
        demands.push({
          shift_id: s.shift_id,
          demand_date: date,
          required,
          senior_required: Math.min(required, this.defaultSeniorRequired(s.shift_id, date)),
        });
      }
    }

    // DataService 會取代整個單位的逐日需求，所以要把其他月份一起帶上
    const otherMonths = this.findDailyDemands().filter(
      (d) => !d.demand_date.startsWith(this.monthPrefix(year, month))
    );
    this.dataService.saveDailyDemands(this.selectedUnitId(), [...otherMonths, ...demands]);
    this.dialog.toast(`${year} 年 ${month} 月的逐日人力需求已儲存 (共 ${demands.length} 格)！`);
  }

  /** 目前單位的逐日需求；有指定年月時只取該月 */
  private findDailyDemands(year?: number, month?: number): DailyDemand[] {
    const shiftIds = new Set(this.shifts().map((s) => s.shift_id));
    const prefix = year && month ? this.monthPrefix(year, month) : '';
    return this.dataService
      .dailyDemands()
      .filter((d) => shiftIds.has(d.shift_id) && d.demand_date.startsWith(prefix));
  }

  private defaultSeniorRequired(shiftId: number, date: string): number {
    const dayType = this.ruleChecker.getDayType(date, this.dataService.holidays());
    return (
      this.dataService
        .staffingDemands()
        .find((d) => d.shift_id === shiftId && d.day_type === dayType)?.senior_required ?? 0
    );
  }

  private toHeadcount(value: number | null): number | null {
    return value !== null && Number.isInteger(value) && value >= 0 ? value : null;
  }

  private monthPrefix(year: number, month: number): string {
    return `${year}-${String(month).padStart(2, '0')}-`;
  }

  private daysIn(year: number, month: number): number {
    return new Date(year, month, 0).getDate();
  }

  private weekdayOf(year: number, month: number, day: number): number {
    return new Date(year, month - 1, day).getDay();
  }
}
