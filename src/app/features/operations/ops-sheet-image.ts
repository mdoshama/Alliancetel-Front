import { OpsSheet, OpsSheetDay, Rgb, SHEET_ACCENT, SHEET_CARD, SHEET_GREY, SHEET_LABEL, SHEET_SEP, emptyDayText } from './ops-sheet';

const css = (c: Rgb) => `rgb(${c[0]},${c[1]},${c[2]})`;
const FONT = `Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif`;

/** Sizes of the picture, in pixels (1200 wide: sharp on a phone, light enough for a group chat). */
const W = 1200, PAD = 56, HEAD = 68, LH = 32, PADY = 16, GAP = 28, TOP = 206, FOOT = 86;
const CONTENT_X = PAD + 236;
const CONTENT_W = W - PAD - 30 - CONTENT_X;

type Line = { text: string; bold: boolean; color: Rgb };

/** Breaks a text into lines no wider than {@code maxW}, at spaces (a single long word is left whole). */
function wrap(g: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > maxW) {
      out.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

function linesOf(g: CanvasRenderingContext2D, d: OpsSheetDay): Line[] {
  const out: Line[] = [];
  if (d.stores.length) {
    g.font = `700 23px ${FONT}`;
    wrap(g, d.stores.join('  ·  '), CONTENT_W).forEach((text) => out.push({ text, bold: true, color: SHEET_LABEL }));
  }
  for (const t of d.tasks) {
    g.font = `400 22px ${FONT}`;
    wrap(g, t.text, CONTENT_W - 28).forEach((text, i) => out.push({ text: (i === 0 ? '•  ' : '    ') + text, bold: false, color: t.color }));
  }
  if (!out.length) out.push({ text: emptyDayText(d), bold: d.off, color: SHEET_GREY });
  return out;
}

/**
 * Draws the week's Operations plan on a canvas made by {@code make} (the right height is worked out first): the
 * same content as the PDF, as one tall picture that opens straight in a chat.
 */
export function renderOpsImage<C extends { getContext(type: '2d'): unknown }>(sheet: OpsSheet, make: (width: number, height: number) => C): C {
  const probe = make(8, 8).getContext('2d') as CanvasRenderingContext2D | null;
  if (!probe) {
    throw new Error('Canvas is not available');
  }
  const people = sheet.people.map((p) => {
    const days = p.days.map((d) => ({ d, lines: linesOf(probe, d) }));
    return { p, days, height: HEAD + days.reduce((h, x) => h + x.lines.length * LH + PADY * 2, 0) };
  });
  const body = people.length ? people.reduce((h, x) => h + x.height + GAP, 0) - GAP : 70;
  const H = TOP + body + FOOT;

  const canvas = make(W, H);
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, W, H);
  g.textBaseline = 'middle';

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
  g.beginPath();
  g.roundRect(PAD, 44, 30, 30, 8);
  g.fillStyle = css(SHEET_ACCENT);
  g.fill();
  text('AT', PAD + 15, 60, 14, [255, 255, 255], 700, 'center');
  text('AllianceTel', PAD + 42, 60, 22, SHEET_GREY, 700);
  text('Operations', PAD, 118, 56, SHEET_LABEL, 800);
  text(`${sheet.week}  ·  ${sheet.area}`, PAD, 170, 26, SHEET_GREY, 400, 'left', cw);

  let y = TOP;
  if (!people.length) {
    text('No Operations people.', PAD, y + 30, 26, SHEET_GREY);
  }
  for (const { p, days, height } of people) {
    // One rounded card per person: a grey band with the name, then a line per day.
    g.beginPath();
    g.roundRect(PAD, y, cw, height, 24);
    g.fillStyle = '#fff';
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = css(SHEET_SEP);
    g.stroke();
    g.save();
    g.beginPath();
    g.roundRect(PAD, y, cw, height, 24);
    g.clip();
    g.fillStyle = css(SHEET_CARD);
    g.fillRect(PAD, y, cw, HEAD);
    g.restore();
    g.font = `400 20px ${FONT}`;
    const subW = Math.min(g.measureText(p.sub).width, cw * 0.5);
    text(p.name, PAD + 30, y + HEAD / 2 + 1, 27, SHEET_LABEL, 700, 'left', cw - 60 - subW - 24);
    text(p.sub, W - PAD - 30, y + HEAD / 2 + 1, 20, SHEET_GREY, 400, 'right', cw * 0.5);
    let ry = y + HEAD;
    days.forEach(({ d, lines }, i) => {
      if (i > 0) {
        g.fillStyle = css(SHEET_SEP);
        g.fillRect(PAD + 30, ry, cw - 60, 1.5);
      }
      text(d.label, PAD + 30, ry + PADY + LH / 2, 20, SHEET_GREY, 700);
      lines.forEach((l, n) => text(l.text, CONTENT_X, ry + PADY + LH / 2 + n * LH, l.bold ? 23 : 22, l.color, l.bold ? 700 : 400));
      ry += lines.length * LH + PADY * 2;
    });
    y += height + GAP;
  }

  text('AllianceTel Enterprise', W / 2, H - 40, 18, [174, 174, 178], 400, 'center');
  return canvas;
}

/** The week's Operations plan as one picture for the team group. */
export async function buildOpsImage(sheet: OpsSheet): Promise<Blob> {
  try {
    // The app's font has to be ready before it is drawn on a canvas, or the first picture comes out in a fallback.
    await Promise.all(['400 24px Inter', '700 24px Inter'].map((f) => document.fonts?.load(f)));
  } catch { /* a system font is used instead */ }
  const canvas = renderOpsImage(sheet, (width, height) => {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  });
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'));
}
