import { IconComponent } from '../icon/icon.component';
import { Component, inject, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DataService } from '../../services/data.service';
import { DialogService } from '../../services/dialog.service';
import { AuthService } from '../../services/auth.service';
import { LEGAL_LIMITS, MIN_REST_HOURS, WORK_TIME_RULES } from '../../services/legal-limits';
import { OFFICIAL_HOLIDAYS } from '../../services/official-holidays';
import { UserAccount, Holiday, SystemParam, WorkTimeSystem } from '../../models/schedule.models';

@Component({
  selector: 'app-system-settings',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="card" style="margin-bottom: 20px;">
        <h2 class="page-heading">
          <app-icon name="settings" size="22" />
          系統整體參數與帳號維護
        </h2>
        <p class="page-desc">
          管理使用者帳號、國定假日、排班規則與權重，並查閱法定限制值。僅系統管理員可使用。
        </p>

        <!-- Tabs Navigation -->
        <div class="tabs-nav">
          <button class="tab-btn" [class.active]="activeTab === 'users'" (click)="activeTab = 'users'">
            1. 帳號與權限
          </button>
          <button class="tab-btn" [class.active]="activeTab === 'holidays'" (click)="activeTab = 'holidays'">
            2. 國定假日與補班
          </button>
          <button class="tab-btn" [class.active]="activeTab === 'params'" (click)="activeTab = 'params'">
            3. 排班規則參數
          </button>
          <button class="tab-btn" [class.active]="activeTab === 'weights'" (click)="activeTab = 'weights'">
            4. 排班權重與亂數種子
          </button>
          <button class="tab-btn" [class.active]="activeTab === 'limits'" (click)="activeTab = 'limits'">
            5. 法定限制值
          </button>
        </div>
      </div>

      <!-- Tab 1: User Accounts -->
      <div class="card" *ngIf="activeTab === 'users'">
        <div class="card-header">
          <h3>使用者帳號與權限清單</h3>
          <button class="btn btn-primary btn-sm" (click)="openNewUserModal()"><app-icon name="plus" /> 新增帳號</button>
        </div>

        <table class="data-table">
          <thead>
            <tr>
              <th>帳號</th>
              <th>顯示名稱</th>
              <th>角色</th>
              <th>所屬單位</th>
              <th>對應同仁</th>
              <th>登入狀態</th>
              <th>首次改密碼</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let u of userAccounts()">
              <td><strong>{{ u.login }}</strong></td>
              <td>{{ u.display_name }}</td>
              <td>
                <span [class]="u.role === 'A' ? 'badge badge-purple' : u.role === 'H' ? 'badge badge-primary' : ''">
                  {{ u.role === 'A' ? '系統管理員' : u.role === 'H' ? '護理長' : '護理同仁' }}
                </span>
              </td>
              <td>{{ getUnitName(u.unit_id) }}</td>
              <td>{{ getNurseName(u.nurse_id) }}</td>
              <td>
                <span [class]="u.is_locked ? 'badge badge-danger' : ''">
                  {{ u.is_locked ? '已鎖定 (' + u.failed_count + '次錯誤)' : '正常' }}
                </span>
              </td>
              <td>{{ u.must_change_pw ? '強制變更' : '否' }}</td>
              <td>
                <div style="display: flex; gap: 6px;">
                  <button *ngIf="u.is_locked" class="btn btn-success btn-sm" (click)="unlockUser(u)">解鎖</button>
                  <button class="btn btn-secondary btn-sm" (click)="resetPassword(u)">重設密碼</button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 2: Holidays -->
      <div class="card" *ngIf="activeTab === 'holidays'">
        <div class="card-header">
          <h3>國定假日、補假日與補班日清冊</h3>
          <div style="display: flex; gap: 8px;">
            <button class="btn btn-secondary btn-sm" (click)="loadOfficialHolidays()">帶入官方假日 ({{ officialYears.join('、') }})</button>
            <button class="btn btn-primary btn-sm" (click)="addHoliday()"><app-icon name="plus" /> 新增假日</button>
          </div>
        </div>

        <p class="section-desc">
          國定假日當天的休假不計入法定例假與休息日。補假日是行政機關的放假日，只影響人力需求與假日班公平度；
          同仁自己的國定假日遇到例假或休息日時，補假日期由雙方另行約定。
        </p>

        <table class="data-table">
          <thead>
            <tr>
              <th>日期 (YYYY-MM-DD)</th>
              <th>節日名稱</th>
              <th>類型判定</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let h of holidayRows; let idx = index">
              <td>
                <input type="date" [(ngModel)]="h.holiday_date" aria-label="假日日期" />
              </td>
              <td>
                <input type="text" [(ngModel)]="h.name" aria-label="節日名稱" style="width: 280px;" />
              </td>
              <td>
                <select [ngModel]="getHolidayType(h)" (ngModelChange)="setHolidayType(h, $event)" aria-label="假日類型">
                  <option value="H">國定假日</option>
                  <option value="S">補假日 (行政機關)</option>
                  <option value="W">補行上班日 (視同平日)</option>
                </select>
              </td>
              <td>
                <button class="btn btn-remove btn-sm" (click)="removeHoliday(idx)">刪除</button>
              </td>
            </tr>
          </tbody>
        </table>

        <div style="margin-top: 16px;">
          <button class="btn btn-primary" (click)="saveHolidays()">儲存國定假日設定</button>
        </div>
      </div>

      <!-- Tab 3: Scheduling Rule Parameters -->
      <div class="card" *ngIf="activeTab === 'params'">
        <div class="card-header">
          <h3>排班規則核心參數</h3>
          <button class="btn btn-primary btn-sm" (click)="saveSystemParams()">儲存參數設定</button>
        </div>

        <div class="legal-alert-box">
          <strong>法定基準下限強制鎖定：</strong>
          依勞基法 §34 第2項，班次間隔最少休息時數不得低於 11 小時；院內設定只能更嚴，系統拒絕輸入低於法定標準之數值。
        </div>

        <div class="params-grid">
          <div class="param-card" *ngFor="let p of filterParams('RULE')">
            <label class="param-title">{{ p.description }}</label>
            <div class="param-input-wrap">
              <input
                type="number"
                [(ngModel)]="p.param_value"
                [disabled]="p.param_key === 'min_rest_hours_locked'"
                (change)="validateParam(p)"
              />
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 4: Optimization Weights & Random Seed -->
      <div class="card" *ngIf="activeTab === 'weights'">
        <div class="card-header">
          <h3>加權扣分最佳化權重與隨機種子</h3>
          <button class="btn btn-primary btn-sm" (click)="saveSystemParams()">儲存權重與種子</button>
        </div>

        <p class="section-desc">
          排班引擎以加權扣分最小化進行搜尋。硬性規則權重維持在數百～上千分，軟性公平度維持在數十分，避免為了公平而犧牲勞動休息保障。
        </p>

        <div class="params-grid">
          <div class="param-card" *ngFor="let p of filterParams('WEIGHT')">
            <label class="param-title">{{ p.description }}</label>
            <div class="param-input-wrap">
              <input type="number" [(ngModel)]="p.param_value" />
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 5: Legal Limits Table -->
      <div class="card" *ngIf="activeTab === 'limits'">
        <div class="card-header">
          <h3>法定限制值資料表</h3>
          <span class="badge badge-success">衛生福利部 & 勞基法標準</span>
        </div>

        <p class="section-desc">
          以下是自動排班與檢核實際採用的法定標準，供查閱。各單位依設定的工時制度套用；法令修正時需更新系統。
        </p>

        <table class="data-table">
          <thead>
            <tr>
              <th>適用工時制</th>
              <th>限制項目</th>
              <th>法定基準值</th>
              <th>法規條號來源</th>
            </tr>
          </thead>
          <tbody>
            <tr *ngFor="let l of legalLimits">
              <td>{{ getWorkTimeName(l.work_time_system) }}</td>
              <td>{{ l.limit_key }}</td>
              <td><strong>{{ l.limit_value }}</strong></td>
              <td><span class="badge badge-neutral">{{ l.law_ref }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  `,
  styles: [`
    .tabs-nav {
      display: flex;
      gap: 6px;
      border-bottom: 1px solid var(--border-color);
      margin-top: 16px;
      overflow-x: auto;

      .tab-btn {
        padding: 8px 14px;
        font-size: 0.85rem;
        font-weight: 500;
        color: var(--text-muted);
        border-bottom: 2px solid transparent;
        white-space: nowrap;

        &:hover { color: #0f172a; }
        &.active {
          color: var(--primary-text);
          border-bottom-color: var(--primary);
          font-weight: 600;
        }
      }
    }

    .legal-alert-box {
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      padding: 12px 16px;
      border-radius: 8px;
      font-size: 0.85rem;
      color: #1e40af;
      margin-bottom: 18px;
    }

    .params-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 16px;

      .param-card {
        background: #f8fafc;
        border: 1px solid var(--border-color);
        padding: 14px;
        border-radius: 8px;

        .param-title {
          font-size: 0.85rem;
          font-weight: 600;
          color: #1e293b;
          display: block;
          margin-bottom: 6px;
        }

        .param-input-wrap {
          display: flex;
          align-items: center;
          gap: 10px;

          input { width: 120px; }
        }
      }
    }
    @media(max-width: 800px) { .params-grid { grid-template-columns: minmax(0,1fr); } }
  `],
})
export class SystemSettingsComponent {
  private dataService = inject(DataService);
  private dialog = inject(DialogService);
  activeTab = 'users';

  userAccounts = computed(() => this.dataService.userAccounts());
  readonly legalLimits = LEGAL_LIMITS;
  readonly officialYears = [...new Set(OFFICIAL_HOLIDAYS.map((h) => h.holiday_date.slice(0, 4)))];

  // 編輯用的副本，按儲存才寫入
  holidayRows: Holiday[] = this.dataService.holidays().map((h) => ({ ...h }));
  paramRows: SystemParam[] = this.dataService.systemParams().map((p) => ({ ...p }));

  getWorkTimeName(system: string): string {
    return system === '*' ? '全工時制通用' : WORK_TIME_RULES[system as WorkTimeSystem].name;
  }

  getUnitName(unitId: number | null): string {
    if (!unitId) return '全院通用 (無特定單位)';
    const u = this.dataService.units().find((unit) => unit.unit_id === unitId);
    return u ? `${u.code} - ${u.name}` : `單位 #${unitId}`;
  }

  getNurseName(nurseId: number | null): string {
    if (!nurseId) return '無對應同仁';
    const n = this.dataService.nurses().find((nurse) => nurse.nurse_id === nurseId);
    return n ? `${n.name} (#${n.emp_no})` : `同仁 #${nurseId}`;
  }

  unlockUser(u: UserAccount): void {
    const updated: UserAccount = { ...u, is_locked: false, failed_count: 0 };
    this.dataService.saveUserAccount(updated);
    this.dialog.toast(`帳號 ${u.login} 已成功解鎖！`);
  }

  async resetPassword(u: UserAccount): Promise<void> {
    const answer = await this.dialog.form(
      [{ key: 'password', label: '新密碼', value: 'user123', hint: '至少 6 個字元', required: true, minLength: 6 }],
      { title: `重設 ${u.login} 的密碼`, confirmText: '重設密碼' }
    );
    if (!answer) return;
    this.dataService.saveUserAccount({ ...u, password_hash: answer['password'], must_change_pw: true });
    this.dialog.toast(`帳號 ${u.login} 密碼已重設，下次登入將強制要求變更密碼！`);
  }

  async openNewUserModal(): Promise<void> {
    const answer = await this.dialog.form(
      [
        { key: 'login', label: '帳號名稱', placeholder: '例如: user3', required: true },
        { key: 'name', label: '顯示名稱', placeholder: '例如: 加護病房護理長', hint: '留空時使用帳號名稱' },
      ],
      { title: '新增帳號', confirmText: '建立帳號' }
    );
    if (!answer) return;
    const login = answer['login'].trim();
    const name = answer['name'].trim() || login;

    const all = this.dataService.userAccounts();
    const maxId = all.reduce((m, item) => Math.max(m, item.user_id), 0);
    const newUser: UserAccount = {
      user_id: maxId + 1,
      login,
      display_name: name,
      password_hash: 'user123',
      role: 'H',
      unit_id: 1,
      nurse_id: null,
      must_change_pw: true,
      failed_count: 0,
      is_locked: false,
    };
    this.dataService.saveUserAccount(newUser);
    this.dialog.alert(`帳號 ${login} 已建立完成，預設密碼為 user123！`, '帳號已建立');
  }

  // --- Holidays ---
  addHoliday(): void {
    this.holidayRows = [{ holiday_date: '', name: '', is_makeup_workday: false }, ...this.holidayRows];
  }

  removeHoliday(idx: number): void {
    this.holidayRows = this.holidayRows.filter((_, i) => i !== idx);
  }

  getHolidayType(h: Holiday): 'H' | 'S' | 'W' {
    if (h.is_makeup_workday) return 'W';
    return h.is_substitute ? 'S' : 'H';
  }

  setHolidayType(h: Holiday, type: 'H' | 'S' | 'W'): void {
    h.is_makeup_workday = type === 'W';
    h.is_substitute = type === 'S';
  }

  /** 以官方公布的假日取代清單中同年份的資料，其他年份保留，還沒填的空白列移除 */
  loadOfficialHolidays(): void {
    const others = this.holidayRows.filter(
      (h) =>
        (h.holiday_date || h.name.trim()) &&
        !this.officialYears.includes(h.holiday_date.slice(0, 4))
    );
    this.holidayRows = this.sortHolidays([...others, ...OFFICIAL_HOLIDAYS.map((h) => ({ ...h }))]);
    this.dialog.alert(`已帶入 ${this.officialYears.join('、')} 年的官方假日，請確認後按「儲存國定假日設定」。`);
  }

  saveHolidays(): void {
    const dates = this.holidayRows.map((h) => h.holiday_date);
    if (this.holidayRows.some((h) => !h.holiday_date || !h.name.trim())) {
      this.dialog.alert('每一筆假日都要填寫日期與名稱，尚未儲存！');
      return;
    }
    const duplicate = dates.find((date, i) => dates.indexOf(date) !== i);
    if (duplicate) {
      this.dialog.alert(`${duplicate} 重複出現，同一天只能有一筆，尚未儲存！`);
      return;
    }
    this.holidayRows = this.sortHolidays(this.holidayRows);
    this.dataService.saveHolidays(this.holidayRows.map((h) => ({ ...h })));
    this.dialog.alert('請到「班表管理」重新檢核受影響的月份。', '國定假日清冊設定已儲存');
  }

  private sortHolidays(holidays: Holiday[]): Holiday[] {
    return [...holidays].sort((a, b) => a.holiday_date.localeCompare(b.holiday_date));
  }

  // --- Params ---
  filterParams(type: 'RULE' | 'WEIGHT'): SystemParam[] {
    const list = this.paramRows;
    if (type === 'WEIGHT') {
      return list.filter((p) => p.param_key.startsWith('w_') || p.param_key === 'random_seed' || p.param_key.includes('iteration') || p.param_key.includes('time'));
    }
    return list.filter((p) => !p.param_key.startsWith('w_') && p.param_key !== 'random_seed' && !p.param_key.includes('iteration') && !p.param_key.includes('time'));
  }

  validateParam(p: SystemParam): void {
    // FR-39: 最少休息時數不得低於 11 小時
    if (p.param_key === 'min_rest_hours') {
      const val = parseFloat(p.param_value);
      if (!(val >= MIN_REST_HOURS)) {
        p.param_value = String(MIN_REST_HOURS);
        this.dialog.alert(`依勞基法 §34 第2項，班次間隔最少休息時數不得低於 ${MIN_REST_HOURS} 小時！系統已自動修正回法定基準。`);
      }
    }
  }

  saveSystemParams(): void {
    // 數字欄位會把值改成數字，存檔時統一轉回文字
    this.dataService.saveSystemParams(
      this.paramRows.map((p) => ({ ...p, param_value: String(p.param_value ?? '') }))
    );
    this.dialog.toast('系統參數與最佳化權重已成功儲存！');
  }
}
