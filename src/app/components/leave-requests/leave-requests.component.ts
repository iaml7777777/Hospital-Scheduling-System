import { RosterViewService } from '../../services/roster-view.service';
import { IconComponent } from '../icon/icon.component';
import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { DataService } from '../../services/data.service';
import { DialogService } from '../../services/dialog.service';
import { LeaveRequest, LeaveType, LeaveStatus, Nurse, Shift } from '../../models/schedule.models';

@Component({
  selector: 'app-leave-requests',
  standalone: true,
  imports: [IconComponent, CommonModule, FormsModule],
  template: `
    <div class="page-container">
      <div class="card" style="margin-bottom: 20px;">
        <h2 class="page-heading">
          <app-icon name="leave" size="22" />
          休假與預班申請管理
        </h2>
        <p class="page-desc">
          同仁可提出休假、預休或指定班別申請；經護理長核准後將成為自動排班之硬性限制條件。
        </p>
      </div>

      <div class="leave-grid-layout">
        <!-- Left: Submit Request Card -->
        <div class="card request-form" [class.collapsed]="!formOpen()">
          <div class="card-header">
            <h3>提出申請</h3>
            <button
              type="button"
              class="btn btn-primary btn-sm form-toggle"
              [attr.aria-expanded]="formOpen()"
              (click)="formOpen.set(!formOpen())"
            >{{ formOpen() ? '收合' : '填寫申請單' }}</button>
          </div>

          <div *ngIf="submitMsg()" class="alert" [ngClass]="submitMsg()?.success ? 'alert-success' : 'alert-danger'">
            {{ submitMsg()?.text }}
          </div>

          <form (ngSubmit)="onSubmitRequest()">
            <!-- Nurse selector (head nurse / admin can proxy apply) -->
            <div class="form-group" *ngIf="canProxyApply()">
              <label>申請同仁 (護理長可代送) *</label>
              <select [(ngModel)]="targetNurseId" name="targetNurse" required>
                <option *ngFor="let n of unitNurses()" [ngValue]="n.nurse_id">
                  {{ n.name }} (#{{ n.emp_no }} - {{ n.level }})
                </option>
              </select>
            </div>

            <!-- Single nurse info if nurse login -->
            <div class="form-group" *ngIf="!canProxyApply()">
              <label>申請人</label>
              <input type="text" [value]="currentNurseName()" disabled style="background: #f8fafc;" />
            </div>

            <!-- Leave Date -->
            <div class="form-group">
              <label>申請日期 *</label>
              <input type="date" [(ngModel)]="leaveDate" name="leaveDate" required />
            </div>

            <!-- Leave Type -->
            <div class="form-group">
              <label>申請類型 *</label>
              <select [(ngModel)]="leaveType" name="leaveType" required>
                <option value="L">休假 (正式請假)</option>
                <option value="P">預休 (預選例休)</option>
                <option value="S">指定班別 (當天指定上特定班)</option>
              </select>
            </div>

            <!-- Specified Shift if S selected -->
            <div class="form-group" *ngIf="leaveType === 'S'">
              <label>指定班別 *</label>
              <select [(ngModel)]="selectedShiftId" name="specifiedShift" required>
                <option *ngFor="let s of unitShifts()" [ngValue]="s.shift_id">
                  {{ s.name }} ({{ s.code }} - {{ s.start_time }}~{{ s.end_time }})
                </option>
              </select>
            </div>

            <!-- Reason -->
            <div class="form-group reason-group">
              <label>申請事由 *</label>
              <textarea
                [(ngModel)]="reason"
                name="reason"
                required
                rows="3"
                placeholder="請輸入請假或預班事由 (例如: 家庭聚會、醫學進修研習)"
              ></textarea>
            </div>

            <button type="submit" class="btn btn-primary submit-btn">
              送出申請
            </button>
          </form>
        </div>

        <!-- Right: Applications List & Review -->
        <div class="card">
          <div class="card-header">
            <h3>申請清單紀錄</h3>
            <div class="status-filters">
              <button
                *ngFor="let f of filters"
                class="filter-chip"
                [class.active]="filterStatus() === f.value"
                (click)="filterStatus.set(f.value)"
              >
                {{ f.label }} ({{ requestsWith(f.value).length }})
              </button>
            </div>
          </div>

          <div class="table-responsive">
            <table class="data-table request-table">
              <thead>
                <tr>
                  <th>申請同仁</th>
                  <th>日期</th>
                  <th>類型</th>
                  <th>指定班別 / 事由</th>
                  <th>申請時間</th>
                  <th>狀態</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                <tr *ngFor="let req of filteredRequests()">
                  <td data-label="申請同仁">
                    <strong>{{ getNurseName(req.nurse_id) }}</strong>
                  </td>
                  <td data-label="日期">{{ req.leave_date }}</td>
                  <td data-label="類型">
                    {{ getLeaveTypeLabel(req.leave_type) }}
                  </td>
                  <td data-label="指定班別 / 事由">
                    <div style="font-weight: 500;" *ngIf="req.shift_id">
                      指定：{{ getShiftName(req.shift_id) }}
                    </div>
                    <div style="color: var(--text-muted);">{{ req.reason }}</div>
                  </td>
                  <td data-label="申請時間" style="color: var(--text-muted); white-space: nowrap;">
                    {{ req.created_at | date: 'MM/dd HH:mm' }}
                  </td>
                  <td data-label="狀態">
                    <span class="badge" [ngClass]="getStatusBadge(req.status)">
                      {{ getStatusLabel(req.status) }}
                    </span>
                  </td>
                  <td data-label="操作">
                    <!-- Actions for reviewer -->
                    <div class="action-btn-group" *ngIf="req.status === 'P' && canReview()">
                      <button class="btn btn-success btn-sm" (click)="onReview(req, 'A')">核准</button>
                      <button class="btn btn-danger btn-sm" (click)="onReview(req, 'R')">駁回</button>
                    </div>

                    <!-- Action for applicant to cancel -->
                    <div *ngIf="req.status === 'P' && canCancel(req)">
                      <button class="btn btn-secondary btn-sm" (click)="onCancel(req)">取消</button>
                    </div>
                  </td>
                </tr>

                <tr *ngIf="filteredRequests().length === 0">
                  <td colspan="7" class="empty-row">
                    無符合條件的申請單據
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .leave-grid-layout {
      display: grid;
      grid-template-columns: 360px 1fr;
      gap: 20px;
    }

    .alert {
      padding: 10px 12px;
      border-radius: 6px;
      font-size: 0.85rem;
      margin-bottom: 14px;
    }

    .alert-danger { background: #fee2e2; color: #991b1b; }
    .alert-success { background: #d1fae5; color: #065f46; }

    .status-filters {
      display: flex;
      gap: 6px;

      .filter-chip {
        padding: 4px 10px;
        border-radius: 6px;
        font-size: 0.78rem;
        background: #f1f5f9;
        color: #475569;
        border: 1px solid var(--border-color);

        &.active {
          background: #0284c7;
          color: #fff;
          border-color: #0284c7;
        }
      }
    }

    .action-btn-group {
      display: flex;
      gap: 6px;
    }
    .leave-grid-layout > .card { min-width: 0; }
    .submit-btn { width: 100%; }
    .form-toggle { display: none; }
    @media(max-width: 1300px) {
      .leave-grid-layout { grid-template-columns: minmax(0,1fr); gap: 0; }
      .form-toggle { display: inline-flex; }
      .request-form.collapsed {
        > :not(.card-header) { display: none; }
        .card-header { margin: 0; padding: 0; border: 0; }
      }
    }
    @media(min-width: 621px) and (max-width: 1300px) {
      .request-form form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 16px; }
      .reason-group { grid-column: 1 / -1; }
      .submit-btn { grid-column: 1 / -1; justify-self: end; width: auto; }
    }
    @media(max-width: 620px) {
      .status-filters { flex-wrap: wrap; }
      .status-filters .filter-chip { min-height: 36px; }
    }
  `],
})
export class LeaveRequestsComponent {
  readonly view = inject(RosterViewService);
  auth = inject(AuthService);
  private dataService = inject(DataService);
  private dialog = inject(DialogService);

  targetNurseId: number | null = null;
  leaveDate = this.view.isThisMonth() ? this.view.today() : this.view.period() + '-01';
  leaveType: LeaveType = 'L';
  selectedShiftId: number | null = 1;
  reason = '';

  /** 只影響較窄的螢幕；寬螢幕的表單固定顯示在左側 */
  formOpen = signal(false);
  readonly filters: { value: LeaveStatus | 'ALL'; label: string }[] = [
    { value: 'ALL', label: '全部' },
    { value: 'P', label: '待審核' },
    { value: 'A', label: '已核准' },
    { value: 'R', label: '已駁回' },
  ];
  filterStatus = signal<LeaveStatus | 'ALL'>('ALL');
  submitMsg = signal<{ text: string; success: boolean } | null>(null);

  unitNurses = computed(() => {
    const user = this.auth.currentUser();
    const uid = user?.unit_id || 1;
    return this.dataService.nurses().filter((n) => n.unit_id === uid && n.is_active);
  });

  unitShifts = computed(() => {
    const user = this.auth.currentUser();
    const uid = user?.unit_id || 1;
    return this.dataService.shifts().filter((s) => s.unit_id === uid && s.is_active);
  });

  allRequests = computed(() => {
    const user = this.auth.currentUser();
    const all = this.dataService.leaveRequests();
    if (user?.role === 'N' && user.nurse_id) {
      return all.filter((r) => r.nurse_id === user.nurse_id);
    }
    return all;
  });

  filteredRequests = computed(() => this.requestsWith(this.filterStatus()));

  requestsWith(status: LeaveStatus | 'ALL'): LeaveRequest[] {
    return this.allRequests().filter((r) => status === 'ALL' || r.status === status);
  }

  constructor() {
    const user = this.auth.currentUser();
    if (user?.nurse_id) {
      this.targetNurseId = user.nurse_id;
    } else {
      this.targetNurseId = this.unitNurses()[0]?.nurse_id || 1;
    }
  }

  canProxyApply(): boolean {
    return this.auth.isAdmin() || this.auth.isHeadNurse();
  }

  canReview(): boolean {
    return this.auth.isAdmin() || this.auth.isHeadNurse();
  }

  canCancel(req: LeaveRequest): boolean {
    const user = this.auth.currentUser();
    return req.created_by === user?.user_id || req.nurse_id === user?.nurse_id;
  }

  currentNurseName(): string {
    const user = this.auth.currentUser();
    return user?.display_name || '護理同仁';
  }

  getNurseName(nurseId: number): string {
    const nurse = this.dataService.nurses().find((n) => n.nurse_id === nurseId);
    return nurse ? `${nurse.name} (${nurse.level})` : `同仁 #${nurseId}`;
  }

  getShiftName(shiftId: number | null | undefined): string {
    if (!shiftId) return '';
    const shift = this.dataService.shifts().find((s) => s.shift_id === shiftId);
    return shift ? `${shift.name} (${shift.code})` : '';
  }

  getLeaveTypeLabel(type: LeaveType): string {
    if (type === 'L') return '休假';
    if (type === 'P') return '預休';
    return '指定班別';
  }

  getStatusBadge(status: LeaveStatus): string {
    switch (status) {
      case 'P': return 'badge-warning';
      case 'A': return 'badge-success';
      case 'R': return 'badge-danger';
      case 'C': return 'badge-neutral';
    }
  }

  getStatusLabel(status: LeaveStatus): string {
    switch (status) {
      case 'P': return '待審核';
      case 'A': return '已核准';
      case 'R': return '已駁回';
      case 'C': return '已取消';
    }
  }

  onSubmitRequest(): void {
    const user = this.auth.currentUser();
    const nurseId = this.targetNurseId || user?.nurse_id;
    if (!nurseId || !this.leaveDate || !this.reason) {
      this.submitMsg.set({ text: '請填妥所有必填欄位！', success: false });
      return;
    }

    // Check duplicate pending request (6.4: 同一人同一天同一種休假申請只能有一張待審核)
    const exists = this.dataService
      .leaveRequests()
      .some(
        (r) =>
          r.nurse_id === nurseId &&
          r.leave_date === this.leaveDate &&
          r.leave_type === this.leaveType &&
          r.status === 'P'
      );

    if (exists) {
      this.submitMsg.set({
        text: '該同仁於該日期已有相同類型之待審核申請，不可重複提出！',
        success: false,
      });
      return;
    }

    this.dataService.addLeaveRequest({
      nurse_id: nurseId,
      leave_date: this.leaveDate,
      leave_type: this.leaveType,
      shift_id: this.leaveType === 'S' ? this.selectedShiftId : null,
      reason: this.reason,
      status: 'P',
      created_by: user?.user_id || 1,
      created_at: new Date().toISOString(),
    });

    this.submitMsg.set({ text: '休假/預班申請已成功送出！', success: true });
    this.reason = '';
  }

  onReview(req: LeaveRequest, decision: 'A' | 'R'): void {
    const user = this.auth.currentUser();
    const updated: LeaveRequest = {
      ...req,
      status: decision,
      reviewed_by: user?.user_id || 1,
      reviewed_at: new Date().toISOString(),
    };
    this.dataService.updateLeaveRequest(updated);
  }

  async onCancel(req: LeaveRequest): Promise<void> {
    const confirmed = await this.dialog.confirm('確定要取消此筆待審核申請嗎？', {
      title: '取消申請',
      confirmText: '取消申請',
      cancelText: '返回',
    });
    if (confirmed) this.dataService.updateLeaveRequest({ ...req, status: 'C' });
  }
}
