import { Component, ElementRef, OnInit, computed, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { OpsDayRequest, OpsStop, OpsTaskStatus } from '../../core/models';

/** A store that can be put on the day. */
interface PlanStore {
  id: number;
  name: string;
  color: string | null;
  areaId: number;
  areaName: string;
}

/** A line of the task list while it is being edited (key: stable while typing, also for new lines). */
interface PlanTask {
  key: number;
  id: number | null;
  title: string;
  storeId: number | null;
  status: OpsTaskStatus;
  note: string | null;
}

const STATUS_LABEL: Record<OpsTaskStatus, string> = { TODO: 'To do', DONE: 'Done', NOT_DONE: 'Not done' };
const STATUS_ICON: Record<OpsTaskStatus, string> = {
  TODO: 'bi-circle',
  DONE: 'bi-check-circle-fill',
  NOT_DONE: 'bi-x-circle-fill',
};

/**
 * The plan of one Operations day, inside the day's dialog on the schedule: the stores they go to (as many as wanted,
 * in any area) and, for the people who make the schedule, the day's task list. The dialog reads {@link value} when
 * it is saved.
 */
@Component({
  selector: 'app-ops-day-plan',
  imports: [FormsModule],
  template: `
    <section class="odp-block">
      <div class="odp-head">
        <i class="bi bi-geo-alt-fill"></i> Stores
        @if (picked().length) { <span class="odp-count">{{ picked().length }}</span> }
      </div>
      @if (picked().length) {
        <div class="odp-picked">
          @for (st of picked(); track st.id; let i = $index) {
            <span class="odp-stop" [style.--store-color]="st.color">
              <span class="odp-stop-n">{{ i + 1 }}</span>
              <span class="odp-stop-name">{{ st.name }}</span>
              @if (st.areaId !== areaId()) { <span class="odp-stop-area">{{ st.areaName }}</span> }
              <button type="button" [attr.aria-label]="'Remove ' + st.name" (click)="toggle(st)"><i class="bi bi-x-lg"></i></button>
            </span>
          }
        </div>
      }
      @if (all().length > 8) {
        <div class="odp-find">
          <i class="bi bi-search"></i>
          <input type="search" class="form-control" placeholder="Search stores" aria-label="Search stores"
                 [ngModel]="query()" (ngModelChange)="query.set($event)" />
        </div>
      }
      @if (areas().length > 1 && !query().trim()) {
        <div class="odp-areas" role="tablist" aria-label="Area">
          @for (a of areas(); track a.id) {
            <button type="button" role="tab" [attr.aria-selected]="a.id === area()" [class.active]="a.id === area()"
                    (click)="area.set(a.id)">
              {{ a.name }}
              @if (a.picked) { <span class="odp-area-n">{{ a.picked }}</span> }
            </button>
          }
        </div>
      }
      <div class="ops-visit-options">
        @for (st of shown(); track st.id) {
          <button type="button" class="ops-visit" [class.active]="isPicked(st.id)" [attr.aria-pressed]="isPicked(st.id)"
                  [style.--store-color]="st.color" (click)="toggle(st)">
            @if (isPicked(st.id)) { <i class="bi bi-check-lg"></i> } @else { <span class="store-dot"></span> }
            {{ st.name }}
            @if (query().trim() && st.areaId !== areaId()) { <span class="odp-chip-area">{{ st.areaName }}</span> }
          </button>
        } @empty {
          <span class="odp-empty">No stores</span>
        }
      </div>
    </section>

    @if (manager()) {
      <section class="odp-block">
        <div class="odp-head">
          <i class="bi bi-list-check"></i> Tasks
          @if (tasks().length) {
            <span class="odp-count" [class.is-done]="doneCount() === tasks().length">{{ doneCount() }}/{{ tasks().length }}</span>
          }
          @if (!ready()) { <span class="spinner-border spinner-border-sm ms-1" aria-label="Loading"></span> }
        </div>
        @if (tasks().length) {
          <ol class="odp-tasks">
            @for (t of tasks(); track t.key; let i = $index) {
              <li class="odp-task status-{{ t.status }}">
                <span class="odp-task-state" [attr.title]="statusLabel[t.status]"><i class="bi" [class]="statusIcon[t.status]"></i></span>
                <div class="odp-task-main">
                  <input type="text" class="form-control" maxlength="200" [attr.aria-label]="'Task ' + (i + 1)"
                         [ngModel]="t.title" (ngModelChange)="patch(t, { title: $event })"
                         (keydown.enter)="$event.preventDefault(); focusNew()" />
                  @if (t.status !== 'TODO' || t.note) {
                    <div class="odp-task-report">
                      @if (t.status !== 'TODO') { <span class="odp-task-badge">{{ statusLabel[t.status] }}</span> }
                      @if (t.note) { <span class="odp-task-note"><i class="bi bi-chat-left-text"></i> {{ t.note }}</span> }
                    </div>
                  }
                </div>
                @if (picked().length) {
                  <select class="form-select odp-task-store" aria-label="Store" [ngModel]="t.storeId"
                          (ngModelChange)="patch(t, { storeId: $event })">
                    <option [ngValue]="null">Any store</option>
                    @for (st of picked(); track st.id) {
                      <option [ngValue]="st.id">{{ st.name }}</option>
                    }
                  </select>
                }
                <button type="button" class="odp-task-del" aria-label="Remove task" title="Remove" (click)="remove(t)">
                  <i class="bi bi-trash3"></i>
                </button>
              </li>
            }
          </ol>
        }
        <div class="odp-new">
          <span class="odp-task-state is-new"><i class="bi bi-plus-lg"></i></span>
          <input #newTask type="text" class="form-control" maxlength="200" placeholder="Add a task" aria-label="New task"
                 [(ngModel)]="draft" (keydown.enter)="$event.preventDefault(); add()" (paste)="onPaste($event)" />
          @if (picked().length) {
            <select class="form-select odp-task-store" aria-label="Store for the new task" [(ngModel)]="draftStore">
              <option [ngValue]="null">Any store</option>
              @for (st of picked(); track st.id) {
                <option [ngValue]="st.id">{{ st.name }}</option>
              }
            </select>
          }
          <button type="button" class="btn btn-primary odp-add" [disabled]="!draft.trim()" (click)="add()">Add</button>
        </div>
        <div class="odp-hint"><i class="bi bi-keyboard"></i> Enter = next task · paste a list = many tasks</div>
      </section>
    }
  `,
})
export class OpsDayPlan implements OnInit {
  private readonly api = inject(ApiService);

  readonly employeeId = input.required<number>();
  readonly date = input.required<string>();
  /** The schedule's own area: its stores come first. */
  readonly areaId = input.required<number>();
  readonly areaName = input('');
  readonly areaStores = input<{ id: number; name: string; color: string | null }[]>([]);
  /** Operations and Trainers go to any area; a manager acting as Operations stays in this one. */
  readonly roaming = input(false);
  /** The schedule maker: sees and writes the task list. The person themselves only marks stores. */
  readonly manager = input(false);
  /** The stores already on the day, as the schedule shows them. */
  readonly initial = input<OpsStop[]>([]);

  protected readonly statusLabel = STATUS_LABEL;
  protected readonly statusIcon = STATUS_ICON;

  /** Stores of the other areas (loaded for people who go anywhere). */
  private readonly elsewhere = signal<PlanStore[]>([]);
  protected readonly picked = signal<PlanStore[]>([]);
  protected readonly tasks = signal<PlanTask[]>([]);
  protected readonly query = signal('');
  protected readonly area = signal(0);
  /** False while the day's plan is still loading (saving then would wipe the list). */
  readonly ready = signal(false);

  protected draft = '';
  protected draftStore: number | null = null;
  private nextKey = 1;
  private readonly newTask = viewChild<ElementRef<HTMLInputElement>>('newTask');

  /** Every store that can be picked: this area's first, then the others area by area. */
  protected readonly all = computed<PlanStore[]>(() => {
    const here = this.areaStores().map((s) => ({ ...s, areaId: this.areaId(), areaName: this.areaName() }));
    const ids = new Set(here.map((s) => s.id));
    return [...here, ...this.elsewhere().filter((s) => !ids.has(s.id))];
  });

  /** The areas as tabs, this one first, each with how many of its stores are on the day. */
  protected readonly areas = computed(() => {
    const byArea = new Map<number, { id: number; name: string; picked: number }>();
    for (const s of this.all()) {
      if (!byArea.has(s.areaId)) byArea.set(s.areaId, { id: s.areaId, name: s.areaName || 'This area', picked: 0 });
    }
    for (const s of this.picked()) {
      const a = byArea.get(s.areaId);
      if (a) a.picked++;
    }
    return [...byArea.values()];
  });

  /** The stores listed right now: the chosen area's, or every match of the search. */
  protected readonly shown = computed(() => {
    const q = this.query().trim().toLowerCase();
    if (q) return this.all().filter((s) => s.name.toLowerCase().includes(q) || s.areaName.toLowerCase().includes(q));
    return this.areas().length > 1 ? this.all().filter((s) => s.areaId === this.area()) : this.all();
  });

  protected readonly doneCount = computed(() => this.tasks().filter((t) => t.status === 'DONE').length);

  ngOnInit(): void {
    this.area.set(this.areaId());
    this.picked.set(this.initial().map(fromStop));
    if (this.roaming()) {
      this.api.visitStores().subscribe({
        next: (list) =>
          this.elsewhere.set(list.map((s) => ({ id: s.id, name: s.name, color: s.color, areaId: s.areaId, areaName: s.areaName }))),
        error: () => undefined,
      });
    }
    if (!this.manager()) {
      this.ready.set(true);
      return;
    }
    this.api.opsDay(this.employeeId(), this.date()).subscribe({
      next: (day) => {
        this.picked.set(day.stores.map(fromStop));
        this.tasks.set(
          day.tasks.map((t) => ({ key: this.nextKey++, id: t.id, title: t.title, storeId: t.storeId, status: t.status, note: t.note })),
        );
        this.ready.set(true);
      },
      // The dialog stays closed to saving: without the list, a save would remove tasks already written.
      error: () => undefined,
    });
  }

  protected isPicked(storeId: number): boolean {
    return this.picked().some((s) => s.id === storeId);
  }

  /** Puts a store on the day (at the end) or takes it off; its tasks stay, for any store. */
  protected toggle(store: PlanStore): void {
    if (this.isPicked(store.id)) {
      this.picked.update((list) => list.filter((s) => s.id !== store.id));
      this.tasks.update((list) => list.map((t) => (t.storeId === store.id ? { ...t, storeId: null } : t)));
      if (this.draftStore === store.id) this.draftStore = null;
    } else {
      this.picked.update((list) => [...list, store]);
    }
  }

  protected patch(task: PlanTask, change: Partial<PlanTask>): void {
    this.tasks.update((list) => list.map((t) => (t.key === task.key ? { ...t, ...change } : t)));
  }

  protected remove(task: PlanTask): void {
    this.tasks.update((list) => list.filter((t) => t.key !== task.key));
  }

  /** Adds what is typed as the next task and keeps the cursor there for the one after. */
  protected add(): void {
    this.addLines([this.draft]);
    this.draft = '';
    this.focusNew();
  }

  /** A pasted list (one task per line, bullets and numbers dropped) becomes one task per line. */
  protected onPaste(event: ClipboardEvent): void {
    const text = event.clipboardData?.getData('text') ?? '';
    if (!/\r?\n/.test(text.trim())) return;
    event.preventDefault();
    this.addLines(text.split(/\r?\n/));
  }

  private addLines(lines: string[]): void {
    const room = Math.max(0, 40 - this.tasks().length);
    const fresh = lines
      .map((l) => l.replace(/^\s*(?:[-*•◦▪]|\d+[.)]|\[[ xX]?\])\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 200))
      .filter((l) => l.length > 0)
      .slice(0, room)
      .map((title): PlanTask => ({ key: this.nextKey++, id: null, title, storeId: this.draftStore, status: 'TODO', note: null }));
    if (fresh.length) this.tasks.update((list) => [...list, ...fresh]);
  }

  protected focusNew(): void {
    this.newTask()?.nativeElement.focus();
  }

  /** The day as it stands, to save (a task still being typed counts). The person themselves sends no task list. */
  value(): OpsDayRequest {
    const storeIds = this.picked().map((s) => s.id);
    if (!this.manager()) return { storeIds, tasks: null };
    const typed = this.draft.replace(/\s+/g, ' ').trim();
    const tasks = [
      ...this.tasks().map((t) => ({ id: t.id, title: t.title.trim(), storeId: t.storeId })),
      ...(typed ? [{ id: null, title: typed.slice(0, 200), storeId: this.draftStore }] : []),
    ].filter((t) => t.title.length > 0);
    return { storeIds, tasks };
  }
}

function fromStop(s: OpsStop): PlanStore {
  return { id: s.storeId, name: s.storeName, color: s.storeColor, areaId: s.areaId, areaName: s.areaName };
}
