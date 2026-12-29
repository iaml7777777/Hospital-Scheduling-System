import { IconComponent } from '../../icon/icon.component';
import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AuthService } from '../../../services/auth.service';
import { DataService } from '../../../services/data.service';
import { PasswordModalComponent } from '../password-modal/password-modal.component';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [IconComponent, CommonModule, RouterModule, PasswordModalComponent],
  template: `
    <button type="button" class="menu-trigger" aria-haspopup="dialog" aria-label="開啟導覽選單" (click)="drawer.showModal()" (document:keydown.escape)="drawer.open && drawer.close()">
      <app-icon name="menu" size="22" />
    </button>
    <dialog #drawer aria-label="導覽與帳號" (click)="closeBackdrop($event, drawer)">
      @if (drawer.open) {
        <ng-container *ngTemplateOutlet="menu" />
      }
    </dialog>
    <div class="desktop-nav"><ng-container *ngTemplateOutlet="menu" /></div>
    <nav class="bottom-nav" aria-label="護理人員導覽" *ngIf="auth.isStaffNurse()">
      <ng-container *ngTemplateOutlet="staffLinks" />
    </nav>
    <ng-template #menu>
    <aside class="sidebar">
      <!-- App Brand -->
      <div class="sidebar-brand">
        <div class="brand-icon">
          <app-icon name="pulse" size="24" />
        </div>
        <div class="brand-info">
          <div class="brand-title">智慧護理排班系統</div>
          <div class="brand-subtitle">Smart Scheduling v2.0</div>
        </div>
        <button class="menu-close" aria-label="關閉導覽選單" (click)="drawer.close()"><app-icon name="close" size="20" /></button>
      </div>

      <!-- Navigation Links -->
      <nav class="sidebar-nav" (click)="drawer.close()">
        <!-- Staff Nurse Nav -->
        <ng-container *ngIf="auth.isStaffNurse()" [ngTemplateOutlet]="staffLinks" />

        <!-- Admin & Head Nurse Nav -->
        <ng-container *ngIf="!auth.isStaffNurse()">
          <a routerLink="/overview" routerLinkActive="active" class="nav-item">
            <app-icon name="overview" size="20" />
            <span>總覽儀表板</span>
          </a>

          <a routerLink="/schedule" routerLinkActive="active" class="nav-item">
            <app-icon name="calendar" size="20" />
            <span>班表管理</span>
          </a>

          <a routerLink="/leaves" routerLinkActive="active" class="nav-item">
            <app-icon name="leave" size="20" />
            <span>休假申請</span>
          </a>

          <a routerLink="/swaps" routerLinkActive="active" class="nav-item">
            <app-icon name="swap" size="20" />
            <span>換班管理</span>
          </a>

          <a routerLink="/statistics" routerLinkActive="active" class="nav-item">
            <app-icon name="chart" size="20" />
            <span>統計報表</span>
          </a>

          <a routerLink="/nurses" routerLinkActive="active" class="nav-item">
            <app-icon name="staff" size="20" />
            <span>護理人員</span>
          </a>

          <a routerLink="/units" routerLinkActive="active" class="nav-item">
            <app-icon name="unit" size="20" />
            <span>單位與班別</span>
          </a>

          <a *ngIf="auth.isAdmin()" routerLink="/settings" routerLinkActive="active" class="nav-item">
            <app-icon name="settings" size="20" />
            <span>系統設定</span>
          </a>
        </ng-container>
      </nav>

      <!-- Account Switcher & User Footer -->
      <div class="sidebar-footer">
        <div class="quick-switch">
          <label>切換體驗帳號：</label>
          <select (change)="drawer.close(); onSwitchUser($event)" [value]="auth.currentUser()?.login">
            <option value="admin">admin (系統管理員)</option>
            <option value="user1">user1 (7A 護理長)</option>
            <option value="user2">user2 (ICU 護理長)</option>
            <option value="nurse1">nurse1 (張佩芬 N3)</option>
            <option value="nurse2">nurse2 (王美玲 N3)</option>
            <option value="nurse5">nurse5 (郭欣儒)</option>
          </select>
        </div>

        <div class="user-card" *ngIf="auth.currentUser() as user">
          <div class="user-avatar">
            {{ user.display_name.charAt(0) }}
          </div>
          <div class="user-details">
            <div class="user-name">{{ user.display_name }}</div>
            <div class="user-meta">
              <span class="role-badge" [ngClass]="user.role">
                {{ user.role === 'A' ? '管理員' : user.role === 'H' ? '護理長' : '護理人員' }}
              </span>
              <span *ngIf="getUnitName(user.unit_id)" class="unit-badge">
                {{ getUnitName(user.unit_id) }}
              </span>
            </div>
          </div>
        </div>

        <div class="user-actions">
          <button class="action-btn" (click)="drawer.close(); showPasswordModal.set(true)" title="修改密碼">
            <app-icon name="lock" size="16" />
            <span>改密碼</span>
          </button>
          <button class="action-btn logout-btn" (click)="drawer.close(); auth.logout()" title="登出系統">
            <app-icon name="logout" size="16" />
            <span>登出</span>
          </button>
        </div>
      </div>
    </aside>

    </ng-template>

    <ng-template #staffLinks>
      <a routerLink="/my-schedule" routerLinkActive="active" ariaCurrentWhenActive="page" class="nav-item">
        <app-icon name="calendar" size="20" /><span>我的班表</span>
      </a>
      <a routerLink="/leaves" routerLinkActive="active" ariaCurrentWhenActive="page" class="nav-item">
        <app-icon name="leave" size="20" /><span>休假申請</span>
      </a>
      <a routerLink="/swaps" routerLinkActive="active" ariaCurrentWhenActive="page" class="nav-item">
        <app-icon name="swap" size="20" /><span>換班管理</span>
      </a>
    </ng-template>

    <app-password-modal *ngIf="showPasswordModal()" (close)="showPasswordModal.set(false)" />
  `,
  styles: [`
    .sidebar {
      width: 250px;
      min-width: 250px;
      background: #0f172a;
      color: #cbd5e1;
      display: flex;
      flex-direction: column;
      height: 100vh;
      border-right: 1px solid #1e293b;
    }

    .sidebar-brand {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 20px 18px;
      border-bottom: 1px solid #1e293b;

      .brand-icon {
        width: 40px;
        height: 40px;
        background: linear-gradient(135deg, #0284c7, #0d9488);
        border-radius: 10px;
        display: flex;
        align-items: center;
        justify-content: center;
        color: #fff;
        box-shadow: 0 4px 10px rgba(2, 132, 199, 0.4);
      }

      .brand-title {
        font-size: 1.05rem;
        font-weight: 700;
        color: #f8fafc;
        letter-spacing: -0.02em;
      }

      .brand-subtitle {
        font-size: 0.75rem;
        color: #94a3b8;
      }
    }

    .sidebar-nav {
      flex: 1;
      overflow-y: auto;
      padding: 16px 10px;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }

    .nav-item {
      display: flex;
      align-items: center;
      gap: 12px;
      padding: 10px 14px;
      border-radius: 8px;
      color: #94a3b8;
      font-size: 0.88rem;
      font-weight: 500;
      transition: all 0.15s ease;

      &:hover {
        background: #1e293b;
        color: #f1f5f9;
      }

      &.active {
        background: #0284c7;
        color: #fff;
        box-shadow: 0 2px 8px rgba(2, 132, 199, 0.4);
      }
    }

    .sidebar-footer {
      padding: 14px 16px;
      border-top: 1px solid #1e293b;
      background: #0a0f1d;
    }

    .quick-switch {
      margin-bottom: 12px;
      label {
        font-size: 0.75rem;
        color: #94a3b8;
        display: block;
        margin-bottom: 4px;
      }
      select {
        width: 100%;
        background: #1e293b;
        color: #e2e8f0;
        border: 1px solid #334155;
        border-radius: 6px;
        padding: 5px 8px;
        font-size: 0.78rem;
      }
    }

    .user-card {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 10px;

      .user-avatar {
        width: 34px;
        height: 34px;
        background: #334155;
        color: #f8fafc;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        font-weight: 600;
        font-size: 0.85rem;
      }

      .user-details {
        overflow: hidden;
      }

      .user-name {
        font-size: 0.84rem;
        font-weight: 600;
        color: #f8fafc;
        white-space: nowrap;
        text-overflow: ellipsis;
        overflow: hidden;
      }

      .user-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 2px;
      }

      .role-badge {
        font-size: 0.75rem;
        padding: 1px 6px;
        border-radius: 4px;
        font-weight: 600;

        &.A { background: #7c3aed; color: #fff; }
        &.H { background: #0369a1; color: #fff; }
        &.N { background: #0f766e; color: #fff; }
      }

      .unit-badge {
        font-size: 0.75rem;
        color: #94a3b8;
      }
    }

    .user-actions {
      display: flex;
      gap: 8px;

      .action-btn {
        flex: 1;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 6px 8px;
        background: #1e293b;
        color: #94a3b8;
        border-radius: 6px;
        font-size: 0.75rem;

        &:hover {
          background: #334155;
          color: #f1f5f9;
        }

        &.logout-btn:hover {
          background: #ef4444;
          color: #fff;
        }
      }
    }

    .bottom-nav, .menu-trigger, .menu-close { display: none; }
    dialog {
      margin: 0; border: 0; max-height: none; height: 100dvh;
      background: #0f172a; color: white;
      &::backdrop { background: rgb(15 23 42 / 48%); }
      .sidebar { width: min(310px, 86vw); min-width: 0; height: 100dvh; overflow: auto; }
      .sidebar-nav { min-height: 150px; }
      .menu-close { display: grid; margin-left: auto; }
    }
    .menu-trigger, .menu-close {
      place-items: center; width: 42px; height: 42px; border-radius: 10px; color: inherit;
    }
    @media (max-width: 1024px) {
      .desktop-nav { display: none; }
      .menu-trigger { display: grid; position: fixed; top: 7px; left: 7px; z-index: 30; }
      .bottom-nav {
        position: fixed; inset: auto 0 0; z-index: 25; display: flex;
        padding: 4px 6px calc(4px + env(safe-area-inset-bottom));
        background: white; border-top: 1px solid var(--border-color);
        .nav-item { flex: 1; justify-content: center; flex-direction: column; gap: 3px; padding: 5px;
          font-size: 13px; color: #475569; min-height: 56px;
          &.active { color: #075985; background: #e0f2fe; box-shadow: none; }
        }
      }
    }
  `],
})
export class SidebarComponent {
  auth = inject(AuthService);
  private dataService = inject(DataService);
  showPasswordModal = signal(false);

  getUnitName(unitId: number | null): string {
    if (!unitId) return '';
    const unit = this.dataService.units().find((u) => u.unit_id === unitId);
    return unit ? unit.code : '';
  }

  closeBackdrop(event: MouseEvent, dialog: HTMLDialogElement): void {
    if (event.target === dialog) dialog.close();
  }

  onSwitchUser(event: Event): void {
    const val = (event.target as HTMLSelectElement).value;
    if (val) {
      this.auth.switchAccount(val);
    }
  }
}
