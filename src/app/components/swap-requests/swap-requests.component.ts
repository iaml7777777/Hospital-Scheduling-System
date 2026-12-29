import { IconComponent } from '../icon/icon.component';
import { Component, inject, computed } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../services/auth.service';
import { DataService } from '../../services/data.service';
import { DialogService } from '../../services/dialog.service';
import { RuleCheckerService, toScheduleScores } from '../../services/rule-checker.service';
import { applySwap } from '../../services/swap.util';
import { TextOnPipe } from '../../services/text-on.pipe';
import { SwapRequest, SwapStatus } from '../../models/schedule.models';

@Component({
  selector: 'app-swap-requests',
  standalone: true,
  imports: [IconComponent, CommonModule, RouterLink, TextOnPipe],
  template: `
    <div class="page-container">
      <div class="card" style="margin-bottom: 20px;">
        <h2 class="page-heading">
          <app-icon name="swap" size="22" />
          護理同仁三方確認換班管理
        </h2>
        <p class="page-desc">
          提出換班後，需由對方同意，再由護理長檢核。核准後，系統會自動對調班表。
        </p>
      </div>

      <!-- Swap Requests Table Card -->
      <div class="card">
        <div class="card-header">
          <h3>換班申請審核清單</h3>
          <span class="badge badge-primary">共 {{ swaps().length }} 筆</span>
        </div>

        <div class="table-responsive">
          <table class="data-table request-table">
            <thead>
              <tr>
                <th>編號</th>
                <th>申請人與原班別</th>
                <th>調換對象與班別</th>
                <th>事由說明</th>
                <th>流程狀態</th>
                <th>法規合規檢核</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let s of swaps()">
                <td data-label="編號">#{{ s.swap_id }}</td>

                <!-- Requester Info -->
                <td data-label="申請人與原班別">
                  <div class="nurse-swap-info">
                    <strong>{{ getNurseName(s.requester_id) }}</strong>
                    <span class="date-badge">{{ s.requester_date }}</span>
                    @if (shiftDisplay(s.schedule_id, requesterShiftHolder(s), s.requester_date); as shift) {
                      <span class="shift-badge" [style.background]="shift.color" [style.color]="shift.color | textOn">{{ shift.code }}</span>
                    } @else {
                      <span class="badge badge-warning">班表待確認</span>
                    }
                  </div>
                </td>

                <!-- Target Info -->
                <td data-label="調換對象與班別">
                  <div class="nurse-swap-info">
                    <strong>{{ getNurseName(s.target_id) }}</strong>
                    <span class="date-badge">{{ s.target_date }}</span>
                    @if (shiftDisplay(s.schedule_id, targetShiftHolder(s), s.target_date); as shift) {
                      <span class="shift-badge" [style.background]="shift.color" [style.color]="shift.color | textOn">{{ shift.code }}</span>
                    } @else {
                      <span class="badge badge-warning">班表待確認</span>
                    }
                  </div>
                </td>

                <td data-label="事由說明">
                  <div class="reason-text">{{ s.reason }}</div>
                </td>

                <!-- Status Badge -->
                <td data-label="流程狀態">
                  <span class="badge" [ngClass]="getStatusBadge(s.status)">
                    {{ getStatusLabel(s.status) }}
                  </span>
                </td>

                <!-- Legal Compliance Check Preview (FR-40) -->
                <td data-label="法規合規檢核">
                  <ng-container *ngIf="s.status === 'G' || s.status === 'P'">
                    <span class="badge" [ngClass]="getProblem(s) ? 'badge-danger' : 'badge-success'">
                      {{ getProblem(s) ? '無法對調' : '檢核通過' }}
                    </span>
                    @if (getProblem(s); as problem) {
                      <div class="law-alert-text">{{ problem }}</div>
                      @if (sourceLink(s); as source) {
                        <a class="source-link" [routerLink]="source.path" [queryParams]="source.params">查看該月班表</a>
                      }
                    }
                  </ng-container>
                  <span *ngIf="s.status === 'A'">對調已生效</span>
                  <span *ngIf="s.status === 'R'">已拒絕</span>
                </td>

                <!-- Action Buttons -->
                <td data-label="操作">
                  <!-- Target nurse can Agree or Reject if status === 'P' -->
                  <div class="action-btn-group" *ngIf="s.status === 'P' && isTargetNurse(s)">
                    <button class="btn btn-primary btn-sm" [disabled]="!!getProblem(s)" (click)="onTargetConsent(s, true)">同意</button>
                    <button class="btn btn-secondary btn-sm" (click)="onTargetConsent(s, false)">拒絕</button>
                  </div>

                  <!-- Head nurse or Admin can Approve if status === 'G' -->
                  <div class="action-btn-group" *ngIf="s.status === 'G' && canHeadNurseApprove()">
                    <button
                      class="btn btn-success btn-sm"
                      (click)="onApproveSwap(s)"
                      [disabled]="getProblem(s) !== null"
                      [title]="getProblem(s) ?? '核准並對調班表'"
                    >
                      核准對調
                    </button>
                    <button class="btn btn-danger btn-sm" (click)="onRejectSwap(s)">駁回</button>
                  </div>

                  <!-- Requester can cancel pending -->
                  <div *ngIf="s.status === 'P' && isRequester(s)">
                    <button class="btn btn-secondary btn-sm" (click)="onCancelSwap(s)">取消申請</button>
                  </div>
                </td>
              </tr>

              <tr *ngIf="swaps().length === 0">
                <td colspan="7" class="empty-row">
                  目前無換班申請紀錄
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .source-link { color: #0369a1; text-decoration: underline; font-size: 0.82rem; }
    .shift-badge { padding: 2px 7px; color: white; border-radius: 5px; font-weight: 600; }
    .nurse-swap-info {
      flex-wrap: wrap;
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 0.85rem;

      .date-badge {
        font-size: 0.75rem;
        background: #f1f5f9;
        padding: 2px 6px;
        border-radius: 4px;
        color: #475569;
      }
    }

    .reason-text {
      max-width: 240px;
      font-size: 0.82rem;
      color: #334155;
    }

    .action-btn-group {
      display: flex;
      gap: 6px;
    }

    .law-alert-text {
      font-size: 0.8125rem;
      color: var(--danger-text);
      margin-top: 3px;
      max-width: 180px;
    }
  `],
})
export class SwapRequestsComponent {
  auth = inject(AuthService);
  private dataService = inject(DataService);
  private dialog = inject(DialogService);
  private ruleChecker = inject(RuleCheckerService);

  swaps = computed(() => this.dataService.swapRequests());

  getNurseName(nurseId: number): string {
    const n = this.dataService.nurses().find((nurse) => nurse.nurse_id === nurseId);
    return n ? n.name : `護理師 #${nurseId}`;
  }

  /** 核准後班別已換到對方名下，所以要從對方的格子讀回原本的班別 */
  requesterShiftHolder(s: SwapRequest): number {
    return s.status === 'A' ? s.target_id : s.requester_id;
  }

  targetShiftHolder(s: SwapRequest): number {
    return s.status === 'A' ? s.requester_id : s.target_id;
  }

  shiftDisplay(scheduleId: number, nurseId: number, date: string) {
    const schedule = this.dataService.schedules().find(s => s.schedule_id === scheduleId);
    if (!schedule) return null;
    const cell = this.dataService.scheduleCells().find(c =>
      c.schedule_id === scheduleId && c.nurse_id === nurseId && c.work_date === date);
    if (!cell) return null;
    if (cell.shift_id === null) return cell.off_type ? { code: '休', color: '#52647a' } : null;
    return this.dataService.shifts().find(sh =>
      sh.unit_id === schedule.unit_id && sh.shift_id === cell.shift_id) ?? null;
  }

  sourceLink(s: SwapRequest) {
    const schedule = this.dataService.schedules().find(item => item.schedule_id === s.schedule_id);
    const unitId = schedule?.unit_id ?? this.dataService.nurses().find(n => n.nurse_id === s.requester_id)?.unit_id;
    if (!unitId || !this.auth.canAccessUnit(unitId)) return null;
    const period = schedule ? schedule.year + '-' + String(schedule.month).padStart(2, '0') : s.requester_date.slice(0, 7);
    return { path: this.auth.isStaffNurse() ? '/my-schedule' : '/schedule', params: { unitId, period } };
  }

  getStatusBadge(status: SwapStatus): string {
    switch (status) {
      case 'P': return 'badge-warning';
      case 'G': return 'badge-purple';
      case 'A': return 'badge-success';
      case 'R': return 'badge-danger';
      case 'C': return 'badge-neutral';
    }
  }

  getStatusLabel(status: SwapStatus): string {
    switch (status) {
      case 'P': return '待對方同意';
      case 'G': return '對方已同意 (待護理長核准)';
      case 'A': return '已核准生效';
      case 'R': return '已拒絕/駁回';
      case 'C': return '已取消';
    }
  }

  isTargetNurse(s: SwapRequest): boolean {
    const user = this.auth.currentUser();
    return user?.nurse_id === s.target_id;
  }

  isRequester(s: SwapRequest): boolean {
    const user = this.auth.currentUser();
    return user?.nurse_id === s.requester_id;
  }

  canHeadNurseApprove(): boolean {
    return this.auth.isAdmin() || this.auth.isHeadNurse();
  }

  /** 各筆審核中申請的檢核結果 (FR-40)：null 代表可以對調，否則為原因 */
  private swapProblems = computed(
    () =>
      new Map(
        this.swaps()
          .filter((s) => s.status === 'P' || s.status === 'G')
          .map((s) => [s.swap_id, this.checkSwap(s)])
      )
  );

  private checkSwap(s: SwapRequest): string | null {
    if (!this.shiftDisplay(s.schedule_id, s.requester_id, s.requester_date) ||
        !this.shiftDisplay(s.schedule_id, s.target_id, s.target_date)) {
      return '找不到對應的班表或班別，請先確認原班資料。';
    }
    return this.ruleChecker.getSwapProblem(s);
  }

  getProblem(s: SwapRequest): string | null {
    return this.swapProblems().get(s.swap_id) ?? null;
  }

  onTargetConsent(s: SwapRequest, agreed: boolean): void {
    if (agreed && this.getProblem(s)) return;
    const updated: SwapRequest = {
      ...s,
      status: agreed ? 'G' : 'R',
    };
    this.dataService.updateSwapRequest(updated);
  }

  onApproveSwap(s: SwapRequest): void {
    const problem = this.checkSwap(s);
    const schedule = this.dataService.schedules().find((sch) => sch.schedule_id === s.schedule_id);
    if (problem || !schedule) {
      this.dialog.alert(`${problem ?? '找不到對應的班表'}\n\n此申請不得核准。`, '無法對調');
      return;
    }

    // Atomic Swap Cells Transaction (FR-29)
    const cells = applySwap(
      this.dataService.scheduleCells().filter((c) => c.schedule_id === s.schedule_id),
      s
    );
    const result = this.ruleChecker.evaluate(schedule, cells);
    this.dataService.saveSchedule({ ...schedule, ...toScheduleScores(result) }, cells, result.violations);

    const updated: SwapRequest = {
      ...s,
      status: 'A',
      approved_by: this.auth.currentUser()?.user_id || 1,
      approved_at: new Date().toISOString(),
    };
    this.dataService.updateSwapRequest(updated);
    this.dialog.toast('換班申請已核准，雙方班表已自動對調完成。');
  }

  onRejectSwap(s: SwapRequest): void {
    const updated: SwapRequest = { ...s, status: 'R' };
    this.dataService.updateSwapRequest(updated);
  }

  onCancelSwap(s: SwapRequest): void {
    const updated: SwapRequest = { ...s, status: 'C' };
    this.dataService.updateSwapRequest(updated);
  }
}
