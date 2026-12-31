import { TimeClockDay, TimeClockRow } from './models';
import { formatDay, today } from './date-utils';
import { formatTime } from './store-hours';

export type Rgb = [number, number, number];

const ACCENT: Rgb = [37, 99, 235];
const GREEN: Rgb = [22, 128, 61];
const AMBER: Rgb = [194, 94, 0];
const RED: Rgb = [220, 38, 38];
const BLUE: Rgb = [37, 99, 235];

/** "AllianceTel-Attendance-San-Diego-2026-11-26.pdf" */
export function timeClockPdfName(day: TimeClockDay, areaName: string | null): string {
  const area = (areaName ?? 'All-areas').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `AllianceTel-Attendance-${area || 'All-areas'}-${day.date}.pdf`;
}

/** What a person's line says in the Status column. */
export function attendanceStatus(r: TimeClockRow, future: boolean): { text: string; color: Rgb } {
  if (r.clockIn) {
    return r.minutesLate > 0 ? { text: `Late ${r.minutesLate}m`, color: AMBER } : { text: 'On time', color: GREEN };
  }
  if (r.missing) return { text: 'Not in', color: RED };
  return { text: future ? 'Scheduled' : 'Waiting', color: [110, 110, 115] };
}

/** One person's line on the attendance sheet (PDF and image). */
export interface AttendanceLine {
  name: string;
  sub: string | null;
  subColor: Rgb;
  store: string;
  dot: Rgb | null;
  time: string;
  status: { text: string; color: Rgb };
}

/** Everyone on the sheet, in order: scheduled people by store (A to Z), anyone who came in extra, then the absent. */
export function attendanceLines(day: TimeClockDay): AttendanceLine[] {
  const future = day.date > today();
  const GREY: Rgb = [110, 110, 115];
  return [
    ...day.rows.map((r) => ({
      name: r.name,
      sub: r.dayNote,
      subColor: BLUE,
      store: r.storeName ?? '—',
      dot: r.storeName ? hexRgb(r.storeColor) : null,
      time: r.clockIn ? formatTime(r.clockIn) + (r.clockOut ? ` – ${formatTime(r.clockOut)}` : '') : '—',
      status: attendanceStatus(r, future),
    })),
    ...day.others
      .filter((r) => r.clockIn)
      .map((r) => ({
        name: r.name,
        sub: 'Not on the schedule',
        subColor: GREY,
        store: r.storeName ?? '—',
        dot: r.storeName ? hexRgb(r.storeColor) : null,
        time: formatTime(r.clockIn) + (r.clockOut ? ` – ${formatTime(r.clockOut)}` : ''),
        status: { text: 'Extra', color: BLUE },
      })),
    ...day.out.map((r) => {
      const cover = day.rows.find((x) => x.dayNote === `Covering for ${r.name}`);
      return {
        name: r.name,
        sub: cover ? `Covered by ${cover.name}` : 'No cover',
        subColor: GREY,
        store: cover?.storeName ?? '—',
        dot: cover?.storeName ? hexRgb(cover.storeColor) : null,
        time: '—',
        status: { text: (r.dayNote ?? 'Absent').split(' · ')[0], color: RED },
      };
    }),
  ];
}

/**
 * The day's attendance as a short PDF for the team group, in an Apple-like style: a large title, the totals on a
 * soft grey card, then each store as a rounded card (grouped list) with a row per person and a status pill, and
 * who was absent at the end. Drawn by hand (no tables) for full control; jsPDF loads only when asked for.
 */
export async function buildTimeClockPdf(day: TimeClockDay, areaName: string | null): Promise<Blob> {
  const { jsPDF } = await import('jspdf');
  const doc = new jsPDF({ orientation: 'portrait', unit: 'pt', format: 'letter' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const m = 44;
  const cw = W - 2 * m;
  const future = day.date > today();
  const LABEL: Rgb = [29, 29, 31];
  const GREY: Rgb = [110, 110, 115];
  const CARD: Rgb = [245, 245, 247];
  const SEP: Rgb = [229, 229, 234];
  const dayLabel = formatDay(day.date, { weekday: 'long', month: 'long', day: 'numeric' });

  const font = (size: number, weight: 'normal' | 'bold', color: Rgb) => {
    doc.setFont('helvetica', weight);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  /** A rounded pill with tinted background and colored text, right-aligned at x. */
  const pill = (text: string, xRight: number, yMid: number, color: Rgb) => {
    font(8.5, 'bold', color);
    const w = doc.getTextWidth(text) + 16;
    const tintC = color.map((c) => Math.round(c + (255 - c) * 0.88)) as Rgb;
    doc.setFillColor(...tintC);
    doc.roundedRect(xRight - w, yMid - 8, w, 16, 8, 8, 'F');
    doc.text(text, xRight - w / 2, yMid + 3, { align: 'center' });
  };

  // Header: small brand line, large title, grey subtitle.
  let y = 54;
  doc.setFillColor(...ACCENT);
  doc.roundedRect(m, y - 11, 14, 14, 3.5, 3.5, 'F');
  font(6.5, 'bold', [255, 255, 255]);
  doc.text('AT', m + 7, y - 1.6, { align: 'center' });
  font(9.5, 'bold', GREY);
  doc.text('AllianceTel', m + 20, y);
  y += 34;
  font(28, 'bold', LABEL);
  doc.text('Attendance', m, y);
  y += 20;
  font(12, 'normal', GREY);
  doc.text(`${dayLabel}  ·  ${areaName ?? 'All areas'}`, m, y);
  y += 22;

  // Totals on a soft grey card, separated by thin lines.
  const stats: { label: string; value: number; color: Rgb }[] = [
    { label: 'Scheduled', value: day.scheduled, color: LABEL },
    { label: 'In', value: day.clockedIn, color: GREEN },
    { label: 'Not in', value: day.missing, color: RED },
    { label: 'Late', value: day.late, color: AMBER },
    { label: 'Absent', value: day.out.length, color: GREY },
  ];
  const sh = 62;
  doc.setFillColor(...CARD);
  doc.roundedRect(m, y, cw, sh, 14, 14, 'F');
  const sw = cw / stats.length;
  stats.forEach((st, i) => {
    const cx = m + sw * i + sw / 2;
    font(22, 'bold', st.color);
    doc.text(String(st.value), cx, y + 30, { align: 'center' });
    font(8.5, 'normal', GREY);
    doc.text(st.label, cx, y + 46, { align: 'center' });
    if (i > 0) {
      doc.setDrawColor(...SEP);
      doc.setLineWidth(0.8);
      doc.line(m + sw * i, y + 14, m + sw * i, y + sh - 14);
    }
  });
  y += sh + 28;

  type Line = AttendanceLine;
  const lines = attendanceLines(day);

  // Columns: Name | Store | In – Out | Status.
  const colStore = m + cw * 0.42;
  const colTime = m + cw * 0.66;
  const headH = 28;
  const rowH = (l: Line) => (l.sub ? 40 : 30);

  const drawHead = (top: number) => {
    font(8, 'bold', GREY);
    doc.setCharSpace(0.6);
    doc.text('NAME', m + 16, top + 18);
    doc.text('STORE', colStore, top + 18);
    doc.text('IN – OUT', colTime, top + 18);
    doc.text('STATUS', W - m - 16, top + 18, { align: 'right' });
    doc.setCharSpace(0);
  };

  if (!lines.length) {
    font(12, 'normal', GREY);
    doc.text('No published schedule for this day.', m, y + 10);
  }
  let i = 0;
  while (i < lines.length) {
    // As many rows as fit on this page, in one rounded card.
    let h = headH;
    let j = i;
    while (j < lines.length && y + h + rowH(lines[j]) <= H - 50) h += rowH(lines[j++]);
    if (j === i) {
      doc.addPage();
      y = 56;
      continue;
    }
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...SEP);
    doc.setLineWidth(0.8);
    doc.roundedRect(m, y, cw, h, 12, 12, 'FD');
    // Grey header band inside the card (rounded top, square bottom).
    doc.setFillColor(...CARD);
    doc.roundedRect(m + 0.4, y + 0.4, cw - 0.8, headH, 12, 12, 'F');
    doc.rect(m + 0.4, y + headH - 12, cw - 0.8, 12, 'F');
    drawHead(y);
    let ry = y + headH;
    for (let k = i; k < j; k++) {
      const l = lines[k];
      const rh = rowH(l);
      const mid = ry + rh / 2;
      if (k > i) {
        doc.setDrawColor(...SEP);
        doc.setLineWidth(0.6);
        doc.line(m + 16, ry, W - m - 16, ry);
      }
      font(10.5, 'bold', LABEL);
      doc.text(l.name, m + 16, l.sub ? ry + 17 : mid + 3.5);
      if (l.sub) {
        font(8.5, 'normal', l.subColor);
        doc.text(l.sub, m + 16, ry + 30);
      }
      let sx = colStore;
      if (l.dot) {
        doc.setFillColor(...l.dot);
        doc.circle(sx + 3, mid, 3, 'F');
        sx += 11;
      }
      font(10, 'normal', LABEL);
      doc.text(l.store, sx, mid + 3.5);
      font(10, 'normal', l.time === '—' ? GREY : LABEL);
      doc.text(l.time, colTime, mid + 3.5);
      pill(l.status.text, W - m - 14, mid, l.status.color);
      ry += rh;
    }
    y += h;
    i = j;
    if (i < lines.length) {
      doc.addPage();
      y = 56;
    }
  }

  // Footer.
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    font(8, 'normal', [174, 174, 178]);
    doc.text(pages > 1 ? `AllianceTel Enterprise  ·  ${i} of ${pages}` : 'AllianceTel Enterprise', W / 2, H - 26, {
      align: 'center',
    });
  }
  return doc.output('blob');
}

function hexRgb(hex: string | null | undefined): Rgb {
  const v = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim())?.[1];
  if (!v) return [148, 163, 184];
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}
