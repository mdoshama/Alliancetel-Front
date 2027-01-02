import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { today } from '../../core/date-utils';
import { StoreLogView, TimeClockDay, TimeClockRow } from '../../core/models';
import { money } from '../../core/late-penalty';
import { formatTime } from '../../core/store-hours';
import { ToastService } from '../../core/toast.service';

type Show = 'all' | 'todo' | 'done';
/** The checks that are a time, with "Not done" where the camera may show it never happened. */
type TimeCheck = 'opened' | 'cleaning' | 'inventory' | 'deposit' | 'closed';

const CHECKS: { id: TimeCheck; label: string; icon: string; canSkip: boolean }[] = [
  { id: 'opened', label: 'Opened', icon: 'bi-door-open', canSkip: false },
  { id: 'cleaning', label: 'Cleaning', icon: 'bi-stars', canSkip: true },
  { id: 'inventory', label: 'Inventory', icon: 'bi-box-seam', canSkip: true },
  { id: 'deposit', label: 'Deposit', icon: 'bi-safe', canSkip: true },
  { id: 'closed', label: 'Closed', icon: 'bi-door-closed', canSkip: false },
];
/** How many checks a store has in all (the five times and the uniform). */
const TOTAL = 6;

/**
 * Time Clock › Camera: the daily store log. Back office watches each store's cameras and fills one card per store
 * here, in place of the camera team's Excel sheet: who came in and left (the camera time, kept apart from the
 * person's own clock-in by NTID, and where the late penalty comes from), when the
 * store opened and closed, cleaning, inventory, deposit and the uniform. When the person on camera isn't the one
 * scheduled, they are swapped from the card too, which changes the published schedule. Every field saves as soon
 * as it is left; a count on each card shows what is still missing.
 */
@Component({
  selector: 'app-store-log',
  imports: [FormsModule],
  styles: `
    .sl-people { border-bottom: 1px solid var(--at-hairline, var(--at-border)); }
    .sl-person { flex-wrap: wrap; }
    .sl-times { display: flex; align-items: center; gap: 0.5rem; }
    .sl-field { display: flex; flex-direction: column; gap: 0.15rem; }
    .sl-field > span { font-size: 0.7rem; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; color: var(--at-muted); }
    .sl-time { width: 124px; }
    .sl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(172px, 1fr)); gap: 0.6rem; padding: 0.85rem 1rem; }
    .sl-tile { display: flex; flex-direction: column; gap: 0.45rem; padding: 0.7rem; border-radius: 0.9rem;
      border: 1.5px solid var(--at-hairline, rgba(120, 120, 128, 0.25)); background: var(--bs-body-bg, #fff); }
    .sl-tile.is-done { border-color: var(--at-green, #248a3d); background: rgba(36, 138, 61, 0.06); }
    .sl-tile.is-no { border-color: var(--at-red, #ff3b30); background: rgba(255, 59, 48, 0.06); }
    .sl-tile-head { display: flex; align-items: center; gap: 0.4rem; font-weight: 700; }
    .sl-tile-head .bi-check-circle-fill { color: var(--at-green, #248a3d); }
    .sl-tile-head .bi-x-circle-fill { color: var(--at-red, #ff3b30); }
    .sl-skip { border-radius: 999px; font-weight: 600; font-size: 0.8rem; padding: 0.2rem 0.6rem; }
    .sl-uniform { display: flex; gap: 0.4rem; }
    .sl-uniform .btn { flex: 1 1 0; border-radius: 999px; font-weight: 700; }
    .sl-note { padding: 0 1rem 0.9rem; }
    .sl-wide { grid-column: 1 / -1; }
  `,
  template: `
    @if (loading() && !logs().length) {
      <div class="card tc-card"><div class="empty-state"><div class="spinner-border text-primary"></div></div></div>
    } @else {
      <!-- Totals (tap to filter) -->
      <div class="tc-stats">
        <button type="button" class="tc-stat" [class.active]="show() === 'all'" (click)="show.set('all')">
          <span class="tc-stat-value">{{ logs().length }}</span><span class="tc-stat-label"><i class="bi bi-shop"></i> Stores</span>
        </button>
        <button type="button" class="tc-stat is-green" [class.active]="show() === 'done'" (click)="show.set('done')">
          <span class="tc-stat-value">{{ doneCount() }}</span><span class="tc-stat-label"><i class="bi bi-check-circle-fill"></i> Complete</span>
        </button>
        <button type="button" class="tc-stat is-red" [class.active]="show() === 'todo'" (click)="show.set('todo')">
          <span class="tc-stat-value">{{ logs().length - doneCount() }}</span><span class="tc-stat-label"><i class="bi bi-hourglass-split"></i> To fill</span>
        </button>
      </div>

      @for (s of shown(); track s.storeId) {
        <section class="card tc-card" [style.--store-color]="s.storeColor">
          <header class="tc-store-head">
            <span class="tc-store-dot"></span>
            <span class="tc-store-name">{{ s.storeName }}</span>
            @if (s.opensAt) { <span class="tc-muted">{{ hours(s.opensAt) }}–{{ hours(s.closesAt) }}</span> }
            @if (!s.open) { <span class="tc-pill is-gray">Closed today</span> }
            @if (areaId() === null && s.areaName) { <span class="tc-muted d-none d-md-inline">{{ s.areaName }}</span> }
            <span class="ms-auto d-inline-flex align-items-center gap-2">
              @if (saving() === s.storeId) { <span class="spinner-border spinner-border-sm text-secondary"></span> }
              @else if (savedId() === s.storeId) { <i class="bi bi-cloud-check text-success" title="Saved"></i> }
              <span class="tc-pill" [class.is-green]="s.done === total" [class.is-gray]="s.done !== total">{{ s.done }}/{{ total }}</span>
            </span>
          </header>

          <!-- Who came in and left -->
          @if (peopleAt(s.storeId); as people) {
            @if (people.length || (canChange() && s.open)) {
              <div class="sl-people">
                @for (r of people; track r.employeeId) {
                  <div class="tc-row sl-person">
                    <span class="tc-avatar" [class.is-off]="!r.cameraIn">{{ initials(r.name) }}</span>
                    <div class="tc-who">
                      <div class="tc-name">{{ r.name }}</div>
                      <div class="tc-tags">
                        @if (r.cameraIn && r.cameraLate > 0) {
                          <span class="tc-pill is-amber">{{ r.cameraLate }} min late</span>
                          @if (r.penalty !== null) { <span class="tc-pill" [class.is-red]="!r.penaltyWaived" [class.is-gray]="r.penaltyWaived" [class.tc-excused]="r.penaltyWaived">{{ money(r.penalty) }}</span> }
                        }
                        @else if (r.cameraIn) { <span class="tc-pill is-green">On time</span> }
                        @else { <span class="tc-pill is-gray">Not seen yet</span> }
                        <!-- Their own clock-in by NTID, for comparison only -->
                        @if (r.clockIn) { <span class="tc-muted" title="Their own clock-in (NTID)"><i class="bi bi-person-badge"></i> {{ hours(r.clockIn) }}</span> }
                        @if (r.dayNote) { <span class="tc-pill is-blue"><i class="bi bi-arrow-left-right"></i> {{ r.dayNote }}</span> }
                      </div>
                    </div>
                    <div class="sl-times">
                      <label class="sl-field"><span>In</span>
                        <input #inEl type="time" class="form-control sl-time" [value]="hm(r.cameraIn)" [disabled]="!canEdit() || busyPerson() === r.employeeId"
                               (blur)="setIn(r, inEl)" (keydown.enter)="inEl.blur()" [attr.aria-label]="'Camera in, ' + r.name" />
                      </label>
                      <label class="sl-field"><span>Out</span>
                        <input #outEl type="time" class="form-control sl-time" [value]="hm(r.cameraOut)" [disabled]="!canEdit() || !r.cameraIn || busyPerson() === r.employeeId"
                               (blur)="setOut(r, outEl)" (keydown.enter)="outEl.blur()" [attr.aria-label]="'Camera out, ' + r.name" />
                      </label>
                      <!-- Not coming (off, sick, no show): take them off the day and pick who covers -->
                      @if (canChange() && r.scheduled && !r.clockIn && !r.cameraIn) {
                        <button type="button" class="btn tc-icon-btn text-danger align-self-end" title="Not coming · who covers?" [attr.aria-label]="r.name + ' is not coming'"
                                (click)="out.emit(r)"><i class="bi bi-person-x"></i></button>
                      }
                    </div>
                  </div>
                }
                @if (canChange() && s.open) {
                  <div class="tc-row">
                    <button type="button" class="btn btn-outline-primary rounded-pill fw-semibold" (click)="add.emit(s)">
                      <i class="bi bi-person-plus me-1"></i>Add who is working here
                    </button>
                  </div>
                }
              </div>
            }
          }

          <!-- What the camera shows for the store -->
          <div class="sl-grid">
            @for (c of checks; track c.id) {
              <div class="sl-tile" [class.is-done]="!!timeOf(s, c.id)" [class.is-no]="skipped(s, c.id)">
                <div class="sl-tile-head">
                  <i class="bi" [class]="c.icon"></i><span>{{ c.label }}</span>
                  @if (timeOf(s, c.id)) { <i class="bi bi-check-circle-fill ms-auto"></i> }
                  @else if (skipped(s, c.id)) { <i class="bi bi-x-circle-fill ms-auto"></i> }
                </div>
                <input #timeEl type="time" class="form-control" [value]="hm(timeOf(s, c.id))" [disabled]="!canEdit() || skipped(s, c.id)"
                       (blur)="setTime(s, c.id, timeEl.value)" (keydown.enter)="timeEl.blur()" [attr.aria-label]="c.label + ', ' + s.storeName" />
                @if (c.canSkip) {
                  <button type="button" class="btn sl-skip" [class.btn-danger]="skipped(s, c.id)" [class.btn-outline-secondary]="!skipped(s, c.id)"
                          [disabled]="!canEdit()" (click)="toggleSkip(s, c.id)">Not done</button>
                }
              </div>
            }
            <div class="sl-tile" [class.is-done]="s.uniformOk === true" [class.is-no]="s.uniformOk === false">
              <div class="sl-tile-head"><i class="bi bi-person-badge"></i><span>Uniform</span></div>
              <div class="sl-uniform">
                <button type="button" class="btn" [class.btn-success]="s.uniformOk === true" [class.btn-outline-secondary]="s.uniformOk !== true"
                        [disabled]="!canEdit()" (click)="setUniform(s, true)" aria-label="Uniform right"><i class="bi bi-check-lg"></i></button>
                <button type="button" class="btn" [class.btn-danger]="s.uniformOk === false" [class.btn-outline-secondary]="s.uniformOk !== false"
                        [disabled]="!canEdit()" (click)="setUniform(s, false)" aria-label="Uniform wrong"><i class="bi bi-x-lg"></i></button>
              </div>
              @if (s.uniformOk === false) {
                <input #uniEl type="text" class="form-control" maxlength="120" placeholder="What was wrong" [value]="s.uniformNote ?? ''" [disabled]="!canEdit()"
                       (change)="patch(s, { uniformNote: uniEl.value.trim() || null })" aria-label="What was wrong with the uniform" />
              }
            </div>
          </div>
          <div class="sl-note d-flex flex-wrap align-items-center gap-3">
            <input #noteEl type="text" class="form-control flex-fill" style="min-width: 200px" maxlength="255" placeholder="Note" [value]="s.note ?? ''" [disabled]="!canEdit()"
                   (change)="patch(s, { note: noteEl.value.trim() || null })" [attr.aria-label]="'Note, ' + s.storeName" />
            <label class="form-check form-switch m-0 d-inline-flex align-items-center gap-2">
              <input type="checkbox" class="form-check-input m-0" [checked]="s.cameraOffline" [disabled]="!canEdit()" (change)="patch(s, { cameraOffline: !s.cameraOffline })" />
              <span class="fw-semibold"><i class="bi bi-camera-video-off"></i> Camera offline</span>
            </label>
          </div>
        </section>
      } @empty {
        <div class="card tc-card"><div class="empty-state"><i class="bi bi-shop"></i>{{ logs().length ? 'Nothing here' : 'No stores' }}</div></div>
      }
    }
  `,
})
export class StoreLog {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  /** The page's area filter; null = every area. */
  readonly areaId = input.required<number | null>();
  readonly date = input.required<string>();
  /** The day's clock-ins (from the page), for who came in and left at each store. */
  readonly day = input<TimeClockDay | null>(null);
  /** Who works that day can be changed from here (today or later, on a published schedule). */
  readonly canChange = input(false);
  /** A clock-in or clock-out was saved: the page should load the day again. */
  readonly changed = output<void>();
  /** Someone scheduled here isn't coming: the page asks why and who covers (the published schedule changes). */
  readonly out = output<TimeClockRow>();
  /** Someone else is working at this store: the page asks who (the published schedule changes). */
  readonly add = output<StoreLogView>();

  protected readonly checks = CHECKS;
  protected readonly total = TOTAL;
  protected readonly hours = formatTime;
  protected readonly money = money;
  protected readonly logs = signal<StoreLogView[]>([]);
  protected readonly loading = signal(true);
  protected readonly show = signal<Show>('all');
  protected readonly saving = signal<number | null>(null);
  protected readonly savedId = signal<number | null>(null);
  protected readonly busyPerson = signal<number | null>(null);

  /** Back office and admins fill it, for today and earlier days. */
  protected readonly canEdit = computed(() => !!this.day()?.canEdit && this.date() <= today());
  protected readonly doneCount = computed(() => this.logs().filter((s) => s.done === TOTAL).length);
  protected readonly shown = computed(() => {
    const show = this.show();
    return this.logs().filter((s) => show === 'all' || (show === 'done') === (s.done === TOTAL));
  });
  /** Who works at each store that day, and anyone else clocked in there. */
  private readonly byStore = computed(() => {
    const map = new Map<number, TimeClockRow[]>();
    const d = this.day();
    for (const r of [...(d?.rows ?? []), ...(d?.others ?? []).filter((o) => !!o.clockIn || !!o.cameraIn)]) {
      if (r.storeId === null) continue;
      if (!map.has(r.storeId)) map.set(r.storeId, []);
      map.get(r.storeId)!.push(r);
    }
    return map;
  });

  constructor() {
    effect(() => {
      this.areaId();
      this.date();
      untracked(() => this.load());
    });
  }

  private load(): void {
    const areaId = this.areaId();
    const date = this.date();
    this.loading.set(true);
    this.savedId.set(null);
    this.api.storeLogs(areaId, date).subscribe({
      next: (list) => {
        if (this.areaId() !== areaId || this.date() !== date) return;
        this.logs.set(list);
        this.loading.set(false);
      },
      error: () => {
        this.logs.set([]);
        this.loading.set(false);
      },
    });
  }

  protected peopleAt(storeId: number): TimeClockRow[] {
    return this.byStore().get(storeId) ?? [];
  }

  protected initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  }

  /** "09:54" from "09:54:00", for a time field. */
  protected hm(time: string | null | undefined): string {
    return time ? time.slice(0, 5) : '';
  }

  // ---------- The store's checks ----------

  protected timeOf(s: StoreLogView, check: TimeCheck): string | null {
    return check === 'opened' ? s.openedAt : check === 'closed' ? s.closedAt
      : check === 'cleaning' ? s.cleaningAt : check === 'inventory' ? s.inventoryAt : s.depositAt;
  }

  protected skipped(s: StoreLogView, check: TimeCheck): boolean {
    return check === 'cleaning' ? s.cleaningNotDone : check === 'inventory' ? s.inventoryNotDone : check === 'deposit' ? s.depositNotDone : false;
  }

  protected setTime(s: StoreLogView, check: TimeCheck, value: string): void {
    const time = value || null;
    // Saved when the field is left (not on every digit typed), and only when it changed.
    if (time === (this.hm(this.timeOf(s, check)) || null)) return;
    this.patch(s, check === 'opened' ? { openedAt: time } : check === 'closed' ? { closedAt: time }
      : check === 'cleaning' ? { cleaningAt: time } : check === 'inventory' ? { inventoryAt: time } : { depositAt: time });
  }

  /** "Not done": the camera shows it never happened. Tapping it again clears it. */
  protected toggleSkip(s: StoreLogView, check: TimeCheck): void {
    const on = !this.skipped(s, check);
    this.patch(s, check === 'cleaning' ? { cleaningNotDone: on, cleaningAt: null }
      : check === 'inventory' ? { inventoryNotDone: on, inventoryAt: null } : { depositNotDone: on, depositAt: null });
  }

  /** Right or wrong; tapping the chosen one again clears it. */
  protected setUniform(s: StoreLogView, ok: boolean): void {
    const uniformOk = s.uniformOk === ok ? null : ok;
    this.patch(s, { uniformOk, uniformNote: uniformOk === false ? s.uniformNote : null });
  }

  /** Changes the store's log and saves it straight away. */
  protected patch(s: StoreLogView, change: Partial<StoreLogView>): void {
    if (!this.canEdit()) return;
    const next = { ...s, ...change };
    this.logs.update((list) => list.map((x) => (x.storeId === s.storeId ? next : x)));
    this.saving.set(s.storeId);
    this.api.saveStoreLog(s.storeId, this.date(), {
      openedAt: this.hm(next.openedAt) || null,
      closedAt: this.hm(next.closedAt) || null,
      cleaningAt: this.hm(next.cleaningAt) || null,
      cleaningNotDone: next.cleaningNotDone,
      inventoryAt: this.hm(next.inventoryAt) || null,
      inventoryNotDone: next.inventoryNotDone,
      depositAt: this.hm(next.depositAt) || null,
      depositNotDone: next.depositNotDone,
      uniformOk: next.uniformOk,
      uniformNote: next.uniformNote,
      cameraOffline: next.cameraOffline,
      note: next.note,
    }).subscribe({
      next: (saved) => {
        this.logs.update((list) => list.map((x) => (x.storeId === saved.storeId ? saved : x)));
        this.saving.set(null);
        this.savedId.set(saved.storeId);
      },
      error: () => {
        this.saving.set(null);
        this.load();
      },
    });
  }

  // ---------- Who came in and left ----------

  /**
   * The camera "in" time typed for someone: saved on the camera record (never on their own clock-in by NTID), and
   * what the late penalty is worked out from. Emptying it removes the camera record.
   */
  protected setIn(r: TimeClockRow, el: HTMLInputElement): void {
    const time = el.value;
    if (time === this.hm(r.cameraIn)) return;
    if (!time) {
      if (r.cameraEntryId === null) return;
      this.busyPerson.set(r.employeeId);
      this.api.cameraRemove(r.cameraEntryId).subscribe({
        next: () => {
          this.busyPerson.set(null);
          this.toast.success(`${r.name} · camera time removed`);
          this.changed.emit();
        },
        error: () => {
          this.busyPerson.set(null);
          el.value = this.hm(r.cameraIn);
        },
      });
      return;
    }
    this.busyPerson.set(r.employeeId);
    this.api.cameraClock({ employeeId: r.employeeId, date: this.date(), clockIn: time, clockOut: this.hm(r.cameraOut) || null }).subscribe({
      next: (row) => {
        this.busyPerson.set(null);
        this.toast.success(row.cameraLate > 0 ? `${r.name} · ${row.cameraLate} min late` : `${r.name} · in ${formatTime(time)}`);
        this.changed.emit();
      },
      error: () => {
        this.busyPerson.set(null);
        el.value = this.hm(r.cameraIn);
      },
    });
  }

  /** The camera "out" time typed for someone the camera saw come in (empty clears it). */
  protected setOut(r: TimeClockRow, el: HTMLInputElement): void {
    const time = el.value || null;
    if (!r.cameraIn || time === (this.hm(r.cameraOut) || null)) {
      el.value = this.hm(r.cameraOut);
      return;
    }
    this.busyPerson.set(r.employeeId);
    this.api.cameraClock({ employeeId: r.employeeId, date: this.date(), clockIn: this.hm(r.cameraIn), clockOut: time }).subscribe({
      next: () => {
        this.busyPerson.set(null);
        this.toast.success(time ? `${r.name} · out ${formatTime(time)}` : `${r.name} · out time cleared`);
        this.changed.emit();
      },
      error: () => {
        this.busyPerson.set(null);
        el.value = this.hm(r.cameraOut);
      },
    });
  }
}
