import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { Store } from '../../core/models';
import { ToastService } from '../../core/toast.service';

/**
 * Market Managers choose for themselves whether they work shifts: on, they're on one of their areas' schedules (on
 * top), at the store they pick or wherever they're placed; off, they only manage.
 */
@Component({
  selector: 'app-own-schedule-card',
  imports: [FormsModule],
  template: `
    <div class="card mb-4">
      <div class="card-header fw-semibold"><i class="bi bi-calendar3-week me-1 text-primary"></i>On the schedule</div>
      <div class="card-body">
        <div class="form-check form-switch mb-0">
          <input class="form-check-input" type="checkbox" role="switch" id="osOn" [(ngModel)]="on" (ngModelChange)="onToggle()" />
          <label class="form-check-label fw-semibold" for="osOn">I work shifts</label>
        </div>
        @if (on) {
          <div class="row g-3 mt-1">
            <div class="col-sm-6">
              <label class="form-label" for="osArea">Area</label>
              <select id="osArea" class="form-select" [(ngModel)]="areaId" (ngModelChange)="loadStores()">
                @for (a of auth.managedAreas(); track a.id) {
                  <option [ngValue]="a.id">{{ a.name }}</option>
                }
              </select>
            </div>
            <div class="col-sm-6">
              <label class="form-label" for="osStore">Store</label>
              <select id="osStore" class="form-select" [(ngModel)]="storeId">
                <option [ngValue]="null">Any store</option>
                @for (s of stores(); track s.id) {
                  <option [ngValue]="s.id">{{ s.name }}</option>
                }
              </select>
            </div>
          </div>
        }
        <div class="d-flex justify-content-end mt-3">
          <button type="button" class="btn btn-primary" [disabled]="saving() || (on && areaId === null)" (click)="save()">
            @if (saving()) { <span class="spinner-border spinner-border-sm me-1"></span> }
            Save
          </button>
        </div>
      </div>
    </div>
  `,
})
export class OwnScheduleCard implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  protected on = false;
  protected areaId: number | null = null;
  protected storeId: number | null = null;
  protected readonly stores = signal<Store[]>([]);
  protected readonly saving = signal(false);

  ngOnInit(): void {
    const u = this.auth.user();
    this.on = !!u?.worksShifts && u.areaId != null;
    this.areaId = u?.areaId ?? this.auth.managedAreas()[0]?.id ?? null;
    this.storeId = u?.homeStoreId ?? null;
    if (this.on) this.loadStores(true);
  }

  protected onToggle(): void {
    if (this.on) this.loadStores(true);
  }

  protected loadStores(keepStore = false): void {
    if (!keepStore) this.storeId = null;
    const area = this.areaId;
    if (area === null) return;
    this.api.stores(area).subscribe((list) => {
      if (this.areaId === area) this.stores.set(list.filter((s) => s.active));
    });
  }

  protected save(): void {
    this.saving.set(true);
    this.auth.setOwnSchedule(this.on, this.on ? this.areaId : null, this.on ? this.storeId : null).subscribe({
      next: () => {
        this.saving.set(false);
        this.toast.success(this.on ? 'You are on the schedule.' : 'You are off the schedule.');
      },
      error: () => this.saving.set(false),
    });
  }
}
