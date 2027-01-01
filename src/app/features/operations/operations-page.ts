import { Component, DestroyRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../../core/api.service';
import { addDays, formatDay, formatWeekRange, today, weekStartOf } from '../../core/date-utils';
import { LiveService } from '../../core/live.service';
import { OPS_STATUS_ICON, OPS_STATUS_LABEL, OpsBoard, OpsBoardRow, OpsDay, OpsTaskStatus } from '../../core/models';
import { downloadBlob, sharePdf } from '../../core/schedule-pdf';
import { ToastService } from '../../core/toast.service';
import { Modal } from '../../shared/modal';
import { OpsDayPlan } from '../schedule/ops-day-plan';
import { OpsCounts, boardUpdates, countTasks, isEmptyDay, timeAgo } from './ops-board';
import { boardAreas, buildOpsPdf, isOffDay, opsSheet, opsSheetName, rowAreas } from './ops-sheet';
import { buildOpsImage } from './ops-sheet-image';

type Feed = 'all' | OpsTaskStatus;

/**
 * Operations: the compliance and operations team's own place, for the people who make their schedule (admins and
 * managers). One week at a time, a line per person and a box per day: the stores they are sent to (any store, any
 * area) and their to-do list. Tapping a day opens it to pick stores and write tasks. What the team reports back (in
 * progress, done, not done, and what happened) shows on each day and, newest first, under "Updates". The board can
 * be narrowed to one area, and the week in view downloads as a PDF or a picture to share with the team.
 */
@Component({
  selector: 'app-operations-page',
  imports: [FormsModule, Modal, OpsDayPlan],
  templateUrl: './operations-page.html',
})
export class OperationsPage implements OnInit {
  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly live = inject(LiveService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly todayIso = today();
  protected readonly thisWeek = weekStartOf(today());
  protected readonly weekStart = signal(this.thisWeek);
  protected readonly board = signal<OpsBoard | null>(null);
  protected readonly loading = signal(true);
  protected readonly search = signal('');
  protected readonly format = formatDay;
  protected readonly ago = timeAgo;
  protected readonly statusLabel = OPS_STATUS_LABEL;
  protected readonly statusIcon = OPS_STATUS_ICON;

  protected readonly weekLabel = computed(() => formatWeekRange(this.weekStart()));
  /** The area filter: the areas the board's people belong to (null = all areas). */
  protected readonly areas = computed(() => boardAreas(this.board()));
  protected readonly area = signal<string | null>(null);
  /** The people of the chosen area (someone in several areas shows under each of them). */
  private readonly areaRows = computed(() => {
    const area = this.area();
    return (this.board()?.rows ?? []).filter((r) => area === null || rowAreas(r).includes(area));
  });
  protected readonly rows = computed(() => {
    const q = this.search().trim().toLowerCase();
    return this.areaRows().filter((r) => !q || r.name.toLowerCase().includes(q));
  });
  /** The week's tasks, everyone in view together. */
  protected readonly totals = computed<OpsCounts>(() =>
    countTasks(this.areaRows().flatMap((r) => r.days.flatMap((d) => d.tasks))));

  /** Making the PDF or the picture of the week. */
  protected readonly fileBusy = signal<'download' | 'image' | 'share' | null>(null);

  /** What the team reported this week, newest first, filtered by where the task stands. */
  protected readonly feed = signal<Feed>('all');
  protected readonly feeds: { id: Feed; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'IN_PROGRESS', label: 'In progress' },
    { id: 'NOT_DONE', label: 'Not done' },
    { id: 'DONE', label: 'Done' },
  ];
  protected readonly updates = computed(() => {
    const f = this.feed();
    return boardUpdates({ rows: this.areaRows() }).filter((u) => f === 'all' || u.task.status === f);
  });

  /** The day being planned. */
  protected readonly editing = signal<{ row: OpsBoardRow; day: OpsDay } | null>(null);
  protected readonly areaStores = signal<{ id: number; name: string; color: string | null }[]>([]);
  protected readonly saving = signal(false);
  private readonly plan = viewChild(OpsDayPlan);
  protected readonly planReady = computed(() => this.plan()?.ready() ?? false);

  ngOnInit(): void {
    this.load();
    // The team reported on a task, or a week changed, on another screen: show it here (not while a day is open).
    this.live.on(['schedule', 'people'], this.destroyRef, () => {
      if (!this.editing()) this.load(true);
    });
  }

  protected load(quiet = false): void {
    const week = this.weekStart();
    if (!quiet) this.loading.set(true);
    this.api.opsBoard(week).subscribe({
      next: (b) => {
        if (this.weekStart() !== week) return;
        this.board.set(b);
        // The chosen area has nobody this week (or anymore): back to all areas.
        if (this.area() !== null && !boardAreas(b).includes(this.area()!)) this.area.set(null);
        this.loading.set(false);
      },
      error: () => this.loading.set(false),
    });
  }

  protected shiftWeek(weeks: number): void {
    this.weekStart.set(addDays(this.weekStart(), weeks * 7));
    this.load();
  }

  protected goThisWeek(): void {
    this.weekStart.set(this.thisWeek);
    this.load();
  }

  protected initials(name: string): string {
    return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('');
  }

  protected roleLabel(role: string): string {
    return role === 'OPERATIONS' ? 'Operations' : role === 'TRAINER' ? 'Trainer' : 'Manager';
  }

  protected counts(day: OpsDay): OpsCounts {
    return countTasks(day.tasks);
  }

  protected rowCounts(row: OpsBoardRow): OpsCounts {
    return countTasks(row.days.flatMap((d) => d.tasks));
  }

  protected isEmpty(day: OpsDay): boolean {
    return isEmptyDay(day);
  }

  /** Off only when nothing is planned: a day with a store or a task is work and never says "Off". */
  protected isOff(day: OpsDay): boolean {
    return isOffDay(day);
  }

  // ---------- The week as a PDF or a picture ----------

  /** The week as shown (the area and the search apply), to share with the team. */
  private sheet() {
    return opsSheet(this.weekStart(), this.rows(), this.area());
  }

  protected async downloadPdf(): Promise<void> {
    if (!this.board() || this.fileBusy()) return;
    this.fileBusy.set('download');
    try {
      const sheet = this.sheet();
      await downloadBlob(await buildOpsPdf(sheet), opsSheetName(sheet, 'pdf'));
    } catch {
      this.toast.error("Couldn't create the PDF. Please try again.");
    } finally {
      this.fileBusy.set(null);
    }
  }

  /** The week as one picture: easier to save and post in a chat than a PDF. */
  protected async downloadImage(): Promise<void> {
    if (!this.board() || this.fileBusy()) return;
    this.fileBusy.set('image');
    try {
      const sheet = this.sheet();
      await downloadBlob(await buildOpsImage(sheet), opsSheetName(sheet, 'png'));
    } catch {
      this.toast.error("Couldn't create the image. Please try again.");
    } finally {
      this.fileBusy.set(null);
    }
  }

  /** Share sheet with the PDF (WhatsApp, Mail…); downloads it where sharing files isn't possible. */
  protected async sharePdf(): Promise<void> {
    if (!this.board() || this.fileBusy()) return;
    this.fileBusy.set('share');
    try {
      const sheet = this.sheet();
      const blob = await buildOpsPdf(sheet);
      const name = opsSheetName(sheet, 'pdf');
      if ((await sharePdf(blob, name, `Operations · ${sheet.area} · ${sheet.week}`)) === 'unsupported') {
        await downloadBlob(blob, name);
        this.toast.info('PDF downloaded. Attach it to your message.');
      }
    } catch {
      this.toast.error("Couldn't share the PDF. Try Download instead.");
    } finally {
      this.fileBusy.set(null);
    }
  }

  // ---------- Planning a day ----------

  protected open(row: OpsBoardRow, day: OpsDay): void {
    this.areaStores.set([]);
    this.editing.set({ row, day });
    // Their own area's stores come first in the picker.
    if (row.areaId !== null) {
      this.api.stores(row.areaId).subscribe({
        next: (list) => {
          if (this.editing()?.row.employeeId === row.employeeId) {
            this.areaStores.set(list.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, color: s.color })));
          }
        },
        error: () => undefined,
      });
    }
  }

  /** From "Updates": the day that task is on. */
  protected openUpdate(employeeId: number, date: string): void {
    const row = this.board()?.rows.find((r) => r.employeeId === employeeId);
    const day = row?.days.find((d) => d.date === date);
    if (row && day) this.open(row, day);
  }

  protected save(): void {
    const e = this.editing();
    const plan = this.plan();
    if (!e || !plan || !plan.ready() || this.saving()) return;
    this.saving.set(true);
    this.api.saveOpsDay(e.row.employeeId, e.day.date, plan.value()).subscribe({
      next: () => {
        this.saving.set(false);
        this.editing.set(null);
        this.toast.success(`${e.row.name} · ${formatDay(e.day.date, { weekday: 'short', month: 'short', day: 'numeric' })} saved`);
        this.load(true);
      },
      error: () => this.saving.set(false),
    });
  }
}
