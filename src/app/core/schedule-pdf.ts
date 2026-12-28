import type { jsPDF } from 'jspdf';
import type { autoTable as AutoTable } from 'jspdf-autotable';
import { isNativeApp } from './api-base';
import { DayHours, Schedule, isRoamingRole, visitNames, visitsLabel } from './models';
import { formatDay, formatWeekRange } from './date-utils';
import { awayAt, isBlankDay, worksAt } from './schedule-guests';
import { formatTime, minOn } from './store-hours';
import { hasSubAreas, sortRows, storeSubAreaRank, subAreaName } from './sub-areas';

/** File name like "AllianceTel-San-Diego-2026-11-02.pdf" ("...-DRAFT.pdf" for a week not published yet). */
export function schedulePdfName(s: Schedule): string {
  const area = s.areaName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `AllianceTel-${area || 'Schedule'}-${s.weekStart}${s.status === 'DRAFT' ? '-DRAFT' : ''}.pdf`;
}

/** File name for several areas in one PDF: "AllianceTel-3-areas-2026-11-02.pdf" ("...-DRAFT.pdf" if any is a draft). */
export function mergedPdfName(list: Schedule[]): string {
  if (list.length === 1) return schedulePdfName(list[0]);
  const draft = list.some((s) => s.status === 'DRAFT');
  return `AllianceTel-${list.length}-areas-${list[0]?.weekStart ?? 'Schedule'}${draft ? '-DRAFT' : ''}.pdf`;
}

/** Each day: people working against the people the open stores need (their minimums), and the difference. */
export function workingVsNeeded(s: Schedule): { working: number; needed: number; diff: number; label: string }[] {
  return s.dates.map((_, i) => {
    const working = s.dailyHeadCount?.[i] ?? 0;
    const needed = (s.storeCoverage ?? [])
      .filter((c) => c.storeId !== null && !c.dailyHours[i]?.closed)
      // The day's own minimum when the store has one (e.g. fewer on Sunday), otherwise its usual one.
      .reduce((n, c) => n + minOn(c, i), 0);
    const diff = working - needed;
    return { working, needed, diff, label: diff === 0 ? 'Exact' : diff > 0 ? `+${diff}` : `${-diff} short` };
  });
}

export type Rgb = [number, number, number];

/** Dark, high-contrast palette for print: navy ink, slate lines, strong status colors. */
const INK: Rgb = [15, 23, 42];
const INK_SOFT: Rgb = [51, 65, 85];
const LINE: Rgb = [100, 116, 139];
const WHITE: Rgb = [255, 255, 255];
const ROW_ALT: Rgb = [248, 250, 252];
const MUTED: Rgb = [100, 116, 139];
const FAINT: Rgb = [148, 163, 184];
const DAY_OFF_FILL: Rgb = [255, 251, 235];
const DAY_OFF_LINE: Rgb = [253, 230, 138];
const AMBER_INK: Rgb = [146, 64, 14];
const GREEN: Rgb = [21, 128, 61];
const RED: Rgb = [185, 28, 28];
const ACCENT: Rgb = [37, 99, 235];
const NAVY_2: Rgb = [30, 41, 59];
const GRID: Rgb = [203, 213, 225];
const AWAY_FILL: Rgb = [226, 232, 240];

/**
 * Row colors by role on the schedule: a pale fill (two shades for alternating rows), a solid edge and tag color.
 * The Market Manager stands apart from everyone: a dark navy row with a gold edge and their name in white (`text`);
 * in a store's team list their name is dark navy (`name`), where everyone else's is their edge color.
 */
export type RoleKind = 'MARKET_MANAGER' | 'MANAGER' | 'OPERATIONS' | 'EMPLOYEE' | 'FLOATER' | 'TRAINEE';
export const ROLE_STYLE: Record<RoleKind, { fill: Rgb; alt: Rgb; edge: Rgb; text?: Rgb; name?: Rgb }> = {
  MARKET_MANAGER: { fill: [23, 37, 84], alt: [30, 45, 96], edge: [245, 158, 11], text: [255, 255, 255], name: [23, 37, 84] },
  MANAGER: { fill: [219, 234, 254], alt: [204, 225, 253], edge: [29, 78, 216] },
  OPERATIONS: { fill: [224, 242, 254], alt: [207, 234, 252], edge: [3, 105, 161] },
  EMPLOYEE: { fill: [240, 253, 244], alt: [220, 247, 230], edge: [21, 128, 61] },
  FLOATER: { fill: [255, 237, 213], alt: [254, 222, 186], edge: [194, 65, 12] },
  TRAINEE: { fill: [243, 232, 255], alt: [233, 215, 254], edge: [126, 34, 206] },
};
export const roleKind = (r: { role: string; trainee?: boolean }): RoleKind =>
  r.role === 'MARKET_MANAGER' ? 'MARKET_MANAGER' : r.role === 'MANAGER' ? 'MANAGER' : r.role === 'OPERATIONS' || r.role === 'TRAINER' ? 'OPERATIONS'
    : r.trainee ? 'TRAINEE' : 'EMPLOYEE';

type PdfPerson = { role: string; trainee?: boolean; subAreaId?: number | null; employeeName: string };

/**
 * A person's color in the PDF. In a big area (one split into sub areas) the area's floaters, the people with no sub
 * area, have a color of their own; everywhere else it is {@link roleKind}.
 */
export function pdfKind(s: Pick<Schedule, 'subAreas'>, r: Omit<PdfPerson, 'employeeName'>): RoleKind {
  const kind = roleKind(r);
  return kind === 'EMPLOYEE' && hasSubAreas(s) && r.subAreaId == null && r.role !== 'AREA_MANAGER' ? 'FLOATER' : kind;
}

const KIND_ORDER: RoleKind[] = ['MARKET_MANAGER', 'MANAGER', 'OPERATIONS', 'EMPLOYEE', 'FLOATER', 'TRAINEE'];

/**
 * A big area's people in the PDF, as one plain list: the Market Manager on top, then managers, employees, floaters
 * and trainees, A to Z inside each. No sub area headings: the row colors tell the groups apart.
 */
export function bigAreaRows<T extends PdfPerson>(s: Pick<Schedule, 'subAreas'>, rows: readonly T[]): T[] {
  const rank = (r: T) => KIND_ORDER.indexOf(pdfKind(s, r));
  return [...rows].sort(
    (a, b) => rank(a) - rank(b) || a.employeeName.localeCompare(b.employeeName, undefined, { sensitivity: 'base' }),
  );
}

/**
 * Builds the week as a landscape PDF for printing and sharing.
 *
 * Every section starts with the company header (AllianceTel, area, week, status). Section 1, schedule by employee: one
 * row per person, each work day a pale chip with a solid edge in its store's color and days off in amber (just
 * "OFF", not where it came from). Section 2, on its own page: schedule by store (hours and team each day), then a location card per
 * store. Every page has a footer with page numbers. jsPDF loads only when someone asks for the PDF.
 */
export async function buildSchedulePdf(s: Schedule): Promise<Blob> {
  return buildSchedulesPdf([s]);
}

/**
 * Several areas' weeks in one PDF (a Market Manager's areas): each area's schedule in full, one after the other, every
 * area starting on a new page under its own header. Pages are numbered through the whole file.
 */
export async function buildSchedulesPdf(list: Schedule[]): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'letter' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 28;
  /** Which area each page belongs to, for its footer. */
  const owner: Schedule[] = [];
  list.forEach((s, i) => {
    if (i > 0) doc.addPage();
    const from = doc.getNumberOfPages();
    drawSchedule(doc, autoTable, s);
    for (let p = from; p <= doc.getNumberOfPages(); p++) owner[p] = s;
  });

  // ---- Footer on every page ----------------------------------------------------------------------------------
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    const s = owner[i] ?? list[0];
    doc.setPage(i);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.6);
    doc.line(margin, pageHeight - 24, pageWidth - margin, pageHeight - 24);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...ACCENT);
    doc.text('AllianceTel', margin, pageHeight - 12);
    const brandW = doc.getTextWidth('AllianceTel ');
    doc.setTextColor(...INK_SOFT);
    doc.setFont('helvetica', 'normal');
    if (s) {
      doc.text(`Enterprise Suite  ·  ${s.areaName}  ·  ${formatWeekRange(s.weekStart)}${s.status === 'DRAFT' ? '  ·  DRAFT' : ''}`,
        margin + brandW, pageHeight - 12);
    }
    doc.setFont('helvetica', 'bold');
    doc.text(`Page ${i} of ${pages}`, pageWidth - margin, pageHeight - 12, { align: 'right' });
  }

  return doc.output('blob');
}

/** One area's week, drawn from the top of the document's current page (see {@link buildSchedulePdf}). */
function drawSchedule(doc: jsPDF, autoTable: typeof AutoTable, s: Schedule): void {
  // Managers first, then employees, then trainees; A to Z within each (the same order as the schedule page).
  // A big area (split into sub areas) is one plain list too: managers, employees, floaters, trainees, each group in
  // its own color. Its stores still read sub area by sub area.
  const split = hasSubAreas(s);
  s = {
    ...s,
    rows: split ? bigAreaRows(s, s.rows) : sortRows(s, s.rows),
    stores: split
      ? [...s.stores].sort((a, b) => storeSubAreaRank(s, a.subAreaId) - storeSubAreaRank(s, b.subAreaId))
      : s.stores,
  };
  // Operations people (and Trainers) have a table of their own under the team's: they aren't store staff, and their
  // days list the stores they go to. Their tasks are never in the PDF.
  const opsRows = s.rows.filter((r) => isRoamingRole(r.role));
  const staff = s.rows.filter((r) => !isRoamingRole(r.role));
  const kindOf = (r: (typeof s.rows)[number]) => pdfKind(s, r);
  const personOn = (index: number) => (index >= 0 && staff[index] ? { row: staff[index], n: index } : undefined);
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 28;
  const draft = s.status === 'DRAFT';
  const lastY = () => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? margin + 80;

  /**
   * Top of every section: the company header (logo mark, "AllianceTel", "Enterprise Suite"), the area and week and
   * the status badge on the right, then the section number and title under it.
   * @returns where the content can start
   */
  const band = (section: string, title: string): number => {
    const h = 74;
    // Navy header with a lighter strip at the bottom and a blue accent line.
    doc.setFillColor(...INK);
    doc.rect(0, 0, pageWidth, h, 'F');
    doc.setFillColor(...NAVY_2);
    doc.rect(0, h - 18, pageWidth, 18, 'F');
    doc.setFillColor(...ACCENT);
    doc.rect(0, h, pageWidth, 3, 'F');

    // Logo mark: "AT" on a blue rounded square.
    doc.setFillColor(...ACCENT);
    doc.roundedRect(margin, 12, 34, 34, 8, 8, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('AT', margin + 17, 34, { align: 'center' });
    // Company name.
    doc.setFontSize(19);
    doc.text('AllianceTel', margin + 44, 29);
    doc.setFontSize(7.5);
    doc.setTextColor(147, 197, 253);
    doc.setCharSpace(1.6);
    doc.text('ENTERPRISE SUITE', margin + 45, 41);
    doc.setCharSpace(0);

    // Right: status badge, then area and week.
    const label = draft ? 'DRAFT · MAY STILL CHANGE' : 'PUBLISHED';
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    const w = doc.getTextWidth(label) + 22;
    doc.setFillColor(...(draft ? RED : GREEN));
    doc.roundedRect(pageWidth - margin - w, 12, w, 19, 9.5, 9.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.text(label, pageWidth - margin - w / 2, 24.5, { align: 'center' });
    doc.setFontSize(11);
    doc.text(s.areaName, pageWidth - margin, 45, { align: 'right' });

    // Strip: the week on the left, the section on the right.
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(226, 232, 240);
    doc.text(`WEEK OF ${formatWeekRange(s.weekStart).toUpperCase()}`, margin, h - 6);
    doc.setTextColor(147, 197, 253);
    doc.setCharSpace(0.8);
    doc.text(section.toUpperCase(), pageWidth - margin, h - 6, { align: 'right' });
    doc.setCharSpace(0);

    // Section title under the header.
    const ty = h + 30;
    doc.setFillColor(...ACCENT);
    doc.roundedRect(margin, ty - 15, 4, 19, 2, 2, 'F');
    doc.setTextColor(...INK);
    doc.setFontSize(17);
    doc.text(title, margin + 12, ty);
    return ty + 10;
  };

  // ---- Section 1: schedule by employee ----------------------------------------------------------------------
  const top = band('Section 1 of 2', 'Schedule by employee');

  // Two-line day headers: "MON" over "NOV 16".
  const dayHeads = s.dates.map((d) => {
    const [wd, md] = [formatDay(d, { weekday: 'short' }), formatDay(d, { month: 'short', day: 'numeric' })];
    return `${wd.toUpperCase()}\n${md.toUpperCase()}`;
  });
  const zebra = (row: number): Rgb => (row % 2 === 0 ? WHITE : ROW_ALT);
  /** Store colors, softened so the page reads calm and corporate: a pale wash with a solid edge. */
  const wash = (hex: string | null | undefined): Rgb => tint(hex, 0.9);

  /** A rounded chip inside a cell, with an optional colored edge on the left. */
  const chip = (x: number, y: number, w: number, h: number, fill: Rgb, edge?: Rgb, border?: Rgb) => {
    doc.setFillColor(...fill);
    if (border) {
      doc.setDrawColor(...border);
      doc.setLineWidth(0.6);
      doc.roundedRect(x, y, w, h, 3, 3, 'FD');
    } else {
      doc.roundedRect(x, y, w, h, 3, 3, 'F');
    }
    if (edge) {
      doc.setFillColor(...edge);
      doc.roundedRect(x, y, 3, h, 1.5, 1.5, 'F');
    }
  };
  const write = (text: string, x: number, y: number, size: number, color: Rgb, bold: boolean, maxW: number,
    align: 'left' | 'center' = 'left') => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...color);
    const line = (doc.splitTextToSize(text, maxW) as string[])[0] ?? '';
    doc.text(line, x, y, { align, baseline: 'middle' });
  };

  // ---- Section 1 table ---------------------------------------------------------------------------------------
  autoTable(doc, {
    head: [['TEAM MEMBER', ...dayHeads]],
    body: staff.map((row) => [row.employeeName, ...row.days.map(() => '')]),
    startY: top + 6,
    margin: { left: margin, right: margin, top: margin, bottom: 34 },
    theme: 'plain',
    // A person's row never splits over two pages (a split half would have no row number to look up).
    rowPageBreak: 'avoid',
    styles: {
      font: 'helvetica', fontSize: 9, textColor: INK, minCellHeight: 32, valign: 'middle',
      cellPadding: { top: 4, bottom: 4, left: 8, right: 4 },
      lineColor: GRID, lineWidth: { bottom: 0.5 },
    },
    headStyles: {
      fillColor: INK, textColor: 255, fontStyle: 'bold', fontSize: 8, halign: 'center', valign: 'middle',
      minCellHeight: 30, lineWidth: 0, cellPadding: { top: 4, bottom: 4, left: 8, right: 4 },
    },
    columnStyles: { 0: { cellWidth: 132 } },
    didParseCell: (data) => {
      if (data.section === 'head' && data.column.index === 0) data.cell.styles.halign = 'left';
      if (data.section === 'body') {
        // Each group has its own row color (managers blue, employees green, floaters orange, trainees purple),
        // alternating shades.
        const p = personOn(data.row.index);
        if (!p) return;
        const st = ROLE_STYLE[kindOf(p.row)];
        data.cell.styles.fillColor = p.n % 2 === 0 ? st.fill : st.alt;
      }
    },
    willDrawCell: (data) => {
      if (data.column.index === 0 && data.section === 'body' && personOn(data.row.index)) data.cell.text = [];
    },
    didDrawCell: (data) => {
      const { x, y, width: w, height: h } = data.cell;
      const cx = x + w / 2;
      if (data.section !== 'body') return;
      const row = personOn(data.row.index)?.row;
      if (!row) return;
      if (data.column.index === 0) {
        // Solid role-colored edge and the name; the color alone shows the role.
        const st = ROLE_STYLE[kindOf(row)];
        doc.setFillColor(...st.edge);
        doc.rect(x, y, 4, h, 'F');
        write(row.employeeName, x + 10, y + h / 2, 9.5, st.text ?? INK, true, w - 14);
        return;
      }
      const cell = row.days[data.column.index - 1];
      // A guest on a day they aren't here: the day stays empty.
      if (!cell || isBlankDay(row, cell)) return;
      const px = x + 4, py = y + 4, pw = w - 8, ph = h - 8;
      const away = awayAt(cell);
      if (away) {
        // Covering a store in another area that day: that store and its area, in a neutral chip.
        chip(px, py, pw, ph, AWAY_FILL, INK_SOFT);
        write(away.store, px + 8, y + h / 2 - (away.area ? 4.5 : 0), 8, INK, true, pw - 10);
        if (away.area) write(away.area, px + 8, y + h / 2 + 5.5, 7, MUTED, false, pw - 10);
      } else if (cell.type === 'WORK' && row.storeless) {
        // Operations: just "Work", with the store they visit that day if they marked one.
        // A manager acting as Operations (they stay in this table): "Work", and the stores they go to.
        const color = cell.visitStoreColor ?? '#64748B';
        const stops = visitsLabel(cell);
        chip(px, py, pw, ph, wash(color), rgb(color));
        write('Work', px + 8, y + h / 2 - (stops ? 4.5 : 0), 8, INK, true, pw - 10);
        if (stops) {
          write(`Visit · ${stops}`, px + 8, y + h / 2 + 5.5, 7, MUTED, false, pw - 10);
        }
      } else if (cell.type === 'WORK') {
        chip(px, py, pw, ph, wash(cell.storeColor), rgb(cell.storeColor));
        write(cell.storeName ?? 'Work', px + 8, y + h / 2 - 4.5, 8, INK, true, pw - 10);
        if (cell.opensAt && cell.closesAt) {
          write(`${formatTime(cell.opensAt)} – ${formatTime(cell.closesAt)}`, px + 8, y + h / 2 + 5.5, 7, MUTED, false, pw - 10);
        }
      } else if (cell.type === 'UNSET') {
        // A blank day in a draft built by hand: a dashed empty box.
        doc.setDrawColor(...FAINT);
        doc.setLineWidth(0.6);
        doc.setLineDashPattern([2, 2], 0);
        doc.roundedRect(px, py, pw, ph, 3, 3, 'S');
        doc.setLineDashPattern([], 0);
        write('—', cx, y + h / 2, 9, FAINT, true, pw, 'center');
      } else {
        // Any day off looks the same and just says "OFF": where it came from (asked for, regular, given by the
        // system or a manager) stays in the app.
        chip(px, py, pw, ph, DAY_OFF_FILL, undefined, DAY_OFF_LINE);
        write('OFF', cx, y + h / 2, 8, AMBER_INK, true, pw - 6, 'center');
      }
      if (cell.changedFrom) {
        // Changed after the week was first published: a red corner mark, so it stands out in the group chat.
        doc.setFillColor(220, 38, 38);
        doc.triangle(px + pw - 11, py, px + pw, py, px + pw, py + 11, 'F');
      }
    },
  });

  // ---- Operations: their own table, same days, each work day listing the stores they go to -------------------
  if (opsRows.length) {
    const edge = ROLE_STYLE.OPERATIONS.edge;
    const trainers = opsRows.filter((r) => r.role === 'TRAINER').length;
    const title = trainers === opsRows.length ? 'Trainers'
      : trainers > 0 ? 'Compliance / Operations · Trainers' : 'Compliance / Operations';
    /** The most stores one of their days has, so the row is tall enough to list them all. */
    const mostStops = (row: (typeof opsRows)[number]) =>
      Math.max(0, ...row.days.map((c) => (c.type === 'WORK' ? visitNames(c).length : 0)));
    let oy = lastY() + 30;
    if (oy + 30 + 32 + 24 + 9 * mostStops(opsRows[0]) > pageHeight - 40) {
      doc.addPage();
      oy = margin + 16;
    }
    doc.setFillColor(...edge);
    doc.roundedRect(margin, oy - 11, 4, 14, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text(title, margin + 12, oy);
    autoTable(doc, {
      head: [['TEAM MEMBER', ...dayHeads]],
      body: opsRows.map((row) => [row.employeeName, ...row.days.map(() => '')]),
      startY: oy + 9,
      margin: { left: margin, right: margin, top: margin, bottom: 34 },
      theme: 'plain',
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica', fontSize: 9, textColor: INK, minCellHeight: 32, valign: 'middle',
        cellPadding: { top: 4, bottom: 4, left: 8, right: 4 },
        lineColor: GRID, lineWidth: { bottom: 0.5 },
      },
      headStyles: {
        fillColor: edge, textColor: 255, fontStyle: 'bold', fontSize: 8, halign: 'center', valign: 'middle',
        minCellHeight: 30, lineWidth: 0, cellPadding: { top: 4, bottom: 4, left: 8, right: 4 },
      },
      columnStyles: { 0: { cellWidth: 132 } },
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 0) data.cell.styles.halign = 'left';
        const row = data.section === 'body' ? opsRows[data.row.index] : undefined;
        if (row) {
          const st = ROLE_STYLE.OPERATIONS;
          data.cell.styles.fillColor = data.row.index % 2 === 0 ? st.fill : st.alt;
          data.cell.styles.minCellHeight = Math.max(32, 26 + 9 * mostStops(row));
        }
      },
      willDrawCell: (data) => {
        if (data.section === 'body') data.cell.text = [];
      },
      didDrawCell: (data) => {
        if (data.section !== 'body') return;
        const row = data.row.index >= 0 ? opsRows[data.row.index] : undefined;
        if (!row) return;
        const { x, y, width: w, height: h } = data.cell;
        if (data.column.index === 0) {
          doc.setFillColor(...edge);
          doc.rect(x, y, 4, h, 'F');
          write(row.employeeName, x + 10, y + h / 2, 9.5, INK, true, w - 14);
          return;
        }
        const cell = row.days[data.column.index - 1];
        if (!cell || isBlankDay(row, cell)) return;
        const px = x + 4, py = y + 4, pw = w - 8, ph = h - 8;
        if (cell.type === 'WORK') {
          const stops = cell.visits?.length
            ? cell.visits.map((v) => ({ name: v.storeName, color: v.storeColor }))
            : visitNames(cell).map((name) => ({ name, color: cell.visitStoreColor ?? null }));
          const color = stops[0]?.color ?? '#64748B';
          chip(px, py, pw, ph, wash(color), rgb(color));
          if (stops.length === 0) {
            write('Work', px + 8, y + h / 2, 8, INK, true, pw - 10);
          } else {
            // "Work", then one store per line, each with a dot in its own color.
            write('Work', px + 8, py + 8, 8, INK, true, pw - 10);
            stops.forEach((st, k) => {
              const ly = py + 18.5 + k * 9;
              doc.setFillColor(...rgb(st.color));
              doc.circle(px + 10, ly, 1.6, 'F');
              write(st.name, px + 15, ly, 7, INK_SOFT, false, pw - 18);
            });
          }
        } else if (cell.type === 'UNSET') {
          doc.setDrawColor(...FAINT);
          doc.setLineWidth(0.6);
          doc.setLineDashPattern([2, 2], 0);
          doc.roundedRect(px, py, pw, ph, 3, 3, 'S');
          doc.setLineDashPattern([], 0);
          write('—', x + w / 2, y + h / 2, 9, FAINT, true, pw, 'center');
        } else {
          chip(px, py, pw, ph, DAY_OFF_FILL, undefined, DAY_OFF_LINE);
          write('OFF', x + w / 2, y + h / 2, 8, AMBER_INK, true, pw - 6, 'center');
        }
        if (cell.changedFrom) {
          doc.setFillColor(220, 38, 38);
          doc.triangle(px + pw - 11, py, px + pw, py, px + pw, py + 11, 'F');
        }
      },
    });
  }

  // Key: each store's color and code, then Off.
  let ky = lastY() + 18;
  if (ky > pageHeight - 48) {
    doc.addPage();
    ky = margin + 10;
  }
  let kx = margin;
  const key = (label: string, fill: Rgb, edge?: Rgb, border?: Rgb) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    const w = doc.getTextWidth(label) + 30;
    if (kx + w > pageWidth - margin) {
      kx = margin;
      ky += 18;
    }
    chip(kx, ky - 7, 16, 11, fill, edge, border);
    doc.setTextColor(...INK_SOFT);
    doc.text(label, kx + 21, ky + 1);
    kx += w;
  };
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...INK);
  doc.text('KEY', kx, ky + 1);
  kx += doc.getTextWidth('KEY') + 12;
  const kindLabel: Record<RoleKind, string> = {
    MARKET_MANAGER: 'Market Manager', MANAGER: 'Manager', EMPLOYEE: 'Employee', FLOATER: 'Floater', TRAINEE: 'Trainee', OPERATIONS: 'Operations / Trainer',
  };
  for (const k of ['MARKET_MANAGER', 'MANAGER', 'EMPLOYEE', 'FLOATER', 'TRAINEE', 'OPERATIONS'] as RoleKind[]) {
    if (s.rows.some((r) => kindOf(r) === k)) {
      const st = ROLE_STYLE[k];
      key(kindLabel[k], st.fill, st.edge);
    }
  }
  for (const st of s.stores) {
    key(st.name, wash(st.color), rgb(st.color));
  }
  key('Off', DAY_OFF_FILL, undefined, DAY_OFF_LINE);
  if (s.rows.some((r) => r.days.some((c) => !!c.changedFrom))) {
    // The red corner on a day: it was changed after the week was first published.
    const label = 'Changed after publishing';
    const w = doc.getTextWidth(label) + 34;
    if (kx + w > pageWidth - margin) {
      kx = margin;
      ky += 18;
    }
    doc.setFillColor(220, 38, 38);
    doc.triangle(kx + 5, ky - 7, kx + 16, ky - 7, kx + 16, ky + 4, 'F');
    doc.setTextColor(...INK_SOFT);
    doc.text(label, kx + 21, ky + 1);
    kx += w;
  }

  // ---- Section 2: schedule by store, always starting on its own page ----------------------------------------
  if (s.stores.length > 0) {
    const stores = storeDetails(s);
    doc.addPage();
    const t2 = band('Section 2 of 2', 'Schedule by store');
    // Each cell lists that day's hours and team; the text is drawn by hand below so the hours stand out.
    const teams = s.stores.map((st) => s.dates.map((_, i) => s.rows
      .filter((r) => worksAt(r.days[i], st.id))
      .map((r) => ({ name: shortName(r.employeeName), color: ROLE_STYLE[kindOf(r)].name ?? ROLE_STYLE[kindOf(r)].edge }))));
    autoTable(doc, {
      head: [['STORE', ...dayHeads]],
      body: stores.map((st) => [st.title, ...st.days]),
      startY: t2 + 6,
      margin: { left: margin, right: margin, top: margin, bottom: 34 },
      theme: 'plain',
      // A store's row (its hours and whole team) stays on one page: areas with many stores or big teams used to
      // split a row over two pages, and the second half had no store to draw, so the whole PDF failed.
      rowPageBreak: 'avoid',
      styles: {
        font: 'helvetica', fontSize: 8, textColor: INK, valign: 'top', minCellHeight: split ? 48 : 40,
        cellPadding: { top: 9, bottom: 8, left: 8, right: 6 },
        lineColor: GRID, lineWidth: { bottom: 0.5 },
      },
      headStyles: {
        fillColor: INK, textColor: 255, fontStyle: 'bold', fontSize: 8, halign: 'center', valign: 'middle',
        minCellHeight: 30, lineWidth: 0, cellPadding: { top: 4, bottom: 4, left: 12, right: 4 },
      },
      columnStyles: { 0: { cellWidth: 132 } },
      didParseCell: (data) => {
        if (data.section === 'head' && data.column.index === 0) data.cell.styles.halign = 'left';
        if (data.section === 'body') data.cell.styles.fillColor = zebra(data.row.index);
      },
      willDrawCell: (data) => {
        if (data.section === 'body') data.cell.text = [];
      },
      didDrawCell: (data) => {
        if (data.section !== 'body') return;
        const st = data.row.index >= 0 ? s.stores[data.row.index] : undefined;
        if (!st) return;
        const { x, y, width: w, height: h } = data.cell;
        if (data.column.index === 0) {
          doc.setFillColor(...rgb(st.color));
          doc.rect(x, y, 4, h, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.5);
          doc.setTextColor(...INK);
          doc.text(doc.splitTextToSize(st.name, w - 20)[0] as string, x + 12, y + 14);
          if (st.code) {
            doc.setFontSize(7);
            const cw = doc.getTextWidth(st.code) + 10;
            chip(x + 12, y + 20, cw, 12, wash(st.color), undefined, tint(st.color, 0.55));
            doc.setTextColor(...shade(st.color, 0.5));
            doc.text(st.code, x + 12 + cw / 2, y + 28.3, { align: 'center' });
          }
          const sub = split ? subAreaName(s, st.subAreaId) : null;
          if (sub) {
            write(sub.toUpperCase(), x + 12, y + (st.code ? 40 : 26), 6.5, MUTED, true, w - 20);
          }
          return;
        }
        const i = data.column.index - 1;
        const h0 = hoursOn(st.hours, s.dates[i]);
        if (!h0 || h0.closed) {
          chip(x + 4, y + 4, w - 8, h - 8, ROW_ALT, undefined, GRID);
          write('Closed', x + w / 2, y + h / 2, 8, FAINT, true, w - 10, 'center');
          return;
        }
        const hours = h0.opensAt && h0.closesAt ? `${formatTime(h0.opensAt)} – ${formatTime(h0.closesAt)}` : 'Open';
        doc.setFillColor(...rgb(st.color));
        doc.circle(x + 9, y + 11.5, 2, 'F');
        write(hours, x + 14, y + 12, 7.5, INK, true, w - 18);
        const team = teams[data.row.index]?.[i] ?? [];
        if (team.length === 0) {
          write('Nobody scheduled', x + 8, y + 24, 7.5, RED, true, w - 12);
        }
        // Names in their role's color (manager blue, employee green, trainee purple), like section 1.
        team.forEach((m, k) => write(m.name, x + 8, y + 24 + k * 10, 7.5, m.color, true, w - 12));
      },
    });
  }

  // ---- Store locations: one card per store ----------------------------------------------------------------
  if (s.stores.length > 0) {
    const cols = 3;
    const gap = 12;
    const cardW = (pageWidth - margin * 2 - gap * (cols - 1)) / cols;
    const cardH = 54;
    let y = lastY() + 22;
    if (y + 20 + cardH > pageHeight - 40) {
      doc.addPage();
      y = margin + 6;
    }
    doc.setFillColor(...ACCENT);
    doc.roundedRect(margin, y - 11, 4, 14, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(...INK);
    doc.text('Store locations', margin + 12, y);
    y += 12;
    s.stores.forEach((st, i) => {
      const col = i % cols;
      if (i > 0 && col === 0) {
        y += cardH + gap;
      }
      if (y + cardH > pageHeight - 40) {
        doc.addPage();
        y = margin + 6;
      }
      const x = margin + col * (cardW + gap);
      doc.setFillColor(...tint(st.color, 0.88));
      doc.setDrawColor(...tint(st.color, 0.5));
      doc.setLineWidth(0.8);
      doc.roundedRect(x, y, cardW, cardH, 6, 6, 'FD');
      doc.setFillColor(...rgb(st.color));
      doc.rect(x, y + 6, 4, cardH - 12, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10.5);
      doc.setTextColor(...shade(st.color, 0.55));
      const name = doc.splitTextToSize(st.name, cardW - 70)[0] as string;
      doc.text(name, x + 14, y + 17);
      if (st.code) {
        doc.setFontSize(8);
        const cw = doc.getTextWidth(st.code) + 12;
        doc.setFillColor(...rgb(st.color));
        doc.roundedRect(x + cardW - cw - 10, y + 7, cw, 14, 7, 7, 'F');
        doc.setTextColor(255, 255, 255);
        doc.text(st.code, x + cardW - cw / 2 - 10, y + 16.8, { align: 'center' });
      }
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...INK_SOFT);
      // Map pin: a dot on a small triangle, in the store's color.
      doc.setFillColor(...rgb(st.color));
      doc.circle(x + 17, y + 29.5, 3, 'F');
      doc.triangle(x + 14.4, y + 31, x + 19.6, y + 31, x + 17, y + 36, 'F');
      doc.setFillColor(255, 255, 255);
      doc.circle(x + 17, y + 29.5, 1.1, 'F');
      const address = st.address?.trim() || 'No address on file';
      const lines = (doc.splitTextToSize(address, cardW - 40) as string[]).slice(0, 2);
      lines.forEach((line, k) => doc.text(line, x + 26, y + 33 + k * 11));
    });
  }
}

/** Each store's line in the PDF: name and code, then each day's hours and the people working there. */
export function storeDetails(s: Schedule): { title: string; color: string; days: string[]; closed: boolean[] }[] {
  return s.stores.map((st) => {
    // The address is on the store's location card below the table.
    const title = st.name + (st.code ? ` (${st.code})` : '');
    const closed: boolean[] = [];
    const days = s.dates.map((date, i) => {
      const h = hoursOn(st.hours, date);
      if (!h || h.closed) {
        closed.push(true);
        return 'Closed';
      }
      closed.push(false);
      const team = s.rows
        .filter((r) => worksAt(r.days[i], st.id))
        .map((r) => shortName(r.employeeName));
      const hours = h.opensAt && h.closesAt ? `${formatTime(h.opensAt)} – ${formatTime(h.closesAt)}` : 'Open';
      // One person per line, so a name never breaks across lines.
      return [hours, ...(team.length ? team : ['Nobody scheduled'])].join('\n');
    });
    return { title, color: st.color, days, closed };
  });
}

/** The store's hours on a date (hours are listed by weekday). */
export function hoursOn(hours: DayHours[], date: string): DayHours | undefined {
  const day = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][
    new Date(date + 'T00:00:00').getDay()
  ];
  return hours.find((h) => h.day === day);
}

/** "Aisha Khan" → "Aisha K." so a day's team fits in its cell. */
export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : full;
}

/** A store color (e.g. "#2563EB") as RGB; slate gray if it isn't a valid color. */
export function rgb(hex: string | null | undefined): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) {
    return [100, 116, 139];
  }
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A light version of a store color, so bold dark text on it stays readable when printed. */
export function tint(hex: string | null | undefined, amount = 0.8): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) {
    return [255, 255, 255];
  }
  const [r, g, b] = rgb(hex);
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return [mix(r), mix(g), mix(b)];
}

/** A dark version of a store color for text on its tint (keeps strong contrast). */
export function shade(hex: string | null | undefined, amount = 0.55): Rgb {
  const [r, g, b] = rgb(hex);
  const mix = (c: number) => Math.round(c * (1 - amount));
  return [mix(r), mix(g), mix(b)];
}

/**
 * Saves the PDF to the device. In the iOS / Android app a download link does nothing, so the PDF is written to the
 * app's cache and the share sheet opens, where "Save to Files" / "Save to device" (or any app) can take it.
 */
export async function downloadBlob(blob: Blob, fileName: string): Promise<void> {
  if (isNativeApp()) {
    await nativeSharePdf(blob, fileName, fileName);
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Opens the device's share sheet with the PDF attached (WhatsApp, Mail, Messages… on phones and most laptops).
 * Resolves 'shared', 'cancelled', or 'unsupported' when the browser can't share files.
 */
export async function sharePdf(blob: Blob, fileName: string, title: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (isNativeApp()) {
    return nativeSharePdf(blob, fileName, title);
  }
  const file = new File([blob], fileName, { type: 'application/pdf' });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (!nav.share || !nav.canShare?.({ files: [file] })) {
    return 'unsupported';
  }
  try {
    await nav.share({ files: [file], title, text: title });
    return 'shared';
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') {
      return 'cancelled';
    }
    throw e;
  }
}

/** Like {@link sharePdf}, for any file (e.g. one day of the schedule as a picture). */
export async function shareFile(blob: Blob, fileName: string, title: string): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (isNativeApp()) {
    return nativeSharePdf(blob, fileName, title);
  }
  const file = new File([blob], fileName, { type: blob.type || 'application/octet-stream' });
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  if (!nav.share || !nav.canShare?.({ files: [file] })) {
    return 'unsupported';
  }
  try {
    await nav.share({ files: [file], title });
    return 'shared';
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') {
      return 'cancelled';
    }
    throw e;
  }
}

/** iOS / Android app: write the PDF to the app's cache folder and open the native share sheet with it. */
async function nativeSharePdf(blob: Blob, fileName: string, title: string): Promise<'shared' | 'cancelled'> {
  // Loaded only in the app, so the website doesn't download these plugins.
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([
    import('@capacitor/filesystem'),
    import('@capacitor/share'),
  ]);
  const { uri } = await Filesystem.writeFile({
    path: fileName,
    data: await blobToBase64(blob),
    directory: Directory.Cache,
  });
  try {
    await Share.share({ title, dialogTitle: title, files: [uri] });
    return 'shared';
  } catch (e) {
    // The plugin rejects with "Share canceled" when the person closes the sheet.
    if (/cancel/i.test(String((e as Error)?.message ?? e))) {
      return 'cancelled';
    }
    throw e;
  }
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}
