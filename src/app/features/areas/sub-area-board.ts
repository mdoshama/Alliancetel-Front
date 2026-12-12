import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { forkJoin } from 'rxjs';

import { ApiService } from '../../core/api.service';
import { ConfirmService } from '../../core/confirm.service';
import { Area, Employee, Store, SubArea } from '../../core/models';
import { ToastService } from '../../core/toast.service';
import { clean } from '../../core/validation';
import { Modal } from '../../shared/modal';

/** One column of the board: a sub area, or the people and stores with none (id 0). */
interface Column {
  id: number;
  name: string;
  stores: Store[];
  people: Employee[];
}

/**
 * Sub areas of a big area, as a board: one column per sub area with its stores and people, and a last column for
 * the floaters (no sub area). Tap names or stores to pick them, then tap a column's "Move here". Admins only.
 */
@Component({
  selector: 'app-sub-area-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Modal],
  template: `
    <app-modal [open]="area() !== null" size="xl" [title]="'Sub areas · ' + (area()?.name ?? '')" (closed)="closed.emit()">
      <form class="sab-add" (ngSubmit)="add()">
        <i class="bi bi-diagram-3"></i>
        <input class="form-control" name="newSubArea" placeholder="New sub area" maxlength="100" autocomplete="off"
               aria-label="New sub area" [ngModel]="newName()" (ngModelChange)="newName.set($event)" />
        <button type="submit" class="btn btn-primary" [disabled]="busy() || !newName().trim()">
          <i class="bi bi-plus-lg"></i> Add
        </button>
      </form>

      @if (loading()) {
        <div class="text-center py-5"><div class="spinner-border text-primary"></div></div>
      } @else {
        <div class="sab-board">
          @for (col of columns(); track col.id) {
            <section class="sab-col" [class.is-floaters]="col.id === 0" [class.is-target]="canMoveTo(col.id)">
              <header class="sab-head">
                @if (renaming()?.id === col.id) {
                  <input class="form-control form-control-sm" maxlength="100" autocomplete="off" aria-label="Sub area name"
                         [ngModel]="renaming()?.name" (ngModelChange)="typeRename($event)" (keydown.enter)="saveRename()" />
                  <button type="button" class="sab-icon is-ok" [disabled]="busy()" (click)="saveRename()" title="Save">
                    <i class="bi bi-check-lg"></i></button>
                  <button type="button" class="sab-icon" (click)="renaming.set(null)" title="Cancel">
                    <i class="bi bi-x-lg"></i></button>
                } @else {
                  <span class="sab-name">
                    @if (col.id === 0) { <i class="bi bi-shuffle"></i> }
                    {{ col.name }}
                  </span>
                  <span class="sab-count" title="People"><i class="bi bi-people-fill"></i>{{ col.people.length }}</span>
                  <span class="sab-count" title="Stores"><i class="bi bi-shop"></i>{{ col.stores.length }}</span>
                  @if (col.id !== 0) {
                    <button type="button" class="sab-icon" (click)="renaming.set({ id: col.id, name: col.name })" title="Rename">
                      <i class="bi bi-pencil"></i></button>
                    <button type="button" class="sab-icon is-danger" (click)="remove(col)" title="Delete">
                      <i class="bi bi-trash"></i></button>
                  }
                }
              </header>

              @if (canMoveTo(col.id)) {
                <button type="button" class="sab-move" [disabled]="busy()" (click)="moveTo(col)">
                  <i class="bi bi-arrow-down-circle-fill"></i> Move here
                </button>
              }

              @if (col.stores.length) {
                <div class="sab-stores">
                  @for (st of col.stores; track st.id) {
                    <button type="button" class="sab-store" [class.is-picked]="pickedStores().has(st.id)"
                            [style.--store-color]="st.color" (click)="toggleStore(st.id)">
                      <span class="store-dot"></span>{{ st.name }}
                    </button>
                  }
                </div>
              }

              <div class="sab-people">
                @for (p of col.people; track p.id) {
                  <button type="button" class="sab-person" [class.is-picked]="pickedPeople().has(p.id)"
                          [class.is-manager]="p.role === 'MANAGER'" [style.--store-color]="storeColor(p.homeStoreId)"
                          (click)="togglePerson(p.id)">
                    <span class="emp-avatar">{{ initials(p.fullName) }}</span>
                    <span class="sab-person-text">
                      <span class="sab-person-name">{{ p.fullName }}</span>
                      @if (p.homeStoreName) { <span class="sab-person-store">{{ p.homeStoreName }}</span> }
                    </span>
                    @if (pickedPeople().has(p.id)) { <i class="bi bi-check-circle-fill sab-tick"></i> }
                  </button>
                } @empty {
                  @if (!col.stores.length) { <div class="sab-empty"><i class="bi bi-inbox"></i></div> }
                }
              </div>
            </section>
          }
        </div>
      }

      <ng-container modal-footer>
        @if (pickedCount() > 0) {
          <span class="sab-picked"><i class="bi bi-check-circle-fill"></i> {{ pickedCount() }} selected</span>
          <button type="button" class="btn btn-light me-auto" (click)="clearPicks()">Clear</button>
        } @else {
          <span class="sab-hint me-auto"><i class="bi bi-hand-index-thumb"></i> Tap names, then “Move here”</span>
        }
        <button type="button" class="btn btn-primary" (click)="closed.emit()">Done</button>
      </ng-container>
    </app-modal>
  `,
})
export class SubAreaBoard {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly confirm = inject(ConfirmService);

  /** The area being organized; null closes the board. */
  readonly area = input<Area | null>(null);
  readonly closed = output<void>();

  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly subAreas = signal<SubArea[]>([]);
  protected readonly people = signal<Employee[]>([]);
  protected readonly stores = signal<Store[]>([]);
  protected readonly newName = signal('');
  protected readonly renaming = signal<{ id: number; name: string } | null>(null);
  protected readonly pickedPeople = signal<ReadonlySet<number>>(new Set());
  protected readonly pickedStores = signal<ReadonlySet<number>>(new Set());
  protected readonly pickedCount = computed(() => this.pickedPeople().size + this.pickedStores().size);

  /** The sub areas A to Z, then the people and stores with none. */
  protected readonly columns = computed<Column[]>(() => {
    const people = this.people();
    const stores = this.stores();
    const cols: Column[] = this.subAreas().map((s) => ({
      id: s.id,
      name: s.name,
      stores: stores.filter((st) => st.subAreaId === s.id),
      people: people.filter((p) => p.subAreaId === s.id),
    }));
    const known = new Set(cols.map((c) => c.id));
    cols.push({
      id: 0,
      name: 'Floaters',
      stores: stores.filter((st) => st.subAreaId == null || !known.has(st.subAreaId)),
      people: people.filter((p) => p.subAreaId == null || !known.has(p.subAreaId)),
    });
    return cols;
  });

  constructor() {
    effect(() => {
      const area = this.area();
      this.clearPicks();
      this.newName.set('');
      this.renaming.set(null);
      if (area) {
        this.subAreas.set([]);
        this.people.set([]);
        this.stores.set([]);
        this.load(true);
      }
    });
  }

  private load(spinner = false): void {
    const area = this.area();
    if (!area) return;
    if (spinner) this.loading.set(true);
    forkJoin({
      subAreas: this.api.subAreas(area.id),
      people: this.api.employees({ areaId: area.id, active: true }),
      stores: this.api.stores(area.id),
    }).subscribe({
      next: (r) => {
        if (this.area()?.id !== area.id) return;
        this.subAreas.set(r.subAreas);
        // Store staff of this area: managers first, then A to Z.
        this.people.set(
          r.people
            .filter((p) => p.areaId === area.id && (p.role === 'EMPLOYEE' || p.role === 'MANAGER' || p.role === 'OPERATIONS' || p.role === 'TRAINER' || p.role === 'AREA_MANAGER'))
            .sort((a, b) => Number(b.role === 'MANAGER') - Number(a.role === 'MANAGER') || a.fullName.localeCompare(b.fullName)),
        );
        this.stores.set(r.stores.filter((s) => s.areaId === area.id && s.active).sort((a, b) => a.name.localeCompare(b.name)));
        this.loading.set(false);
        this.busy.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.busy.set(false);
      },
    });
  }

  protected initials(name: string): string {
    const parts = name.trim().split(/\s+/);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : '')).toUpperCase();
  }

  protected storeColor(storeId: number | null): string | null {
    return storeId == null ? null : (this.stores().find((s) => s.id === storeId)?.color ?? null);
  }

  protected togglePerson(id: number): void {
    this.pickedPeople.update((set) => toggled(set, id));
  }

  protected toggleStore(id: number): void {
    this.pickedStores.update((set) => toggled(set, id));
  }

  protected clearPicks(): void {
    this.pickedPeople.set(new Set());
    this.pickedStores.set(new Set());
  }

  /** Something is picked and at least one of the picks isn't in this column already. */
  protected canMoveTo(columnId: number): boolean {
    if (this.pickedCount() === 0) return false;
    const col = this.columns().find((c) => c.id === columnId);
    if (!col) return false;
    const people = this.pickedPeople();
    const stores = this.pickedStores();
    const inCol = col.people.filter((p) => people.has(p.id)).length + col.stores.filter((s) => stores.has(s.id)).length;
    return inCol < this.pickedCount();
  }

  protected moveTo(col: Column): void {
    const area = this.area();
    if (!area || this.busy() || this.pickedCount() === 0) return;
    const n = this.pickedCount();
    this.busy.set(true);
    this.api
      .assignSubArea(area.id, { subAreaId: col.id, employeeIds: [...this.pickedPeople()], storeIds: [...this.pickedStores()] })
      .subscribe({
        next: () => {
          this.clearPicks();
          this.toast.success(`${n} moved to ${col.name}.`);
          this.load();
        },
        error: () => this.busy.set(false),
      });
  }

  protected add(): void {
    const area = this.area();
    const name = clean(this.newName());
    if (!area || !name || this.busy()) return;
    this.busy.set(true);
    this.api.createSubArea(area.id, name).subscribe({
      next: () => {
        this.newName.set('');
        this.load();
      },
      error: () => this.busy.set(false),
    });
  }

  protected typeRename(name: string): void {
    this.renaming.update((r) => (r ? { ...r, name } : r));
  }

  protected saveRename(): void {
    const area = this.area();
    const r = this.renaming();
    const name = clean(r?.name ?? '');
    if (!area || !r || !name || this.busy()) return;
    this.busy.set(true);
    this.api.renameSubArea(area.id, r.id, name).subscribe({
      next: () => {
        this.renaming.set(null);
        this.load();
      },
      error: () => this.busy.set(false),
    });
  }

  protected async remove(col: Column): Promise<void> {
    const area = this.area();
    if (!area) return;
    const ok = await this.confirm.ask({
      title: `Delete ${col.name}?`,
      message: 'Its people become floaters.',
      icon: 'bi-trash',
      tone: 'danger',
      confirmText: 'Delete',
    });
    if (!ok) return;
    this.busy.set(true);
    this.api.deleteSubArea(area.id, col.id).subscribe({
      next: () => {
        this.toast.success(`${col.name} deleted.`);
        this.load();
      },
      error: () => this.busy.set(false),
    });
  }
}

function toggled(set: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(set);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
