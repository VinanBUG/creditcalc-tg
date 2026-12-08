// PDF графіка платежів або комерційної пропозиції (A4), як ui/PdfReport.kt.
// Сторінки малюються на canvas (системні шрифти з кирилицею) і пакуються в PDF як зображення.

import { PaymentType } from './calc.js';
import * as F from './fmt.js';
import * as Report from './report.js';
import { today } from './calc.js';

const W = 595;
const H = 842;
const M = 36;
const SCALE = 2.4;
const INDIGO = '#4338CA';
const TEXT = '#14142B';
const MUTED = '#5A5A72';
const LINE = '#DADAE8';
const ZEBRA = '#F6F6FC';
const SEASON = '#E0E7FF';
const EXTRA = '#DCFCE7';
const FONT = '"Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * @param r результат розрахунку
 * @param opts { cur, title, branding: {company, manager, phone, email}, logo: dataUrl, offer: {client, message, conditions[], includeSchedule} }
 * @returns Promise<Blob>
 */
export async function buildPdf(r, opts) {
  const { cur, title, branding, offer } = opts;
  const logo = await loadImage(opts.logo);
  const pages = [];
  let c;
  let y = 0;
  let pageNo = 0;

  const font = (size, bold = false) => `${bold ? '700' : '400'} ${size}px ${FONT}`;
  const text = (s, x, yy, size, color = TEXT, bold = false, align = 'left') => {
    c.font = font(size, bold);
    c.fillStyle = color;
    c.textAlign = align;
    c.fillText(s, x, yy);
  };
  const measure = (s, size, bold = false) => {
    c.font = font(size, bold);
    return c.measureText(s).width;
  };
  const fit = (s, size, width, bold = false) => {
    if (measure(s, size, bold) <= width) return s;
    let t = s;
    while (t.length > 1 && measure(`${t}…`, size, bold) > width) t = t.slice(0, -1);
    return `${t}…`;
  };
  const wrap = (s, size, width, bold = false) => s.split('\n').flatMap((para) => {
    const lines = [];
    let line = '';
    for (const w of para.split(' ')) {
      const t = line ? `${line} ${w}` : w;
      if (measure(t, size, bold) <= width) line = t;
      else {
        if (line) lines.push(line);
        line = w;
      }
    }
    lines.push(line);
    return lines;
  });

  const brandText = () => {
    if (!branding) return '';
    const contacts = [branding.manager, branding.phone, branding.email].filter(Boolean).join(' · ');
    return [branding.company, contacts].filter(Boolean).join(' · ');
  };

  function footer() {
    text(fit(brandText() || 'Кредитний калькулятор', 7.5, W - 2 * M - 80), M, H - 20, 7.5, MUTED);
    text(`Сторінка ${pageNo}`, W - M, H - 20, 7.5, MUTED, false, 'right');
  }

  function newPage() {
    if (pageNo > 0) footer();
    pageNo++;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(W * SCALE);
    canvas.height = Math.round(H * SCALE);
    c = canvas.getContext('2d');
    c.scale(SCALE, SCALE);
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, H);
    c.textBaseline = 'alphabetic';
    pages.push(canvas);
    y = M;
  }

  newPage();

  // Шапка з брендом
  const hasBrand = branding && (branding.company || branding.manager || branding.phone || branding.email || logo);
  if (hasBrand) {
    let x = M;
    if (logo) {
      const h = 40;
      const w = Math.min(h * logo.width / logo.height, 160);
      c.drawImage(logo, M, y, w, h);
      x = M + w + 12;
    }
    if (branding.company) text(fit(branding.company, 13, W - M - x - 170, true), x, y + 18, 13, TEXT, true);
    let ry = y + 10;
    for (const s of [branding.manager, branding.phone, branding.email].filter(Boolean)) {
      text(s, W - M, ry, 8.5, MUTED, false, 'right');
      ry += 11;
    }
    y += 48;
    c.strokeStyle = INDIGO;
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(M, y);
    c.lineTo(W - M, y);
    c.stroke();
    y += 22;
  } else y += 6;

  for (const line of wrap(title, 17, W - 2 * M, true)) {
    text(line, M, y + 6, 17, INDIGO, true);
    y += 22;
  }
  const sub = [offer?.client ? `Для: ${offer.client}` : null, `Сформовано ${F.date(today())}`, `суми в ${cur}`]
    .filter(Boolean).join(' · ');
  text(sub, M, y, 9, MUTED);
  y += 18;

  if (offer?.message) {
    for (const line of wrap(offer.message, 9.5, W - 2 * M)) {
      text(line, M, y, 9.5);
      y += 13;
    }
    y += 8;
  }
  if (offer?.conditions?.length) {
    text('Умови програми', M, y, 10.5, INDIGO, true);
    y += 14;
    for (const cond of offer.conditions) {
      for (const line of wrap(`• ${cond}`, 9, W - 2 * M - 8)) {
        text(line, M + 4, y, 9);
        y += 12;
      }
    }
    y += 8;
  }

  // Блоки «Умови кредиту» і «Підсумок»
  const blocks = [['Умови кредиту', Report.params(r, cur)], ['Підсумок', Report.totals(r, cur)]];
  const boxW = (W - 2 * M - 14) / 2;
  const rowH = 13;
  const boxH = 26 + Math.max(blocks[0][1].length, blocks[1][1].length) * rowH;
  if (y + boxH > H - M - 30) newPage();
  blocks.forEach(([head, rows], k) => {
    const x = M + k * (boxW + 14);
    c.strokeStyle = LINE;
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(x, y, boxW, boxH, 8);
    c.stroke();
    text(head, x + 10, y + 16, 10, INDIGO, true);
    let ry = y + 30;
    for (const [key, v] of rows) {
      const kw = measure(key, 8.3);
      text(key, x + 10, ry, 8.3, MUTED);
      text(fit(v, 8.3, boxW - 26 - kw, true), x + boxW - 10, ry, 8.3, TEXT, true, 'right');
      ry += rowH;
    }
  });
  y += boxH + 18;

  if (!offer || offer.includeSchedule) {
    const cols = Report.columns(r);
    const tw = W - 2 * M;
    const total = cols.reduce((s, col) => s + col.weight, 0);
    const widths = cols.map((col) => col.weight / total * tw);
    const rh = 12.5;
    const special = r.input.type === PaymentType.SEASONAL || r.input.type === PaymentType.FINAL_STEPS;

    const header = () => {
      c.fillStyle = INDIGO;
      c.fillRect(M, y, W - 2 * M, 16);
      let x = M;
      cols.forEach((col, i) => {
        text(col.title, x + widths[i] - 3, y + 11, 7.8, '#fff', true, 'right');
        x += widths[i];
      });
      y += 16;
    };
    const row = (values, bg, bold) => {
      if (y + rh > H - M - 20) {
        newPage();
        header();
      }
      if (bg) {
        c.fillStyle = bg;
        c.fillRect(M, y, W - 2 * M, rh);
      }
      let x = M;
      values.forEach((v, i) => {
        text(fit(v, 7.6, widths[i] - 4, bold), x + widths[i] - 3, y + 9, 7.6, TEXT, bold, 'right');
        x += widths[i];
      });
      y += rh;
    };

    if (y + 40 > H - M) newPage();
    text('Графік платежів', M, y, 11, INDIGO, true);
    y += 8;
    header();
    r.rows.forEach((sr, idx) => {
      let bg = null;
      if (sr.extra > 0) bg = EXTRA;
      else if (special && sr.principal > 0) bg = SEASON;
      else if (idx % 2 === 1) bg = ZEBRA;
      row(cols.map((col) => {
        if (col.text) return col.label(sr);
        const v = col.value(sr);
        return v == null ? '—' : F.num(v);
      }), bg, false);
    });
    row(cols.map((col, i) => (i === 1 ? 'Разом' : col.total != null ? F.num(col.total) : '')), SEASON, true);
    y += 10;
  }

  for (const line of wrap(Report.note(r), 7.5, W - 2 * M)) {
    if (y + 10 > H - M - 20) newPage();
    text(line, M, y + 8, 7.5, MUTED);
    y += 10;
  }
  footer();

  const images = await Promise.all(pages.map((cv) => new Promise((resolve) => {
    cv.toBlob((b) => b.arrayBuffer().then((buf) => resolve({ bytes: new Uint8Array(buf), w: cv.width, h: cv.height })), 'image/jpeg', 0.9);
  })));
  return new Blob([pdfFromJpegs(images)], { type: 'application/pdf' });
}

/** Мінімальний PDF: кожна сторінка — одне JPEG-зображення на весь аркуш A4. */
function pdfFromJpegs(images) {
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (data) => {
    const b = typeof data === 'string' ? enc.encode(data) : data;
    chunks.push(b);
    length += b.length;
  };
  const obj = (n, body) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    body();
    push('\nendobj\n');
  };

  const count = images.length;
  // 1 — каталог, 2 — сторінки, далі на кожну сторінку: page, image, content
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  const kids = images.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${count} >>`));
  images.forEach((img, i) => {
    const pageN = 3 + i * 3;
    obj(pageN, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${pageN + 1} 0 R >> >> /Contents ${pageN + 2} 0 R >>`));
    obj(pageN + 1, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${img.w} /Height ${img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.bytes.length} >>\nstream\n`);
      push(img.bytes);
      push('\nendstream');
    });
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(pageN + 2, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  });
  const total = 3 + count * 3;
  const xref = length;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let n = 1; n < total; n++) push(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let p = 0;
  for (const ch of chunks) {
    out.set(ch, p);
    p += ch.length;
  }
  return out;
}
