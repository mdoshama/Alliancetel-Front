import { Injectable, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';

/** How many change requests are waiting, for the menu badge: the area's for managers, their own for Area Managers. */
@Injectable({ providedIn: 'root' })
export class ChangeBadgeService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  readonly open = signal(0);

  refresh(): void {
    if (!this.auth.token() || !this.auth.hasRole('ADMIN', 'MANAGER', 'AREA_MANAGER')) {
      this.open.set(0);
      return;
    }
    this.api.changeRequestsOpen(this.auth.isAdmin() ? null : this.auth.areaId()).subscribe({
      next: (r) => this.open.set(r.open),
      error: () => undefined,
    });
  }
}
