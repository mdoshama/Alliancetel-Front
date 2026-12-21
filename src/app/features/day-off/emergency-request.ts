import { Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { addDays, formatDay, today, weekDates, weekStartOf } from '../../core/date-utils';
import { DayOffRequest, RequestWindow } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { RULES, clean } from '../../core/validation';
import { Modal } from '../../shared/modal';

/** Weeks after the current one that can be reached (the server checks the same). */
const WEEKS_AHEAD = 2;

interface Tile {
  date: string;
  css: string;
  label: string;
  disabled: boolean;
}

/**
 * The only way to send an emergency day-off request: a quiet link (kept out of the day-off picker on purpose, so
 * it's used for real emergencies only) that opens a short form: the day, the reason, send. A manager approves it.
 */
@Component({
  selector: 'app-emergency-request',
  imports: [FormsModule, Modal],
  template: `
    <div class="em-foot">
      <button type="button" class="em-link" (click)="open()">
        <i class="bi bi-life-preserver"></i> Urgent day off
      </button>
    </div>

    <app-modal [open]="isOpen()" title="Emergency day off" (closed)="isOpen.set(false)">
      <div class="em-weeks" role="tablist" aria-label="Week">
        @for (wk of weeks(); track wk) {
          <button type="button" role="tab" class="em-week" [class.active]="wk === week()" [attr.aria-selected]="wk === week()"
                  (click)="pickWeek(wk)">
            {{ short(wk) }} – {{ short(addDays(wk, 6)) }}
          </button>
        }
      </div>
      <div class="em-days" [class.is-loading]="!loaded()">
        @for (t of tiles(); track t.date) {
          <button type="button" class="em-day {{ t.css }}" [disabled]="!loaded() || t.disabled"
                  [attr.aria-pressed]="picked().has(t.date)" (click)="toggle(t.date)">
            <span class="em-num">{{ format(t.date, { day: 'numeric' }) }}</span>
            <span class="em-dow">{{ format(t.date, { weekday: 'short' }) }}</span>
            @if (t.label) { <span class="em-state">{{ t.label }}</span> }
          </button>
        }
      </div>
      <label class="visually-hidden" for="emReason">Reason</label>
      <textarea id="emReason" class="form-control mt-3" rows="2" maxlength="255" [(ngModel)]="reason"
                [class.is-invalid]="!!reasonError()" placeholder="Reason (required) · e.g. Doctor appointment"></textarea>
      <div class="invalid-feedback">{{ reasonError() }}</div>
      <div class="em-note">
        <i class="bi bi-person-check"></i> Manager approves
        @if (window()?.oneEmergencyPerMonth) { · 1 a month }
      </div>
      <ng-container modal-footer>
        <button type="button" class="btn btn-light" (click)="isOpen.set(false)">Close</button>
        <button type="button" class="btn btn-danger" [disabled]="saving() || picked().size === 0 || !hasReason() || !!reasonError()"
                (click)="send()">
          @if (saving()) { <span class="spinner-border spinner-border-sm me-1"></span> }
          <i class="bi bi-send me-1"></i>Send
        </button>
      </ng-container>
    </app-modal>
  `,
  styles: `
    .em-foot {
      margin: 2rem 0 0.5rem;
      text-align: center;
    }

    .em-link {
      padding: 0.25rem 0.5rem;
      border: 0;
      background: none;
      color: var(--at-muted, #6e6e73);
      font-size: 0.78rem;
      opacity: 0.7;

      &:hover,
      &:focus-visible {
        color: var(--at-red, #ff3b30);
        opacity: 1;
      }
    }

    .em-weeks {
      display: flex;
      gap: 0.4rem;
      margin-bottom: 0.85rem;
      overflow-x: auto;
    }

    .em-week {
      flex: 1 0 auto;
      padding: 0.5rem 0.8rem;
      border: 0;
      border-radius: 999px;
      background: var(--at-fill-2, rgba(120, 120, 128, 0.08));
      color: var(--at-label, #1d1d1f);
      font-size: 0.85rem;
      font-weight: 700;
      white-space: nowrap;

      &.active {
        color: #fff;
        background: var(--at-label, #1d1d1f);
      }
    }

    .em-days {
      display: grid;
      gap: 0.4rem;
      transition: opacity 0.15s;

      &.is-loading {
        opacity: 0.45;
      }
    }

    .em-day {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      padding: 0.55rem 0.9rem;
      border: 1.5px solid var(--at-border, #e5e5ea);
      border-radius: 12px;
      background: #fff;
      color: var(--at-label, #1d1d1f);
      transition: background-color 0.15s, border-color 0.15s, box-shadow 0.15s;
      font: inherit;
      text-align: left;

      &:disabled {
        color: #c7c7cc;
        background: var(--at-fill-2, rgba(120, 120, 128, 0.08));
        border-color: transparent;
      }

      &.is-off:disabled {
        color: var(--at-muted, #6e6e73);
        background: var(--at-fill-2, rgba(120, 120, 128, 0.08));
        border-color: transparent;
      }

      &.is-closed:disabled {
        color: var(--at-primary-dark, #0062c4);
        background: rgba(var(--at-primary-rgb, 0, 113, 227), 0.08);
        border-color: transparent;
      }

      &.is-waiting:disabled {
        color: var(--at-orange, #c93400);
        background: rgba(255, 149, 0, 0.1);
        border-color: transparent;
      }

      &.is-picked {
        color: #fff;
        background: var(--at-red, #ff3b30);
        border-color: var(--at-red, #ff3b30);
        box-shadow: 0 6px 16px rgba(var(--at-red-rgb, 255, 59, 48), 0.3);
      }
    }

    .em-num {
      width: 2rem;
      font-size: 1.25rem;
      font-weight: 800;
      text-align: center;
    }

    .em-dow {
      font-size: 0.8rem;
      font-weight: 700;
      text-transform: uppercase;
      opacity: 0.75;
    }

    .em-state {
      margin-left: auto;
      font-size: 0.78rem;
      font-weight: 700;
    }

    .em-note {
      margin-top: 0.6rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--at-muted, #6e6e73);
    }
  `,
})
export class EmergencyRequest {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  /** Sent: the page around it can refresh. */
  readonly sent = output<void>();

  protected readonly isOpen = signal(false);
  protected readonly saving = signal(false);
  protected readonly loaded = signal(false);
  protected readonly window = signal<RequestWindow | null>(null);
  protected readonly week = signal(addDays(weekStartOf(today()), 7));
  /** Their own requests in the week shown (any status). */
  private readonly mine = signal<DayOffRequest[]>([]);
  protected readonly picked = signal<Set<string>>(new Set());
  protected reason = '';

  protected readonly format = formatDay;
  protected readonly addDays = addDays;
  private readonly todayIso = today();

  /** From next week (this week's schedule is made: that's the manager's) up to as far as requests reach. */
  protected readonly weeks = computed(() => {
    const first = addDays(weekStartOf(this.todayIso), 7);
    const usual = addDays(weekStartOf(this.todayIso), 7 * WEEKS_AHEAD);
    const until = this.window()?.lastDate;
    const last = until && weekStartOf(until) > usual ? weekStartOf(until) : usual;
    const out: string[] = [];
    for (let w = first; w <= last && out.length < 12; w = addDays(w, 7)) out.push(w);
    return out;
  });

  protected readonly tiles = computed<Tile[]>(() => {
    const closed = new Set(this.window()?.closedDates ?? []);
    const last = this.window()?.lastDate;
    return weekDates(this.week()).map((date) => {
      if (this.picked().has(date)) return { date, css: 'is-picked', label: 'Emergency', disabled: false };
      // A holiday: every store is closed, so they're off already.
      if (closed.has(date)) return { date, css: 'is-closed', label: 'Stores closed · Off', disabled: true };
      if (date <= this.todayIso || (!!last && date > last)) return { date, css: '', label: '', disabled: true };
      const r = this.mine().find((x) => x.date === date);
      if (r && r.status !== 'REJECTED') {
        if (r.status === 'PENDING' && (r.emergency || r.heldForEmergency)) {
          return { date, css: 'is-waiting', label: 'Waiting', disabled: true };
        }
        // A day the system only pencilled in (no schedule yet) isn't theirs yet, so it can still be asked for.
        const pencilled = !!r.reserved && !r.regular && r.status === 'PENDING';
        if (!pencilled) return { date, css: 'is-off', label: 'Off', disabled: true };
      }
      return { date, css: '', label: '', disabled: false };
    });
  });

  protected hasReason(): boolean {
    return !!clean(this.reason);
  }

  protected reasonError(): string {
    return RULES.safeText.re.test(this.reason) ? '' : `Reason: ${RULES.safeText.msg}`;
  }

  protected short(d: string): string {
    return formatDay(d, { month: 'short', day: 'numeric' });
  }

  protected open(): void {
    this.reason = '';
    this.picked.set(new Set());
    this.week.set(addDays(weekStartOf(this.todayIso), 7));
    this.isOpen.set(true);
    this.api.dayOffWindow().subscribe({ next: (w) => this.window.set(w), error: () => this.window.set(null) });
    this.loadWeek();
  }

  protected pickWeek(week: string): void {
    if (week === this.week()) return;
    this.week.set(week);
    this.picked.set(new Set());
    this.loadWeek();
  }

  protected toggle(date: string): void {
    this.picked.update((set) => {
      const next = new Set(set);
      if (!next.delete(date)) next.add(date);
      return next;
    });
  }

  private loadWeek(): void {
    const me = this.auth.user()?.id;
    const from = this.week();
    this.loaded.set(false);
    this.mine.set([]);
    if (me == null) return;
    this.api.dayOffRequests({ employeeId: me, from, to: addDays(from, 6) }).subscribe({
      next: (list) => {
        if (this.week() !== from) return;
        this.mine.set(list);
        this.loaded.set(true);
      },
      error: () => this.loaded.set(true),
    });
  }

  protected send(): void {
    const employeeId = this.auth.user()?.id;
    const dates = [...this.picked()].sort();
    const reason = clean(this.reason);
    if (employeeId == null || !dates.length || !reason) return;
    this.saving.set(true);
    this.api.createDayOff({ employeeId, dates, reason, emergency: true, override: false }).subscribe({
      next: () => {
        this.saving.set(false);
        this.isOpen.set(false);
        const days = dates.map((d) => formatDay(d, { weekday: 'short', month: 'short', day: 'numeric' })).join(', ');
        this.toast.success(`Sent to your manager: ${days}.`);
        this.sent.emit();
      },
      // The reason it didn't go through is shown already (e.g. the day is still open, or this month's is used).
      error: () => {
        this.saving.set(false);
        this.loadWeek();
      },
    });
  }
}
