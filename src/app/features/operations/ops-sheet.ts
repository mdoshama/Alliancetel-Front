import { formatDay, formatWeekRange } from '../../core/date-utils';
import { OPS_STATUS_LABEL, OpsBoard, OpsBoardRow, OpsDay } from '../../core/models';

export type Rgb = [number, number, number];

export const SHEET_LABEL: Rgb = [29, 29, 31];
export const SHEET_GREY: Rgb = [110, 110, 115];
export const SHEET_CARD: Rgb = [245, 245, 247];
export const SHEET_SEP: Rgb = [229, 229, 234];
export const SHEET_ACCENT: Rgb = [37, 99, 235];
const GREEN: Rgb = [22, 128, 61];
const AMBER: Rgb = [194, 94, 0];
const RED: Rgb = [220, 38, 38];

/**
 * Off on the board: off on the weekly schedule AND nothing planned. A day with a store or a task is work, whatever
 * the weekly schedule says, so it never reads "Off".
 */
export function isOffDay(day: Pick<OpsDay, 'working' | 'stores' | 'tasks'>): boolean {
  return day.working === false && day.stores.length === 0 && day.tasks.length === 0;
}

/** The areas a person on the board belongs to, by name, the home area first ("LA, San Diego" → two names). */
export function rowAreas(row: Pick<OpsBoardRow, 'areaName'>): string[] {
  return (row.areaName ?? '').split(',').map((n) => n.trim()).filter(Boolean);
}

/** Every area the board's people belong to, A to Z: the choices of the area filter. */
export function boardAreas(board: Pick<OpsBoard, 'rows'> | null): string[] {
  const names = new Set<string>();
  for (const row of board?.rows ?? []) rowAreas(row).forEach((n) => names.add(n));
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/** One day of one person on the sheet that is shared with the team. */
export interface OpsSheetDay {
  label: string;
  off: boolean;
  /** Works that day on the weekly schedule (with nothing planned it reads "Work"). */
  working: boolean;
  /** The stores they go to, in order. */
  stores: string[];
  tasks: { text: string; color: Rgb }[];
}

export interface OpsSheetPerson {
  name: string;
  /** "Operations · LA, San Diego" */
  sub: string;
  days: OpsSheetDay[];
}

/** The week's plan to share with the Operations team (PDF and picture draw the same thing). */
export interface OpsSheet {
  weekStart: string;
  week: string;
  area: string;
  people: OpsSheetPerson[];
}

const roleLabel = (role: string) => (role === 'OPERATIONS' ? 'Operations' : role === 'TRAINER' ? 'Trainer' : 'Manager');

/**
 * The sheet for these people (as filtered on the board): a block per person, a line per day of the week with the
 * stores they are sent to and their tasks. A task that was reported on says where it stands.
 */
export function opsSheet(weekStart: string, rows: OpsBoardRow[], area: string | null): OpsSheet {
  return {
    weekStart,
    week: formatWeekRange(weekStart),
    area: area ?? 'All areas',
    people: rows.map((r) => ({
      name: r.name,
      sub: roleLabel(r.role) + (r.areaName ? ` · ${r.areaName}` : ''),
      days: r.days.map((d) => ({
        label: formatDay(d.date, { weekday: 'short', month: 'short', day: 'numeric' }),
        off: isOffDay(d),
        working: d.working === true,
        stores: d.stores.map((s) => s.storeName),
        tasks: d.tasks.map((t) => ({
          text: t.title + (t.storeName ? ` (${t.storeName})` : '') + (t.status === 'TODO' ? '' : ` · ${OPS_STATUS_LABEL[t.status]}`),
          color: t.status === 'DONE' ? GREEN : t.status === 'NOT_DONE' ? RED : t.status === 'IN_PROGRESS' ? AMBER : SHEET_LABEL,
        })),
      })),
    })),
  };
}

/** What a day with no store and no task says: "OFF", "Work", or a dash when the week's schedule isn't made yet. */
export function emptyDayText(day: OpsSheetDay): string {
  return day.off ? 'OFF' : day.working ? 'Work' : '—';
}

/** "AllianceTel-Operations-LA-2026-12-28.pdf" */
export function opsSheetName(sheet: OpsSheet, ext: 'pdf' | 'png'): string {
  const area = sheet.area.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'All-areas';
  return `AllianceTel-Operations-${area}-${sheet.weekStart}.${ext}`;
}

/**
 * The week's Operations plan as a PDF for the team, in the same Apple-like style as the attendance sheet: a large
 * title, then a rounded card per person with a line per day (stores in bold, tasks under them). jsPDF loads only
 * when asked for.
 */
export async function buildOpsPdf(sheet: OpsSheet): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const m = 44;
  const cw = W - 2 * m;
  const HEAD = 30, LH = 13, PADY = 8;
  const contentX = m + 104;
  const contentW = W - m - 14 - contentX;

  const font = (size: number, weight: 'normal' | 'bold', color: Rgb) => {
    doc.setFont('helvetica', weight);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };

  // Header: small brand line, large title, grey subtitle.
  let y = 54;
  doc.setFillColor(...SHEET_ACCENT);
  doc.roundedRect(m, y - 11, 14, 14, 3.5, 3.5, 'F');
  font(6.5, 'bold', [255, 255, 255]);
  doc.text('AT', m + 7, y - 1.6, { align: 'center' });
  font(9.5, 'bold', SHEET_GREY);
  doc.text('AllianceTel', m + 20, y);
  y += 34;
  font(28, 'bold', SHEET_LABEL);
  doc.text('Operations', m, y);
  y += 20;
  font(12, 'normal', SHEET_GREY);
  doc.text(`${sheet.week}  ·  ${sheet.area}`, m, y);
  y += 24;

  if (!sheet.people.length) {
    font(12, 'normal', SHEET_GREY);
    doc.text('No Operations people.', m, y + 10);
  }

  /** A day's lines, wrapped to the content column. */
  type Line = { text: string; bold: boolean; color: Rgb };
  const linesOf = (d: OpsSheetDay): Line[] => {
    const out: Line[] = [];
    if (d.stores.length) {
      font(10, 'bold', SHEET_LABEL);
      (doc.splitTextToSize(d.stores.join('  ·  '), contentW) as string[]).forEach((text) => out.push({ text, bold: true, color: SHEET_LABEL }));
    }
    for (const t of d.tasks) {
      font(9.5, 'normal', t.color);
      (doc.splitTextToSize(t.text, contentW - 10) as string[]).forEach((text, i) => out.push({ text: (i === 0 ? '•  ' : '    ') + text, bold: false, color: t.color }));
    }
    if (!out.length) out.push({ text: emptyDayText(d), bold: d.off, color: SHEET_GREY });
    return out;
  };

  for (const p of sheet.people) {
    const days = p.days.map((d) => ({ d, lines: linesOf(d) }));
    const heightOf = (n: number) => n * LH + PADY * 2;
    let i = 0;
    let first = true;
    while (i < days.length) {
      // As many days as fit on this page, in one rounded card under the person's name.
      let h = HEAD;
      let j = i;
      while (j < days.length && y + h + heightOf(days[j].lines.length) <= H - 50) h += heightOf(days[j++].lines.length);
      if (j === i) {
        if (y <= 60) {
          // A single day taller than a page: draw it anyway, on its own.
          h += heightOf(days[j++].lines.length);
        } else {
          doc.addPage();
          y = 56;
          continue;
        }
      }
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...SHEET_SEP);
      doc.setLineWidth(0.8);
      doc.roundedRect(m, y, cw, h, 12, 12, 'FD');
      doc.setFillColor(...SHEET_CARD);
      doc.roundedRect(m + 0.4, y + 0.4, cw - 0.8, HEAD, 12, 12, 'F');
      doc.rect(m + 0.4, y + HEAD - 12, cw - 0.8, 12, 'F');
      font(11.5, 'bold', SHEET_LABEL);
      doc.text(p.name + (first ? '' : '  (continued)'), m + 14, y + 19.5);
      font(9, 'normal', SHEET_GREY);
      doc.text(p.sub, W - m - 14, y + 19.5, { align: 'right' });
      let ry = y + HEAD;
      for (let k = i; k < j; k++) {
        const { d, lines } = days[k];
        if (k > i) {
          doc.setDrawColor(...SHEET_SEP);
          doc.setLineWidth(0.6);
          doc.line(m + 14, ry, W - m - 14, ry);
        }
        font(9, 'bold', SHEET_GREY);
        doc.text(d.label, m + 14, ry + PADY + 9.5);
        lines.forEach((l, n) => {
          font(l.bold ? 10 : 9.5, l.bold ? 'bold' : 'normal', l.color);
          doc.text(l.text, contentX, ry + PADY + 9.5 + n * LH);
        });
        ry += heightOf(lines.length);
      }
      y += h + 14;
      i = j;
      first = false;
    }
  }

  const pages = doc.getNumberOfPages();
  for (let n = 1; n <= pages; n++) {
    doc.setPage(n);
    font(8, 'normal', [174, 174, 178]);
    doc.text(`AllianceTel Enterprise${pages > 1 ? `  ·  ${n} / ${pages}` : ''}`, W / 2, H - 24, { align: 'center' });
  }
  return doc.output('blob');
}
