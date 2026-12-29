import { RosterViewService } from '../../../services/roster-view.service';
import { IconComponent } from '../../icon/icon.component';
import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AuthService } from '../../../services/auth.service';
import { DataService } from '../../../services/data.service';
import { DialogService } from '../../../services/dialog.service';

@Component({
  selector: 'app-header',
  standalone: true,
  imports: [IconComponent, CommonModule],
  template: `
    <header class="header">
      <div class="header-left">
        <div class="page-title-group">
          <h1 class="page-title">智慧護理排班系統</h1>
          <span class="system-status-pill">
            <span class="status-dot"></span>
            排班規則檢核已啟用
          </span>
        </div>
      </div>

      <div class="header-right">
        <!-- Current Unit Tag -->
        <div class="unit-tag" *ngIf="currentUnitName()">
          <app-icon name="unit" size="16" />
          <span [title]="currentUnitName()"><span class="unit-prefix">所屬單位：</span>{{ currentUnitName() }}</span>
        </div>

        <!-- Today Date Badge -->
        <div class="date-badge">
          <app-icon name="calendar" size="16" />
          <span>{{ todayFormatted }}</span>
        </div>

        <!-- Reset Seed Data Button (Admin Only) -->
        <button *ngIf="auth.isAdmin()" class="btn btn-sm btn-secondary" (click)="resetDemoData()" title="重置回初始示範資料">
          <app-icon name="reset" size="16" />
          <span>重設示範資料</span>
        </button>
      </div>
    </header>
  `,
  styles: [`
    .header {
      height: 60px;
      background: #ffffff;
      border-bottom: 1px solid var(--border-color);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 24px;
      z-index: 10;
    }

    .header-left {
      display: flex;
      align-items: center;
    }

    .page-title-group {
      display: flex;
      align-items: center;
      gap: 12px;

      .page-title {
        font-size: 1.15rem;
        font-weight: 700;
        color: var(--text-main);
      }

      .system-status-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: #f0fdf4;
        color: #15803d;
        border: 1px solid #bbf7d0;
        padding: 3px 8px;
        border-radius: 9999px;
        font-size: 0.75rem;
        font-weight: 500;

        .status-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #22c55e;
          box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.25);
        }
      }
    }

    .header-right {
      display: flex;
      align-items: center;
      gap: 14px;
    }

    .unit-tag {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 0.82rem;
      font-weight: 600;
      color: var(--primary-text);
      background: #f0f9ff;
      border: 1px solid #bae6fd;
      padding: 5px 10px;
      border-radius: 6px;
    }

    .date-badge {
      display: flex;
      align-items: center;
      gap: 6px;
      font-size: 0.82rem;
      color: var(--text-muted);
      background: #f8fafc;
      border: 1px solid var(--border-color);
      padding: 5px 10px;
      border-radius: 6px;
    }

    @media (max-width: 620px) { .unit-prefix { display: none; } }
    @media (max-width: 1250px) { .page-title-group .system-status-pill { display: none; } }
    @media (max-width: 1024px) {
      .header { height: 56px; padding: 0 12px 0 54px; gap: 8px; }
      .header-right { min-width: 0; }
      .page-title-group .page-title { font-size: 1rem; white-space: nowrap; }
      .unit-tag { min-width: 0; }
      .unit-tag span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .date-badge, .header-right button { display: none; }
    }
  `],
})
export class HeaderComponent {
  readonly view = inject(RosterViewService);
  auth = inject(AuthService);
  private dataService = inject(DataService);
  private dialog = inject(DialogService);

  get todayFormatted(): string { return this.view.today().replaceAll("-", "/"); }

  currentUnitName(): string {
    const user = this.auth.currentUser();
    if (!user) return '';
    if (user.role === 'A') return '全院所有單位 (系統管理員)';
    const unit = this.dataService.units().find((u) => u.unit_id === user.unit_id);
    return unit ? `${unit.code} - ${unit.name}` : '';
  }

  async resetDemoData(): Promise<void> {
    const confirmed = await this.dialog.confirm(
      '所有已修改的班表與設定都會還原成初始示範資料，而且無法復原。確定要重設嗎？',
      { title: '重設示範資料', confirmText: '重設', danger: true }
    );
    if (!confirmed) return;
    this.dataService.resetToDefaults();
    await this.dialog.alert('已重設為初始示範資料，按下後會重新載入頁面。', '重設完成');
    window.location.reload();
  }
}
