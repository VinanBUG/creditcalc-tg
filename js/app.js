// Telegram Mini App: інтерфейс кредитного калькулятора.

import { PaymentType, isClassicAnnuity, rowRegular, today, years } from './calc.js';
import * as F from './fmt.js';
import {
  CalcGoal, compute, computeRefi, defaultForm, defaultRefi, formFromJson, isSpecial, market, parseNum, parseOrZero,
} from './form.js';
import { BOT_LINK, PRODUCTS_URL } from './config.js';

const tg = window.Telegram?.WebApp;
const CUR = '₴';
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- Стан ----------

function load(key, fallback) {
  try {
    const v = JSON.parse(localStorage.getItem(key));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
const save = (key, v) => {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* приватний режим */ }
};

const state = {
  form: { ...defaultForm(), ...load('cc_form', {}) },
  refi: { ...defaultRefi(), ...load('cc_refi', {}) },
  page: 'calc',
  schedMode: 'months',
  catalog: null,
  calc: null,
};

// ---------- Telegram ----------

if (tg) {
  tg.ready();
  tg.expand();
  if (tg.isVersionAtLeast?.('7.7')) tg.disableVerticalSwipes();
  if (tg.isVersionAtLeast?.('6.1')) {
    tg.setHeaderColor('secondary_bg_color');
    tg.setBackgroundColor('secondary_bg_color');
  }
}
const haptic = (kind = 'select') => {
  if (!tg?.HapticFeedback) return;
  if (kind === 'select') tg.HapticFeedback.selectionChanged();
  else tg.HapticFeedback.notificationOccurred(kind);
};

function toast(text) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}

// ---------- Видимість полів ----------

const visible = {
  notPayment: (f) => f.goal !== CalcGoal.PAYMENT,
  paymentGoal: (f) => f.goal === CalcGoal.PAYMENT,
  notAmount: (f) => f.goal !== CalcGoal.AMOUNT,
  notTerm: (f) => f.goal !== CalcGoal.TERM,
  priceMode: (f) => f.priceMode,
  amountField: (f) => !f.priceMode,
  floating: (f) => f.floating,
  fixedRate: (f) => !f.floating,
  seasonal: (f) => f.type === PaymentType.SEASONAL,
  notSpecial: (f) => !isSpecial(f.type),
  rateChange: (f) => f.rateChange,
  p579: (f) => f.p579,
};

// ---------- Форма ----------

function setForm(patch, { rerender = false } = {}) {
  Object.assign(state.form, patch);
  if (state.form.goal !== CalcGoal.PAYMENT && isSpecial(state.form.type)) state.form.type = PaymentType.ANNUITY;
  save('cc_form', state.form);
  if (rerender) fillInputs();
  refresh();
}

function fillInputs() {
  const f = state.form;
  $$('[data-key]').forEach((el) => {
    const key = el.dataset.key;
    if (el.tagName === 'INPUT') {
      if (el.type === 'checkbox') el.checked = !!f[key];
      else el.value = f[key] ?? '';
    }
  });
  $$('.cur').forEach((el) => { el.textContent = CUR; });
}

function bindForm() {
  $$('input[data-key]').forEach((el) => {
    const key = el.dataset.key;
    el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      setForm({ [key]: el.type === 'checkbox' ? el.checked : el.value, product: null });
      if (el.type === 'checkbox') haptic();
    });
  });
  $$('.seg[data-key], .radios[data-key]').forEach((group) => {
    group.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      haptic();
      setForm({ [group.dataset.key]: b.dataset.v, product: null });
    });
  });

  const months = $('#months');
  months.innerHTML = F.monthShort.map((m, i) => `<button data-m="${i + 1}">${m}</button>`).join('');
  months.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-m]');
    if (!b) return;
    haptic();
    const m = Number(b.dataset.m);
    const set = new Set(state.form.season);
    if (set.has(m)) set.delete(m);
    else set.add(m);
    setForm({ season: [...set].sort((a, b2) => a - b2) });
  });

  $('#chips579').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    haptic();
    setForm({ clientRate: b.dataset.v }, { rerender: true });
  });

  $('#btn-reset').addEventListener('click', () => {
    const doReset = () => {
      state.form = defaultForm();
      save('cc_form', state.form);
      fillInputs();
      refresh();
      toast('Форму скинуто');
    };
    if (tg?.showConfirm && tg.isVersionAtLeast?.('6.2')) tg.showConfirm('Скинути всі параметри?', (ok) => ok && doReset());
    else doReset();
  });
  $('#btn-share').addEventListener('click', share);
}

// ---------- Розрахунок і вивід ----------

function stat(label, value, cls = '') {
  return `<div class="stat ${cls}"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;
}

function heroStats(r) {
  return [
    ['Переплата', F.money0(r.overpayment, CUR)],
    ['Разом', F.money0(r.totalPaid, CUR)],
    ['Реальна ставка', r.effectiveRate == null ? '—' : F.percent(r.effectiveRate)],
  ].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('');
}

function typeTitle(t) {
  return {
    ANNUITY: 'Ануїтетний',
    DIFFERENTIATED: 'Рівними частинами',
    SEASONAL: 'Адаптивний (сезонний)',
    FINAL_STEPS: 'Наприкінці 20/30/50%',
  }[t];
}

function bankRateText(f) {
  return f.floating ? market.uird + (parseOrZero(f.margin) ?? 0) : parseNum(f.rate);
}

function refresh() {
  const f = state.form;

  // Перемикачі й видимість
  $$('.seg[data-key] button, .radios[data-key] button').forEach((b) => {
    b.classList.toggle('on', f[b.parentElement.dataset.key] === b.dataset.v);
  });
  $$('#months button').forEach((b) => b.classList.toggle('on', f.season.includes(Number(b.dataset.m))));
  $$('#chips579 button').forEach((b) => b.classList.toggle('on', parseNum(f.clientRate) === Number(b.dataset.v)));
  $$('[data-if]').forEach((el) => { el.hidden = !visible[el.dataset.if](f); });

  // Підказки під полями
  const price = parseNum(f.price);
  const adv = parseOrZero(f.adv);
  $('#adv-help').textContent = price != null && adv != null
    ? `Аванс ${F.money0(price * adv / 100, CUR)} · кредит ${F.money0(price * (1 - adv / 100), CUR)}`
    : '';
  const m = parseOrZero(f.margin);
  $('#uird-help').textContent = `UIRD 3M ${F.percent(market.uird)}${market.uirdDate ? ` (на ${market.uirdDate})` : ''}`
    + (m != null ? ` + маржа = ${F.percent(market.uird + m)} річних` : '');

  const calc = compute(f);
  state.calc = calc;
  const hero = $('#hero');
  hero.classList.toggle('bad', !!calc.error);

  if (calc.error) {
    $('#hero-label').textContent = 'Перевірте дані';
    $('#hero-value').textContent = '—';
    $('#hero-sub').textContent = calc.error;
    $('#hero-stats').innerHTML = '';
    $('#warnings').hidden = true;
    $('#summary').innerHTML = `<p class="lead">${esc(calc.error)}</p>`;
  } else {
    const r = calc.result;
    const i = r.input;
    let label;
    let value;
    let sub;
    if (f.goal === CalcGoal.AMOUNT) {
      label = 'Можна взяти';
      value = F.money(i.amount, CUR);
      sub = `Платіж ${F.money(r.firstPayment, CUR)} · ${F.term(r.months)}`;
    } else if (f.goal === CalcGoal.TERM) {
      label = 'Термін кредиту';
      value = F.term(r.months);
      sub = `Останній платіж ${F.date(r.endDate)}`;
    } else if (isClassicAnnuity(i)) {
      label = 'Щомісячний платіж';
      value = F.money(r.firstPayment, CUR);
      sub = `${F.term(r.months)} · до ${F.date(r.endDate)}`;
    } else {
      label = 'Найбільший платіж';
      value = F.money(r.maxPayment, CUR);
      sub = `Перший ${F.money0(r.firstPayment, CUR)} · найменший ${F.money0(r.minPayment, CUR)}`;
    }
    $('#hero-label').textContent = label;
    $('#hero-value').textContent = value;
    $('#hero-sub').textContent = sub;
    $('#hero-stats').innerHTML = heroStats(r);

    const w = $('#warnings');
    w.hidden = r.warnings.length === 0;
    w.innerHTML = r.warnings.map((x) => `⚠️ ${esc(x)}`).join('<br>');

    $('#summary').innerHTML = summaryRows(r).map(([k, v, cls]) => stat(k, v, cls)).join('');
  }

  if (state.page === 'schedule') renderSchedule();
}

function summaryRows(r) {
  const f = state.form;
  const i = r.input;
  const rows = [];
  if (i.propertyPrice != null) {
    rows.push(['Вартість майна', F.money(i.propertyPrice, CUR)]);
    rows.push(['Аванс', F.money(i.propertyPrice - i.amount, CUR)]);
  }
  rows.push(['Сума кредиту', F.money(i.amount, CUR)]);
  if (f.p579) {
    rows.push(['Ставка банку', F.percent(bankRateText(f))]);
    rows.push(['Ваша ставка (5-7-9%)', F.percent(i.annualRate)]);
  } else {
    rows.push(['Ставка', `${F.percent(i.annualRate)} річних${f.floating ? ' (UIRD + маржа)' : ''}`]);
  }
  if (i.rateChangeMonth > 0) rows.push([`З ${i.rateChangeMonth}-го місяця`, F.percent(i.newAnnualRate)]);
  rows.push(['Термін', F.term(r.months)]);
  rows.push(['Графік', typeTitle(i.type)]);
  if (i.type === PaymentType.SEASONAL) {
    rows.push(['Місяці погашення', [...i.seasonMonths].sort((a, b) => a - b).map((m) => F.monthFull[m - 1]).join(', ')]);
  }
  if (i.graceMonths > 0) rows.push(['Відстрочка тіла', `${i.graceMonths} міс.`]);
  rows.push(['Відсотки', i.dayCount ? 'за фактичними днями (факт/365)' : '1/12 річної ставки щомісяця']);
  rows.push(['Перший платіж', F.date(r.firstDate)]);
  rows.push(['Останній платіж', F.date(r.endDate)]);
  rows.push(['Сума відсотків', F.money(r.totalInterest, CUR)]);
  if (r.oneTimeFee > 0) rows.push([`Разова комісія ${F.percent(i.oneTimeFeePercent)}`, F.money(r.oneTimeFee, CUR)]);
  if (r.totalMonthlyFees > 0) rows.push(['Щомісячні комісії', F.money(r.totalMonthlyFees, CUR)]);
  if (r.otherOneTime > 0) rows.push(['Інші разові витрати', F.money(r.otherOneTime, CUR)]);
  if (r.totalInsurance > 0) rows.push(['Страховка', F.money(r.totalInsurance, CUR)]);
  if (r.compensation > 0) rows.push(['Компенсація держави', F.money(r.compensation, CUR), 'accent']);
  if (r.totalVat > 0) rows.push(['у т.ч. ПДВ', F.money(r.totalVat, CUR)]);
  rows.push(['Переплата', `${F.money(r.overpayment, CUR)} (${F.percent(r.overpaymentPercent)})`]);
  rows.push(['Разом до сплати', F.money(r.totalPaid, CUR)]);
  rows.push(['Реальна річна ставка', r.effectiveRate == null ? '—' : F.percent(r.effectiveRate)]);
  return rows;
}

// ---------- Графік ----------

function renderSchedule() {
  const calc = state.calc;
  $$('#sched-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === state.schedMode));
  if (!calc || calc.error) {
    $('#sched-hero').className = 'hero compact bad';
    $('#sched-hero').innerHTML = `<div class="hero-sub">${esc(calc?.error ?? 'Немає розрахунку')}</div>`;
    $('#sched-table').innerHTML = '';
    $('#sched-note').textContent = '';
    return;
  }
  const r = calc.result;
  $('#sched-hero').className = 'hero compact';
  $('#sched-hero').innerHTML = `<div class="hero-stats">${[
    ['Платежів', String(r.months)],
    ['Відсотки', F.money0(r.totalInterest, CUR)],
    ['Разом', F.money0(r.totalPaid, CUR)],
  ].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;

  const n = (v) => F.num(v);
  let html;
  if (state.schedMode === 'years') {
    const ys = years(r);
    html = `<table><thead><tr><th>Рік</th><th>Період</th><th>Платежі</th><th>Тіло</th><th>Відсотки</th><th>Залишок</th></tr></thead><tbody>${
      ys.map((y) => `<tr><td>${y.year}</td><td>${F.date(y.from).slice(3)}–${F.date(y.to).slice(3)}</td><td>${n(y.total)}</td><td>${n(y.principal)}</td><td>${n(y.interest)}</td><td>${n(y.balance)}</td></tr>`).join('')
    }</tbody></table>`;
  } else {
    const i = r.input;
    const cols = [
      ['№', (x) => x.index],
      ['Дата', (x) => F.date(x.date)],
      i.dayCount && ['Днів', (x) => x.days],
      ['Платіж', (x) => n(rowRegular(x)), r.rows.reduce((s, x) => s + rowRegular(x), 0)],
      ['Тіло', (x) => n(x.principal), r.rows.reduce((s, x) => s + x.principal, 0)],
      ['Відсотки', (x) => n(x.interest), r.totalInterest],
      r.totalMonthlyFees > 0 && ['Комісія', (x) => n(x.fee), r.totalMonthlyFees],
      r.totalInsurance > 0 && ['Страховка', (x) => (x.insurance > 0 ? n(x.insurance) : '—'), r.totalInsurance],
      r.totalExtra > 0 && ['Дострокове', (x) => (x.extra > 0 ? n(x.extra) : '—'), r.totalExtra],
      r.totalVat > 0 && ['у т.ч. ПДВ', (x) => n(x.vat), r.totalVat],
      ['Залишок', (x) => n(x.balance)],
    ].filter(Boolean);
    const highlight = isSpecial(i.type);
    html = `<table><thead><tr>${cols.map((c) => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${
      r.rows.map((x) => `<tr${highlight && x.principal > 0 ? ' class="event"' : ''}>${cols.map((c) => `<td>${c[1](x)}</td>`).join('')}</tr>`).join('')
    }</tbody><tfoot><tr>${cols.map((c, k) => `<td>${k === 0 ? 'Разом' : c[2] != null ? n(c[2]) : ''}</td>`).join('')}</tr></tfoot></table>`;
  }
  $('#sched-table').innerHTML = html;
  $('#sched-note').textContent = r.input.dayCount
    ? 'Відсотки нараховано за фактичною кількістю днів (факт/365).'
    : 'Відсотки нараховано помісячно (1/12 річної ставки). Точний графік визначає кредитний договір.';
}

function bindSchedule() {
  $('#sched-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    haptic();
    state.schedMode = b.dataset.v;
    renderSchedule();
  });
}

// ---------- Програми ----------

const ICONS = {
  TRACTOR: '🚜', SEASON: '🌾', LEASING: '🤝', AGRO: '🌱', CREDIT_LINE: '💳', ONLINE: '💻', INSTALLMENT: '🧾',
  ENERGY: '⚡', CASH: '💵', CARD: '🛍️', CAR: '🚗', USED_CAR: '🚙', HOUSE: '🏠', GOV_HOUSE: '🏡', SOLAR: '☀️',
};
const GROUPS = [['BUSINESS', 'Для бізнесу та аграріїв'], ['PERSONAL', 'Для приватних осіб']];

function applyCatalog(c) {
  if (!c || !Array.isArray(c.products) || c.products.length === 0) return false;
  state.catalog = c;
  if (typeof c.uird === 'number') market.uird = c.uird;
  market.uirdDate = c.uirdDate ?? null;
  renderProducts();
  refresh();
  return true;
}

async function loadCatalog() {
  applyCatalog(load('cc_products', null));
  for (const url of [PRODUCTS_URL, 'products.json']) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const c = await res.json();
      if (applyCatalog(c)) {
        save('cc_products', c);
        return;
      }
    } catch { /* немає мережі — лишаємо збережені умови */ }
  }
}

function renderProducts() {
  const c = state.catalog;
  if (!c) return;
  $('#products').innerHTML = GROUPS.map(([g, title]) => {
    const list = c.products.filter((p) => p.group === g);
    if (!list.length) return '';
    return `<div class="group-title">${title}</div>${list.map((p) => `
      <button class="product" data-id="${esc(p.id)}">
        <div class="ico">${ICONS[p.icon] ?? '💰'}</div>
        <div>
          <b>${esc(p.title)}</b>
          <div class="muted">${esc(p.subtitle ?? '')}</div>
          <ul>${(p.conditions ?? []).slice(0, 4).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
          <span class="go">Розрахувати →</span>
        </div>
      </button>`).join('')}`;
  }).join('');
  $('#products-note').textContent = [c.note, c.updated && `Умови від ${c.updated}`].filter(Boolean).join(' ');
}

function bindProducts() {
  $('#products').addEventListener('click', (e) => {
    const b = e.target.closest('.product');
    if (!b) return;
    const p = state.catalog.products.find((x) => x.id === b.dataset.id);
    if (!p) return;
    haptic('success');
    state.form = { ...formFromJson(p.form), start: F_today(), product: p.id };
    save('cc_form', state.form);
    fillInputs();
    refresh();
    showPage('calc');
    window.scrollTo({ top: 0 });
    toast(p.title);
  });
}

const F_today = () => {
  const t = today();
  return `${t.y}-${String(t.m).padStart(2, '0')}-${String(t.d).padStart(2, '0')}`;
};

// ---------- Рефінансування ----------

function bindRefi() {
  $$('input[data-refi]').forEach((el) => {
    el.value = state.refi[el.dataset.refi] ?? '';
    el.addEventListener('input', () => {
      state.refi[el.dataset.refi] = el.value;
      save('cc_refi', state.refi);
      renderRefi();
    });
  });
  $('[data-refi-type]').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    haptic();
    state.refi.type = b.dataset.v;
    save('cc_refi', state.refi);
    renderRefi();
  });
}

function renderRefi() {
  $$('[data-refi-type] button').forEach((b) => b.classList.toggle('on', b.dataset.v === state.refi.type));
  const hero = $('#refi-hero');
  const e = computeRefi(state.refi);
  if (e.error) {
    hero.className = 'hero bad';
    hero.innerHTML = `<div class="hero-label">Перевірте дані</div><div class="hero-sub">${esc(e.error)}</div>`;
    $('#refi-table').innerHTML = '';
    return;
  }
  const r = e.result;
  hero.className = `hero ${r.worthIt ? 'good' : 'bad'}`;
  const lines = [];
  if (r.paymentDiff > 0.005) lines.push(`Перший платіж менший на ${F.money(r.paymentDiff, CUR)}`);
  else if (r.paymentDiff < -0.005) lines.push(`Перший платіж більший на ${F.money(-r.paymentDiff, CUR)}`);
  if (r.upfront > 0) {
    lines.push(r.breakEvenMonth != null
      ? `Разові витрати ${F.money0(r.upfront, CUR)} окупляться за ${r.breakEvenMonth} міс.`
      : `Разові витрати ${F.money0(r.upfront, CUR)} не окупляться`);
  }
  hero.innerHTML = `
    <div class="hero-label">${r.worthIt ? '👍 Рефінансування вигідне' : '👎 Рефінансування невигідне'}</div>
    <div class="hero-value">${r.worthIt ? 'Заощадите' : 'Втратите'} ${F.money(Math.abs(r.saved), CUR)}</div>
    <div class="hero-sub">${lines.map(esc).join('<br>')}</div>`;

  const c = r.current;
  const o = r.offer;
  const row = (label, a, b, lowerBetter = true) => {
    const best = Math.abs(a - b) < 0.005 ? '' : (a < b) === lowerBetter ? 'a' : 'b';
    return `<tr><td>${label}</td><td class="${best === 'a' ? 'best' : ''}">${F.money0(a, CUR)}</td><td class="${best === 'b' ? 'best' : ''}">${F.money0(b, CUR)}</td></tr>`;
  };
  $('#refi-table').innerHTML = `<table><thead><tr><th></th><th>Зараз</th><th>Після</th></tr></thead><tbody>
    ${row('Перший платіж', c.firstPayment, o.firstPayment)}
    ${row('Відсотки', c.totalInterest, o.totalInterest)}
    ${row('Разові витрати', 0, r.upfront)}
    ${row('Усього до сплати', c.totalPaid, o.totalPaid + r.penalty)}
    <tr><td>Термін</td><td>${F.term(c.months)}</td><td>${F.term(o.months)}</td></tr>
  </tbody></table>`;
}

// ---------- Поділитися ----------

function shareText() {
  const calc = state.calc;
  if (!calc || calc.error) return null;
  const r = calc.result;
  const i = r.input;
  const f = state.form;
  const product = state.catalog?.products.find((p) => p.id === f.product);
  const lines = ['💰 Розрахунок кредиту'];
  if (product) lines.push(product.title);
  lines.push('');
  if (i.propertyPrice != null) lines.push(`Вартість: ${F.money0(i.propertyPrice, CUR)}, аванс ${F.money0(i.propertyPrice - i.amount, CUR)}`);
  lines.push(`Сума: ${F.money0(i.amount, CUR)}`);
  lines.push(`Ставка: ${F.percent(i.annualRate)}${f.p579 ? ` (5-7-9%, ставка банку ${F.percent(bankRateText(f))})` : ''}`);
  lines.push(`Термін: ${F.term(r.months)}, ${typeTitle(i.type).toLowerCase()}`);
  lines.push(isClassicAnnuity(i)
    ? `Платіж: ${F.money(r.firstPayment, CUR)}/міс.`
    : `Платіж: від ${F.money0(r.minPayment, CUR)} до ${F.money0(r.maxPayment, CUR)}`);
  lines.push(`Переплата: ${F.money0(r.overpayment, CUR)} (${F.percent(r.overpaymentPercent)})`);
  if (r.compensation > 0) lines.push(`Компенсація держави: ${F.money0(r.compensation, CUR)}`);
  lines.push(`Разом: ${F.money0(r.totalPaid, CUR)}`);
  if (r.effectiveRate != null) lines.push(`Реальна ставка: ${F.percent(r.effectiveRate)}`);
  return lines.join('\n');
}

async function share() {
  const text = shareText();
  if (!text) {
    haptic('error');
    toast('Спершу виправте дані розрахунку');
    return;
  }
  const link = BOT_LINK || location.href.split('#')[0];
  if (tg?.openTelegramLink && tg.platform !== 'unknown') {
    tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`);
    return;
  }
  try {
    if (navigator.share) await navigator.share({ text: `${text}\n\n${link}` });
    else {
      await navigator.clipboard.writeText(`${text}\n\n${link}`);
      toast('Скопійовано');
    }
  } catch { /* скасовано */ }
}

// ---------- Навігація ----------

function showPage(page) {
  state.page = page;
  $$('.page').forEach((p) => { p.hidden = p.id !== `page-${page}`; });
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  if (page === 'schedule') renderSchedule();
  if (page === 'refi') renderRefi();
}

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-page]');
  if (!b || b.dataset.page === state.page) return;
  haptic();
  showPage(b.dataset.page);
  window.scrollTo({ top: 0 });
});

// ---------- Старт ----------

bindForm();
bindSchedule();
bindProducts();
bindRefi();
fillInputs();
refresh();
loadCatalog();
