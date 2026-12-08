// Спільний зміст звітів (PDF, Excel, CSV): умови, підсумок, колонки графіка. Копія domain/Report.kt.

import { PaymentType, advance, annualInsurance, isClassicAnnuity, rowRegular } from './calc.js';
import * as F from './fmt.js';

export const TYPE_TITLES = {
  ANNUITY: 'Ануїтетний (рівні платежі)',
  DIFFERENTIATED: 'Рівними частинами (диференційований)',
  SEASONAL: 'Адаптивний (сезонний)',
  FINAL_STEPS: 'Наприкінці строку 20/30/50%',
};

const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);

export function params(r, cur) {
  const i = r.input;
  const out = [];
  if (i.propertyPrice != null) {
    out.push(['Вартість майна', F.money(i.propertyPrice, cur)]);
    out.push(['Аванс', F.money(advance(i), cur)]);
  }
  out.push(['Сума кредиту', F.money(i.amount, cur)]);
  if (i.marketRate != null) out.push(['Ставка банку', `${F.percent(i.marketRate)} річних`]);
  out.push([
    i.marketRate != null ? 'Ставка «5-7-9%»' : 'Ставка',
    `${F.percent(i.annualRate)} річних${i.rateChangeMonth > 0 ? `, з ${i.rateChangeMonth}-го міс. ${F.percent(i.newAnnualRate)}` : ''}`,
  ]);
  out.push(['Термін', F.term(r.months)]);
  out.push(['Графік', TYPE_TITLES[i.type]]);
  if (i.type === PaymentType.SEASONAL) {
    out.push(['Місяці погашення', [...i.seasonMonths].sort((a, b) => a - b).map((m) => F.monthFull[m - 1]).join(', ')]);
  }
  if (i.graceMonths > 0) out.push(['Відстрочка тіла', `${i.graceMonths} міс.`]);
  out.push(['Дата видачі', F.date(i.startDate)]);
  out.push(['Відсотки', i.dayCount ? 'за днями (факт/365)' : '1/12 річної ставки щомісяця']);
  if (r.oneTimeFee > 0) out.push(['Разова комісія', `${F.percent(i.oneTimeFeePercent)} — ${F.money(r.oneTimeFee, cur)}`]);
  if (r.otherOneTime > 0) out.push(['Інші разові витрати', F.money(r.otherOneTime, cur)]);
  if (annualInsurance(i) > 0) out.push(['Страховка на рік', F.money(annualInsurance(i), cur)]);
  if (i.vatPercent > 0) out.push(['ПДВ у вартості', F.percent(i.vatPercent)]);
  return out;
}

export function totals(r, cur) {
  const out = [];
  if (isClassicAnnuity(r.input)) out.push(['Щомісячний платіж', F.money(r.firstPayment, cur)]);
  else out.push(['Платіж', `${F.money0(r.minPayment, cur)} – ${F.money0(r.maxPayment, cur)}`]);
  out.push(['Відсотки', F.money(r.totalInterest, cur)]);
  if (r.totalFees > 0) out.push(['Комісії', F.money(r.totalFees, cur)]);
  if (r.totalInsurance > 0) out.push(['Страховка', F.money(r.totalInsurance, cur)]);
  if (r.totalExtra > 0) out.push(['Дострокові погашення', F.money(r.totalExtra, cur)]);
  out.push(['Переплата', `${F.money(r.overpayment, cur)} (${F.percent(r.overpaymentPercent)})`]);
  out.push(['Разом до сплати', F.money(r.totalPaid, cur)]);
  if (r.effectiveRate != null) out.push(['Реальна річна ставка', F.percent(r.effectiveRate)]);
  if (r.compensation > 0) out.push(['Компенсація держави', F.money(r.compensation, cur)]);
  if (r.totalVat > 0) out.push(['ПДВ (податковий кредит)', F.money(r.totalVat, cur)]);
  return out;
}

/** Колонки графіка: { title, weight, text, value(row), label(row), total }. */
export function columns(r) {
  const cols = [
    { title: '№', weight: 0.5, text: true, value: (x) => x.index, label: (x) => String(x.index) },
    { title: 'Дата', weight: 1.1, text: true, value: () => null, label: (x) => F.date(x.date) },
  ];
  if (r.input.dayCount) cols.push({ title: 'Днів', weight: 0.55, text: true, value: (x) => x.days, label: (x) => String(x.days) });
  cols.push({ title: 'Платіж', weight: 1.25, value: rowRegular, total: sum(r.rows, rowRegular) });
  cols.push({ title: 'Тіло', weight: 1.2, value: (x) => x.principal, total: sum(r.rows, (x) => x.principal) });
  cols.push({ title: 'Відсотки', weight: 1.15, value: (x) => x.interest, total: r.totalInterest });
  if (r.totalMonthlyFees > 0) cols.push({ title: 'Комісія', weight: 1, value: (x) => x.fee, total: r.totalMonthlyFees });
  if (r.totalInsurance > 0) cols.push({ title: 'Страховка', weight: 1.05, value: (x) => (x.insurance > 0 ? x.insurance : null), total: r.totalInsurance });
  if (r.totalExtra > 0) cols.push({ title: 'Дострокове', weight: 1.15, value: (x) => (x.extra > 0 ? x.extra : null), total: r.totalExtra });
  if (r.totalVat > 0) cols.push({ title: 'у т.ч. ПДВ', weight: 1.05, value: (x) => (x.vat > 0 ? x.vat : null), total: r.totalVat });
  cols.push({ title: 'Залишок', weight: 1.3, value: (x) => x.balance });
  for (const c of cols) if (!c.label) c.label = () => '';
  return cols;
}

export function note(r) {
  return `Розрахунок орієнтовний: відсотки нараховуються ${
    r.input.dayCount ? 'за фактичними днями (факт/365). ' : 'помісячно (1/12 річної ставки). '
  }Точний графік визначається кредитним договором.`;
}

const csvNum = (v) => v.toFixed(2).replace('.', ',');

/** CSV для Excel/Google Таблиць: роздільник «;», десяткова кома, UTF-8 з BOM. */
export function csv(r) {
  const lines = ['№;Дата;Платіж;Тіло;Відсотки;Комісія;Страховка;Дострокове;Залишок;ПДВ;Днів'];
  for (const x of r.rows) {
    lines.push([x.index, F.date(x.date), csvNum(rowRegular(x)), csvNum(x.principal), csvNum(x.interest), csvNum(x.fee),
      csvNum(x.insurance), csvNum(x.extra), csvNum(x.balance), csvNum(x.vat), x.days].join(';'));
  }
  lines.push(['Разом', '', csvNum(sum(r.rows, rowRegular)), csvNum(sum(r.rows, (x) => x.principal)), csvNum(r.totalInterest),
    csvNum(r.totalMonthlyFees), csvNum(r.totalInsurance), csvNum(r.totalExtra), ''].join(';'));
  return `﻿${lines.join('\n')}\n`;
}
