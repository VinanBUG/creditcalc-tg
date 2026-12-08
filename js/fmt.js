// Форматування чисел і дат, як в Android-застосунку (domain/Fmt.kt).

function group(intStr) {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function fixed(v, digits) {
  const s = Math.abs(v).toFixed(digits);
  const [i, d] = s.split('.');
  const sign = v < 0 && Number(s) !== 0 ? '-' : '';
  return sign + group(i) + (d ? ',' + d : '');
}

export const num = (v) => fixed(v, 2);
export const money = (v, cur) => `${fixed(v, 2)} ${cur}`;
export const money0 = (v, cur) => `${fixed(v, 0)} ${cur}`;

export function percent(v) {
  const s = (Math.round(v * 100) / 100).toString().replace('.', ',');
  return `${s}%`;
}

export const monthShort = ['Січ', 'Лют', 'Бер', 'Кві', 'Тра', 'Чер', 'Лип', 'Сер', 'Вер', 'Жов', 'Лис', 'Гру'];
export const monthFull = [
  'січень', 'лютий', 'березень', 'квітень', 'травень', 'червень',
  'липень', 'серпень', 'вересень', 'жовтень', 'листопад', 'грудень',
];

const p2 = (n) => String(n).padStart(2, '0');
export const date = (d) => `${p2(d.d)}.${p2(d.m)}.${d.y}`;
export const monthYear = (d) => `${monthFull[d.m - 1][0].toUpperCase()}${monthFull[d.m - 1].slice(1)} ${d.y}`;

export function plural(n, one, few, many) {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return one;
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
  return many;
}

export function term(months) {
  const y = Math.floor(months / 12);
  const m = months % 12;
  const parts = [];
  if (y > 0) parts.push(`${y} ${plural(y, 'рік', 'роки', 'років')}`);
  if (m > 0 || y === 0) parts.push(`${m} міс.`);
  return parts.join(' ');
}

/** Число без групування для полів вводу: 500000, 18,5. */
export function plain(v) {
  if (Math.abs(v - Math.round(v)) < 1e-9) return String(Math.round(v));
  return v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',');
}
