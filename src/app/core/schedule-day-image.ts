import { Schedule, visitNames } from './models';
import { formatDay } from './date-utils';
import { formatTime } from './store-hours';
import { hoursOn, Rgb, rgb, ROLE_STYLE, roleKind, shade, shortName, tint } from './schedule-pdf';
import { hasSubAreas, sortRows, storeSubAreaRank, subAreaHeads } from './sub-areas';

/** File name like "AllianceTel-San-Diego-2026-11-30-Mon.png". */
export function dayImageName(s: Schedule, dayIndex: number): string {
  const area = s.areaName.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const date = s.dates[dayIndex];
  return `AllianceTel-${area || 'Schedule'}-${date}-${formatDay(date, { weekday: 'short' })}.png`;
}

export interface DayImagePerson {
  name: string;
  role: 'MANAGER' | 'OPERATIONS' | 'EMPLOYEE' | 'TRAINEE';
  kind: 'WORK' | 'OFF' | 'UNSET';
  store: string;
  storeColor: string | null;
  hours: string;
  /** Areas split into sub areas: the heading drawn above this person (the first of their sub area). */
  group?: string;
}

export interface DayImageStore {
  name: string;
  code: string | null;
  color: string;
  closed: boolean;
  hours: string;
  team: { name: string; role: DayImagePerson['role'] }[];
}

/**
 * One day of the week, ready to draw: everyone (managers, then employees, then trainees, A to Z) with their store
 * or OFF, and every store with its hours and team. The same order and wording as the schedule PDF. An area split
 * into sub areas lists people and stores sub area by sub area.
 */
export function dayImageModel(s: Schedule, dayIndex: number): { head: [string, string]; people: DayImagePerson[]; stores: DayImageStore[] } {
  const date = s.dates[dayIndex];
  const rows = sortRows(s, s.rows);
  const heads = subAreaHeads(s, rows, 'Area-wide');
  const storeList = hasSubAreas(s)
    ? [...s.stores].sort((a, b) => storeSubAreaRank(s, a.subAreaId) - storeSubAreaRank(s, b.subAreaId))
    : s.stores;
  const span = (a: string | null | undefined, b: string | null | undefined) =>
    a && b ? `${formatTime(a)} – ${formatTime(b)}` : '';
  const people = rows.map((r): DayImagePerson => {
    const c = r.days[dayIndex];
    const kind = c?.type === 'WORK' ? 'WORK' : c?.type === 'UNSET' || !c ? 'UNSET' : 'OFF';
    return {
      name: r.employeeName,
      role: roleKind(r),
      kind,
      // Operations people have no store: "Work", and the store they visit if they marked one.
      store: kind === 'WORK' ? (r.storeless ? 'Work' : (c.storeName ?? 'Work')) : '',
      storeColor: kind === 'WORK' ? (r.storeless ? (c.visitStoreColor ?? '#64748B') : c.storeColor) : null,
      hours: kind !== 'WORK' ? '' : r.storeless ? (visitNames(c).length ? `Visit · ${visitNames(c).join(', ')}` : '') : span(c.opensAt, c.closesAt),
      ...(heads.has(r.employeeId) ? { group: heads.get(r.employeeId)!.name } : {}),
    };
  });
  const stores = storeList.map((st): DayImageStore => {
    const h = hoursOn(st.hours, date);
    const closed = !h || h.closed;
    return {
      name: st.name,
      code: st.code,
      color: st.color,
      closed,
      hours: closed ? 'Closed' : span(h.opensAt, h.closesAt) || 'Open',
      team: closed ? [] : rows
        .filter((r) => r.days[dayIndex]?.type === 'WORK' && r.days[dayIndex]?.storeId === st.id)
        .map((r) => ({ name: shortName(r.employeeName), role: roleKind(r) })),
    };
  });
  return {
    head: [formatDay(date, { weekday: 'short' }).toUpperCase(), formatDay(date, { month: 'short', day: 'numeric' }).toUpperCase()],
    people,
    stores,
  };
}

const css = (c: Rgb) => `rgb(${c[0]},${c[1]},${c[2]})`;
const INK: Rgb = [15, 23, 42];
const MUTED: Rgb = [100, 116, 139];
const FAINT: Rgb = [148, 163, 184];
const GRID: Rgb = [226, 232, 240];
const ROW_ALT: Rgb = [241, 245, 249];
const OFF_FILL: Rgb = [255, 247, 237];
const OFF_LINE: Rgb = [253, 230, 138];
const AMBER: Rgb = [146, 64, 14];
const RED: Rgb = [185, 28, 28];
const FONT = `Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;

/**
 * One day of the schedule as a picture for sharing in a group chat: on the left every team member with their store
 * and hours (or OFF), on the right every store with its hours and team. Works the same for a draft and a published
 * week, and always shows what is on the screen now.
 */
export async function buildDayImage(s: Schedule, dayIndex: number): Promise<Blob> {
  const { head, people, stores } = dayImageModel(s, dayIndex);
  // Sizes in pixels of the finished picture (1568 wide, sharp on a phone).
  const pad = 50, gap = 50, tableW = 709, col1 = 428, headH = 97, rowH = 103;
  // The area's name sits above both tables.
  const titleH = 84, top = pad + titleH;
  const storeH = (st: DayImageStore) => Math.max(144, 96 + 32 * Math.max(1, st.team.length));
  // A sub area's heading above its first person.
  const groupH = 58;
  const leftH = headH + people.length * rowH + people.filter((p) => p.group).length * groupH;
  const rightH = stores.length ? headH + stores.reduce((n, st) => n + storeH(st), 0) : 0;
  const width = pad * 2 + tableW + (stores.length ? gap + tableW : 0);
  const height = top + pad + Math.max(leftH, rightH);

  try {
    // The app's font has to be ready before it is drawn on a canvas, or the first picture comes out in a fallback.
    await Promise.all(['600 24px Inter', '700 24px Inter'].map((f) => document.fonts?.load(f)));
  } catch { /* a system font is used instead */ }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) {
    throw new Error('Canvas is not available');
  }
  g.fillStyle = '#fff';
  g.fillRect(0, 0, width, height);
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
  /** One line of text; a long one is drawn smaller, then cut with "…", so it never leaves its column. */
  const text = (t: string, x: number, y: number, size: number, color: Rgb, maxW: number, align: CanvasTextAlign = 'left', weight = 700) => {
    let px = size;
    g.font = `${weight} ${px}px ${FONT}`;
    while (g.measureText(t).width > maxW && px > size * 0.72) {
      px -= 1;
      g.font = `${weight} ${px}px ${FONT}`;
    }
    while (t.length > 1 && g.measureText(t).width > maxW) {
      t = t.slice(0, -2).trimEnd() + '…';
    }
    g.fillStyle = css(color);
    g.textAlign = align;
    g.fillText(t, x, y);
  };
  const header = (x: number, title: string, titleX: number) => {
    g.fillStyle = css(INK);
    g.fillRect(x, top, tableW, headH);
    text(title, x + titleX, top + headH / 2 + 1, 26, [255, 255, 255], col1 - titleX);
    const cx = x + col1 + (tableW - col1) / 2;
    text(head[0], cx, top + headH / 2 - 14, 26, [255, 255, 255], tableW - col1, 'center');
    text(head[1], cx, top + headH / 2 + 17, 26, [255, 255, 255], tableW - col1, 'center');
  };
  const rule = (x: number, y: number) => {
    g.fillStyle = css(GRID);
    g.fillRect(x, y - 1, tableW, 1);
  };

  // ---- Top: the area ---------------------------------------------------------------------------------------
  box(pad, pad + 4, 10, 46, 5, [37, 99, 235]);
  text(s.areaName, pad + 28, pad + 28, 44, INK, width - pad * 2 - 28, 'left', 800);

  // ---- Left: team members ------------------------------------------------------------------------------------
  header(pad, 'TEAM MEMBER', 27);
  let py = top + headH;
  people.forEach((p, i) => {
    const x = pad;
    if (p.group) {
      g.fillStyle = css([30, 41, 59]);
      g.fillRect(x, py, tableW, groupH);
      text(p.group.toUpperCase(), x + 27, py + groupH / 2 + 1, 24, [255, 255, 255], tableW - 54);
      py += groupH;
    }
    const y = py, mid = y + rowH / 2;
    py += rowH;
    const st = ROLE_STYLE[p.role];
    g.fillStyle = css(i % 2 === 0 ? st.fill : st.alt);
    g.fillRect(x, y, tableW, rowH);
    g.fillStyle = css(st.edge);
    g.fillRect(x, y, 13, rowH);
    rule(x, y + rowH);
    text(p.name, x + 33, mid + 1, 31, INK, col1 - 45);
    const cx = x + col1 + 12, cy = y + 12, cw = tableW - col1 - 26, ch = rowH - 24;
    if (p.kind === 'WORK') {
      box(cx, cy, cw, ch, 10, tint(p.storeColor, 0.88));
      box(cx, cy, 10, ch, 5, rgb(p.storeColor));
      text(p.store, cx + 28, p.hours ? mid - 15 : mid, 26, INK, cw - 38);
      if (p.hours) {
        text(p.hours, cx + 28, mid + 17, 23, MUTED, cw - 38, 'left', 500);
      }
    } else if (p.kind === 'OFF') {
      box(cx, cy, cw, ch, 10, OFF_FILL, OFF_LINE);
      text('OFF', cx + cw / 2, mid + 1, 26, AMBER, cw, 'center');
    } else {
      g.setLineDash([6, 6]);
      g.lineWidth = 2;
      g.strokeStyle = css(FAINT);
      g.beginPath();
      g.roundRect(cx, cy, cw, ch, 10);
      g.stroke();
      g.setLineDash([]);
      text('—', cx + cw / 2, mid, 26, FAINT, cw, 'center');
    }
  });

  // ---- Right: stores -----------------------------------------------------------------------------------------
  if (stores.length) {
    const x = pad + tableW + gap;
    header(x, 'STORE', 38);
    let y = top + headH;
    stores.forEach((st, i) => {
      const h = storeH(st);
      g.fillStyle = css(i % 2 === 0 ? [255, 255, 255] : ROW_ALT);
      g.fillRect(x, y, tableW, h);
      g.fillStyle = css(rgb(st.color));
      g.fillRect(x, y, 13, h);
      rule(x, y + h);
      text(st.name, x + 38, y + 34, 31, INK, col1 - 50);
      if (st.code) {
        g.font = `700 22px ${FONT}`;
        const w = Math.min(g.measureText(st.code).width + 30, col1 - 50);
        box(x + 39, y + 62, w, 36, 8, tint(st.color, 0.88), tint(st.color, 0.55));
        text(st.code, x + 39 + w / 2, y + 81, 22, shade(st.color, 0.5), w - 12, 'center');
      }
      const dx = x + col1 + 13, dw = tableW - dx + x - 12;
      if (st.closed) {
        box(dx, y + 14, dw, h - 28, 10, ROW_ALT, GRID);
        text('Closed', dx + dw / 2, y + h / 2, 24, FAINT, dw, 'center');
      } else {
        g.beginPath();
        g.arc(dx + 9, y + 37, 6, 0, Math.PI * 2);
        g.fillStyle = css(rgb(st.color));
        g.fill();
        text(st.hours, dx + 25, y + 38, 24, INK, dw - 25);
        if (st.team.length === 0) {
          text('Nobody scheduled', dx + 4, y + 76, 24, RED, dw - 4);
        }
        st.team.forEach((m, k) => text(m.name, dx + 4, y + 76 + k * 32, 24, ROLE_STYLE[m.role].edge, dw - 4));
      }
      y += h;
    });
  }

  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'));
}
