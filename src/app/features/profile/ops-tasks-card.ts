import { Component, Input, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { formatDay, today } from '../../core/date-utils';
import { OpsDay, OpsTask, OpsTaskStatus } from '../../core/models';
import { ToastService } from '../../core/toast.service';

/**
 * My tasks: an Operations person's own days, this week and next, once the week is published. Each day shows the
 * stores they go to and the task list their schedule maker wrote; they say a task is in progress, tick it off, mark
 * it not done, or leave a note about what happened. Only they and the people who make their schedule see any of it.
 */
@Component({
  selector: 'app-ops-tasks-card',
  imports: [FormsModule],
  template: `
    @if (days(); as list) {
      @if (list.length || always) {
        <div class="card mb-4 my-tasks">
          <div class="card-header d-flex align-items-center">
            <span class="fw-semibold"><i class="bi bi-list-check me-1 text-primary"></i>My tasks</span>
            @if (day(); as d) {
              @if (d.tasks.length) {
                <span class="mt-progress ms-auto" [class.is-done]="done(d) === d.tasks.length">
                  <i class="bi" [class]="done(d) === d.tasks.length ? 'bi-check-circle-fill' : 'bi-circle-half'"></i>
                  {{ done(d) }}/{{ d.tasks.length }}
                </span>
              }
            }
          </div>
          @if (!list.length) {
            <div class="card-body mt-empty"><i class="bi bi-inbox"></i>Nothing yet</div>
          } @else {
            <div class="mt-days" role="tablist" aria-label="Day">
              @for (d of list; track d.date) {
                <button type="button" role="tab" class="mt-day" [attr.aria-selected]="d.date === selected()"
                        [class.active]="d.date === selected()" [class.is-today]="d.date === todayIso"
                        [attr.aria-label]="format(d.date, { weekday: 'long', month: 'short', day: 'numeric' })"
                        (click)="select(d.date)">
                  <span class="mt-day-wd">{{ d.date === todayIso ? 'Today' : format(d.date, { weekday: 'short' }) }}</span>
                  <span class="mt-day-n">{{ format(d.date, { day: 'numeric' }) }}</span>
                  @if (left(d)) {
                    <span class="mt-day-left">{{ left(d) }}</span>
                  } @else if (d.tasks.length) {
                    <i class="bi bi-check-circle-fill mt-day-ok"></i>
                  }
                </button>
              }
            </div>
            @if (day(); as d) {
              <div class="card-body">
                @if (d.stores.length) {
                  <div class="mt-stores">
                    @for (st of d.stores; track st.storeId; let i = $index) {
                      <span class="odp-stop" [style.--store-color]="st.storeColor">
                        <span class="odp-stop-n">{{ i + 1 }}</span>
                        <span class="odp-stop-name">{{ st.storeName }}</span>
                        <span class="odp-stop-area">{{ st.areaName }}</span>
                      </span>
                    }
                  </div>
                }
                @if (!d.tasks.length) {
                  <div class="mt-empty"><i class="bi bi-check2-circle"></i>No tasks</div>
                }
                @for (g of groups(); track g.key) {
                  @if (g.name) {
                    <div class="mt-group" [style.--store-color]="g.color"><span class="store-dot"></span>{{ g.name }}</div>
                  }
                  @for (t of g.tasks; track t.id) {
                    <div class="mt-task status-{{ t.status }}">
                      <button type="button" class="mt-check" [disabled]="saving() === t.id" [attr.aria-pressed]="t.status === 'DONE'"
                              [attr.aria-label]="(t.status === 'DONE' ? 'Done: ' : 'Mark done: ') + t.title" (click)="toggleDone(t)">
                        @if (t.status === 'DONE') { <i class="bi bi-check-lg"></i> }
                        @if (t.status === 'IN_PROGRESS') { <i class="bi bi-hourglass-split"></i> }
                        @if (t.status === 'NOT_DONE') { <i class="bi bi-x-lg"></i> }
                      </button>
                      <div class="mt-task-body">
                        <div class="mt-task-title">{{ t.title }}</div>
                        @if (t.status === 'NOT_DONE') { <span class="mt-task-flag">Not done</span> }
                        @if (t.status === 'IN_PROGRESS') { <span class="mt-task-flag is-progress">In progress</span> }
                        @if (t.note && noteOpen() !== t.id) {
                          <button type="button" class="mt-task-note" (click)="openNote(t)"><i class="bi bi-chat-left-text"></i>{{ t.note }}</button>
                        }
                        @if (noteOpen() === t.id) {
                          <div class="mt-note-edit">
                            <textarea class="form-control" rows="2" maxlength="500" placeholder="What's going on?" aria-label="Note"
                                      [(ngModel)]="noteText"></textarea>
                            <div class="d-flex gap-2 justify-content-end mt-2">
                              <button type="button" class="btn btn-sm btn-light border" (click)="noteOpen.set(null)">Cancel</button>
                              <button type="button" class="btn btn-sm btn-primary" [disabled]="saving() === t.id" (click)="saveNote(t)">Save</button>
                            </div>
                          </div>
                        }
                      </div>
                      <div class="mt-task-actions">
                        <button type="button" class="mt-act is-progress" [class.active]="t.status === 'IN_PROGRESS'" [disabled]="saving() === t.id"
                                title="In progress" [attr.aria-label]="'In progress: ' + t.title" [attr.aria-pressed]="t.status === 'IN_PROGRESS'"
                                (click)="inProgress(t)"><i class="bi bi-hourglass-split"></i></button>
                        <button type="button" class="mt-act is-no" [class.active]="t.status === 'NOT_DONE'" [disabled]="saving() === t.id"
                                title="Not done" [attr.aria-label]="'Not done: ' + t.title" [attr.aria-pressed]="t.status === 'NOT_DONE'"
                                (click)="notDone(t)"><i class="bi bi-x-circle"></i></button>
                        <button type="button" class="mt-act" [class.active]="!!t.note" title="Note"
                                [attr.aria-label]="'Note: ' + t.title" (click)="openNote(t)"><i class="bi bi-chat-left-text"></i></button>
                      </div>
                    </div>
                  }
                }
              </div>
            }
          }
        </div>
      }
    }
  `,
})
export class OpsTasksCard implements OnInit {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly toast = inject(ToastService);

  protected readonly format = formatDay;
  protected readonly todayIso = today();
  /** Operations people and Trainers always see the card; a manager only when they have days (acting as Operations). */
  protected get always(): boolean {
    return this.show || ['OPERATIONS', 'TRAINER'].includes(this.auth.user()?.role ?? '');
  }
  /** On the "My Tasks" page the card is always there, even with nothing yet. */
  @Input() show = false;

  /** Null until loaded. */
  protected readonly days = signal<OpsDay[] | null>(null);
  protected readonly selected = signal<string | null>(null);
  protected readonly day = computed(() => this.days()?.find((d) => d.date === this.selected()) ?? null);
  /** The task being saved. */
  protected readonly saving = signal<number | null>(null);
  /** The task whose note is open. */
  protected readonly noteOpen = signal<number | null>(null);
  protected noteText = '';

  /** The day's tasks store by store (in the order of the day's stores), then the ones for no store in particular. */
  protected readonly groups = computed(() => {
    const d = this.day();
    if (!d) return [];
    const groups: { key: string; name: string | null; color: string | null; tasks: OpsTask[] }[] = [];
    for (const st of d.stores) {
      const tasks = d.tasks.filter((t) => t.storeId === st.storeId);
      if (tasks.length) groups.push({ key: 's' + st.storeId, name: st.storeName, color: st.storeColor, tasks });
    }
    const ids = new Set(d.stores.map((s) => s.storeId));
    const rest = d.tasks.filter((t) => t.storeId === null || !ids.has(t.storeId));
    if (rest.length) groups.push({ key: 'any', name: groups.length ? 'Everything else' : null, color: null, tasks: rest });
    return groups;
  });

  ngOnInit(): void {
    this.api.myOpsDays().subscribe({
      next: (list) => {
        this.days.set(list);
        // Today when it is there, otherwise the next day coming, otherwise the last one.
        const pick = list.find((d) => d.date >= this.todayIso) ?? list[list.length - 1];
        this.selected.set(pick?.date ?? null);
      },
      error: () => this.days.set([]),
    });
  }

  protected select(date: string): void {
    this.selected.set(date);
    this.noteOpen.set(null);
  }

  protected done(d: OpsDay): number {
    return d.tasks.filter((t) => t.status === 'DONE').length;
  }

  /** Tasks not reported on yet. */
  protected left(d: OpsDay): number {
    return d.tasks.filter((t) => t.status === 'TODO').length;
  }

  protected toggleDone(t: OpsTask): void {
    this.report(t, t.status === 'DONE' ? 'TODO' : 'DONE', null);
  }

  /** In progress: started, not finished yet. A second tap takes it back. */
  protected inProgress(t: OpsTask): void {
    this.report(t, t.status === 'IN_PROGRESS' ? 'TODO' : 'IN_PROGRESS', null);
  }

  /** Not done: the note opens so they can say why. A second tap takes it back. */
  protected notDone(t: OpsTask): void {
    if (t.status === 'NOT_DONE') {
      this.report(t, 'TODO', null);
      return;
    }
    this.report(t, 'NOT_DONE', null);
    this.openNote(t);
  }

  protected openNote(t: OpsTask): void {
    this.noteText = t.note ?? '';
    this.noteOpen.set(t.id);
  }

  protected saveNote(t: OpsTask): void {
    this.report(t, null, this.noteText.trim(), () => {
      this.noteOpen.set(null);
      this.toast.success('Note saved.');
    });
  }

  private report(t: OpsTask, status: OpsTaskStatus | null, note: string | null, after?: () => void): void {
    this.saving.set(t.id);
    this.api.updateOpsTask(t.id, status, note).subscribe({
      next: (saved) => {
        this.days.update((list) =>
          (list ?? []).map((d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === saved.id ? saved : x)) })),
        );
        this.saving.set(null);
        after?.();
      },
      error: () => this.saving.set(null),
    });
  }
}
