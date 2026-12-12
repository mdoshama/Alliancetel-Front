import { DestroyRef, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { LiveService } from '../../core/live.service';
import { AuthService } from '../../core/auth.service';
import { today } from '../../core/date-utils';
import { Area, DayHours, Store } from '../../core/models';
import { STORE_PALETTE } from '../../core/store-colors';
import {
  DAY_SHORT,
  DEFAULT_CLOSES,
  formatHours,
  DEFAULT_OPENS,
  WEEK_DAYS,
  hhmm,
  hoursError,
  minExceptions,
  summarizeWeek,
} from '../../core/store-hours';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { HolidaysDialog } from './holidays-dialog';
import { Modal } from '../../shared/modal';
import { applyServerErrors, clean, codeRule, fieldError, notBlank, placeName, safeText, wholeNumber } from '../../core/validation';
import { matchesSearch } from '../../core/paging';

interface AreaGroup {
  areaId: number;
  areaName: string;
  stores: Store[];
  staff: number;
}

@Component({
  selector: 'app-stores-page',
  imports: [ReactiveFormsModule, FormsModule, RouterLink, Modal, HolidaysDialog],
  templateUrl: './stores-page.html',
})
export class StoresPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder);
  private readonly confirm = inject(ConfirmService);
  protected readonly auth = inject(AuthService);
  protected readonly formatHours = formatHours;
  protected readonly minExceptions = minExceptions;
  protected readonly weekDays = WEEK_DAYS;

  /** Today's weekday, to highlight today's hours in the store directory. */
  protected readonly todayDay = WEEK_DAYS[(new Date(today() + 'T00:00:00').getDay() + 6) % 7];

  /** Search over store name, code and address. */
  protected readonly storeSearch = signal('');

  private matches(s: Store): boolean {
    return matchesSearch(this.storeSearch(), s.name, s.code, s.address, s.areaName);
  }

  /** Read-only directory for managers and employees: active stores, their own store first. */
  protected readonly directory = computed(() => {
    const mine = this.auth.user()?.homeStoreId ?? null;
    return this.stores()
      .filter((s) => s.active && this.matches(s))
      .sort((a, b) => Number(b.id === mine) - Number(a.id === mine) || a.name.localeCompare(b.name));
  });

  protected isMyStore(store: Store): boolean {
    return store.id === (this.auth.user()?.homeStoreId ?? null);
  }

  protected mapsLink(address: string): string {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(address);
  }

  protected hoursOn(store: Store, day: string): string {
    const h = store.hours?.find((x) => x.day === day);
    return h ? formatHours(h) : '';
  }

  protected readonly areas = signal<Area[]>([]);
  protected readonly stores = signal<Store[]>([]);
  protected readonly loading = signal(true);

  /** The Holidays dialog's area (null when closed). */
  protected readonly holidays = signal<{ areaId: number; areaName: string } | null>(null);
  protected readonly holidayStores = computed(() => {
    const h = this.holidays();
    return h ? this.stores().filter((s) => s.areaId === h.areaId) : [];
  });

  protected openHolidays(areaId: number | null, areaName: string): void {
    if (areaId != null) this.holidays.set({ areaId, areaName });
  }
  protected readonly saving = signal(false);
  protected readonly modalOpen = signal(false);
  protected readonly editing = signal<Store | null>(null);
  protected areaFilter: number | null = null;

  protected readonly dayShort = DAY_SHORT;
  protected readonly summarizeWeek = summarizeWeek;
  protected readonly hoursError = hoursError;
  /** The seven days being edited in the form, Monday first. */
  protected hoursRows: DayHours[] = defaultWeek();
  protected hoursTouched = false;
  protected readonly palette = STORE_PALETTE;
  /** Color being edited; null on a new store means "pick one automatically". */
  protected color: string | null = null;

  /** Colors already used by other stores in the area being edited. */
  protected usedColors(): Map<string, string> {
    const areaId = this.form.controls.areaId.value;
    const current = this.editing()?.id;
    const used = new Map<string, string>();
    for (const s of this.stores()) {
      if (s.areaId === areaId && s.id !== current) {
        used.set(s.color.toUpperCase(), s.name);
      }
    }
    return used;
  }

  /** Stores grouped under their area, in area order. */
  protected readonly groups = computed<AreaGroup[]>(() => {
    const byArea = new Map<number, AreaGroup>();
    for (const s of this.stores()) {
      if (!this.matches(s)) continue;
      const g = byArea.get(s.areaId) ?? { areaId: s.areaId, areaName: s.areaName, stores: [], staff: 0 };
      g.stores.push(s);
      g.staff += s.employeeCount;
      byArea.set(s.areaId, g);
    }
    return [...byArea.values()].sort((a, b) => a.areaName.localeCompare(b.areaName));
  });

  protected readonly fieldError = fieldError;

  protected readonly form = this.fb.nonNullable.group({
    areaId: [null as number | null, Validators.required],
    name: ['', [Validators.required, notBlank, Validators.maxLength(100), placeName]],
    code: ['', [Validators.maxLength(12), codeRule]],
    address: ['', [Validators.maxLength(255), safeText]],
    minStaffPerDay: [1, [Validators.required, Validators.min(0), Validators.max(50), wholeNumber]],
    /** Most floaters auto-fill sends here on one day; 0 = no limit. */
    maxFloatersPerDay: [0, [Validators.required, Validators.min(0), Validators.max(50), wholeNumber]],
    /** The store's sub area inside a big area; null = none. */
    subAreaId: [null as number | null],
    active: [true],
  });

  /** An area's sub areas (empty for areas that aren't split). */
  protected subAreasIn(areaId: number | null) {
    return this.areas().find((a) => a.id === areaId)?.subAreas ?? [];
  }

  ngOnInit(): void {
    if (this.auth.isAreaAdmin()) {
      this.api.areas().subscribe((list) => this.areas.set(list));
    }
    this.load();
    // Changes made on another device show up without a refresh.
    this.live.on(['people'], this.destroyRef, () => this.load());
  }

  protected load(): void {
    this.loading.set(true);
    this.api.stores(this.areaFilter).subscribe({
      next: (list) => {
        this.stores.set(list);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  protected openCreate(areaId: number | null = this.areaFilter): void {
    this.editing.set(null);
    this.form.reset({ areaId, name: '', code: '', address: '', minStaffPerDay: 1, maxFloatersPerDay: 0, subAreaId: null, active: true });
    this.hoursRows = defaultWeek();
    this.hoursTouched = false;
    this.color = null;
    this.modalOpen.set(true);
  }

  protected openEdit(store: Store): void {
    this.editing.set(store);
    this.form.reset({
      areaId: store.areaId,
      name: store.name,
      code: store.code ?? '',
      address: store.address ?? '',
      minStaffPerDay: store.minStaffPerDay,
      maxFloatersPerDay: store.maxFloatersPerDay ?? 0,
      subAreaId: store.subAreaId ?? null,
      active: store.active,
    });
    this.hoursRows = WEEK_DAYS.map((day) => {
      const h = store.hours?.find((x) => x.day === day);
      return h
        ? { day, opensAt: hhmm(h.opensAt) || DEFAULT_OPENS, closesAt: hhmm(h.closesAt) || DEFAULT_CLOSES, closed: h.closed,
            minStaff: h.minStaff ?? null }
        : { day, opensAt: DEFAULT_OPENS, closesAt: DEFAULT_CLOSES, closed: false, minStaff: null };
    });
    this.hoursTouched = false;
    this.color = store.color?.toUpperCase() ?? null;
    this.modalOpen.set(true);
  }

  protected save(): void {
    const v = this.form.getRawValue();
    this.hoursTouched = true;
    if (this.form.invalid || v.areaId == null || this.hoursRows.some((h) => hoursError(h) || dayMinError(h.minStaff))) {
      this.form.markAllAsTouched();
      return;
    }
    const body = {
      areaId: Number(v.areaId),
      name: clean(v.name) ?? '',
      code: v.code.trim().toUpperCase() || null,
      address: clean(v.address),
      minStaffPerDay: Number(v.minStaffPerDay),
      maxFloatersPerDay: Number(v.maxFloatersPerDay),
      // 0 = no sub area.
      subAreaId:
        v.subAreaId != null && this.subAreasIn(Number(v.areaId)).some((s) => s.id === Number(v.subAreaId))
          ? Number(v.subAreaId)
          : 0,
      active: v.active,
      hours: this.hoursRows.map((h) => ({
        day: h.day,
        opensAt: h.closed ? null : h.opensAt,
        closesAt: h.closed ? null : h.closesAt,
        closed: h.closed,
        // A day's own minimum only when it differs from the store's usual one.
        minStaff: h.closed || dayMin(h.minStaff) == null || dayMin(h.minStaff) === Number(v.minStaffPerDay) ? null : dayMin(h.minStaff),
      })),
      ...(this.color ? { color: this.color } : {}),
    };
    const current = this.editing();
    const request = current ? this.api.updateStore(current.id, body) : this.api.createStore(body);
    this.saving.set(true);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.modalOpen.set(false);
        this.toast.success(`${saved.name} ${current ? 'updated' : 'added to ' + saved.areaName}.`);
        this.load();
      },
      error: (err) => {
        this.saving.set(false);
        applyServerErrors(this.form, err);
      },
    });
  }

  /** Copies one day's hours to every day of the week. */
  protected copyToAll(from: DayHours): void {
    this.hoursRows = this.hoursRows.map((h) => ({ ...h, opensAt: from.opensAt, closesAt: from.closesAt, closed: from.closed }));
  }

  protected async remove(store: Store): Promise<void> {
    const ok = await this.confirm.ask({
      title: `Delete ${store.name}?`,
      message: `This permanently removes the store from ${store.areaName}.`,
      icon: 'bi-trash',
      tone: 'danger',
      notes: ['Stores with staff or schedule history can only be deactivated (Edit → Active).'],
      confirmText: 'Delete store',
    });
    if (!ok) {
      return;
    }
    this.api.deleteStore(store.id).subscribe(() => {
      this.toast.success(`${store.name} deleted.`);
      this.load();
    });
  }
}

function defaultWeek(): DayHours[] {
  return WEEK_DAYS.map((day) => ({ day, opensAt: DEFAULT_OPENS, closesAt: DEFAULT_CLOSES, closed: false, minStaff: null }));
}

/** A day's minimum from its input: a whole number 0–50, or null when left empty. */
function dayMin(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 && n <= 50 ? n : null;
}

function dayMinError(value: unknown): boolean {
  return value !== null && value !== undefined && value !== '' && dayMin(value) === null;
}
