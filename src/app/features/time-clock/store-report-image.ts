import { REPORT_ACCENT, REPORT_CARD, REPORT_GREY, REPORT_LABEL, REPORT_SEP, ReportStore, Rgb, StoreReport } from './store-report';

const css = (c: Rgb) => `rgb(${c[0]},${c[1]},${c[2]})`;
const FONT = `Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;

/** Sizes of the picture, in pixels. One column up to 8 stores; two side by side beyond, so a big area stays short. */
const PAD = 56, COL = 1088, GUTTER = 32, HEAD = 66, ROW = 56, SUB = 26, NOTE = 50, GAP = 26, TOP = 206, FOOT = 86;
const ONE_COLUMN_UP_TO = 8;

const cardHeight = (s: ReportStore) => HEAD + s.lines.reduce((n, l) => n + ROW + (l.sub ? SUB : 0), 0) + (s.note ? NOTE : 0);

/**
 * Draws the day's store report on a canvas made by {@code make}: the same content as the PDF, as one picture that
 * opens straight in a chat.
 */
export function renderStoreReportImage<C extends { getContext(type: '2d'): unknown }>(report: StoreReport, make: (width: number, height: number) => C): C {
  // The stores in columns: the first takes stores until it holds half of the total height.
  const columns: ReportStore[][] = [[]];
  if (report.stores.length > ONE_COLUMN_UP_TO) {
    const total = report.stores.reduce((n, s) => n + cardHeight(s) + GAP, 0);
    let used = 0;
    for (const s of report.stores) {
      if (columns.length === 1 && used >= total / 2) columns.push([]);
      columns[columns.length - 1].push(s);
      used += cardHeight(s) + GAP;
    }
  } else {
    columns[0] = report.stores;
  }
  const heightOf = (list: ReportStore[]) => (list.length ? list.reduce((n, s) => n + cardHeight(s) + GAP, 0) - GAP : 70);
  const W = PAD * 2 + COL * columns.length + GUTTER * (columns.length - 1);
  const H = TOP + Math.max(...columns.map(heightOf)) + FOOT;

  const canvas = make(W, H);
  const g = canvas.getContext('2d') as CanvasRenderingContext2D | null;
  if (!g) {
    throw new Error('Canvas is not available');
  }
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';

  /** One line of text, cut with "…" so it never leaves its column; returns how wide it came out. */
  const text = (t: string, x: number, y: number, size: number, color: Rgb, weight = 400, align: CanvasTextAlign = 'left', maxW = W): number => {
    g.font = `${weight} ${size}px ${FONT}`;
    while (t.length > 1 && g.measureText(t).width > maxW) {
      t = t.slice(0, -2).trimEnd() + '…';
    }
    g.fillStyle = css(color);
    g.textAlign = align;
    g.fillText(t, x, y);
    return g.measureText(t).width;
  };

  // Header: small brand line, large title, grey subtitle.
  g.beginPath();
  g.roundRect(PAD, 44, 30, 30, 8);
  g.fillStyle = css(REPORT_ACCENT);
  g.fill();
  text('AT', PAD + 15, 60, 14, [255, 255, 255], 700, 'center');
  text('AllianceTel', PAD + 42, 60, 22, REPORT_GREY, 700);
  text('Store report', PAD, 118, 56, REPORT_LABEL, 800);
  text(`${report.dayLabel}  ·  ${report.area}`, PAD, 170, 26, REPORT_GREY, 400, 'left', W - PAD * 2);

  if (!report.stores.length) {
    text('No stores.', PAD, TOP + 30, 26, REPORT_GREY);
  }
  columns.forEach((list, c) => {
    const x0 = PAD + c * (COL + GUTTER);
    const x1 = x0 + COL;
    const textX = x0 + 360;
    let y = TOP;
    for (const s of list) {
      const h = cardHeight(s);
      // One rounded card per store: a grey band with its name, then a line per person and per check.
      g.beginPath();
      g.roundRect(x0, y, COL, h, 24);
      g.fillStyle = '#fff';
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = css(REPORT_SEP);
      g.stroke();
      g.save();
      g.beginPath();
      g.roundRect(x0, y, COL, h, 24);
      g.clip();
      g.fillStyle = css(REPORT_CARD);
      g.fillRect(x0, y, COL, HEAD);
      g.restore();
      const tagW = s.tag ? text(s.tag, x1 - 30, y + HEAD / 2 + 1, 20, s.tagColor, s.tagColor === REPORT_GREY ? 400 : 700, 'right', COL * 0.4) + 24 : 0;
      text(s.name, x0 + 30, y + HEAD / 2 + 1, 27, REPORT_LABEL, 700, 'left', COL - 60 - tagW);
      let ry = y + HEAD;
      s.lines.forEach((l, i) => {
        if (i > 0) {
          g.fillStyle = css(REPORT_SEP);
          g.fillRect(x0 + 30, ry, COL - 60, 1.5);
        }
        const mid = ry + ROW / 2 + 1;
        text(l.left, x0 + 30, mid, l.person ? 23 : 20, l.person ? REPORT_LABEL : REPORT_GREY, 700, 'left', textX - x0 - 50);
        const statusW = l.status ? text(l.status, x1 - 30, mid, 20, l.statusColor, 700, 'right') + 20 : 0;
        text(l.text, textX, mid, 23, l.textColor, 400, 'left', x1 - 30 - statusW - textX);
        if (l.sub) {
          text(l.sub, textX, ry + ROW + SUB / 2 - 6, 19, l.subColor, 400, 'left', x1 - 30 - textX);
        }
        ry += ROW + (l.sub ? SUB : 0);
      });
      if (s.note) {
        g.fillStyle = css(REPORT_SEP);
        g.fillRect(x0 + 30, ry, COL - 60, 1.5);
        text(`Note:  ${s.note}`, x0 + 30, ry + NOTE / 2 + 1, 20, REPORT_GREY, 400, 'left', COL - 60);
      }
      y += h + GAP;
    }
  });

  text('AllianceTel Enterprise', W / 2, H - 40, 18, [174, 174, 178], 400, 'center');
  return canvas;
}

/** The day's store report as one picture for the team group. */
export async function buildStoreReportImage(report: StoreReport): Promise<Blob> {
  try {
    // The app's font has to be ready before it is drawn on a canvas, or the first picture comes out in a fallback.
    await Promise.all(['400 24px Inter', '700 24px Inter'].map((f) => document.fonts?.load(f)));
  } catch { /* a system font is used instead */ }
  const canvas = renderStoreReportImage(report, (width, height) => {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  });
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'));
}
