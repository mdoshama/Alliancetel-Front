import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { formatDay } from '../../core/date-utils';
import { CameraLine, CameraPerson, CameraPreview } from '../../core/models';
import { formatTime } from '../../core/store-hours';
import { ToastService } from '../../core/toast.service';

type Status = 'ready' | 'in' | 'pick' | 'time';
type Show = 'all' | Status;

/** One line of the camera sheet as back office sees it: who it is and when, both changeable before saving. */
interface Row {
  line: CameraLine;
  employeeId: number | null;
  /** "09:54", or '' when the sheet gives no time. */
  time: string;
  include: boolean;
}

/**
 * Time Clock › Camera. The camera team keeps an Excel log per area with first names and times. Back office uploads
 * it for the area and the day in view; only that day's rows are read. Each written name is matched to a person;
 * back office checks the list (picks the person where the name is unclear, types a missing time) and confirms. The
 * camera sheet only fills gaps: whoever is already clocked in is left as they were.
 */
@Component({
  selector: 'app-camera-sheet',
  imports: [FormsModule],
  styles: `
    .cam-drop { display: flex; flex-direction: column; align-items: center; gap: 0.75rem; padding: 2.5rem 1rem; text-align: center; }
    .cam-icon { width: 72px; height: 72px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center;
      font-size: 2rem; background: rgba(0, 113, 227, 0.1); color: var(--at-primary, #0071e3); }
    .cam-row { flex-wrap: wrap; }
    .cam-row.is-skipped { opacity: 0.5; }
    .cam-written { font-weight: 700; }
    .cam-pick { min-width: 190px; max-width: 260px; }
    .cam-time { width: 128px; }
    .cam-fields { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; }
    .cam-check { width: 1.35rem; height: 1.35rem; flex: none; }
    .cam-bar { position: sticky; bottom: 0.75rem; z-index: 5; display: flex; align-items: center; gap: 0.75rem; padding: 0.75rem 1rem;
      border-radius: 1rem; background: var(--bs-body-bg, #fff); box-shadow: 0 6px 24px rgba(0, 0, 0, 0.16); }
    @media (max-width: 575.98px) { .cam-pick { min-width: 0; flex: 1 1 100%; max-width: none; } }
  `,
  template: `
    <input #file type="file" class="d-none" accept=".xlsx" (change)="pick(file)" aria-label="Camera sheet" />

    @if (areaId() === null) {
      <div class="card tc-card"><div class="cam-drop"><span class="cam-icon"><i class="bi bi-geo-alt"></i></span><div class="fw-semibold fs-5">Pick an area</div></div></div>
    } @else if (!preview()) {
      <div class="card tc-card">
        <div class="cam-drop">
          <span class="cam-icon"><i class="bi bi-camera-video"></i></span>
          <div>
            <div class="fw-bold fs-4">{{ areaName() }}</div>
            <div class="tc-muted">{{ dayLabel() }}</div>
          </div>
          <button type="button" class="btn btn-success btn-lg rounded-pill px-4" [disabled]="busy()" (click)="file.click()">
            @if (busy()) { <span class="spinner-border spinner-border-sm me-1"></span> } @else { <i class="bi bi-upload me-1"></i> }
            Upload camera sheet
          </button>
        </div>
      </div>
    } @else {
      <!-- Totals (tap to filter) -->
      <div class="tc-stats">
        <button type="button" class="tc-stat" [class.active]="show() === 'all'" (click)="show.set('all')">
          <span class="tc-stat-value">{{ rows().length }}</span><span class="tc-stat-label"><i class="bi bi-camera-video-fill"></i> On sheet</span>
        </button>
        <button type="button" class="tc-stat is-green" [class.active]="show() === 'ready'" (click)="show.set('ready')">
          <span class="tc-stat-value">{{ count('ready') }}</span><span class="tc-stat-label"><i class="bi bi-check-circle-fill"></i> Ready</span>
        </button>
        <button type="button" class="tc-stat is-red" [class.active]="show() === 'pick'" (click)="show.set('pick')">
          <span class="tc-stat-value">{{ count('pick') }}</span><span class="tc-stat-label"><i class="bi bi-person-exclamation"></i> Pick person</span>
        </button>
        <button type="button" class="tc-stat is-amber" [class.active]="show() === 'time'" (click)="show.set('time')">
          <span class="tc-stat-value">{{ count('time') }}</span><span class="tc-stat-label"><i class="bi bi-clock"></i> No time</span>
        </button>
        <button type="button" class="tc-stat is-gray" [class.active]="show() === 'in'" (click)="show.set('in')">
          <span class="tc-stat-value">{{ count('in') }}</span><span class="tc-stat-label"><i class="bi bi-person-check-fill"></i> Already in</span>
        </button>
      </div>

      @if (rows().length === 0) {
        <div class="card tc-card"><div class="empty-state"><i class="bi bi-calendar-x"></i>Nothing on the sheet for {{ dayLabel() }}</div></div>
      }

      <!-- The sheet's stores, in its order -->
      @for (g of groups(); track g.store) {
        <section class="card tc-card">
          <header class="tc-store-head">
            <i class="bi bi-camera-video text-primary"></i>
            <span class="tc-store-name">{{ g.store }}</span>
            @if (g.appStore) { <span class="tc-muted">{{ g.appStore }}</span> }
          </header>
          @for (r of g.rows; track r.line.id) {
            <div class="tc-row cam-row" [class.is-skipped]="!r.include && status(r) === 'ready'" [class.is-missing]="status(r) === 'pick'">
              <span class="tc-avatar" [class.is-off]="status(r) !== 'ready'" [class.is-out]="status(r) === 'pick'">{{ initials(r) }}</span>
              <div class="tc-who">
                <div class="tc-name"><span class="cam-written">{{ r.line.nameText }}</span></div>
                <div class="tc-tags">
                  @switch (status(r)) {
                    @case ('ready') { <span class="tc-pill is-green"><i class="bi bi-check-circle-fill"></i> Ready</span> }
                    @case ('pick') { <span class="tc-pill is-red"><i class="bi bi-person-exclamation"></i> Pick person</span> }
                    @case ('time') { <span class="tc-pill is-amber"><i class="bi bi-clock"></i> No time</span> }
                    @case ('in') { <span class="tc-pill is-gray"><i class="bi bi-person-check-fill"></i> In {{ hours(person(r)!.clockIn) }}</span> }
                  }
                  @if (r.line.sharedTime) { <span class="tc-pill is-blue" title="One time written for several people"><i class="bi bi-people-fill"></i> Shared time</span> }
                  @if (status(r) === 'in' && gap(r); as g) { <span class="tc-pill is-amber" title="Camera time against the clock-in">Camera {{ g }}</span> }
                  @if (person(r); as p) { @if (p.storeName) { <span class="tc-muted">{{ p.storeName }}</span> } @else { <span class="tc-muted">Not scheduled</span> } }
                </div>
              </div>
              <div class="cam-fields">
                <select class="form-select cam-pick" [ngModel]="r.employeeId" (ngModelChange)="setPerson(r, $event)" [attr.aria-label]="'Who is ' + r.line.nameText">
                  <option [ngValue]="null">Who is this?</option>
                  @if (likely(r).length) {
                    <optgroup label="Likely">
                      @for (p of likely(r); track p.employeeId) { <option [ngValue]="p.employeeId">{{ p.name }}</option> }
                    </optgroup>
                  }
                  <optgroup label="Everyone">
                    @for (p of others(r); track p.employeeId) { <option [ngValue]="p.employeeId">{{ p.name }}</option> }
                  </optgroup>
                </select>
                <input type="time" class="form-control cam-time" [ngModel]="r.time" (ngModelChange)="setTime(r, $event)" [disabled]="status(r) === 'in'" [attr.aria-label]="'Time for ' + r.line.nameText" />
                <input type="checkbox" class="form-check-input cam-check m-0" [ngModel]="r.include && status(r) === 'ready'" (ngModelChange)="setInclude(r, $event)"
                       [disabled]="status(r) !== 'ready'" [attr.aria-label]="'Clock in ' + r.line.nameText" />
              </div>
            </div>
          }
        </section>
      }

      <div class="cam-bar">
        <button type="button" class="btn btn-light border rounded-pill" [disabled]="busy()" (click)="file.click()"><i class="bi bi-arrow-repeat"></i><span class="d-none d-sm-inline ms-1">Upload again</span></button>
        <span class="tc-muted d-none d-md-inline">{{ areaName() }} · {{ dayLabel() }}</span>
        <button type="button" class="btn btn-primary btn-lg rounded-pill px-4 ms-auto" [disabled]="busy() || chosen().length === 0" (click)="save()">
          @if (busy()) { <span class="spinner-border spinner-border-sm me-1"></span> } @else { <i class="bi bi-box-arrow-in-right me-1"></i> }
          Clock in {{ chosen().length }}
        </button>
      </div>
    }
  `,
})
export class CameraSheet {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);

  /** The area the sheet is for (the page's area filter); null = all areas, where a sheet can't be read. */
  readonly areaId = input.required<number | null>();
  readonly areaName = input('');
  readonly date = input.required<string>();
  /** People were clocked in: the day's sheet should be loaded again. */
  readonly saved = output<void>();

  protected readonly preview = signal<CameraPreview | null>(null);
  protected readonly rows = signal<Row[]>([]);
  protected readonly busy = signal(false);
  protected readonly show = signal<Show>('all');
  protected readonly hours = formatTime;
  /** The file last uploaded, read again after saving so the list shows who is now in. */
  private file: File | null = null;

  protected readonly dayLabel = computed(() => formatDay(this.date(), { weekday: 'long', month: 'short', day: 'numeric' }));
  private readonly people = computed(() => new Map((this.preview()?.people ?? []).map((p) => [p.employeeId, p])));

  /** The lines by the sheet's store, in its order, filtered by the total tapped. */
  protected readonly groups = computed(() => {
    const show = this.show();
    const map = new Map<string, { store: string; appStore: string | null; rows: Row[] }>();
    for (const r of this.rows()) {
      if (show !== 'all' && this.status(r) !== show) continue;
      const key = r.line.storeText || 'No store';
      if (!map.has(key)) {
        const same = r.line.storeName && r.line.storeName.toLowerCase() === key.toLowerCase();
        map.set(key, { store: key, appStore: same ? null : r.line.storeName, rows: [] });
      }
      map.get(key)!.rows.push(r);
    }
    return [...map.values()];
  });

  /** What will be saved: the ticked lines with a person and a time, one per person (their earliest time). */
  protected readonly chosen = computed(() => {
    const first = new Map<number, string>();
    for (const r of this.rows()) {
      if (!r.include || this.status(r) !== 'ready') continue;
      const have = first.get(r.employeeId!);
      if (!have || r.time < have) first.set(r.employeeId!, r.time);
    }
    return [...first].map(([employeeId, time]) => ({ employeeId, time }));
  });

  constructor() {
    // Another area or another day: the list on screen no longer applies.
    effect(() => {
      this.areaId();
      this.date();
      untracked(() => this.reset());
    });
  }

  private reset(): void {
    this.preview.set(null);
    this.rows.set([]);
    this.show.set('all');
    this.file = null;
  }

  protected person(r: Row): CameraPerson | null {
    return r.employeeId === null ? null : (this.people().get(r.employeeId) ?? null);
  }

  protected status(r: Row): Status {
    const p = this.person(r);
    if (!p) return 'pick';
    if (p.clockIn) return 'in';
    return r.time ? 'ready' : 'time';
  }

  protected count(status: Status): number {
    return this.rows().filter((r) => this.status(r) === status).length;
  }

  protected initials(r: Row): string {
    const name = this.person(r)?.name;
    if (!name) return '?';
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  }

  /** The people the written name fits, the best first. */
  protected likely(r: Row): CameraPerson[] {
    return r.line.candidates.map((id) => this.people().get(id)).filter((p): p is CameraPerson => !!p);
  }

  protected others(r: Row): CameraPerson[] {
    const likely = new Set(r.line.candidates);
    return (this.preview()?.people ?? []).filter((p) => !likely.has(p.employeeId));
  }

  /** "+6 min" / "−4 min": the camera time against the clock-in they already have; '' when the same or unknown. */
  protected gap(r: Row): string {
    const clockIn = this.person(r)?.clockIn;
    if (!clockIn || !r.time) return '';
    const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const diff = minutes(r.time) - minutes(clockIn);
    return diff === 0 ? '' : `${diff > 0 ? '+' : '−'}${Math.abs(diff)} min`;
  }

  private touch(): void {
    this.rows.update((list) => [...list]);
  }

  protected setPerson(r: Row, employeeId: number | null): void {
    r.employeeId = employeeId;
    r.include = true;
    this.touch();
  }

  protected setTime(r: Row, time: string): void {
    r.time = time ?? '';
    r.include = true;
    this.touch();
  }

  protected setInclude(r: Row, include: boolean): void {
    r.include = include;
    this.touch();
  }

  // ---------- Upload and save ----------

  protected pick(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = ''; // so the same file can be picked again
    if (file) this.read(file);
  }

  private read(file: File): void {
    const areaId = this.areaId();
    if (areaId === null || this.busy()) return;
    const date = this.date();
    this.busy.set(true);
    this.api.cameraPreview(areaId, date, file).subscribe({
      next: (p) => {
        this.busy.set(false);
        if (this.areaId() !== areaId || this.date() !== date) return;
        this.file = file;
        this.preview.set(p);
        this.show.set('all');
        this.rows.set(p.lines.map((line) => ({ line, employeeId: line.employeeId, time: line.time ? line.time.slice(0, 5) : '', include: true })));
      },
      error: () => this.busy.set(false),
    });
  }

  protected save(): void {
    const entries = this.chosen();
    if (!entries.length || this.busy()) return;
    const file = this.file;
    this.busy.set(true);
    this.api.cameraConfirm(this.date(), entries).subscribe({
      next: (result) => {
        this.busy.set(false);
        this.toast.success(`${result.saved} clocked in from camera` + (result.alreadyIn ? ` · ${result.alreadyIn} already in` : ''));
        this.saved.emit();
        // Read the sheet again: the people just saved now show as in.
        if (file) this.read(file);
      },
      error: () => this.busy.set(false),
    });
  }
}
