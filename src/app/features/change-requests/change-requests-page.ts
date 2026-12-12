import { Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { ChangeBadgeService } from '../../core/change-badge.service';
import { ConfirmService } from '../../core/confirm.service';
import { addDays, formatDay, formatWeekRange, today, weekStartOf } from '../../core/date-utils';
import { LiveService } from '../../core/live.service';
import { Area, ChangeRequest, ChangeRequestStatus } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { Modal } from '../../shared/modal';

type Tab = 'OPEN' | 'ANSWERED';

/**
 * Change requests. Area Managers (who only view the schedule) ask for a change to a week; the area's manager /
 * Market Manager, or an admin, makes the change on the schedule and marks it done here, or turns it down.
 */
@Component({
  selector: 'app-change-requests-page',
  imports: [FormsModule, DatePipe, RouterLink, Modal],
  templateUrl: './change-requests-page.html',
})
export class ChangeRequestsPage implements OnInit {
  private readonly api = inject(ApiService);
  protected readonly auth = inject(AuthService);
  private readonly live = inject(LiveService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly badge = inject(ChangeBadgeService);

  /** From the schedule's "Request a change" button: the week shown there, and open the form straight away. */
  readonly week = input<string>();
  readonly openForm = input<string>(undefined, { alias: 'new' });

  protected readonly format = formatDay;
  protected readonly weekRange = formatWeekRange;
  protected readonly loading = signal(true);
  protected readonly requests = signal<ChangeRequest[]>([]);
  protected readonly tab = signal<Tab>('OPEN');
  /** Admins: one area, or all of them (null). */
  protected readonly areas = signal<Area[]>([]);
  protected readonly areaFilter = signal<number | null>(null);

  protected readonly open = computed(() => this.requests().filter((r) => r.status === 'OPEN'));
  protected readonly answered = computed(() => this.requests().filter((r) => r.status !== 'OPEN'));
  protected readonly shown = computed(() => (this.tab() === 'OPEN' ? this.open() : this.answered()));

  // ---------- Asking (Area Managers) ----------

  protected readonly formOpen = signal(false);
  protected readonly saving = signal(false);
  protected formWeek = weekStartOf(today());
  /** The day it's about; '' = the week in general. */
  protected formDay = '';
  protected formMessage = '';
  protected readonly maxMessage = 1000;

  /** This week and the next three: what can still be changed. */
  protected readonly weekChoices = computed(() => {
    const first = weekStartOf(today());
    return [0, 1, 2, 3].map((i) => addDays(first, i * 7));
  });

  protected weekDays(): string[] {
    return [0, 1, 2, 3, 4, 5, 6].map((i) => addDays(this.formWeek, i)).filter((d) => d >= today());
  }

  ngOnInit(): void {
    this.live.on(['changes'], this.destroyRef, () => this.load());
    if (this.auth.isAdmin()) {
      this.api.areas().subscribe((list) => this.areas.set(list.filter((a) => a.active)));
    }
    this.load();
    if (this.auth.isAreaManager() && this.openForm()) {
      const w = this.week();
      this.startRequest(w && /^\d{4}-\d{2}-\d{2}$/.test(w) ? weekStartOf(w) : undefined);
    }
  }

  protected load(): void {
    const area = this.auth.isAdmin() ? this.areaFilter() : this.auth.isAreaManager() ? null : this.auth.areaId();
    this.api.changeRequests(area).subscribe({
      next: (list) => {
        this.requests.set(list);
        this.loading.set(false);
        this.badge.refresh();
      },
      error: () => this.loading.set(false),
    });
  }

  protected selectArea(id: number | null): void {
    this.areaFilter.set(id);
    this.loading.set(true);
    this.load();
  }

  protected startRequest(week?: string): void {
    const first = weekStartOf(today());
    this.formWeek = week && week >= first ? week : first;
    this.formDay = '';
    this.formMessage = '';
    this.formOpen.set(true);
  }

  protected onFormWeek(): void {
    this.formDay = '';
  }

  protected send(): void {
    const message = this.formMessage.trim();
    if (!message || this.saving()) return;
    this.saving.set(true);
    this.api.createChangeRequest({ weekStart: this.formWeek, workDate: this.formDay || null, message }).subscribe({
      next: (r) => {
        this.requests.update((list) => [r, ...list]);
        this.badge.refresh();
        this.saving.set(false);
        this.formOpen.set(false);
        this.tab.set('OPEN');
        this.toast.success('Sent to your manager.');
      },
      error: () => this.saving.set(false),
    });
  }

  protected async cancel(r: ChangeRequest): Promise<void> {
    const sure = await this.confirm.ask({
      title: 'Take this request back?',
      message: r.message,
      confirmText: 'Take back',
      tone: 'danger',
    });
    if (!sure) return;
    this.api.cancelChangeRequest(r.id).subscribe({
      next: () => {
        this.requests.update((list) => list.filter((x) => x.id !== r.id));
        this.badge.refresh();
      },
    });
  }

  // ---------- Answering (managers and admins) ----------

  /** The request being answered, and whether it's being marked done or turned down. */
  protected readonly answering = signal<{ request: ChangeRequest; done: boolean; apply: boolean } | null>(null);
  protected reply = '';

  protected answer(request: ChangeRequest, done: boolean, apply = false): void {
    this.reply = '';
    this.answering.set({ request, done, apply });
  }

  protected confirmAnswer(): void {
    const a = this.answering();
    if (!a || this.saving()) return;
    this.saving.set(true);
    this.api.decideChangeRequest(a.request.id, a.done, this.reply.trim() || null, a.apply).subscribe({
      next: (r) => {
        this.requests.update((list) => list.map((x) => (x.id === r.id ? r : x)));
        this.badge.refresh();
        this.saving.set(false);
        this.answering.set(null);
        this.toast.success(a.apply ? 'Applied to the schedule.' : a.done ? 'Marked done.' : 'Declined.');
      },
      error: () => this.saving.set(false),
    });
  }

  protected statusLabel(s: ChangeRequestStatus): string {
    return s === 'OPEN' ? 'Waiting' : s === 'DONE' ? 'Done' : 'Declined';
  }

  protected initials(name: string): string {
    return name.split(' ').filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('');
  }
}
