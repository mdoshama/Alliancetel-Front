import { formatDay } from '../../core/date-utils';
import { StoreLogView, TimeClockDay, TimeClockRow } from '../../core/models';
import { formatTime } from '../../core/store-hours';

export type Rgb = [number, number, number];

export const REPORT_LABEL: Rgb = [29, 29, 31];
export const REPORT_GREY: Rgb = [110, 110, 115];
export const REPORT_CARD: Rgb = [245, 245, 247];
export const REPORT_SEP: Rgb = [229, 229, 234];
export const REPORT_ACCENT: Rgb = [37, 99, 235];
const GREEN: Rgb = [22, 128, 61];
const AMBER: Rgb = [194, 94, 0];
const RED: Rgb = [220, 38, 38];

/** What the cleaning was (several can be ticked). */
export const CLEANING_KINDS: { id: string; label: string }[] = [
  { id: 'SWEEP', label: 'Sweep' },
  { id: 'MOP', label: 'Mop' },
  { id: 'DUST', label: 'Dusting' },
  { id: 'TRASH', label: 'Trash' },
  { id: 'DEEP_CLEAN', label: 'Deep clean' },
];
/** The parts of the uniform that can be marked missing, per person. */
export const UNIFORM_PARTS: { id: string; label: string }[] = [
  { id: 'SHIRT', label: 'Shirt' },
  { id: 'JACKET', label: 'Jacket' },
  { id: 'PANT', label: 'Pant' },
  { id: 'SHOES', label: 'Shoes' },
  { id: 'NAME_TAG', label: 'Name tag' },
];

/** "Uniform", "Uniform right", or what is missing ("No jacket, name tag"). */
export function uniformText(r: Pick<TimeClockRow, 'uniformOk' | 'uniformMissing'>): string {
  if (r.uniformOk === true) return 'Uniform right';
  if (r.uniformOk === false) {
    return 'No ' + UNIFORM_PARTS.filter((u) => r.uniformMissing.includes(u.id)).map((u) => u.label.toLowerCase()).join(', ');
  }
  return 'Uniform';
}

/** Who works at each store that day (by store id), and anyone else seen or clocked in there. */
export function peopleByStore(day: Pick<TimeClockDay, 'rows' | 'others'> | null): Map<number, TimeClockRow[]> {
  const map = new Map<number, TimeClockRow[]>();
  for (const r of [...(day?.rows ?? []), ...(day?.others ?? []).filter((o) => !!o.clockIn || !!o.cameraIn)]) {
    if (r.storeId === null) continue;
    if (!map.has(r.storeId)) map.set(r.storeId, []);
    map.get(r.storeId)!.push(r);
  }
  return map;
}

/** One line of a store's card on the report: a name or a check on the left, what was seen, and a status. */
export interface ReportLine {
  left: string;
  /** People's names are dark; the checks' labels ("Cleaning") are grey. */
  person: boolean;
  text: string;
  textColor: Rgb;
  /** A second, smaller line under the text (a person's uniform). */
  sub: string | null;
  subColor: Rgb;
  /** Right-aligned status ("On time", "12 min late", "Not done"). */
  status: string | null;
  statusColor: Rgb;
}

export interface ReportStore {
  name: string;
  /** Shown beside the name: the area (when all areas are on the report), or "Camera offline". */
  tag: string | null;
  tagColor: Rgb;
  lines: ReportLine[];
  note: string | null;
}

/** The day's store report: a card per store, nothing else. PDF and picture draw the same thing. */
export interface StoreReport {
  date: string;
  dayLabel: string;
  area: string;
  stores: ReportStore[];
}

const line = (left: string, text: string, textColor: Rgb, status: string | null = null, statusColor: Rgb = REPORT_GREY): ReportLine =>
  ({ left, person: false, text, textColor, sub: null, subColor: REPORT_GREY, status, statusColor });

/** "Sweep, Mop · 10:16 AM · Imaad Khan": the parts that are known, joined. */
const joined = (...parts: (string | null | undefined)[]) => parts.filter((p): p is string => !!p).join('  ·  ');

/**
 * The report for these stores (as filtered on the page): per store, who the camera showed (in and out, on time or
 * late, uniform), then the cleaning (what, when, who), the inventory and the deposit (when, who).
 */
export function storeReport(date: string, logs: StoreLogView[], day: Pick<TimeClockDay, 'rows' | 'others'> | null, area: string | null): StoreReport {
  const people = peopleByStore(day);
  return {
    date,
    dayLabel: formatDay(date, { weekday: 'long', month: 'long', day: 'numeric' }),
    area: area ?? 'All areas',
    stores: logs.map((s) => {
      const lines: ReportLine[] = (people.get(s.storeId) ?? []).map((r) => ({
        left: r.name,
        person: true,
        text: r.cameraIn ? formatTime(r.cameraIn) + (r.cameraOut ? ` – ${formatTime(r.cameraOut)}` : '') : '—',
        textColor: r.cameraIn ? REPORT_LABEL : REPORT_GREY,
        sub: r.uniformOk === null ? null : uniformText(r),
        subColor: r.uniformOk ? GREEN : RED,
        status: r.cameraIn ? (r.cameraLate > 0 ? `${r.cameraLate} min late` : 'On time') : 'Not seen',
        statusColor: r.cameraIn ? (r.cameraLate > 0 ? AMBER : GREEN) : REPORT_GREY,
      }));
      const kinds = CLEANING_KINDS.filter((k) => s.cleaningTypes.includes(k.id)).map((k) => k.label).join(', ');
      const cleaning = joined(kinds, s.cleaningAt ? formatTime(s.cleaningAt) : null, s.cleaningByName);
      const deposit = joined(s.depositAt ? formatTime(s.depositAt) : null, s.depositByName);
      lines.push(
        s.cleaningNotDone ? line('Cleaning', 'Not done', RED) : line('Cleaning', cleaning || '—', cleaning ? REPORT_LABEL : REPORT_GREY),
        s.inventoryNotDone ? line('Inventory', 'Not done', RED)
          : line('Inventory', s.inventoryAt ? formatTime(s.inventoryAt) : '—', s.inventoryAt ? REPORT_LABEL : REPORT_GREY),
        s.depositNotDone ? line('Deposit', 'Not done', RED) : line('Deposit', deposit || '—', deposit ? REPORT_LABEL : REPORT_GREY),
      );
      return {
        name: s.storeName,
        tag: s.cameraOffline ? 'Camera offline' : !s.open ? 'Closed' : area === null ? s.areaName : null,
        tagColor: s.cameraOffline ? RED : REPORT_GREY,
        lines,
        note: s.note,
      };
    }),
  };
}

/** "AllianceTel-Store-report-Dallas-2026-12-31.pdf" */
export function storeReportName(report: StoreReport, ext: 'pdf' | 'png'): string {
  const area = report.area.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'All-areas';
  return `AllianceTel-Store-report-${area}-${report.date}.${ext}`;
}

/**
 * The day's store report as a PDF: a large title, then a rounded card per store with a line per person and per
 * check. No totals: just the stores. A store's card is never split over two pages. jsPDF loads only when asked.
 */
export async function buildStoreReportPdf(report: StoreReport): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const m = 44;
  const cw = W - 2 * m;
  const HEAD = 30, ROW = 24, SUB = 12, NOTE = 22;
  const textX = m + 170;

  const font = (size: number, weight: 'normal' | 'bold', color: Rgb) => {
    doc.setFont('helvetica', weight);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  /** One line of text, cut with "…" so it never leaves its column. */
  const fit = (text: string, maxW: number) => {
    let t = text;
    while (t.length > 1 && doc.getTextWidth(t) > maxW) t = t.slice(0, -2).trimEnd() + '…';
    return t;
  };

  let y = 54;
  doc.setFillColor(...REPORT_ACCENT);
  doc.roundedRect(m, y - 11, 14, 14, 3.5, 3.5, 'F');
  font(6.5, 'bold', [255, 255, 255]);
  doc.text('AT', m + 7, y - 1.6, { align: 'center' });
  font(9.5, 'bold', REPORT_GREY);
  doc.text('AllianceTel', m + 20, y);
  y += 34;
  font(28, 'bold', REPORT_LABEL);
  doc.text('Store report', m, y);
  y += 20;
  font(12, 'normal', REPORT_GREY);
  doc.text(`${report.dayLabel}  ·  ${report.area}`, m, y);
  y += 24;

  if (!report.stores.length) {
    font(12, 'normal', REPORT_GREY);
    doc.text('No stores.', m, y + 10);
  }
  for (const s of report.stores) {
    const h = HEAD + s.lines.reduce((n, l) => n + ROW + (l.sub ? SUB : 0), 0) + (s.note ? NOTE : 0);
    if (y + h > H - 50 && y > 60) {
      doc.addPage();
      y = 56;
    }
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...REPORT_SEP);
    doc.setLineWidth(0.8);
    doc.roundedRect(m, y, cw, h, 12, 12, 'FD');
    doc.setFillColor(...REPORT_CARD);
    doc.roundedRect(m + 0.4, y + 0.4, cw - 0.8, HEAD, 12, 12, 'F');
    doc.rect(m + 0.4, y + HEAD - 12, cw - 0.8, 12, 'F');
    font(9, s.tagColor === REPORT_GREY ? 'normal' : 'bold', s.tagColor);
    const tagW = s.tag ? doc.getTextWidth(s.tag) + 16 : 0;
    if (s.tag) doc.text(s.tag, W - m - 14, y + 19.5, { align: 'right' });
    font(11.5, 'bold', REPORT_LABEL);
    doc.text(fit(s.name, cw - 28 - tagW), m + 14, y + 19.5);
    let ry = y + HEAD;
    s.lines.forEach((l, i) => {
      const rh = ROW + (l.sub ? SUB : 0);
      if (i > 0) {
        doc.setDrawColor(...REPORT_SEP);
        doc.setLineWidth(0.6);
        doc.line(m + 14, ry, W - m - 14, ry);
      }
      font(l.person ? 10 : 9, 'bold', l.person ? REPORT_LABEL : REPORT_GREY);
      doc.text(fit(l.left, textX - m - 24), m + 14, ry + 15.5);
      let right = W - m - 14;
      if (l.status) {
        font(9, 'bold', l.statusColor);
        doc.text(l.status, right, ry + 15.5, { align: 'right' });
        right -= doc.getTextWidth(l.status) + 10;
      }
      font(10, 'normal', l.textColor);
      doc.text(fit(l.text, right - textX), textX, ry + 15.5);
      if (l.sub) {
        font(8.5, 'normal', l.subColor);
        doc.text(fit(l.sub, W - m - 14 - textX), textX, ry + 15.5 + SUB);
      }
      ry += rh;
    });
    if (s.note) {
      doc.setDrawColor(...REPORT_SEP);
      doc.setLineWidth(0.6);
      doc.line(m + 14, ry, W - m - 14, ry);
      font(9, 'normal', REPORT_GREY);
      doc.text(fit(`Note:  ${s.note}`, cw - 28), m + 14, ry + 14.5);
    }
    y += h + 12;
  }

  const pages = doc.getNumberOfPages();
  for (let n = 1; n <= pages; n++) {
    doc.setPage(n);
    font(8, 'normal', [174, 174, 178]);
    doc.text(`AllianceTel Enterprise${pages > 1 ? `  ·  ${n} / ${pages}` : ''}`, W / 2, H - 24, { align: 'center' });
  }
  return doc.output('blob');
}
