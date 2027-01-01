import { DestroyRef, Component, OnInit, computed, inject, input, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { Observable, map, of, switchMap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ApiService } from '../../core/api.service';
import { LiveService } from '../../core/live.service';
import { AuthService } from '../../core/auth.service';
import { Area, Credentials, DayOfWeek, Employee, EmployeePageFilter, ROLE_LABELS, isManagerRole, Role, Store, STORE_ROLE_HELP, STORE_ROLE_LABELS, StoreRole, SubAreaRef } from '../../core/models';
import { savePageSize, savedPageSize } from '../../core/paging';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { Modal } from '../../shared/modal';
import { Pagination } from '../../shared/pagination';
import {
  applyServerErrors,
  BIRTH_MAX_AGE,
  BIRTH_MIN_AGE,
  birthDateRule,
  yearsAgo,
  clean,
  codeRule,
  emailRule,
  fieldError,
  formatPhone,
  normalizePhone,
  notBlank,
  personName,
  phoneRule,
  wholeNumber,
} from '../../core/validation';

/** Roles a Market Manager can give in their areas: everything below their own. */
const MARKET_MANAGER_GIVES: Role[] = ['MANAGER', 'AREA_MANAGER', 'TRAINER', 'OPERATIONS', 'EMPLOYEE'];

@Component({
  selector: 'app-employees-page',
  imports: [ReactiveFormsModule, FormsModule, Modal, DatePipe, Pagination],
  templateUrl: './employees-page.html',
})
export class EmployeesPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder);
  protected readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);

  /** Optional ?area= query param, e.g. when arriving from the Areas page. */
  readonly area = input<string>();
  /** Optional ?store= query param, e.g. when arriving from the Stores page. */
  readonly store = input<string>();

  protected readonly roles: Role[] = ['ADMIN', 'MANAGER', 'MARKET_MANAGER', 'AREA_MANAGER', 'OPERATIONS', 'TRAINER', 'EMPLOYEE', 'BACK_OFFICE'];
  /** Choices in the form: a trainee is an employee in training. */
  protected readonly roleChoices: { value: Role | 'TRAINEE'; label: string }[] = [
    { value: 'ADMIN', label: 'Admin' },
    { value: 'MANAGER', label: 'Manager' },
    { value: 'MARKET_MANAGER', label: 'Market Manager (several areas)' },
    { value: 'AREA_MANAGER', label: 'Area Manager (works shifts, views the area)' },
    { value: 'OPERATIONS', label: 'Operations (Work / Off, visits any store)' },
    { value: 'TRAINER', label: 'Trainer (Work / Off, visits any store)' },
    { value: 'EMPLOYEE', label: 'Employee' },
    { value: 'TRAINEE', label: 'Trainee (in training)' },
    { value: 'BACK_OFFICE', label: 'Back office' },
  ];
  protected readonly roleLabels = ROLE_LABELS;
  /** Managers can only switch someone between employee and trainee. */
  protected formRoleChoices(): { value: Role | 'TRAINEE'; label: string }[] {
    if (this.auth.isAdmin()) return this.roleChoices;
    // A Market Manager gives every role below their own; a manager only employee or trainee.
    return this.roleChoices.filter((r) =>
      this.auth.isMarketManager() ? r.value === 'TRAINEE' || MARKET_MANAGER_GIVES.includes(r.value as Role)
        : r.value === 'EMPLOYEE' || r.value === 'TRAINEE');
  }

  /** Managers edit the employees and trainees of their area (not themselves or other managers); admins anyone. */
  protected canEdit(e: Employee): boolean {
    if (this.auth.isAdmin()) return true;
    if (e.id === this.auth.user()?.id) return false;
    if (this.auth.isMarketManager()) return MARKET_MANAGER_GIVES.includes(e.role);
    return this.auth.canManage() && e.role === 'EMPLOYEE';
  }

  protected readonly areas = signal<Area[]>([]);
  protected readonly stores = signal<Store[]>([]);
  /** Filter on home store (null = all). */
  protected readonly storeFilter = signal<number | null>(null);
  protected readonly storeRoles: StoreRole[] = ['PRIMARY', 'SECONDARY', 'FLOATER'];
  protected storeRoleFilter: StoreRole | null = null;
  protected sort: NonNullable<EmployeePageFilter['sort']> = 'name';
  /** Employee id whose home store is being saved, for a spinner on that row. */
  protected readonly movingId = signal<number | null>(null);
  /** The current page of people. */
  protected readonly employees = signal<Employee[]>([]);
  protected readonly loading = signal(true);
  /** Paging: page starts at 0; total counts everyone matching the filters. */
  protected readonly page = signal(0);
  protected readonly pageSize = signal(savedPageSize());
  protected readonly total = signal(0);
  /** Ignores answers to older requests when filters change quickly. */
  private loadSeq = 0;
  protected readonly saving = signal(false);
  protected readonly modalOpen = signal(false);
  protected readonly editing = signal<Employee | null>(null);
  /** One-time temporary password shown after creating an account or resetting it. */
  protected readonly issued = signal<Credentials | null>(null);
  protected readonly copied = signal(false);
  /** New account: also text the set-password link (the admin confirms they agreed to get it by text). */
  protected readonly textLink = signal(true);

  // Filters
  protected areaFilter: number | null = null;
  protected roleFilter: Role | null = null;
  protected statusFilter: 'active' | 'inactive' | 'all' = 'active';
  protected search = '';

  /** Stores to offer in the filter: the selected area's, or all the user can see. */
  protected readonly filterStores = computed(() => {
    const area = this.areaFilterSignal();
    return this.stores().filter((s) => area == null || s.areaId === area);
  });

  /** Mirrors areaFilter so computed values can react to it. */
  private readonly areaFilterSignal = signal<number | null>(null);

  /** True when any filter other than the default "Active" is set, to offer "Clear filters". */
  protected filtered(): boolean {
    return (
      (this.auth.isAdmin() && this.areaFilter != null) ||
      this.storeFilter() != null ||
      this.subAreaFilter() != null ||
      this.roleFilter != null ||
      this.storeRoleFilter != null ||
      this.statusFilter !== 'active' ||
      this.search.trim() !== ''
    );
  }

  protected readonly storeRoleLabels = STORE_ROLE_LABELS;
  protected readonly storeRoleHelp = STORE_ROLE_HELP;

  /** Sign-in needs an email or a phone number. */
  private static readonly emailOrPhone = (g: import('@angular/forms').AbstractControl) => {
    const v = g.value as { email?: string; phone?: string };
    return (v.email ?? '').trim() || (v.phone ?? '').trim() ? null : { emailOrPhone: true };
  };

  protected readonly form = this.fb.nonNullable.group({
    employeeCode: ['', [Validators.required, notBlank, Validators.maxLength(20), codeRule]],
    firstName: ['', [Validators.required, notBlank, Validators.maxLength(60), personName]],
    lastName: ['', [Validators.required, notBlank, Validators.maxLength(60), personName]],
    /** Email or phone (or both): they sign in with either. */
    email: ['', [Validators.maxLength(120), emailRule]],
    phone: ['', [Validators.maxLength(30), phoneRule]],
    role: ['EMPLOYEE' as Role | 'TRAINEE', Validators.required],
    areaId: [null as number | null],
    homeStoreId: [null as number | null],
    /** Their sub area inside a big area; null = none (a floater across the area). */
    subAreaId: [null as number | null],
    /** Managers and Market Managers: also acts as Operations (Work / Off on the schedule, no store). */
    operations: [false],
    /** Employees: any area's manager can bring them in for a day (no home store). */
    universalFloater: [false],
    primaryAtStore: [false],
    workDaysPerWeek: [6, [Validators.required, Validators.min(1), Validators.max(7), wholeNumber]],
    active: [true],
    whatsappOptIn: [false],
    emailOptIn: [true],
    /** 'yyyy-MM-dd' from the date picker; empty = not on file. */
    birthDate: ['', [birthDateRule]],
    /** Stores auto-fill may send them to when they float or cover; none ticked = any store in the area. */
    floatStoreIds: [[] as number[]],
    /** Managers only: works shifts and is on the schedule. */
    onSchedule: [true],
    /** Text-message updates: an admin turns them on once the person agreed. */
    smsOptIn: [false],
  }, { validators: EmployeesPage.emailOrPhone });

  /** Date picker limits, same as the server's. */
  protected readonly birthDateMax = yearsAgo(BIRTH_MIN_AGE);
  protected readonly birthDateMin = yearsAgo(BIRTH_MAX_AGE);

  /** Employee id → days until their birthday, for people with one in the next week (cake icon in the list). */
  protected readonly birthdaySoon = signal<Map<number, number>>(new Map());

  private searchTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    // The email-updates switch only makes sense with an email to send to.
    this.form.controls.email.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.syncEmailOptIn());
    const fromQuery = Number(this.area());
    this.areaFilter = Number.isFinite(fromQuery) && fromQuery > 0 ? fromQuery : null;
    this.areaFilterSignal.set(this.areaFilter);
    const storeFromQuery = Number(this.store());
    this.storeFilter.set(Number.isFinite(storeFromQuery) && storeFromQuery > 0 ? storeFromQuery : null);
    this.api.areas().subscribe((list) => this.areas.set(list));
    this.api.stores().subscribe((list) => this.stores.set(list));
    this.api.upcomingBirthdays(7).subscribe({
      next: (list) => this.birthdaySoon.set(new Map(list.map((b) => [b.employeeId, b.daysUntil]))),
      error: () => this.birthdaySoon.set(new Map()),
    });
    this.load();
    // Changes made on another device show up without a refresh.
    this.live.on(['people'], this.destroyRef, () => this.load());
  }

  protected birthdayTitle(days: number): string {
    return days === 0 ? 'Birthday today!' : days === 1 ? 'Birthday tomorrow' : `Birthday in ${days} days`;
  }

  /** Reloads the current page (after saving, resetting a password, …). */
  protected load(): void {
    const seq = ++this.loadSeq;
    this.loading.set(true);
    this.api
      .employeesPage({
        areaId: this.areaFilter,
        storeId: this.storeFilter(),
        subAreaId: this.subAreaFilter(),
        role: this.roleFilter,
        storeRole: this.storeRoleFilter,
        active: this.statusFilter === 'all' ? null : this.statusFilter === 'active',
        q: this.search.trim() || null,
        sort: this.sort,
        page: this.page(),
        size: this.pageSize(),
      })
      .subscribe({
        next: (result) => {
          if (seq !== this.loadSeq) return;
          // The last person on the last page was removed: step back a page.
          if (result.content.length === 0 && result.page > 0 && result.totalElements > 0) {
            this.page.set(Math.max(0, result.totalPages - 1));
            this.load();
            return;
          }
          this.employees.set(result.content);
          this.total.set(result.totalElements);
          this.loading.set(false);
        },
        error: () => {
          if (seq === this.loadSeq) this.loading.set(false);
        },
      });
  }

  /** A filter changed: start again from the first page. */
  protected applyFilters(): void {
    clearTimeout(this.searchTimer);
    this.page.set(0);
    this.load();
  }

  protected onSearch(): void {
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.applyFilters(), 300);
  }

  protected onStoreFilterChange(storeId: number | null): void {
    this.storeFilter.set(storeId);
    this.applyFilters();
  }

  protected clearFilters(): void {
    if (this.auth.isAdmin()) {
      this.areaFilter = null;
      this.areaFilterSignal.set(null);
    }
    this.storeFilter.set(null);
    this.subAreaFilter.set(null);
    this.roleFilter = null;
    this.storeRoleFilter = null;
    this.statusFilter = 'active';
    this.search = '';
    this.applyFilters();
  }

  protected goToPage(page: number): void {
    this.page.set(page);
    this.load();
    document.querySelector('.employees-card')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  protected changePageSize(size: number): void {
    savePageSize(size);
    this.pageSize.set(size);
    this.applyFilters();
  }

  /** Market Managers: the areas picked in the form (their home area is always theirs too). */
  protected readonly managedPick = signal<number[]>([]);
  protected readonly isManagerRole = isManagerRole;

  protected toggleManagedArea(id: number, on: boolean): void {
    this.managedPick.update((list) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id)));
  }

  protected openCreate(): void {
    this.editing.set(null);
    this.managedPick.set([]);
    this.textLink.set(true);
    this.form.controls.areaId.enable({ emitEvent: false });
    this.form.reset({
      employeeCode: '',
      firstName: '',
      lastName: '',
      email: '',
      phone: '',
      role: 'EMPLOYEE',
      areaId: this.areaFilter,
      homeStoreId: null,
      subAreaId: this.subAreaFilter() || null,
      operations: false,
      universalFloater: false,
      primaryAtStore: false,
      workDaysPerWeek: 6,
      active: true,
      whatsappOptIn: false,
      emailOptIn: true,
      birthDate: '',
      floatStoreIds: [],
      onSchedule: true,
      smsOptIn: false,
    });
    this.saveTried.set(false);
    this.modalOpen.set(true);
  }

  protected openEdit(e: Employee): void {
    this.editing.set(e);
    // A Market Manager's old home area (from before they had none) stays one of their areas.
    this.managedPick.set([...new Set([...(e.managedAreaIds ?? []), ...(e.role === 'MARKET_MANAGER' && e.areaId ? [e.areaId] : [])])]);
    this.form.reset({
      employeeCode: e.employeeCode,
      firstName: e.firstName,
      lastName: e.lastName,
      email: e.email ?? '',
      phone: formatPhone(e.phone),
      role: e.trainee ? 'TRAINEE' : e.role,
      areaId: e.areaId,
      homeStoreId: e.homeStoreId,
      subAreaId: e.subAreaId ?? null,
      operations: !!e.operations,
      universalFloater: !!e.universalFloater,
      primaryAtStore: e.storeRole === 'PRIMARY',
      workDaysPerWeek: e.workDaysPerWeek,
      active: e.active,
      whatsappOptIn: e.whatsappOptIn,
      emailOptIn: e.emailOptIn,
      birthDate: e.birthDate ?? '',
      floatStoreIds: [...(e.floatStoreIds ?? [])],
      onSchedule: e.onSchedule ?? true,
      smsOptIn: e.smsOptIn,
    });
    // Managers keep people in their area: the area can't be changed here.
    if (this.auth.isAreaAdmin()) this.form.controls.areaId.enable({ emitEvent: false });
    else this.form.controls.areaId.disable({ emitEvent: false });
    this.saveTried.set(false);
    this.modalOpen.set(true);
  }

  protected areaRequired(): boolean {
    const role = this.form.controls.role.value;
    return role === 'MANAGER' || role === 'AREA_MANAGER' || role === 'EMPLOYEE' || role === 'TRAINEE' || role === 'OPERATIONS'
      || role === 'TRAINER' || this.formActsAsOps() || this.formMarketOnSchedule();
  }

  /** The form's manager or Market Manager also acts as Operations. */
  protected formActsAsOps(): boolean {
    const v = this.form.controls;
    return (v.role.value === 'MANAGER' || v.role.value === 'MARKET_MANAGER') && v.operations.value;
  }

  /** On the schedule without a store: Operations, or a manager acting as Operations. */
  protected formStoreless(): boolean {
    const role = this.form.controls.role.value;
    return role === 'OPERATIONS' || role === 'TRAINER' || this.formActsAsOps();
  }

  /** A universal floater: an employee with no home store, who any area's manager can bring in. */
  protected formUniversal(): boolean {
    return this.form.controls.role.value === 'EMPLOYEE' && this.form.controls.universalFloater.value;
  }

  /** Other areas a manager can be given to help in: every area but their own (a Market Manager offers theirs). */
  protected helpAreas(): Area[] {
    const own = this.form.controls.areaId.value;
    return this.areas().filter((a) => a.id !== own);
  }

  /** A Market Manager who works shifts: on one area's schedule (on top), at any of its stores. */
  protected formMarketOnSchedule(): boolean {
    const v = this.form.controls;
    return v.role.value === 'MARKET_MANAGER' && !v.operations.value && v.onSchedule.value;
  }

  /** A Market Manager only manages unless switched on; everyone else starts on the schedule. */
  protected onFormRoleChange(): void {
    const role = this.form.controls.role.value;
    if (this.editing()?.role !== role) this.form.controls.onSchedule.setValue(role !== 'MARKET_MANAGER');
  }

  /** An Area Manager: works in a store like an employee, and views the area (or their sub area) and asks its manager for changes. */
  protected formViewOnly(): boolean {
    return this.form.controls.role.value === 'AREA_MANAGER';
  }

  protected save(): void {
    const v = this.form.getRawValue();
    const marketOn = this.formMarketOnSchedule();
    // A Market Manager off the schedule has no home area or store.
    const market = v.role === 'MARKET_MANAGER' && !marketOn;
    const actsAsOps = this.formActsAsOps();
    const storeless = this.formStoreless();
    if (this.form.invalid || (this.areaRequired() && v.areaId == null)
      || (v.role === 'MARKET_MANAGER' && !marketOn && this.managedPick().length === 0)) {
      this.saveTried.set(true);
      this.form.markAllAsTouched();
      return;
    }
    const body = {
      ...v,
      // A trainee is an employee in training.
      role: (v.role === 'TRAINEE' ? 'EMPLOYEE' : v.role) as Role,
      trainee: v.role === 'TRAINEE',
      employeeCode: v.employeeCode.trim().toUpperCase(),
      firstName: clean(v.firstName) ?? '',
      lastName: clean(v.lastName) ?? '',
      email: v.email.trim().toLowerCase() || null,
      phone: normalizePhone(v.phone),
      // No phone, no WhatsApp.
      whatsappOptIn: !!v.phone.trim() && v.whatsappOptIn,
      // A Market Manager has no home area or store.
      // A Market Manager acting as Operations is shown on one area's schedule.
      areaId: (market && !actsAsOps) || v.areaId == null ? null : Number(v.areaId),
      homeStoreId: market || storeless || this.formUniversal() || v.homeStoreId == null ? null : Number(v.homeStoreId),
      operations: actsAsOps,
      universalFloater: this.formUniversal(),
      // 0 = no sub area (a floater across the area).
      subAreaId:
        (market && !actsAsOps) || v.subAreaId == null || !this.subAreasIn(v.areaId).some((s) => s.id === Number(v.subAreaId))
          ? 0
          : Number(v.subAreaId),
      primaryAtStore: !market && !storeless && !this.formUniversal() && v.homeStoreId != null && v.primaryAtStore,
      workDaysPerWeek: Number(v.workDaysPerWeek),
      birthDate: v.birthDate.trim() || null,
      // The home store is always allowed; only other stores are listed.
      floatStoreIds: market || storeless ? [] : v.floatStoreIds.filter((id) => id !== v.homeStoreId),
      // Only managers can be off the schedule; Market Managers never are on it.
      onSchedule: storeless || (!market && ((v.role !== 'MANAGER' && !marketOn) || v.onSchedule)),
      // Agreement to texts is for one number: a new number needs it again.
      smsOptIn: !!v.phone.trim() && v.smsOptIn && !this.phoneChanged(),
    };
    const current = this.editing();
    const saved: Observable<Employee | Credentials> = current
      ? this.api.updateEmployee(current.id, body)
      : this.api.createEmployee(body, this.textLink() && !!body.phone);
    // A Market Manager's areas, and the other areas a manager helps in, are saved right after.
    // An Operations person's or Trainer's other areas are saved the same way.
    const helps = (body.role === 'MANAGER' || body.role === 'OPERATIONS' || body.role === 'TRAINER') && this.auth.isAreaAdmin();
    const areas = this.managedPick().filter((id) => !helps || id !== body.areaId);
    const request = body.role !== 'MARKET_MANAGER' && !helps ? saved : saved.pipe(
      switchMap((result) => {
        const id = 'temporaryPassword' in result ? result.employee.id : result.id;
        return this.api.setManagedAreas(id, areas).pipe(
          map((emp) => ('temporaryPassword' in result ? { ...result, employee: emp } : emp) as Employee | Credentials),
        );
      }),
    );
    this.saving.set(true);
    request.subscribe({
      next: (result) => {
        this.saving.set(false);
        this.modalOpen.set(false);
        if ('temporaryPassword' in result) {
          this.showCredentials(result);
        } else {
          // Show the change right away; the reload below then re-applies filters and order.
          this.employees.update((list) => list.map((x) => (x.id === result.id ? result : x)));
          this.toast.success(`${result.fullName} updated.`);
        }
        this.load();
      },
      error: (err) => {
        this.saving.set(false);
        applyServerErrors(this.form, err);
      },
    });
  }

  protected readonly fieldError = fieldError;
  protected readonly formatPhone = formatPhone;

  /** Neither an email nor a phone, shown once they tried to save. */
  protected signInMissing(): boolean {
    return this.form.hasError('emailOrPhone') && this.saveTried();
  }

  private syncEmailOptIn(): void {
    const optIn = this.form.controls.emailOptIn;
    if (this.hasEmail()) optIn.enable({ emitEvent: false });
    else optIn.disable({ emitEvent: false });
  }

  protected hasEmail(): boolean {
    return !!this.form.controls.email.value.trim();
  }

  /** Save was pressed (problems show from then on). */
  protected readonly saveTried = signal(false);

  /** Shows a typed phone number in the usual format once the field is left, e.g. (619) 555-0142. */
  /** The phone number differs from the one saved (texts need agreeing again for a new number). */
  protected phoneChanged(): boolean {
    const e = this.editing();
    return !!e && normalizePhone(this.form.controls.phone.value) !== (e.phone ?? null);
  }

  /**
   * The text-message switch: an admin can turn it on (the person agreed) when there's a number; anyone who edits
   * can turn it off.
   */
  protected smsSwitchDisabled(): boolean {
    const v = this.form.controls;
    if (!v.phone.value.trim()) {
      return true;
    }
    return !this.auth.isAreaAdmin() && !v.smsOptIn.value;
  }

  protected tidyPhone(): void {
    const c = this.form.controls.phone;
    try {
      const n = normalizePhone(c.value);
      if (n) c.setValue(formatPhone(n));
    } catch {
      // Left as typed; the field shows what's wrong.
    }
  }

  /** Active stores in an area, for the home-store pickers. */
  protected storesIn(areaId: number | null): Store[] {
    return this.stores().filter((s) => s.areaId === areaId && s.active);
  }

  /** An area's sub areas (empty for areas that aren't split). */
  protected subAreasIn(areaId: number | null): SubAreaRef[] {
    return this.areas().find((a) => a.id === areaId)?.subAreas ?? [];
  }

  /** Sub area filter: a sub area's id, 0 = floaters (no sub area), null = everyone. */
  protected readonly subAreaFilter = signal<number | null>(null);

  /** Sub areas to offer in the filter: the chosen area's, or the manager's own area's. */
  protected readonly filterSubAreas = computed(() => {
    const areas = this.areas();
    const area = this.areaFilterSignal() ?? (areas.length === 1 ? areas[0].id : null);
    return areas.find((a) => a.id === area)?.subAreas ?? [];
  });

  protected onSubAreaFilterChange(id: number | null): void {
    this.subAreaFilter.set(id);
    this.applyFilters();
  }

  protected onAreaFilterChange(): void {
    this.areaFilterSignal.set(this.areaFilter);
    this.storeFilter.set(null);
    this.subAreaFilter.set(null);
    this.applyFilters();
  }

  /** Ticks or unticks a store the person may float to. */
  protected toggleFloatStore(storeId: number, on: boolean): void {
    const c = this.form.controls.floatStoreIds;
    const next = new Set(c.value);
    if (on) next.add(storeId);
    else next.delete(storeId);
    c.setValue([...next]);
    c.markAsDirty();
  }

  /** The form's store list follows the chosen area; a store from another area is cleared. */
  protected onFormAreaChange(): void {
    const v = this.form.getRawValue();
    const inArea = new Set(this.storesIn(v.areaId).map((s) => s.id));
    this.form.controls.floatStoreIds.setValue(v.floatStoreIds.filter((id) => inArea.has(id)));
    if (v.homeStoreId != null && !this.storesIn(v.areaId).some((s) => s.id === v.homeStoreId)) {
      this.form.controls.homeStoreId.setValue(null);
    }
    if (v.subAreaId != null && !this.subAreasIn(v.areaId).some((s) => s.id === v.subAreaId)) {
      this.form.controls.subAreaId.setValue(null);
    }
  }

  /** The store's color, for the role chip. */
  protected storeColor(storeId: number | null): string | null {
    return storeId == null ? null : (this.stores().find((x) => x.id === storeId)?.color ?? null);
  }

  /** Switches someone between primary and secondary at their home store, from the list. */
  protected setPrimary(e: Employee, primary: boolean): void {
    if (primary === (e.storeRole === 'PRIMARY')) {
      return;
    }
    this.movingId.set(e.id);
    this.api.changeHomeStore(e.id, e.homeStoreId, primary).subscribe({
      next: (updated) => {
        this.movingId.set(null);
        this.employees.update((list) => list.map((x) => (x.id === updated.id ? updated : x)));
        this.toast.success(
          primary
            ? `${updated.firstName} is now the primary at ${updated.homeStoreName}. Auto-fill will keep them there.`
            : `${updated.firstName} is now a secondary at ${updated.homeStoreName}.`,
        );
      },
      error: () => {
        this.movingId.set(null);
        this.employees.update((list) => [...list]);
      },
    });
  }

  protected readonly weekDays: { value: DayOfWeek; short: string; long: string }[] = [
    { value: 'MONDAY', short: 'M', long: 'Monday' },
    { value: 'TUESDAY', short: 'T', long: 'Tuesday' },
    { value: 'WEDNESDAY', short: 'W', long: 'Wednesday' },
    { value: 'THURSDAY', short: 'T', long: 'Thursday' },
    { value: 'FRIDAY', short: 'F', long: 'Friday' },
    { value: 'SATURDAY', short: 'S', long: 'Saturday' },
    { value: 'SUNDAY', short: 'S', long: 'Sunday' },
  ];
  protected readonly regularSavingId = signal<number | null>(null);

  protected isRegular(e: Employee, day: DayOfWeek): boolean {
    return e.regularDaysOff?.includes(day) ?? false;
  }

  /** Managers set them for their own team (not for themselves); admins for anyone. */
  protected canSetRegular(e: Employee): boolean {
    return this.auth.isAdmin() || (this.auth.canManage() && e.id !== this.auth.user()?.id);
  }

  protected regularNames(e: Employee): string {
    return (e.regularDaysOff ?? []).map((d) => this.weekDays.find((x) => x.value === d)?.long ?? d).join(' and ');
  }

  protected regularTitle(e: Employee, d: { value: DayOfWeek; long: string }): string {
    if (!this.canSetRegular(e)) return this.isRegular(e, d.value) ? `Off every ${d.long}` : d.long;
    return this.isRegular(e, d.value)
      ? `Off every ${d.long}. Click to remove.`
      : `Make ${d.long} a regular day off: it's reserved for ${e.firstName} each week (a manager still approves it).`;
  }

  /** Turns a regular day off on or off; saved right away. */
  protected toggleRegular(e: Employee, day: DayOfWeek): void {
    if (!this.canSetRegular(e)) return;
    const current = e.regularDaysOff ?? [];
    const usual = Math.max(0, 7 - e.workDaysPerWeek);
    let next: DayOfWeek[];
    if (current.includes(day)) {
      next = current.filter((d) => d !== day);
    } else if (current.length < usual) {
      next = [...current, day];
    } else if (usual === 1) {
      // One day off a week: picking another day moves it.
      next = [day];
    } else {
      this.toast.info(`Only ${usual} regular day${usual === 1 ? '' : 's'} off · remove one first.`);
      return;
    }
    this.regularSavingId.set(e.id);
    this.api.setRegularDaysOff(e.id, next).subscribe({
      next: (updated) => {
        this.regularSavingId.set(null);
        this.employees.update((list) => list.map((x) => (x.id === updated.id ? updated : x)));
        this.toast.success(
          updated.regularDaysOff?.length
            ? `${updated.firstName} is now off every ${this.regularNames(updated)}. It's reserved for them each week, waiting for approval.`
            : `${updated.firstName} has no regular day off now; the system picks one each week.`,
        );
      },
      error: () => this.regularSavingId.set(null),
    });
  }

  protected readonly workDayOptions = [1, 2, 3, 4, 5, 6, 7];
  protected readonly workDaysSavingId = signal<number | null>(null);

  /** Admins for anyone; managers for their team (not themselves or an admin). */
  protected canSetWorkDays(e: Employee): boolean {
    return this.auth.isAdmin() || (this.canSetRegular(e) && e.role !== 'ADMIN');
  }

  /** Changes how many days a week someone works; saved right away. */
  protected setWorkDays(e: Employee, value: string | number, select?: HTMLSelectElement): void {
    const days = Number(value);
    if (!this.canSetWorkDays(e) || days === e.workDaysPerWeek || days < 1 || days > 7) return;
    const dropped = (e.regularDaysOff?.length ?? 0) > 7 - days;
    this.workDaysSavingId.set(e.id);
    this.api.setWorkDays(e.id, days).subscribe({
      next: (updated) => {
        this.workDaysSavingId.set(null);
        this.employees.update((list) => list.map((x) => (x.id === updated.id ? updated : x)));
        const off = 7 - days;
        this.toast.success(
          `${updated.firstName} now works ${days} day${days === 1 ? '' : 's'} a week` +
            (off === 0 ? ', with no day off.' : ` (${off} day${off === 1 ? '' : 's'} off).`) +
            (dropped ? ` Regular days off were cut to ${off}.` : ''),
        );
      },
      error: () => {
        this.workDaysSavingId.set(null);
        if (select) select.value = String(e.workDaysPerWeek);
      },
    });
  }

  /** Quick rotation from the list: move someone to another store in their area. */
  protected moveToStore(e: Employee, storeId: number | null): void {
    if (storeId === e.homeStoreId) {
      return;
    }
    this.movingId.set(e.id);
    this.api.changeHomeStore(e.id, storeId).subscribe({
      next: (updated) => {
        this.movingId.set(null);
        this.employees.update((list) => list.map((x) => (x.id === updated.id ? updated : x)));
        this.toast.success(
          updated.homeStoreName
            ? `${updated.fullName} now works at ${updated.homeStoreName}.`
            : `${updated.fullName} has no home store.`,
        );
        this.api.stores().subscribe((list) => this.stores.set(list));
      },
      error: () => {
        this.movingId.set(null);
        // Re-render the select with the unchanged value.
        this.employees.update((list) => [...list]);
      },
    });
  }

  protected async resetPassword(e: Employee): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Reset password?',
      message: `${e.fullName} gets a link to set a new one.`,
      icon: 'bi-key',
      tone: 'warning',
      notes: [`Old password stops working now · link by email${e.smsOptIn ? ' and text' : ''}.`],
      confirmText: 'Reset password',
    });
    if (!ok) {
      return;
    }
    this.api.resetPassword(e.id).subscribe((credentials) => {
      this.showCredentials(credentials);
      this.load();
    });
  }

  protected copyPassword(): void {
    const password = this.issued()?.temporaryPassword;
    if (!password) {
      return;
    }
    navigator.clipboard?.writeText(password).then(
      () => this.copied.set(true),
      () => this.copied.set(false),
    );
  }

  private showCredentials(credentials: Credentials): void {
    this.copied.set(false);
    this.issued.set(credentials);
  }

  protected async deactivate(e: Employee): Promise<void> {
    const ok = await this.confirm.ask({
      title: `Deactivate ${e.fullName}?`,
      message: 'Signed out, can\'t sign in, off new schedules.',
      icon: 'bi-person-dash',
      tone: 'danger',
      notes: ['History stays · reactivate anytime from Edit.'],
      confirmText: 'Deactivate',
    });
    if (!ok) {
      return;
    }
    this.api.deactivateEmployee(e.id).subscribe(() => {
      this.toast.success(`${e.fullName} deactivated.`);
      this.load();
    });
  }
}
