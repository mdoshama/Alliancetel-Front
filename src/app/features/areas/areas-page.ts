import { DestroyRef, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormBuilder, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../../core/api.service';
import { LiveService } from '../../core/live.service';
import { Area, SubArea } from '../../core/models';
import { ConfirmService } from '../../core/confirm.service';
import { ToastService } from '../../core/toast.service';
import { Modal } from '../../shared/modal';
import { Pagination } from '../../shared/pagination';
import { applyServerErrors, clean, fieldError, notBlank, placeName, safeText } from '../../core/validation';
import { matchesSearch, savePageSize, savedPageSize, slicePage } from '../../core/paging';

@Component({
  selector: 'app-areas-page',
  imports: [ReactiveFormsModule, FormsModule, RouterLink, Modal, Pagination],
  templateUrl: './areas-page.html',
})
export class AreasPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly live = inject(LiveService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder);
  private readonly confirm = inject(ConfirmService);

  protected readonly areas = signal<Area[]>([]);
  protected readonly loading = signal(true);
  protected readonly search = signal('');
  protected readonly page = signal(0);
  protected readonly pageSize = signal(savedPageSize());
  /** Areas matching the search, one page at a time (the list is small, so this runs in the browser). */
  protected readonly matching = computed(() =>
    this.areas().filter((a) => matchesSearch(this.search(), a.name, a.description)),
  );
  protected readonly view = computed(() => slicePage(this.matching(), this.page(), this.pageSize()));

  protected onSearch(text: string): void {
    this.search.set(text);
    this.page.set(0);
  }

  protected changePageSize(size: number): void {
    savePageSize(size);
    this.pageSize.set(size);
    this.page.set(0);
  }
  protected readonly saving = signal(false);
  protected readonly editing = signal<Area | null>(null);
  protected readonly modalOpen = signal(false);

  protected readonly fieldError = fieldError;

  protected readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, notBlank, Validators.maxLength(100), placeName]],
    description: ['', [Validators.maxLength(255), safeText]],
    active: [true],
  });

  ngOnInit(): void {
    this.load();
    // Changes made on another device show up without a refresh.
    this.live.on(['people'], this.destroyRef, () => this.load());
  }

  protected load(): void {
    this.loading.set(true);
    this.api.areas().subscribe({
      next: (list) => {
        this.areas.set(list);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  protected openCreate(): void {
    this.editing.set(null);
    this.form.reset({ name: '', description: '', active: true });
    this.modalOpen.set(true);
  }

  protected openEdit(area: Area): void {
    this.editing.set(area);
    this.form.reset({ name: area.name, description: area.description ?? '', active: area.active });
    this.modalOpen.set(true);
  }

  protected save(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const value = this.form.getRawValue();
    const body = { name: clean(value.name) ?? '', description: clean(value.description), active: value.active };
    const current = this.editing();
    const request = current ? this.api.updateArea(current.id, body) : this.api.createArea(body);
    this.saving.set(true);
    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.modalOpen.set(false);
        this.toast.success(current ? `Area "${saved.name}" updated.` : `Area "${saved.name}" created.`);
        this.load();
      },
      error: (err) => {
        this.saving.set(false);
        applyServerErrors(this.form, err);
      },
    });
  }

  protected readonly toggling = signal<number | null>(null);

  /** Turns an area on (shown for scheduling everywhere) or off (hidden until it's ready). */
  protected async toggle(area: Area): Promise<void> {
    const on = !area.active;
    if (!on) {
      const ok = await this.confirm.ask({
        title: `Turn off ${area.name}?`,
        message: 'Hidden from schedules, day-off requests, time clock and dashboard until you turn it on.',
        icon: 'bi-toggle-off',
        notes: ['Its stores and employees stay. You can still set them up.'],
        confirmText: 'Turn off',
      });
      if (!ok) return;
    }
    this.toggling.set(area.id);
    this.api.updateArea(area.id, { name: area.name, description: area.description ?? null, active: on }).subscribe({
      next: (saved) => {
        this.toggling.set(null);
        this.areas.update((list) => list.map((a) => (a.id === saved.id ? { ...a, active: saved.active } : a)));
        this.toast.success(`${saved.name} is ${saved.active ? 'on' : 'off'}.`);
      },
      error: () => this.toggling.set(null),
    });
  }

  // ---------- Sub areas (groups inside a big area) ----------

  /** The area whose sub areas are being edited, or null when the dialog is closed. */
  protected readonly subAreaOf = signal<Area | null>(null);
  protected readonly subAreas = signal<SubArea[]>([]);
  protected readonly subLoading = signal(false);
  protected readonly subSaving = signal(false);
  protected readonly newSubName = signal('');
  /** The sub area being renamed and the name typed so far. */
  protected readonly renaming = signal<{ id: number; name: string } | null>(null);

  protected openSubAreas(area: Area): void {
    this.subAreaOf.set(area);
    this.subAreas.set([]);
    this.newSubName.set('');
    this.renaming.set(null);
    this.loadSubAreas();
  }

  protected closeSubAreas(): void {
    this.subAreaOf.set(null);
    this.load();
  }

  private loadSubAreas(): void {
    const area = this.subAreaOf();
    if (!area) return;
    this.subLoading.set(true);
    this.api.subAreas(area.id).subscribe({
      next: (list) => {
        this.subAreas.set(list);
        this.subLoading.set(false);
      },
      error: () => this.subLoading.set(false),
    });
  }

  protected addSubArea(): void {
    const area = this.subAreaOf();
    const name = clean(this.newSubName());
    if (!area || !name || this.subSaving()) return;
    this.subSaving.set(true);
    this.api.createSubArea(area.id, name).subscribe({
      next: (saved) => {
        this.subSaving.set(false);
        this.newSubName.set('');
        this.toast.success(`${saved.name} added.`);
        this.loadSubAreas();
      },
      error: () => this.subSaving.set(false),
    });
  }

  protected startRename(sub: SubArea): void {
    this.renaming.set({ id: sub.id, name: sub.name });
  }

  protected typeRename(name: string): void {
    this.renaming.update((r) => (r ? { ...r, name } : r));
  }

  protected saveRename(): void {
    const area = this.subAreaOf();
    const r = this.renaming();
    const name = clean(r?.name ?? '');
    if (!area || !r || !name || this.subSaving()) return;
    this.subSaving.set(true);
    this.api.renameSubArea(area.id, r.id, name).subscribe({
      next: () => {
        this.subSaving.set(false);
        this.renaming.set(null);
        this.loadSubAreas();
      },
      error: () => this.subSaving.set(false),
    });
  }

  protected async removeSubArea(sub: SubArea): Promise<void> {
    const area = this.subAreaOf();
    if (!area) return;
    const ok = await this.confirm.ask({
      title: `Delete ${sub.name}?`,
      message: 'Its people become floaters. Nothing else changes.',
      icon: 'bi-trash',
      tone: 'danger',
      confirmText: 'Delete',
    });
    if (!ok) return;
    this.api.deleteSubArea(area.id, sub.id).subscribe(() => {
      this.toast.success(`${sub.name} deleted.`);
      this.loadSubAreas();
    });
  }

  protected async remove(area: Area): Promise<void> {
    const ok = await this.confirm.ask({
      title: `Delete ${area.name}?`,
      message: 'This permanently removes the area.',
      icon: 'bi-trash',
      tone: 'danger',
      notes: ['Only when no one is assigned. Otherwise turn it off.'],
      confirmText: 'Delete area',
    });
    if (!ok) {
      return;
    }
    this.api.deleteArea(area.id).subscribe(() => {
      this.toast.success(`Area "${area.name}" deleted.`);
      this.load();
    });
  }
}
