import { TimeClockDay } from './models';
import { formatDay } from './date-utils';
import { AttendanceLine, Rgb, attendanceLines } from './time-clock-pdf';

/** "AllianceTel-Attendance-San-Diego-2026-11-26.png" */
export function timeClockImageName(day: TimeClockDay, areaName: string | null): string {
  const area = (areaName ?? 'All-areas').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `AllianceTel-Attendance-${area || 'All-areas'}-${day.date}.png`;
}

const css = (c: Rgb) => `rgb(${c[0]},${c[1]},${c[2]})`;
const LABEL: Rgb = [29, 29, 31];
const GREY: Rgb = [110, 110, 115];
const CARD: Rgb = [245, 245, 247];
const SEP: Rgb = [229, 229, 234];
const GREEN: Rgb = [22, 128, 61];
const AMBER: Rgb = [194, 94, 0];
const RED: Rgb = [220, 38, 38];
const ACCENT: Rgb = [37, 99, 235];
const FONT = `Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;

/** Sizes of the picture, in pixels (1200 wide: sharp on a phone, light enough for a group chat). */
const W = 1200, PAD = 56, HEAD = 56;
const rowHeight = (l: AttendanceLine) => (l.sub ? 92 : 72);

/** How tall the picture is for these lines (the same layout {@link buildTimeClockImage} draws). */
export function timeClockImageHeight(lines: AttendanceLine[]): number {
  const table = lines.length ? HEAD + lines.reduce((h, l) => h + rowHeight(l), 0) : 70;
  return 200 + 130 + 44 + table + 86;
}

/**
 * The day's attendance as one picture for the team group: the same content as the PDF (title, totals, then one line
 * per person with their store, times and a status pill, and who was absent), as a single tall image that opens
 * straight in a chat. Late shows as minutes only: what it cost stays in the app.
 */
export async function buildTimeClockImage(day: TimeClockDay, areaName: string | null): Promise<Blob> {
  const lines = attendanceLines(day);
  const H = timeClockImageHeight(lines);
  try {
    // The app's font has to be ready before it is drawn on a canvas, or the first picture comes out in a fallback.
    await Promise.all(['400 24px Inter', '700 24px Inter'].map((f) => document.fonts?.load(f)));
  } catch { /* a system font is used instead */ }

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  if (!g) {
    throw new Error('Canvas is not available');
  }
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';

  const box = (x: number, y: number, w: number, h: number, r: number, fill: Rgb, line?: Rgb) => {
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fillStyle = css(fill);
    g.fill();
    if (line) {
      g.lineWidth = 2;
      g.strokeStyle = css(line);
      g.stroke();
    }
  };
  /** One line of text; a long one is cut with "…" so it never leaves its column. */
  const text = (t: string, x: number, y: number, size: number, color: Rgb, weight = 400, align: CanvasTextAlign = 'left', maxW = W) => {
    g.font = `${weight} ${size}px ${FONT}`;
    while (t.length > 1 && g.measureText(t).width > maxW) {
      t = t.slice(0, -2).trimEnd() + '…';
    }
    g.fillStyle = css(color);
    g.textAlign = align;
    g.fillText(t, x, y);
  };
  const cw = W - PAD * 2;

  // Header: small brand line, large title, grey subtitle.
  box(PAD, 44, 30, 30, 8, ACCENT);
  text('AT', PAD + 15, 60, 14, [255, 255, 255], 700, 'center');
  text('AllianceTel', PAD + 42, 60, 22, GREY, 700);
  text('Attendance', PAD, 118, 56, LABEL, 800);
  const dayLabel = formatDay(day.date, { weekday: 'long', month: 'long', day: 'numeric' });
  text(`${dayLabel}  ·  ${areaName ?? 'All areas'}`, PAD, 170, 26, GREY, 400, 'left', cw);

  // Totals on a soft grey card.
  let y = 200;
  const stats: { label: string; value: number; color: Rgb }[] = [
    { label: 'Scheduled', value: day.scheduled, color: LABEL },
    { label: 'In', value: day.clockedIn, color: GREEN },
    { label: 'Not in', value: day.missing, color: RED },
    { label: 'Late', value: day.late, color: AMBER },
    { label: 'Absent', value: day.out.length, color: GREY },
  ];
  box(PAD, y, cw, 130, 28, CARD);
  const sw = cw / stats.length;
  stats.forEach((st, i) => {
    const cx = PAD + sw * i + sw / 2;
    text(String(st.value), cx, y + 52, 46, st.color, 700, 'center');
    text(st.label, cx, y + 98, 20, GREY, 400, 'center');
    if (i > 0) {
      g.fillStyle = css(SEP);
      g.fillRect(PAD + sw * i, y + 28, 2, 74);
    }
  });
  y += 130 + 44;

  if (!lines.length) {
    text('No published schedule for this day.', PAD, y + 30, 26, GREY);
  } else {
    // One rounded card: a grey header band, then a line per person.
    const colStore = PAD + cw * 0.4, colTime = PAD + cw * 0.63;
    const tableH = HEAD + lines.reduce((h, l) => h + rowHeight(l), 0);
    box(PAD, y, cw, tableH, 24, [255, 255, 255], SEP);
    g.save();
    g.beginPath();
    g.roundRect(PAD, y, cw, tableH, 24);
    g.clip();
    g.fillStyle = css(CARD);
    g.fillRect(PAD, y, cw, HEAD);
    g.restore();
    text('NAME', PAD + 30, y + HEAD / 2 + 1, 17, GREY, 700);
    text('STORE', colStore, y + HEAD / 2 + 1, 17, GREY, 700);
    text('IN – OUT', colTime, y + HEAD / 2 + 1, 17, GREY, 700);
    text('STATUS', W - PAD - 30, y + HEAD / 2 + 1, 17, GREY, 700, 'right');
    let ry = y + HEAD;
    lines.forEach((l, i) => {
      const rh = rowHeight(l), mid = ry + rh / 2;
      if (i > 0) {
        g.fillStyle = css(SEP);
        g.fillRect(PAD + 30, ry, cw - 60, 1.5);
      }
      text(l.name, PAD + 30, l.sub ? ry + 34 : mid + 1, 25, LABEL, 700, 'left', colStore - PAD - 50);
      if (l.sub) {
        text(l.sub, PAD + 30, ry + 64, 19, l.subColor, 400, 'left', colStore - PAD - 50);
      }
      let sx = colStore;
      if (l.dot) {
        g.beginPath();
        g.arc(sx + 7, mid, 7, 0, Math.PI * 2);
        g.fillStyle = css(l.dot);
        g.fill();
        sx += 24;
      }
      text(l.store, sx, mid + 1, 23, LABEL, 400, 'left', colTime - sx - 16);
      // The status pill is measured first, so the times never run under it.
      g.font = `700 19px ${FONT}`;
      const pw = g.measureText(l.status.text).width + 36;
      const px = W - PAD - 26 - pw;
      text(l.time, colTime, mid + 1, 23, l.time === '—' ? GREY : LABEL, 400, 'left', px - colTime - 12);
      box(px, mid - 19, pw, 38, 19, l.status.color.map((c) => Math.round(c + (255 - c) * 0.88)) as Rgb);
      text(l.status.text, px + pw / 2, mid + 1, 19, l.status.color, 700, 'center');
      ry += rh;
    });
    y += tableH;
  }

  text('AllianceTel Enterprise', W / 2, H - 40, 18, [174, 174, 178], 400, 'center');

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'));
}
