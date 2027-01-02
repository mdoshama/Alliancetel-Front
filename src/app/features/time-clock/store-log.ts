import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { ConfirmService } from '../../core/confirm.service';
import { today } from '../../core/date-utils';
import { money } from '../../core/late-penalty';
import { StoreLogView, TimeClockDay, TimeClockRow } from '../../core/models';
import { formatTime } from '../../core/store-hours';
import { CLEANING_KINDS, UNIFORM_PARTS, peopleByStore, uniformText } from './store-report';
import { ToastService } from '../../core/toast.service';

type Show = 'all' | 'todo' | 'done';
/** The store's checks: each is a time, or "Not done" when the camera shows it never happened. */
type Check = 'cleaning' | 'inventory' | 'deposit';

const CHECKS: { id: Check; label: string; icon: string }[] = [
  { id: 'cleaning', label: 'Cleaning', icon: 'bi-stars' },
  { id: 'inventory', label: 'Inventory', icon: 'bi-box-seam' },
  { id: 'deposit', label: 'Deposit', icon: 'bi-safe' },
];
/**
 * Time Clock › Camera: the daily store log. Back office watches each store's cameras and fills one card per store
 * here, in place of the camera team's Excel sheet. Per person: when the camera showed them come in and leave (the
 * camera time, kept apart from their own clock-in by NTID, and where the late penalty comes from) and their
 * uniform (right, or what is missing). Per store: the cleaning (what kind, when, and who did it), the inventory,
 * and the deposit (who made it, and when). When the person on camera isn't the one scheduled, they are swapped from the
 * card too, which changes the published schedule. Every field saves as soon as it is left; a count on each card
 * shows what is still missing.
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
    .sl-uni { flex: 1 1 100%; }
    .sl-uni > summary { list-style: none; cursor: pointer; display: inline-flex; }
    .sl-uni > summary::-webkit-details-marker { display: none; }
    .sl-chips { display: flex; flex-wrap: wrap; gap: 0.35rem; }
    .sl-uni .sl-chips { margin-top: 0.5rem; }
    .sl-chip { border-radius: 999px; font-weight: 600; font-size: 0.82rem; padding: 0.25rem 0.7rem;
      border: 1.5px solid var(--at-hairline, rgba(120, 120, 128, 0.3)); background: transparent; color: inherit; }
    .sl-chip.is-on { border-color: var(--at-primary, #0071e3); background: rgba(0, 113, 227, 0.1); color: var(--at-primary, #0071e3); }
    .sl-chip.is-good { border-color: var(--at-green, #248a3d); background: rgba(36, 138, 61, 0.1); color: var(--at-green, #248a3d); }
    .sl-chip.is-bad { border-color: var(--at-red, #ff3b30); background: rgba(255, 59, 48, 0.1); color: var(--at-red, #ff3b30); }
    .sl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 0.6rem; padding: 0.85rem 1rem; }
    .sl-tile { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.7rem; border-radius: 0.9rem;
      border: 1.5px solid var(--at-hairline, rgba(120, 120, 128, 0.25)); background: var(--bs-body-bg, #fff); }
    .sl-tile.is-done { border-color: var(--at-green, #248a3d); background: rgba(36, 138, 61, 0.06); }
    .sl-tile.is-no { border-color: var(--at-red, #ff3b30); background: rgba(255, 59, 48, 0.06); }
    .sl-tile-head { display: flex; align-items: center; gap: 0.4rem; font-weight: 700; }
    .sl-tile-head .bi-check-circle-fill { color: var(--at-green, #248a3d); }
    .sl-tile-head .bi-x-circle-fill { color: var(--at-red, #ff3b30); }
    .sl-skip { border-radius: 999px; font-weight: 600; font-size: 0.8rem; padding: 0.2rem 0.6rem; align-self: flex-start; }
    .sl-note { padding: 0 1rem 0.9rem; }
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

          <!-- Who the camera showed: in, out, uniform -->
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
                        @if (r.dayNote) { <span class="tc-pill is-blue"><i class="bi bi-arrow-left-right"></i> {{ r.dayNote }}</span> }
                        <!-- Brought in from another area for the day -->
                        @if (isGuest(r, s)) { <span class="tc-pill is-blue"><i class="bi bi-box-arrow-in-down-right"></i> From {{ r.areaName }}</span> }
                        <!-- Their own clock-in by NTID, for comparison only -->
                        @if (r.clockIn) {
                          @if (canEdit()) {
                            <!-- Fed from the stores' sheet: tap to correct or remove it -->
                            <button type="button" class="tc-pill is-gray border-0" title="Their own clock-in (NTID) · tap to edit or remove" [attr.aria-label]="'Edit the clock-in of ' + r.name"
                                    (click)="edit.emit(r)"><i class="bi bi-person-badge"></i> {{ hours(r.clockIn) }} <i class="bi bi-pencil"></i></button>
                          } @else {
                            <span class="tc-muted" title="Their own clock-in (NTID)"><i class="bi bi-person-badge"></i> {{ hours(r.clockIn) }}</span>
                          }
                        }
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
                      @if (canChange() && r.scheduled && !r.cameraIn) {
                        @if (isGuest(r, s)) {
                          <!-- Brought in by mistake: back to their own area -->
                          <button type="button" class="btn tc-icon-btn text-danger align-self-end" title="Send back to their area" [attr.aria-label]="'Send ' + r.name + ' back'"
                                  (click)="back.emit(r)"><i class="bi bi-arrow-return-left"></i></button>
                        } @else {
                          <button type="button" class="btn tc-icon-btn text-danger align-self-end" title="Not coming · who covers?" [attr.aria-label]="r.name + ' is not coming'"
                                  (click)="out.emit(r)"><i class="bi bi-person-x"></i></button>
                        }
                      }
                      <!-- Entered by mistake: remove the camera time (the times can also just be retyped) -->
                      @if (canEdit() && r.cameraEntryId !== null) {
                        <button type="button" class="btn tc-icon-btn text-danger align-self-end" title="Remove the camera time" [attr.aria-label]="'Remove the camera time of ' + r.name"
                                [disabled]="busyPerson() === r.employeeId" (click)="remove(r)"><i class="bi bi-trash"></i></button>
                      }
                    </div>
                    <!-- Uniform: right, or what is missing (once the camera time is in) -->
                    @if (r.cameraEntryId !== null) {
                      <details class="sl-uni">
                        <summary>
                          <span class="tc-pill" [class.is-green]="r.uniformOk === true" [class.is-red]="r.uniformOk === false" [class.is-gray]="r.uniformOk === null">
                            <i class="bi bi-person-badge"></i> {{ uniformText(r) }} <i class="bi bi-chevron-down"></i>
                          </span>
                        </summary>
                        <div class="sl-chips">
                          <button type="button" class="sl-chip" [class.is-good]="r.uniformOk === true" [disabled]="!canEdit() || busyPerson() === r.employeeId"
                                  (click)="setUniformOk(r)"><i class="bi bi-check-lg"></i> All right</button>
                          @for (u of uniform; track u.id) {
                            <button type="button" class="sl-chip" [class.is-bad]="r.uniformMissing.includes(u.id)" [disabled]="!canEdit() || busyPerson() === r.employeeId"
                                    [attr.aria-pressed]="r.uniformMissing.includes(u.id)" (click)="toggleMissing(r, u.id)">
                              @if (r.uniformMissing.includes(u.id)) { <i class="bi bi-x-lg"></i> } {{ u.label }}
                            </button>
                          }
                        </div>
                      </details>
                    }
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
                @if (c.id === 'cleaning') {
                  <!-- What kind of cleaning -->
                  <div class="sl-chips">
                    @for (k of cleaning; track k.id) {
                      <button type="button" class="sl-chip" [class.is-on]="s.cleaningTypes.includes(k.id)" [attr.aria-pressed]="s.cleaningTypes.includes(k.id)"
                              [disabled]="!canEdit() || s.cleaningNotDone" (click)="toggleCleaning(s, k.id)">{{ k.label }}</button>
                    }
                  </div>
                }
                <input #timeEl type="time" class="form-control" [value]="hm(timeOf(s, c.id))" [disabled]="!canEdit() || skipped(s, c.id)"
                       (blur)="setTime(s, c.id, timeEl.value)" (keydown.enter)="timeEl.blur()" [attr.aria-label]="c.label + ' time, ' + s.storeName" />
                @if (c.id !== 'inventory') {
                  <!-- Who did the cleaning / made the deposit -->
                  <select #byEl class="form-select" [disabled]="!canEdit() || skipped(s, c.id)" (change)="setBy(s, c.id, byEl.value)" [attr.aria-label]="c.label + ' by, ' + s.storeName">
                    <option value="" [selected]="byId(s, c.id) === null">By whom?</option>
                    @for (p of byChoices(s, c.id); track p.id) {
                      <option [value]="p.id" [selected]="byId(s, c.id) === p.id">{{ p.name }}</option>
                    }
                  </select>
                }
                <button type="button" class="btn sl-skip" [class.btn-danger]="skipped(s, c.id)" [class.btn-outline-secondary]="!skipped(s, c.id)"
                        [disabled]="!canEdit()" (click)="toggleSkip(s, c.id)">Not done</button>
              </div>
            }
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
  private readonly confirm = inject(ConfirmService);

  /** The page's area filter; null = every area. */
  readonly areaId = input.required<number | null>();
  readonly date = input.required<string>();
  /** The day's people (from the page): who works at each store, with their camera times. */
  readonly day = input<TimeClockDay | null>(null);
  /** Who works that day can be changed from here (today or later, on a published schedule). */
  readonly canChange = input(false);
  /** A camera time or a uniform was saved: the page should load the day again. */
  readonly changed = output<void>();
  /** Someone scheduled here isn't coming: the page asks why and who covers (the published schedule changes). */
  readonly out = output<TimeClockRow>();
  /** Someone else is working at this store: the page asks who (the published schedule changes). */
  readonly add = output<StoreLogView>();
  /** Someone brought in from another area should go back. */
  readonly back = output<TimeClockRow>();
  /** Someone's own clock-in (by NTID, fed from the stores' sheet) should be corrected or removed. */
  readonly edit = output<TimeClockRow>();

  protected readonly checks = CHECKS;
  protected readonly cleaning = CLEANING_KINDS;
  protected readonly uniform = UNIFORM_PARTS;
  protected readonly uniformText = uniformText;
  protected readonly total = CHECKS.length;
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
  protected readonly doneCount = computed(() => this.logs().filter((s) => s.done === this.total).length);
  protected readonly shown = computed(() => {
    const show = this.show();
    return this.logs().filter((s) => show === 'all' || (show === 'done') === (s.done === this.total));
  });
  /** Who works at each store that day, and anyone else seen or clocked in there. */
  private readonly byStore = computed(() => peopleByStore(this.day()));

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

  /** Working here for the day from another area. */
  protected isGuest(r: TimeClockRow, s: StoreLogView): boolean {
    return r.areaId !== null && s.areaId !== null && r.areaId !== s.areaId;
  }

  /** "09:54" from "09:54:00", for a time field. */
  protected hm(time: string | null | undefined): string {
    return time ? time.slice(0, 5) : '';
  }

  // ---------- The store's checks ----------

  protected timeOf(s: StoreLogView, check: Check): string | null {
    return check === 'cleaning' ? s.cleaningAt : check === 'inventory' ? s.inventoryAt : s.depositAt;
  }

  protected skipped(s: StoreLogView, check: Check): boolean {
    return check === 'cleaning' ? s.cleaningNotDone : check === 'inventory' ? s.inventoryNotDone : s.depositNotDone;
  }

  protected setTime(s: StoreLogView, check: Check, value: string): void {
    const time = value || null;
    // Saved when the field is left (not on every digit typed), and only when it changed.
    if (time === (this.hm(this.timeOf(s, check)) || null)) return;
    this.patch(s, check === 'cleaning' ? { cleaningAt: time } : check === 'inventory' ? { inventoryAt: time } : { depositAt: time });
  }

  /** "Not done": the camera shows it never happened. Tapping it again clears it. */
  protected toggleSkip(s: StoreLogView, check: Check): void {
    const on = !this.skipped(s, check);
    this.patch(s, check === 'cleaning' ? { cleaningNotDone: on, cleaningAt: null, cleaningTypes: [], cleaningById: null, cleaningByName: null }
      : check === 'inventory' ? { inventoryNotDone: on, inventoryAt: null }
        : { depositNotDone: on, depositAt: null, depositById: null, depositByName: null });
  }

  /** Ticks or unticks a kind of cleaning (sweep, mop...). */
  protected toggleCleaning(s: StoreLogView, kind: string): void {
    const has = s.cleaningTypes.includes(kind);
    this.patch(s, { cleaningTypes: has ? s.cleaningTypes.filter((k) => k !== kind) : [...s.cleaningTypes, kind] });
  }

  /** Who did the cleaning, or made the deposit. */
  protected byId(s: StoreLogView, check: Check): number | null {
    return check === 'cleaning' ? s.cleaningById : check === 'deposit' ? s.depositById : null;
  }

  /** Who it can have been: the people at the store that day (and whoever is already saved). */
  protected byChoices(s: StoreLogView, check: Check): { id: number; name: string }[] {
    const list = this.peopleAt(s.storeId).map((r) => ({ id: r.employeeId, name: r.name }));
    const saved = this.byId(s, check);
    if (saved !== null && !list.some((p) => p.id === saved)) {
      list.push({ id: saved, name: (check === 'cleaning' ? s.cleaningByName : s.depositByName) ?? '' });
    }
    return list;
  }

  protected setBy(s: StoreLogView, check: Check, value: string): void {
    const id = value ? Number(value) : null;
    if (id === this.byId(s, check)) return;
    const name = this.byChoices(s, check).find((p) => p.id === id)?.name ?? null;
    this.patch(s, check === 'cleaning' ? { cleaningById: id, cleaningByName: name } : { depositById: id, depositByName: name });
  }

  /** Changes the store's log and saves it straight away. */
  protected patch(s: StoreLogView, change: Partial<StoreLogView>): void {
    if (!this.canEdit()) return;
    const next = { ...s, ...change };
    this.logs.update((list) => list.map((x) => (x.storeId === s.storeId ? next : x)));
    this.saving.set(s.storeId);
    this.api.saveStoreLog(s.storeId, this.date(), {
      cleaningAt: this.hm(next.cleaningAt) || null,
      cleaningNotDone: next.cleaningNotDone,
      cleaningTypes: next.cleaningTypes,
      cleaningById: next.cleaningById,
      inventoryAt: this.hm(next.inventoryAt) || null,
      inventoryNotDone: next.inventoryNotDone,
      depositAt: this.hm(next.depositAt) || null,
      depositNotDone: next.depositNotDone,
      depositById: next.depositById,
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

  // ---------- Each person: uniform ----------

  /** "All right": nothing missing. Tapping it again clears the uniform (not looked at). */
  protected setUniformOk(r: TimeClockRow): void {
    this.saveUniform(r, r.uniformOk === true ? null : true, []);
  }

  /** Marks a part of the uniform as missing, or no longer missing. */
  protected toggleMissing(r: TimeClockRow, part: string): void {
    const missing = r.uniformMissing.includes(part) ? r.uniformMissing.filter((p) => p !== part) : [...r.uniformMissing, part];
    this.saveUniform(r, missing.length ? false : null, missing);
  }

  private saveUniform(r: TimeClockRow, ok: boolean | null, missing: string[]): void {
    if (r.cameraEntryId === null || !this.canEdit()) return;
    this.busyPerson.set(r.employeeId);
    this.api.cameraUniform(r.cameraEntryId, { ok, missing }).subscribe({
      next: () => {
        this.busyPerson.set(null);
        this.changed.emit();
      },
      error: () => this.busyPerson.set(null),
    });
  }

  // ---------- Each person: when the camera showed them come in and leave ----------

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

  /** Entered for the wrong person: takes their camera time away (in, out, uniform and any penalty), after asking. */
  protected async remove(r: TimeClockRow): Promise<void> {
    if (r.cameraEntryId === null) return;
    const ok = await this.confirm.ask({
      title: 'Remove camera time?',
      message: `${r.name}: in ${formatTime(r.cameraIn)}${r.cameraOut ? ', out ' + formatTime(r.cameraOut) : ''}.`,
      icon: 'bi-trash',
      confirmText: 'Remove',
    });
    if (!ok) return;
    this.busyPerson.set(r.employeeId);
    this.api.cameraRemove(r.cameraEntryId).subscribe({
      next: () => {
        this.busyPerson.set(null);
        this.toast.success(`${r.name} · camera time removed`);
        this.changed.emit();
      },
      error: () => this.busyPerson.set(null),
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
