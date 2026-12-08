// Створення файлів (PDF, комерційна пропозиція, Excel, CSV) і передача їх користувачу.
//
// Telegram на телефонах не вміє зберігати файли з Mini App. Тому:
//  1) якщо пристрій підтримує «Поділитися файлом» — відкриваємо системне меню;
//  2) інакше відкриваємо цю ж сторінку в браузері телефону з даними після «#»
//     (ця частина адреси не передається на сервер) — браузер створює й завантажує файл.

import { compute, formFromJson, market } from './form.js';
import { buildPdf } from './pdf.js';
import { buildXlsx } from './xlsx.js';
import { csv } from './report.js';

const tg = window.Telegram?.WebApp;
export const inTelegram = () => !!tg?.initData;

export const KINDS = {
  pdf: { name: 'grafik_platezhiv.pdf', mime: 'application/pdf', label: 'PDF графіка платежів' },
  offer: { name: 'komertsiina_propozytsiia.pdf', mime: 'application/pdf', label: 'Комерційна пропозиція (PDF)' },
  xlsx: { name: 'grafik_platezhiv.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', label: 'Excel (.xlsx)' },
  csv: { name: 'grafik_platezhiv.csv', mime: 'text/csv', label: 'CSV' },
};

/**
 * payload: { kind, form, cur, title, branding, logo, offer, uird, uirdDate }
 * @returns Promise<File>
 */
export async function makeFile(payload) {
  if (payload.uird != null) {
    market.uird = payload.uird;
    market.uirdDate = payload.uirdDate ?? null;
  }
  const calc = compute(formFromJson(payload.form));
  if (calc.error) throw new Error(calc.error);
  const r = calc.result;
  const kind = KINDS[payload.kind];
  let blob;
  if (payload.kind === 'xlsx') blob = buildXlsx(r, payload.cur, payload.title);
  else if (payload.kind === 'csv') blob = new Blob([csv(r)], { type: kind.mime });
  else {
    blob = await buildPdf(r, {
      cur: payload.cur,
      title: payload.title,
      branding: payload.kind === 'offer' || hasBranding(payload.branding) ? payload.branding : null,
      logo: payload.logo,
      offer: payload.kind === 'offer' ? payload.offer : null,
    });
  }
  return new File([blob], kind.name, { type: kind.mime });
}

const hasBranding = (b) => !!(b && (b.company || b.manager || b.phone || b.email));

export function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export async function shareFile(file) {
  try {
    await navigator.share({ files: [file], title: file.name });
    return true;
  } catch (e) {
    return e?.name === 'AbortError';
  }
}

export const canShareFiles = (file) => {
  try {
    return !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
};

// ---------- Передача даних у браузер ----------

const b64url = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
};

export function encodePayload(payload) {
  return `j${b64url(new TextEncoder().encode(JSON.stringify(payload)))}`;
}

export function decodePayload(s) {
  return JSON.parse(new TextDecoder().decode(fromB64url(s.slice(1))));
}

export function externalUrl(payload) {
  const base = location.href.split('#')[0].split('?')[0];
  return `${base}#export=${encodePayload(payload)}`;
}

function openInBrowser(payload) {
  tg.openLink(externalUrl(payload), { try_instant_view: false });
  return 'browser';
}

/**
 * Створює файл і віддає його найкращим доступним способом.
 * @returns 'shared' | 'downloaded' | 'browser'
 */
export async function deliver(payload) {
  const kind = KINDS[payload.kind];
  // Браузер відкриваємо одразу після натискання, поки Telegram вважає дію користувацькою.
  if (inTelegram() && !canShareFiles(new File(['x'], kind.name, { type: kind.mime }))) return openInBrowser(payload);
  const file = await makeFile(payload);
  if (canShareFiles(file) && await shareFile(file)) return 'shared';
  if (inTelegram()) return openInBrowser(payload);
  download(file);
  return 'downloaded';
}
