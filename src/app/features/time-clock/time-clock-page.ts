import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { LiveService } from '../../core/live.service';
import { ConfirmService } from '../../core/confirm.service';
import { addDays, formatDay, today } from '../../core/date-utils';
import { Area, BringCandidate, OutReason, PenaltyTotal, StoreLogView, TimeClockDay, TimeClockRow, TimeClockStore, TimeSheetImport } from '../../core/models';
import { addMinutes, companyNow, lateMinutes, money, ruleSummary } from '../../core/late-penalty';
import { downloadBlob, sharePdf } from '../../core/schedule-pdf';
import { formatTime } from '../../core/store-hours';
import { ToastService } from '../../core/toast.service';
import { Modal } from '../../shared/modal';
import { CameraSheet } from './camera-sheet';
import { StoreLog } from './store-log';
import { StoreReport, buildStoreReportPdf, storeReport, storeReportName } from './store-report';
import { buildStoreReportImage } from './store-report-image';

type Filter = 'all' | 'missing' | 'in' | 'late' | 'out';

/** How far ahead the day's schedule can be changed (someone calls in sick for tomorrow). */
const DAYS_AHEAD = 13;

/**
 * Time Clock. Back office staff (and admins) watch the store cameras and clock people in: clocking in is required for
 * everyone on the published schedule, clocking out is optional. When someone can't come in (sick, emergency, no show)
 * they're taken off the day and someone else can cover; the changes go to the team with one tap. The day's sheet
 * downloads as a PDF or a picture to post in the group.
 *
 * Clocking in is two buttons: "On time" (one tap, no time to type) and "Late" (pick how late, or the time they came;
 * the minutes and what they cost by the admin's late penalty rule show before saving).
 */
@Component({
  selector: 'app-time-clock-page',
  imports: [FormsModule, Modal, CameraSheet, StoreLog],
  templateUrl: './time-clock-page.html',
})
export class TimeClockPage implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly live = inject(LiveService);
  private readonly destroyRef = inject(DestroyRef);

  /**
   * Time Clock is the Camera's daily store log now. The older list of clock-ins ('clock') is kept in the page but
   * no longer offered: nothing switches to it.
   */
  protected readonly view = signal<'clock' | 'camera'>('camera');
  /** Camera: the daily store log filled here, or the camera team's Excel sheet uploaded. */
  protected readonly cameraMode = signal<'log' | 'sheet'>('log');
  protected readonly areas = signal<Area[]>([]);
  protected areaId: number | null = null;
  protected readonly date = signal(today());
  protected readonly todayIso = today();
  protected readonly maxDate = addDays(today(), DAYS_AHEAD);
  protected readonly day = signal<TimeClockDay | null>(null);
  protected readonly loading = signal(true);
  protected readonly busy = signal<number | null>(null);
  protected readonly showOthers = signal(false);
  protected readonly search = signal('');
  protected readonly filter = signal<Filter>('all');
  protected readonly pdfBusy = signal<'download' | 'share' | 'image' | null>(null);
  protected readonly money = money;
  protected readonly ruleSummary = ruleSummary;
  protected readonly sending = signal(false);
  protected readonly format = formatDay;
  protected readonly hours = formatTime;

  protected readonly reasons: { value: OutReason; label: string; icon: string }[] = [
    { value: 'SICK', label: 'Sick', icon: 'bi-thermometer-half' },
    { value: 'EMERGENCY', label: 'Emergency', icon: 'bi-exclamation-triangle' },
    { value: 'NO_SHOW', label: 'No show', icon: 'bi-person-x' },
    { value: 'OTHER', label: 'Other', icon: 'bi-three-dots' },
  ];

  /** Editing an entry, or clocking in with a chosen time. */
  protected readonly editOpen = signal(false);
  protected readonly editRow = signal<TimeClockRow | null>(null);
  protected editIn = '';
  protected editOut = '';
  protected editNote = '';

  /** Clocking someone in late: how late, or the time they came. */
  protected readonly lateOpen = signal(false);
  protected readonly lateRow = signal<TimeClockRow | null>(null);
  protected readonly lateTime = signal('');
  protected lateNote = '';
  /** Minutes after opening offered as one-tap choices. */
  protected readonly lateSteps = [5, 10, 15, 20, 30, 45, 60, 90];
  /** What the picked time means: minutes late and what it costs by the rule. */
  protected readonly latePreview = computed(() => {
    const r = this.lateRow();
    const d = this.day();
    if (!r || !d || !this.lateTime()) return null;
    const minutes = lateMinutes(r.opensAt, this.lateTime(), d.graceMinutes);
    // Nothing is charged for this clock-in: the late penalty comes from the camera time (Camera tab).
    return { minutes, penalty: null as number | null };
  });

  /** The late penalty: the rule in force (set in Payroll) and the month's totals. */
  protected readonly penaltyOpen = signal(false);
  protected readonly pMonth = signal(today().slice(0, 7));
  protected readonly pTotals = signal<PenaltyTotal[] | null>(null);
  protected readonly pTotal = computed(() => (this.pTotals() ?? []).reduce((n, p) => n + p.total, 0));
  protected editWaiveNote = '';

  /** Uploading the stores' time clock sheet: what it did (who wasn't found is listed). */
  protected readonly importBusy = signal(false);
  protected readonly importOpen = signal(false);
  protected readonly importResult = signal<TimeSheetImport | null>(null);

  /** Taking someone off the day, with who covers. */
  protected readonly outOpen = signal(false);
  protected readonly outRow = signal<TimeClockRow | null>(null);
  protected readonly outReason = signal<OutReason>('SICK');
  protected outNote = '';
  protected readonly coverId = signal<number | null>(null);
  protected readonly coverSearch = signal('');

  /**
   * Camera: adding who is really working at a store. Anyone in the market can be put there: the store's own area
   * is shown first, another area is one tap away, and typing a name looks in every area.
   */
  protected readonly addOpen = signal(false);
  protected readonly addStore = signal<StoreLogView | null>(null);
  protected readonly addId = signal<number | null>(null);
  protected readonly addSearch = signal('');
  protected readonly addLoading = signal(false);
  protected readonly addSaving = signal(false);
  protected readonly addPeople = signal<BringCandidate[]>([]);
  /** The area whose people are listed; null = every area. Starts on the store's own area. */
  protected readonly addArea = signal<number | null>(null);
  /** The areas to pick from: the store's own first, then the others A to Z. */
  protected readonly addAreas = computed(() => {
    const own = this.addStore()?.areaId ?? null;
    const byId = new Map<number, string>();
    for (const p of this.addPeople()) byId.set(p.areaId, p.areaName);
    return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => Number(b.id === own) - Number(a.id === own) || a.name.localeCompare(b.name));
  });
  protected readonly addChoices = computed(() => {
    const q = this.addSearch().trim().toLowerCase();
    const area = this.addArea();
    // A typed name or NTID is looked for in every area; otherwise the chosen area is listed.
    return this.addPeople().filter((p) =>
      q ? p.name.toLowerCase().includes(q) || p.employeeCode.toLowerCase().includes(q) : area === null || p.areaId === area);
  });

  /** Putting someone to work at a store (added, moved, back on). */
  protected readonly placeOpen = signal(false);
  protected readonly placeRow = signal<TimeClockRow | null>(null);
  protected readonly placeStoreId = signal<number | null>(null);

  protected readonly isFuture = computed(() => this.date() > this.todayIso);
  protected readonly canClock = computed(() => !!this.day()?.canEdit && !this.isFuture());
  protected readonly canChange = computed(() => !!this.day()?.canChange && !!this.day()?.changeable);

  private readonly matches = (r: TimeClockRow) => {
    const q = this.search().trim().toLowerCase();
    return !q || r.name.toLowerCase().includes(q) || r.employeeCode.toLowerCase().includes(q);
  };

  /** Scheduled people, filtered, grouped by store (with the store's hours and staffing). */
  protected readonly groups = computed(() => {
    const d = this.day();
    if (!d) return [];
    const f = this.filter();
    if (f === 'out') return [];
    const rows = d.rows
      .filter(this.matches)
      .filter((r) => (f === 'missing' ? r.missing : f === 'in' ? !!r.clockIn : f === 'late' ? r.minutesLate > 0 : true));
    const byName = new Map(d.stores.map((s) => [s.name, s]));
    const map = new Map<string, { store: string; color: string | null; info: TimeClockStore | null; rows: TimeClockRow[] }>();
    for (const r of rows) {
      const key = r.storeName ?? 'No store';
      if (!map.has(key)) map.set(key, { store: key, color: r.storeColor, info: byName.get(key) ?? null, rows: [] });
      map.get(key)!.rows.push(r);
    }
    return [...map.values()];
  });

  /** Open stores in view with nobody scheduled (everyone there is out). */
  protected readonly emptyStores = computed(() => {
    const d = this.day();
    if (!d || this.filter() !== 'all' || this.search()) return [];
    const used = new Set(d.rows.map((r) => r.storeId));
    return d.stores.filter((s) => s.open && !used.has(s.id) && d.out.some((o) => o.areaId === s.areaId));
  });

  protected readonly outRows = computed(() => (this.day()?.out ?? []).filter(this.matches));

  protected readonly otherRows = computed(() => (this.day()?.others ?? []).filter(this.matches));

  /** Who can cover: same area; people off first, then people working at another store. */
  protected readonly coverChoices = computed(() => {
    const d = this.day();
    const r = this.outRow();
    if (!d || !r) return [];
    const q = this.coverSearch().trim().toLowerCase();
    const ok = (x: TimeClockRow) =>
      x.employeeId !== r.employeeId &&
      x.areaId === r.areaId &&
      (!q || x.name.toLowerCase().includes(q) || x.employeeCode.toLowerCase().includes(q));
    const off = d.others.filter((x) => ok(x) && !x.clockIn).map((x) => ({ row: x, where: null as string | null }));
    const working = d.rows
      .filter((x) => ok(x) && x.storeId !== r.storeId && !x.clockIn)
      .map((x) => ({ row: x, where: x.storeName }));
    return [...off, ...working];
  });

  /** Stores the person can be put at (their area). */
  protected readonly placeStores = computed(() => {
    const d = this.day();
    const r = this.placeRow();
    if (!d || !r) return [];
    return d.stores.filter((s) => s.areaId === r.areaId);
  });

  ngOnInit(): void {
    this.api.areas().subscribe((list) => this.areas.set(list.filter((a) => a.active)));
    this.load();
    // Another screen clocked someone in or changed the day: show it here too (unless a dialog is open).
    this.live.on(['timeclock', 'people', 'schedule'], this.destroyRef, () => {
      if (!this.editOpen() && !this.outOpen() && !this.placeOpen() && !this.lateOpen() && !this.penaltyOpen() && !this.importOpen() && !this.addOpen()) this.load();
    });
  }

  protected load(): void {
    this.loading.set(true);
    this.api.timeClock(this.areaId, this.date()).subscribe({
      next: (d) => {
        this.day.set(d);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  protected shiftDay(days: number): void {
    this.setDate(addDays(this.date(), days));
  }

  protected setDate(value: string): void {
    if (!value || value > this.maxDate) return;
    this.date.set(value);
    this.load();
  }

  protected areaName(): string | null {
    return this.areaId == null ? null : (this.areas().find((a) => a.id === this.areaId)?.name ?? null);
  }

  /** "10:02 AM" from "10:02:00". */
  protected time(t: string | null): string {
    if (!t) return '';
    const [h, m] = t.split(':').map(Number);
    const suffix = h < 12 ? 'AM' : 'PM';
    return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${suffix}`;
  }

  protected initials(name: string): string {
    return name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]!.toUpperCase())
      .join('');
  }

  protected isManager(r: TimeClockRow): boolean {
    return r.role === 'MANAGER' || r.role === 'MARKET_MANAGER';
  }

  // ---------- Clock in / out ----------

  /**
   * On time: one tap, nothing to type. The time kept is the store's opening time (or now, today, when the store
   * isn't open yet), so nobody on time ever shows as late.
   */
  protected onTime(r: TimeClockRow): void {
    const opens = r.opensAt?.slice(0, 5) ?? null;
    const isToday = !!this.day()?.today;
    if (!opens && !isToday) {
      this.openEdit(r);
      return;
    }
    const time = !opens || (isToday && companyNow() < opens) ? null : opens;
    this.busy.set(r.employeeId);
    this.api.clockIn({ employeeId: r.employeeId, date: this.date(), time, storeId: r.storeId }).subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success(`${r.name} · on time`);
        this.load();
      },
      error: () => this.busy.set(null),
    });
  }

  /** Late: pick how late (or the time they came). Starts at now, today; someone with no store hours types the time. */
  protected openLate(r: TimeClockRow): void {
    if (!r.opensAt) {
      this.openEdit(r);
      return;
    }
    const d = this.day();
    const now = companyNow();
    const first = addMinutes(r.opensAt, (d?.graceMinutes ?? 0) + 1);
    this.lateRow.set(r);
    this.lateTime.set(d?.today && now > first ? now : first);
    this.lateNote = '';
    this.lateOpen.set(true);
  }

  protected setLateStep(minutes: number): void {
    const r = this.lateRow();
    if (r?.opensAt) this.lateTime.set(addMinutes(r.opensAt, minutes));
  }

  protected isLateStep(minutes: number): boolean {
    const r = this.lateRow();
    return !!r?.opensAt && this.lateTime() === addMinutes(r.opensAt, minutes);
  }

  protected saveLate(): void {
    const r = this.lateRow();
    if (!r || !this.lateTime()) return;
    this.busy.set(r.employeeId);
    this.api
      .clockIn({ employeeId: r.employeeId, date: this.date(), time: this.lateTime(), storeId: r.storeId, note: this.lateNote || null })
      .subscribe({
        next: (row) => {
          this.busy.set(null);
          this.lateOpen.set(false);
          this.toast.success(row.minutesLate > 0 ? `${r.name} · ${row.minutesLate} min late` : `${r.name} · in ${this.time(row.clockIn)}`);
          this.load();
        },
        error: () => this.busy.set(null),
      });
  }

  /** Admins: excuse this late penalty (it stays on record, not counted), or charge it again. */
  protected togglePenalty(r: TimeClockRow): void {
    // The penalty is on the camera entry of the day.
    if (r.cameraEntryId == null || r.penalty == null) return;
    const waive = !r.penaltyWaived;
    this.api.waivePenalty(r.cameraEntryId, waive, waive ? this.editWaiveNote || null : null).subscribe((row) => {
      this.editRow.set({ ...r, penaltyWaived: row.penaltyWaived, penaltyNote: row.penaltyNote });
      this.toast.success(waive ? `${r.name} · penalty excused` : `${r.name} · penalty charged`);
      this.load();
    });
  }

  // ---------- Upload the time clock sheet ----------

  /**
   * Clocks in everyone on the stores' time clock sheet for the day in view (NTID and clock-in time only). People who
   * aren't on the sheet stay empty, to be clocked in by hand; people already clocked in are left as they were.
   */
  protected uploadSheet(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = ''; // so the same file can be picked again
    if (!file || this.importBusy()) return;
    this.importBusy.set(true);
    this.api.importTimeSheet(this.date(), file).subscribe({
      next: (result) => {
        this.importBusy.set(false);
        this.importResult.set(result);
        this.importOpen.set(true);
        this.load();
      },
      error: () => this.importBusy.set(false),
    });
  }

  // ---------- Late penalty: the rule and the month ----------

  protected openPenalty(): void {
    this.pMonth.set(this.date().slice(0, 7));
    this.penaltyOpen.set(true);
    this.loadPenalties();
  }

  protected setPenaltyMonth(month: string): void {
    if (!month) return;
    this.pMonth.set(month);
    this.loadPenalties();
  }

  private loadPenalties(): void {
    this.pTotals.set(null);
    const month = this.pMonth();
    this.api.penalties(this.areaId, month).subscribe({
      next: (list) => {
        if (this.pMonth() === month) this.pTotals.set(list);
      },
      error: () => this.pTotals.set([]),
    });
  }

  protected clockOutNow(r: TimeClockRow): void {
    if (r.entryId == null) return;
    if (!this.day()?.today) {
      this.openEdit(r);
      return;
    }
    this.busy.set(r.employeeId);
    this.api.clockOut(r.entryId, null).subscribe({
      next: (row) => {
        this.busy.set(null);
        this.toast.success(`${r.name} · out ${this.time(row.clockOut)}`);
        this.load();
      },
      error: () => this.busy.set(null),
    });
  }

  /** Clock in with a chosen time, or correct an entry. */
  protected openEdit(r: TimeClockRow): void {
    this.editRow.set(r);
    this.editIn = (r.clockIn ?? r.opensAt ?? '').slice(0, 5);
    this.editOut = (r.clockOut ?? '').slice(0, 5);
    this.editNote = r.note ?? '';
    this.editWaiveNote = r.penaltyNote ?? '';
    this.editOpen.set(true);
  }

  protected saveEdit(): void {
    const r = this.editRow();
    if (!r || !this.editIn) return;
    const done = (msg: string) => {
      this.editOpen.set(false);
      this.toast.success(msg);
      this.load();
    };
    if (r.entryId == null) {
      this.api
        .clockIn({ employeeId: r.employeeId, date: this.date(), time: this.editIn, storeId: r.storeId, note: this.editNote || null })
        .subscribe((row) => {
          if (this.editOut && row.entryId != null) {
            this.api.clockOut(row.entryId, this.editOut).subscribe(() => done(`${r.name} · in and out`));
          } else {
            done(`${r.name} · in ${this.time(row.clockIn)}`);
          }
        });
    } else {
      this.api
        .correctTime(r.entryId, { clockIn: this.editIn, clockOut: this.editOut || null, note: this.editNote || null })
        .subscribe(() => done(`${r.name} · times saved`));
    }
  }

  protected async remove(r: TimeClockRow): Promise<void> {
    if (r.entryId == null) return;
    const ok = await this.confirm.ask({
      title: `Remove ${r.name}'s clock-in?`,
      message: 'Only if it was a mistake.',
      icon: 'bi-trash',
      tone: 'danger',
      confirmText: 'Remove',
    });
    if (!ok) return;
    this.api.deleteTime(r.entryId).subscribe(() => {
      this.editOpen.set(false);
      this.toast.success('Clock-in removed.');
      this.load();
    });
  }

  // ---------- Changing who works ----------

  protected openOut(r: TimeClockRow): void {
    this.outRow.set(r);
    this.outReason.set('SICK');
    this.outNote = '';
    this.coverId.set(null);
    this.coverSearch.set('');
    this.outOpen.set(true);
  }

  protected saveOut(): void {
    const r = this.outRow();
    if (!r) return;
    const cover = this.coverId();
    this.api
      .markOut({ employeeId: r.employeeId, date: this.date(), reason: this.outReason(), coverEmployeeId: cover, note: this.outNote || null })
      .subscribe(() => {
        this.outOpen.set(false);
        const by = cover ? this.coverChoices().find((c) => c.row.employeeId === cover)?.row.name : null;
        this.toast.success(by ? `${r.name} out · ${by} covers` : `${r.name} out`);
        this.load();
      });
  }

  /** Add to a store (from "Not on the schedule"), move to another store, or back on after being marked out. */
  protected openPlace(r: TimeClockRow, storeId: number | null = null): void {
    this.placeRow.set(r);
    this.placeStoreId.set(storeId ?? (r.scheduled ? null : r.homeStoreId));
    this.placeOpen.set(true);
  }

  protected savePlace(): void {
    const r = this.placeRow();
    const storeId = this.placeStoreId();
    if (!r || storeId == null) return;
    this.api.placeOnDay({ employeeId: r.employeeId, date: this.date(), storeId }).subscribe(() => {
      this.placeOpen.set(false);
      const store = this.day()?.stores.find((s) => s.id === storeId)?.name ?? '';
      this.toast.success(`${r.name} · ${store}`);
      this.load();
    });
  }

  /** Camera: someone else is working at this store. Pick who (from any area); the published schedule changes with it. */
  protected openAdd(store: StoreLogView): void {
    this.addStore.set(store);
    this.addId.set(null);
    this.addSearch.set('');
    this.addArea.set(store.areaId);
    this.addPeople.set([]);
    this.addLoading.set(true);
    this.addOpen.set(true);
    this.api.bringCandidates(store.storeId, this.date()).subscribe({
      next: (list) => {
        if (this.addStore()?.storeId !== store.storeId) return;
        this.addPeople.set(list);
        this.addLoading.set(false);
      },
      error: () => this.addLoading.set(false),
    });
  }

  protected saveAdd(): void {
    const store = this.addStore();
    const who = this.addPeople().find((p) => p.employeeId === this.addId());
    if (!store || !who || this.addSaving()) return;
    this.addSaving.set(true);
    this.api.bringToStore({ employeeId: who.employeeId, date: this.date(), storeId: store.storeId }).subscribe({
      next: () => {
        this.addSaving.set(false);
        this.addOpen.set(false);
        this.toast.success(who.sameArea ? `${who.name} · ${store.storeName}` : `${who.name} · ${store.storeName} (from ${who.areaName})`);
        this.load();
      },
      error: () => this.addSaving.set(false),
    });
  }

  /** Camera: someone brought in from another area by mistake goes back (they count at home again). */
  protected async sendBack(r: TimeClockRow): Promise<void> {
    const ok = await this.confirm.ask({
      title: 'Send back?',
      message: `${r.name} goes back to ${r.areaName ?? 'their area'} for this day.`,
      icon: 'bi-arrow-return-left',
      confirmText: 'Send back',
    });
    if (!ok) return;
    this.api.sendBackFromStore(r.employeeId, this.date()).subscribe(() => {
      this.toast.success(`${r.name} · sent back`);
      this.load();
    });
  }

  /** Back on at their home store in one tap (taken off by mistake, or feeling better). */
  protected backOn(r: TimeClockRow): void {
    const home = this.day()?.stores.find((s) => s.id === r.homeStoreId && s.open);
    if (!home) {
      this.openPlace(r);
      return;
    }
    this.busy.set(r.employeeId);
    this.api.placeOnDay({ employeeId: r.employeeId, date: this.date(), storeId: home.id }).subscribe({
      next: () => {
        this.busy.set(null);
        this.toast.success(`${r.name} · back at ${home.name}`);
        this.load();
      },
      error: () => this.busy.set(null),
    });
  }

  /** Sends the changes to the people whose days changed. */
  protected async publish(): Promise<void> {
    const d = this.day();
    if (!d || !d.pendingChanges || this.sending()) return;
    const ok = await this.confirm.ask({
      title: 'Send changes?',
      message: `${d.pendingChanges} ${d.pendingChanges === 1 ? 'person gets' : 'people get'} their new schedule.`,
      icon: 'bi-send',
      confirmText: 'Send',
    });
    if (!ok) return;
    this.sending.set(true);
    this.api.publishDayChanges(this.areaId, this.date()).subscribe({
      next: (res) => {
        this.sending.set(false);
        this.toast.success(`Sent to ${res.people} ${res.people === 1 ? 'person' : 'people'}`);
        this.load();
      },
      error: () => this.sending.set(false),
    });
  }

  // ---------- PDF ----------

  /**
   * The day's store report, for the area in view: a card per store with who the camera showed (in, out, uniform)
   * and the cleaning, inventory and deposit. The logs are read again first, so the report is what is saved.
   */
  private async report(): Promise<StoreReport> {
    const logs = await firstValueFrom(this.api.storeLogs(this.areaId, this.date()));
    return storeReport(this.date(), logs, this.day(), this.areaName());
  }

  protected async downloadPdf(): Promise<void> {
    if (!this.day() || this.pdfBusy()) return;
    this.pdfBusy.set('download');
    try {
      const report = await this.report();
      await downloadBlob(await buildStoreReportPdf(report), storeReportName(report, 'pdf'));
    } catch {
      this.toast.error("Couldn't create the PDF. Please try again.");
    } finally {
      this.pdfBusy.set(null);
    }
  }

  /** The report as one picture: easier to save and post in a chat than a PDF. */
  protected async downloadImage(): Promise<void> {
    if (!this.day() || this.pdfBusy()) return;
    this.pdfBusy.set('image');
    try {
      const report = await this.report();
      await downloadBlob(await buildStoreReportImage(report), storeReportName(report, 'png'));
    } catch {
      this.toast.error("Couldn't create the image. Please try again.");
    } finally {
      this.pdfBusy.set(null);
    }
  }

  /** Share sheet with the PDF (WhatsApp, Mail…); downloads it where sharing files isn't possible. */
  protected async sharePdf(): Promise<void> {
    if (!this.day() || this.pdfBusy()) return;
    this.pdfBusy.set('share');
    try {
      const report = await this.report();
      const blob = await buildStoreReportPdf(report);
      const name = storeReportName(report, 'pdf');
      if ((await sharePdf(blob, name, `Store report · ${report.area} · ${formatDay(report.date, { weekday: 'short', month: 'short', day: 'numeric' })}`)) === 'unsupported') {
        await downloadBlob(blob, name);
        this.toast.info('PDF downloaded. Attach it to your message.');
      }
    } catch {
      this.toast.error("Couldn't share the PDF. Try Download instead.");
    } finally {
      this.pdfBusy.set(null);
    }
  }
}
