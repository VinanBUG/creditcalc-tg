// Telegram Mini App: інтерфейс кредитного калькулятора (усі розділи Android-застосунку).

import { EarlyMode, PaymentType, isClassicAnnuity, isoDate, parseDate, plusMonths, rowRegular, today, years } from './calc.js';
import * as F from './fmt.js';
import {
  CalcGoal, compute, computeRefi, defaultForm, defaultRefi, formFromJson, isSpecial, market, parseNum, parseOrZero,
} from './form.js';
import { BOT_LINK, PRODUCTS_URL } from './config.js';
import * as S from './store.js';
import { COLORS, balanceChart, donut, yearBars } from './charts.js';
import { KINDS, canShareFiles, decodePayload, deliver, download, makeFile, shareFile } from './export.js';
import { TYPE_TITLES } from './report.js';

const tg = window.Telegram?.WebApp;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CURRENCIES = ['₴', '$', '€', 'zł', '£'];
const SERIES = ['#6366F1', '#F97316', '#EC4899', '#0EA5E9'];
const LETTERS = ['A', 'B', 'C', 'D'];
const SHORT_TYPES = { ANNUITY: 'Ануїтет', DIFFERENTIATED: 'Диференц.', SEASONAL: 'Сезонний', FINAL_STEPS: '20/30/50' };

// ---------- Стан ----------

const compareDefaults = () => [
  defaultForm(),
  { ...defaultForm(), rate: '15', fee1: '1,5', feeM: '0,3' },
];

const state = {
  form: { ...defaultForm(), ...S.load('cc_form', {}) },
  refi: { ...defaultRefi(), ...S.load('cc_refi', {}) },
  settings: S.loadSettings({ currency: '₴', company: '', manager: '', phone: '', email: '' }),
  logo: S.loadLogo(),
  history: S.loadHistory(),
  compares: S.load('cc_compare', null) ?? compareDefaults(),
  compareMode: 'compare',
  page: 'calc',
  schedMode: 'cards',
  schedLimit: 60,
  chartMode: 'donut',
  catalog: null,
  calc: null,
};
const cur = () => state.settings.currency || '₴';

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
const ver = (v) => !!tg?.isVersionAtLeast?.(v);
const haptic = (kind = 'select') => {
  if (!tg?.HapticFeedback || !ver('6.1')) return;
  if (kind === 'select') tg.HapticFeedback.selectionChanged();
  else tg.HapticFeedback.notificationOccurred(kind);
};

function toast(text, action, onAction) {
  $$('.toast').forEach((t) => t.remove());
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = text;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action;
    b.onclick = () => {
      el.remove();
      onAction();
    };
    el.append(b);
  }
  document.body.append(el);
  setTimeout(() => el.remove(), action ? 5000 : 2600);
}

function confirmAction(text, onYes) {
  if (ver('6.2')) tg.showConfirm(text, (ok) => ok && onYes());
  else if (window.confirm(text)) onYes();
}

// ---------- Нижній аркуш ----------

let sheetClose = null;

function openSheet(html, onMount) {
  const sheet = $('#sheet');
  $('#sheet-body').innerHTML = html;
  sheet.hidden = false;
  if (ver('6.1')) {
    tg.BackButton.show();
  }
  sheetClose = () => {
    sheet.hidden = true;
    $('#sheet-body').innerHTML = '';
    if (ver('6.1')) tg.BackButton.hide();
    sheetClose = null;
  };
  onMount?.($('#sheet-body'));
}
const closeSheet = () => sheetClose?.();
$('#sheet').addEventListener('click', (e) => {
  if (e.target.closest('[data-close]')) closeSheet();
});
if (ver('6.1')) tg.BackButton.onClick(closeSheet);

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

// ---------- Форма калькулятора ----------

function saveForm() {
  S.save('cc_form', state.form);
}

function setForm(patch, { rerender = false } = {}) {
  Object.assign(state.form, patch);
  if (state.form.goal !== CalcGoal.PAYMENT && isSpecial(state.form.type)) state.form.type = PaymentType.ANNUITY;
  saveForm();
  if (rerender) fillInputs();
  refresh();
}

function fillInputs() {
  const f = state.form;
  $$('#page-calc [data-key]').forEach((el) => {
    if (el.tagName !== 'INPUT') return;
    if (el.type === 'checkbox') el.checked = !!f[el.dataset.key];
    else el.value = f[el.dataset.key] ?? '';
  });
  $$('.cur').forEach((el) => { el.textContent = cur(); });
}

function monthGrid(selected) {
  return F.monthShort.map((m, i) => `<button data-m="${i + 1}" class="${selected.includes(i + 1) ? 'on' : ''}">${m}</button>`).join('');
}

const toggleMonth = (list, m) => {
  const set = new Set(list);
  if (set.has(m)) set.delete(m);
  else set.add(m);
  return [...set].sort((a, b) => a - b);
};

function bindForm() {
  $$('#page-calc input[data-key]').forEach((el) => {
    const key = el.dataset.key;
    el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      setForm({ [key]: el.type === 'checkbox' ? el.checked : el.value, product: null });
      if (el.type === 'checkbox') haptic();
    });
  });
  $$('#page-calc .seg[data-key], #page-calc .radios[data-key]').forEach((group) => {
    group.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      haptic();
      setForm({ [group.dataset.key]: b.dataset.v, product: null });
    });
  });
  $('#months').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-m]');
    if (!b) return;
    haptic();
    setForm({ season: toggleMonth(state.form.season, Number(b.dataset.m)) });
  });
  $('#chips579').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    haptic();
    setForm({ clientRate: b.dataset.v }, { rerender: true });
  });
  $('#chart-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    haptic();
    state.chartMode = b.dataset.v;
    renderChart();
  });

  $('#btn-reset').addEventListener('click', () => confirmAction('Скинути всі параметри до початкових?', () => {
    state.form = defaultForm();
    saveForm();
    fillInputs();
    refresh();
    toast('Форму скинуто');
  }));
  $('#btn-share').addEventListener('click', share);
  $('#btn-save').addEventListener('click', openSaveDialog);
  $('#btn-add-early').addEventListener('click', () => openEarlyDialog(null));
  $('#early-list').addEventListener('click', (e) => {
    const item = e.target.closest('[data-early]');
    if (item) openEarlyDialog(Number(item.dataset.early));
  });
}

// ---------- Розрахунок і вивід ----------

const stat = (label, value, cls = '') => `<div class="stat ${cls}"><span>${esc(label)}</span><b>${esc(value)}</b></div>`;

function bankRateOf(f) {
  return f.floating ? market.uird + (parseOrZero(f.margin) ?? 0) : parseNum(f.rate);
}

function refresh() {
  const f = state.form;
  const c = cur();

  $$('#page-calc .seg[data-key] button, #page-calc .radios[data-key] button').forEach((b) => {
    b.classList.toggle('on', f[b.parentElement.dataset.key] === b.dataset.v);
  });
  $('#months').innerHTML = monthGrid(f.season);
  $$('#chips579 button').forEach((b) => b.classList.toggle('on', parseNum(f.clientRate) === Number(b.dataset.v)));
  $$('#page-calc [data-if]').forEach((el) => { el.hidden = !visible[el.dataset.if](f); });

  const price = parseNum(f.price);
  const adv = parseOrZero(f.adv);
  $('#adv-help').textContent = price != null && adv != null
    ? `Аванс ${F.money0(price * adv / 100, c)} · кредит ${F.money0(price * (1 - adv / 100), c)}` : '';
  const m = parseOrZero(f.margin);
  $('#uird-help').textContent = `UIRD 3M ${F.percent(market.uird)}${market.uirdDate ? ` (на ${market.uirdDate})` : ''}`
    + (m != null ? ` + маржа = ${F.percent(market.uird + m)} річних` : '');

  const calc = compute(f);
  state.calc = calc;
  $('#hero').classList.toggle('bad', !!calc.error);
  $('#charts-card').hidden = !!calc.error;

  if (calc.error) {
    $('#hero-label').textContent = 'Перевірте дані';
    $('#hero-value').textContent = '—';
    $('#hero-sub').textContent = calc.error;
    $('#hero-stats').innerHTML = '';
    $('#warnings').hidden = true;
    $('#summary').innerHTML = `<p class="empty">${esc(calc.error)}</p>`;
    $('#ins-help').textContent = '';
  } else {
    const r = calc.result;
    const i = r.input;
    let label;
    let value;
    let sub;
    if (f.goal === CalcGoal.AMOUNT) {
      label = 'Можна взяти';
      value = F.money(i.amount, c);
      sub = `Платіж ${F.money(r.firstPayment, c)} · ${F.term(r.months)}`;
    } else if (f.goal === CalcGoal.TERM) {
      label = 'Термін кредиту';
      value = F.term(r.months);
      sub = `Останній платіж ${F.date(r.endDate)}`;
    } else if (isClassicAnnuity(i)) {
      label = 'Щомісячний платіж';
      value = F.money(r.firstPayment, c);
      sub = `${F.term(r.months)} · до ${F.date(r.endDate)}`;
    } else {
      label = 'Найбільший платіж';
      value = F.money(r.maxPayment, c);
      sub = `Перший ${F.money0(r.firstPayment, c)} · найменший ${F.money0(r.minPayment, c)}`;
    }
    $('#hero-label').textContent = label;
    $('#hero-value').textContent = value;
    $('#hero-sub').textContent = sub;
    $('#hero-stats').innerHTML = [
      ['Переплата', F.money0(r.overpayment, c)],
      ['Разом', F.money0(r.totalPaid, c)],
      ['Реальна ставка', r.effectiveRate == null ? '—' : F.percent(r.effectiveRate)],
    ].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('');

    const w = $('#warnings');
    w.hidden = r.warnings.length === 0;
    w.innerHTML = r.warnings.map((x) => `⚠️ ${esc(x)}`).join('<br>');
    const ins = i.insuranceYearlyFixed + (i.propertyPrice ?? i.amount) * i.insuranceYearlyPercent / 100;
    $('#ins-help').textContent = ins > 0 ? `Страховка ${F.money(ins, c)} на рік — у 1-й, 13-й, 25-й… місяць` : '';
    $('#summary').innerHTML = summaryRows(r).map(([k, v, cls]) => stat(k, v, cls)).join('');
  }
  renderEarly();
  renderChart();
  if (state.page === 'schedule') renderSchedule();
}

function summaryRows(r) {
  const f = state.form;
  const c = cur();
  const i = r.input;
  const rows = [];
  if (i.propertyPrice != null) {
    rows.push(['Вартість майна', F.money(i.propertyPrice, c)]);
    rows.push(['Аванс', F.money(i.propertyPrice - i.amount, c)]);
  }
  rows.push(['Сума кредиту', F.money(i.amount, c)]);
  if (f.p579) {
    rows.push(['Ставка банку', F.percent(bankRateOf(f))]);
    rows.push(['Ваша ставка (5-7-9%)', F.percent(i.annualRate)]);
  } else {
    rows.push(['Ставка', `${F.percent(i.annualRate)} річних${f.floating ? ' (UIRD + маржа)' : ''}`]);
  }
  if (i.rateChangeMonth > 0) rows.push([`З ${i.rateChangeMonth}-го місяця`, F.percent(i.newAnnualRate)]);
  rows.push(['Термін', F.term(r.months)]);
  rows.push(['Графік', TYPE_TITLES[i.type]]);
  if (i.type === PaymentType.SEASONAL) {
    rows.push(['Місяці погашення', [...i.seasonMonths].sort((a, b) => a - b).map((m) => F.monthFull[m - 1]).join(', ')]);
  }
  if (i.graceMonths > 0) rows.push(['Відстрочка тіла', `${i.graceMonths} міс.`]);
  rows.push(['Відсотки', i.dayCount ? 'за фактичними днями (факт/365)' : '1/12 річної ставки щомісяця']);
  rows.push(['Перший платіж', F.date(r.firstDate)]);
  rows.push(['Останній платіж', F.date(r.endDate)]);
  rows.push(['Сума відсотків', F.money(r.totalInterest, c)]);
  if (r.oneTimeFee > 0) rows.push([`Разова комісія ${F.percent(i.oneTimeFeePercent)}`, F.money(r.oneTimeFee, c)]);
  if (r.totalMonthlyFees > 0) rows.push(['Щомісячні комісії', F.money(r.totalMonthlyFees, c)]);
  if (r.otherOneTime > 0) rows.push(['Інші разові витрати', F.money(r.otherOneTime, c)]);
  if (r.totalInsurance > 0) rows.push(['Страховка', F.money(r.totalInsurance, c)]);
  if (r.totalExtra > 0) rows.push(['Дострокові погашення', F.money(r.totalExtra, c)]);
  if (r.compensation > 0) rows.push(['Компенсація держави', F.money(r.compensation, c), 'accent']);
  if (r.totalVat > 0) rows.push(['у т.ч. ПДВ', F.money(r.totalVat, c)]);
  rows.push(['Переплата', `${F.money(r.overpayment, c)} (${F.percent(r.overpaymentPercent)})`]);
  rows.push(['Разом до сплати', F.money(r.totalPaid, c)]);
  rows.push(['Реальна річна ставка', r.effectiveRate == null ? '—' : F.percent(r.effectiveRate)]);
  if (r.saved > 0) rows.push(['Економія від дострокових', F.money(r.saved, c), 'accent']);
  return rows;
}

function renderChart() {
  $$('#chart-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === state.chartMode));
  const calc = state.calc;
  if (!calc?.result) return;
  const r = calc.result;
  const c = cur();
  $('#chart').innerHTML = state.chartMode === 'balance' ? balanceChart(r, c)
    : state.chartMode === 'years' ? yearBars(r, c) : donut(r, c);
}

// ---------- Дострокове погашення ----------

function renderEarly() {
  const f = state.form;
  const c = cur();
  const list = f.early ?? [];
  const start = parseDate(f.start);
  let html = list.length === 0
    ? '<p class="empty">Натисніть «+», щоб додати дострокову оплату та побачити економію.</p>'
    : list.map((e, k) => `
      <div class="early" data-early="${k}">
        <div><b>${F.money(e.amount, c)}${e.recurring ? ' щомісяця' : ''}</b>
          <small>${e.recurring ? 'з ' : ''}${e.month}-го міс. · ${F.monthYear(plusMonths(start, e.month))} · зменшити ${e.mode === EarlyMode.REDUCE_TERM ? 'термін' : 'платіж'}</small></div>
        <span class="link">Змінити</span>
      </div>`).join('');
  const r = state.calc?.result;
  if (r?.baseline) {
    const parts = [`Економія ${F.money(r.saved, c)}`];
    if (r.monthsSaved > 0) parts.push(`кредит коротший на ${F.term(r.monthsSaved)}`);
    else if (r.baseline.lastPayment - r.lastPayment > 0.005) parts.push(`останній платіж ${F.money0(r.lastPayment, c)} замість ${F.money0(r.baseline.lastPayment, c)}`);
    html += `<div class="saving">💚 ${esc(parts.join(' · '))}</div>`;
  }
  $('#early-list').innerHTML = html;
}

function openEarlyDialog(index) {
  const f = state.form;
  const existing = index != null ? f.early[index] : null;
  const e = existing ?? { month: 12, amount: 50000, mode: EarlyMode.REDUCE_TERM, recurring: false };
  const start = parseDate(f.start);
  openSheet(`
    <h2>${existing ? 'Дострокове погашення' : 'Нове дострокове погашення'}</h2>
    <label class="field"><span>Номер місяця</span>
      <div class="input"><input id="e-month" inputmode="numeric" value="${e.month}"></div>
      <small class="help" id="e-month-help"></small></label>
    <label class="field"><span>Сума</span>
      <div class="input"><input id="e-amount" inputmode="decimal" value="${F.plain(e.amount)}"><i>${esc(cur())}</i></div></label>
    <div class="sub">Що зменшити</div>
    <div class="seg" id="e-mode">
      <button data-v="REDUCE_TERM">Термін</button>
      <button data-v="REDUCE_PAYMENT">Платіж</button>
    </div>
    <label class="switch-row"><div><b>Повторювати щомісяця</b><small>З указаного місяця до кінця кредиту</small></div>
      <input type="checkbox" id="e-rec" ${e.recurring ? 'checked' : ''}></label>
    <div class="actions">
      ${existing ? '<button class="btn ghost" id="e-del" style="color:var(--red)">Видалити</button>' : ''}
      <button class="btn" id="e-ok">Зберегти</button>
    </div>`, (root) => {
    let mode = e.mode;
    const setMode = () => $$('#e-mode button', root).forEach((b) => b.classList.toggle('on', b.dataset.v === mode));
    const help = () => {
      const m = parseNum($('#e-month', root).value);
      $('#e-month-help', root).textContent = m >= 1 ? F.monthYear(plusMonths(start, Math.round(m))) : 'Вкажіть номер місяця, починаючи з 1';
    };
    setMode();
    help();
    $('#e-month', root).addEventListener('input', help);
    $('#e-mode', root).addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-v]');
      if (!b) return;
      mode = b.dataset.v;
      setMode();
    });
    $('#e-ok', root).addEventListener('click', () => {
      const month = Math.round(parseNum($('#e-month', root).value) ?? 0);
      const amount = parseNum($('#e-amount', root).value) ?? 0;
      if (month < 1 || amount <= 0) {
        haptic('error');
        toast('Вкажіть місяць (від 1) і суму більше нуля');
        return;
      }
      const item = { id: existing?.id ?? Date.now(), month, amount, mode, recurring: $('#e-rec', root).checked };
      const list = [...(f.early ?? [])];
      if (existing) list[index] = item;
      else list.push(item);
      list.sort((a, b) => a.month - b.month);
      closeSheet();
      haptic('success');
      setForm({ early: list });
    });
    $('#e-del', root)?.addEventListener('click', () => {
      closeSheet();
      setForm({ early: f.early.filter((_, k) => k !== index) });
      toast('Платіж видалено');
    });
  });
}

// ---------- Графік ----------

function renderSchedule() {
  const calc = state.calc;
  const c = cur();
  $$('#sched-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === state.schedMode));
  if (!calc || calc.error) {
    $('#sched-hero').className = 'hero compact bad';
    $('#sched-hero').innerHTML = `<div class="hero-sub">${esc(calc?.error ?? 'Немає розрахунку')}</div>`;
    $('#sched-body').innerHTML = '';
    $('#sched-note').textContent = '';
    return;
  }
  const r = calc.result;
  $('#sched-hero').className = 'hero compact';
  $('#sched-hero').innerHTML = `<div class="hero-stats">${[
    ['Платежів', String(r.months)],
    ['Відсотки', F.money0(r.totalInterest, c)],
    ['Разом', F.money0(r.totalPaid, c)],
  ].map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;

  const n = (v) => F.num(v);
  let html;
  if (state.schedMode === 'cards') {
    const special = isSpecial(r.input.type);
    html = r.rows.slice(0, state.schedLimit).map((x) => {
      const total = x.principal + x.interest + x.extra || 1;
      const desc = x.principal > 0 ? `Тіло ${n(x.principal)} · Відс. ${n(x.interest)}` : `Лише відсотки ${n(x.interest)}`;
      return `<div class="pay${special && x.principal > 0 ? ' event' : ''}">
        <div class="num">${x.index}</div>
        <div class="mid"><b>${F.monthYear(x.date)}</b><small>${desc}</small>
          <div class="bar-split"><i style="width:${x.principal / total * 100}%;background:${COLORS.principal}"></i><i style="width:${x.interest / total * 100}%;background:${COLORS.interest}"></i><i style="width:${x.extra / total * 100}%;background:${COLORS.extra}"></i></div>
          ${x.insurance > 0 ? `<div class="ins">+ страховка за рік ${F.money(x.insurance, c)}</div>` : ''}
          ${x.extra > 0 ? `<div class="ins" style="color:${COLORS.extra}">+ дострокове ${F.money(x.extra, c)}</div>` : ''}
        </div>
        <div class="right"><b>${F.money(rowRegular(x), c)}</b><small>залишок</small><br><small>${n(x.balance)}</small></div>
      </div>`;
    }).join('');
    if (r.rows.length > state.schedLimit) {
      html += `<button class="btn ghost more" id="sched-more">Показати ще (${r.rows.length - state.schedLimit})</button>`;
    }
  } else if (state.schedMode === 'years') {
    html = `<div class="table-wrap"><table><thead><tr><th>Рік</th><th>Період</th><th>Платежі</th><th>Тіло</th><th>Відсотки</th><th>Залишок</th></tr></thead><tbody>${
      years(r).map((y) => `<tr><td>${y.year}</td><td>${F.date(y.from).slice(3)}–${F.date(y.to).slice(3)}</td><td>${n(y.total)}</td><td>${n(y.principal + y.extra)}</td><td>${n(y.interest)}</td><td>${n(y.balance)}</td></tr>`).join('')
    }</tbody></table></div>`;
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
    const special = isSpecial(i.type);
    html = `<div class="table-wrap"><table><thead><tr>${cols.map((col) => `<th>${col[0]}</th>`).join('')}</tr></thead><tbody>${
      r.rows.map((x) => `<tr${(special && x.principal > 0) || x.extra > 0 ? ' class="event"' : ''}>${cols.map((col) => `<td>${col[1](x)}</td>`).join('')}</tr>`).join('')
    }</tbody><tfoot><tr>${cols.map((col, k) => `<td>${k === 0 ? 'Разом' : col[2] != null ? n(col[2]) : ''}</td>`).join('')}</tr></tfoot></table></div>`;
  }
  $('#sched-body').innerHTML = html;
  $('#sched-more')?.addEventListener('click', () => {
    state.schedLimit += 120;
    renderSchedule();
  });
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
    state.schedLimit = 60;
    renderSchedule();
  });
  $('#btn-pdf').addEventListener('click', () => runExport('pdf'));
  $('#btn-export-menu').addEventListener('click', openExportMenu);
}

// ---------- Експорт ----------

const currentProduct = () => state.catalog?.products.find((p) => p.id === state.form.product) ?? null;
const scheduleTitle = () => (currentProduct() ? `Графік платежів: ${currentProduct().title}` : 'Графік платежів');
const branding = () => ({
  company: state.settings.company, manager: state.settings.manager, phone: state.settings.phone, email: state.settings.email,
});

function openExportMenu() {
  openSheet(`
    <h2>Експорт графіка</h2>
    <button class="menu-item" data-kind="offer"><span>🤝</span><div>Комерційна пропозиція<small>PDF для клієнта з логотипом і контактами</small></div></button>
    <button class="menu-item" data-kind="pdf"><span>📄</span><div>PDF графіка<small>Умови, підсумок і повний графік (A4)</small></div></button>
    <button class="menu-item" data-kind="xlsx"><span>📊</span><div>Excel (.xlsx)<small>Аркуші «Графік» і «Умови», формули сум</small></div></button>
    <button class="menu-item" data-kind="csv"><span>🧾</span><div>CSV<small>Для будь-якої таблиці, роздільник «;»</small></div></button>`, (root) => {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-kind]');
      if (!b) return;
      closeSheet();
      if (b.dataset.kind === 'offer') openOfferDialog();
      else runExport(b.dataset.kind);
    });
  });
}

async function runExport(kind, offer = null) {
  if (state.calc?.error) {
    haptic('error');
    toast('Спершу виправте дані розрахунку');
    return;
  }
  const title = kind === 'offer'
    ? (currentProduct() ? `Комерційна пропозиція: ${currentProduct().title}` : 'Комерційна пропозиція')
    : scheduleTitle();
  const payload = {
    kind,
    form: state.form,
    cur: cur(),
    title,
    branding: branding(),
    logo: kind === 'offer' || kind === 'pdf' ? state.logo : null,
    offer,
    uird: market.uird,
    uirdDate: market.uirdDate,
  };
  try {
    const how = await deliver(payload);
    if (how === 'browser') toast('Файл відкриється в браузері — там його можна зберегти або надіслати');
    else if (how === 'downloaded') toast(`Збережено: ${KINDS[kind].name}`);
  } catch (e) {
    haptic('error');
    toast(`Не вдалося створити файл: ${e.message}`);
  }
}

function openOfferDialog() {
  const b = state.settings;
  const product = currentProduct();
  const from = [b.company, b.manager].filter(Boolean).join(', ');
  const message = `Пропонуємо розглянути умови фінансування${product ? ` за програмою «${product.title}»` : ''}. Нижче — орієнтовний розрахунок і графік платежів. Будемо раді відповісти на запитання.`;
  openSheet(`
    <h2>Комерційна пропозиція</h2>
    <div class="from">${from ? `Від: <b>${esc(from)}</b>` : '⚠️ Профіль компанії не заповнено — шапка буде без логотипу й контактів.'}
      <button class="link" id="o-profile">${from ? 'Змінити' : 'Заповнити'}</button></div>
    <label class="field"><span>Клієнт</span><div class="input"><input id="o-client" placeholder="Назва компанії або ПІБ"></div></label>
    <label class="field"><span>Текст листа</span><textarea id="o-msg" maxlength="800">${esc(message)}</textarea></label>
    <label class="check"><input type="checkbox" id="o-sched" checked> Додати повний графік платежів</label>
    <div class="actions"><button class="btn" id="o-ok">Створити PDF</button></div>`, (root) => {
    $('#o-profile', root).addEventListener('click', () => {
      closeSheet();
      openSettings();
    });
    $('#o-ok', root).addEventListener('click', () => {
      const offer = {
        client: $('#o-client', root).value.trim(),
        message: $('#o-msg', root).value.trim(),
        conditions: product?.conditions ?? [],
        includeSchedule: $('#o-sched', root).checked,
      };
      closeSheet();
      runExport('offer', offer);
    });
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
  if (state.page === 'compare') renderCompare();
  return true;
}

async function loadCatalog() {
  applyCatalog(S.load('cc_products', null));
  for (const url of [PRODUCTS_URL, 'products.json']) {
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const c = await res.json();
      if (applyCatalog(c)) {
        S.save('cc_products', c);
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
  $('#products-note').textContent = [c.note, c.updated && `Умови від ${c.updated}.`].filter(Boolean).join(' ');
}

function openForm(form, message) {
  state.form = form;
  saveForm();
  fillInputs();
  refresh();
  showPage('calc');
  window.scrollTo({ top: 0 });
  if (message) toast(message);
}

function bindProducts() {
  $('#products').addEventListener('click', (e) => {
    const b = e.target.closest('.product');
    if (!b) return;
    const p = state.catalog.products.find((x) => x.id === b.dataset.id);
    if (!p) return;
    haptic('success');
    openForm({ ...formFromJson(p.form), start: isoDate(today()), product: p.id }, p.title);
  });
}

// ---------- Порівняння ----------

function saveCompares() {
  S.save('cc_compare', state.compares);
}

const compareCalc = (f) => compute({ ...f, goal: CalcGoal.PAYMENT, early: [] });

function loanCard(f, k) {
  const color = SERIES[k];
  const amountKey = f.priceMode ? 'price' : 'amount';
  const rateKey = f.floating ? 'margin' : 'rate';
  const calc = compareCalc(f);
  return `<div class="card" data-loan="${k}">
    <div class="loan-head">
      <div class="loan-badge" style="background:${color}">${LETTERS[k]}</div>
      <h2>Кредит ${LETTERS[k]}</h2>
      <button class="link" data-act="import">З калькулятора</button>
      ${state.compares.length > 2 ? `<button class="icon danger" data-act="remove" title="Видалити"><svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4l1-2zM6 8h12l-1 13H7L6 8zm4 2v9h1.5v-9H10zm3.5 0v9H15v-9h-1.5z"/></svg></button>` : ''}
    </div>
    <label class="field"><span>${f.priceMode ? `Вартість майна (аванс ${esc(f.adv)}%)` : 'Сума'}</span>
      <div class="input"><input data-f="${amountKey}" inputmode="decimal" value="${esc(f[amountKey])}"><i>${esc(cur())}</i></div></label>
    <div class="row2">
      <label class="field"><span>${f.floating ? 'Маржа до UIRD' : 'Ставка'}</span>
        <div class="input"><input data-f="${rateKey}" inputmode="decimal" value="${esc(f[rateKey])}"><i>%</i></div></label>
      <label class="field"><span>Термін</span>
        <div class="input"><input data-f="term" inputmode="decimal" value="${esc(f.term)}"><i>${f.termUnit === 'YEARS' ? 'р.' : 'міс.'}</i></div></label>
    </div>
    <div class="row2">
      <label class="field"><span>Разова ком.</span>
        <div class="input"><input data-f="fee1" inputmode="decimal" value="${esc(f.fee1)}"><i>%</i></div></label>
      <label class="field"><span>Щоміс. ком.</span>
        <div class="input"><input data-f="feeM" inputmode="decimal" value="${esc(f.feeM)}"><i>%</i></div></label>
    </div>
    <div class="chips scroll" data-types>${Object.entries(SHORT_TYPES).map(([t, label]) => `<button data-v="${t}" class="${f.type === t ? 'on' : ''}">${label}</button>`).join('')}</div>
    ${f.type === PaymentType.SEASONAL ? `<div class="sub">Місяці погашення тіла</div><div class="months" data-months>${monthGrid(f.season)}</div>` : ''}
    ${calc.error ? `<p class="empty" style="color:var(--red)">${esc(calc.error)}</p>` : ''}
  </div>`;
}

function renderCompare() {
  $$('#compare-mode button').forEach((b) => b.classList.toggle('on', b.dataset.v === state.compareMode));
  $('#compare-view').hidden = state.compareMode !== 'compare';
  $('#refi-view').hidden = state.compareMode !== 'refi';
  if (state.compareMode === 'refi') {
    renderRefi();
    return;
  }
  $('#cmp-loans').innerHTML = state.compares.map(loanCard).join('');
  $('#btn-add-loan').hidden = state.compares.length >= 4;
  renderCompareResults();
}

function renderCompareResults() {
  const c = cur();
  const calcs = state.compares.map(compareCalc);
  const hero = $('#cmp-hero');
  const bad = calcs.findIndex((x) => x.error);
  if (bad >= 0) {
    hero.className = 'hero bad';
    hero.innerHTML = `<div class="hero-label">Перевірте дані</div><div class="hero-sub">Кредит ${LETTERS[bad]}: ${esc(calcs[bad].error)}</div>`;
    $('#cmp-table').innerHTML = '';
    return;
  }
  const rs = calcs.map((x) => x.result);
  const sameAmount = rs.every((r) => Math.abs(r.input.amount - rs[0].input.amount) < 0.5);
  const sameTerm = rs.every((r) => r.months === rs[0].months);
  const byRate = !(sameAmount && sameTerm);
  const metric = (r) => (byRate ? r.effectiveRate ?? Infinity : r.overpayment);
  let best = 0;
  rs.forEach((r, k) => { if (metric(r) < metric(rs[best])) best = k; });
  const others = rs.filter((_, k) => k !== best);
  const second = Math.min(...others.map(metric));
  const why = byRate
    ? `Реальна ставка нижча на ${F.percent(second - rs[best].effectiveRate)} (суми чи терміни різні, тому порівнюємо ставку)`
    : `Переплата менша на ${F.money(second - rs[best].overpayment, c)}`;
  const max = Math.max(...rs.map((r) => r.overpayment), 1);
  hero.className = 'hero';
  hero.innerHTML = `<div class="hero-label">🏆 Вигідніше</div><div class="hero-value">Кредит ${LETTERS[best]}</div>
    <div class="hero-sub">${esc(why)}</div>
    <div class="cmp-bars">${rs.map((r, k) => `<div class="cmp-bar${k === best ? ' win' : ''}"><b>${LETTERS[k]}</b>
      <div class="track"><i style="width:${Math.max(r.overpayment / max * 100, 2)}%"></i></div><span>${F.money0(r.overpayment, c)}</span></div>`).join('')}</div>`;

  const rows = [
    ['Перший платіж', (r) => r.firstPayment],
    ['Найбільший платіж', (r) => r.maxPayment],
    ['Відсотки', (r) => r.totalInterest],
    ['Комісії', (r) => r.totalFees],
    ['Переплата', (r) => r.overpayment],
    ['Разом', (r) => r.totalPaid],
    ['Реальна ставка', (r) => r.effectiveRate ?? 0, (v) => F.percent(v)],
    ['Термін, міс.', (r) => r.months, (v) => String(v), false],
  ];
  $('#cmp-table-title').textContent = `Порівняння показників, ${c}`;
  $('#cmp-table').innerHTML = `<table><thead><tr><th></th>${rs.map((_, k) => `<th class="loan-col" style="color:${SERIES[k]}">${LETTERS[k]}</th>`).join('')}</tr></thead><tbody>${
    rows.map(([label, get, fmt = (v) => F.money0(v, '').trim(), highlight = true]) => {
      const vals = rs.map(get);
      const min = Math.min(...vals);
      const allSame = vals.every((v) => Math.abs(v - min) < 0.005);
      return `<tr><td>${label}</td>${vals.map((v) => `<td class="${highlight && !allSame && Math.abs(v - min) < 0.005 ? 'best' : ''}">${fmt(v)}</td>`).join('')}</tr>`;
    }).join('')
  }</tbody></table>`;
}

function bindCompare() {
  $('#compare-mode').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    haptic();
    state.compareMode = b.dataset.v;
    renderCompare();
  });
  const loans = $('#cmp-loans');
  loans.addEventListener('input', (e) => {
    const input = e.target.closest('input[data-f]');
    if (!input) return;
    const k = Number(input.closest('[data-loan]').dataset.loan);
    state.compares[k][input.dataset.f] = input.value;
    saveCompares();
    renderCompareResults();
  });
  loans.addEventListener('click', (e) => {
    const card = e.target.closest('[data-loan]');
    if (!card) return;
    const k = Number(card.dataset.loan);
    const f = state.compares[k];
    const typeBtn = e.target.closest('[data-types] button');
    const monthBtn = e.target.closest('[data-months] button');
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (typeBtn) f.type = typeBtn.dataset.v;
    else if (monthBtn) f.season = toggleMonth(f.season, Number(monthBtn.dataset.m));
    else if (act === 'import') {
      state.compares[k] = { ...state.form, early: [], goal: CalcGoal.PAYMENT };
      toast(`Кредит ${LETTERS[k]}: умови з калькулятора`);
    } else if (act === 'remove') state.compares.splice(k, 1);
    else return;
    haptic();
    saveCompares();
    renderCompare();
  });
  $('#btn-add-loan').addEventListener('click', () => {
    if (state.compares.length >= 4) return;
    haptic();
    state.compares.push({ ...state.compares[state.compares.length - 1] });
    saveCompares();
    renderCompare();
  });
}

// ---------- Рефінансування ----------

function bindRefi() {
  $$('input[data-refi]').forEach((el) => {
    el.value = state.refi[el.dataset.refi] ?? '';
    el.addEventListener('input', () => {
      state.refi[el.dataset.refi] = el.value;
      S.save('cc_refi', state.refi);
      renderRefi();
    });
  });
  $('[data-refi-type]').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    haptic();
    state.refi.type = b.dataset.v;
    S.save('cc_refi', state.refi);
    renderRefi();
  });
}

function renderRefi() {
  const c = cur();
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
  if (r.paymentDiff > 0.005) lines.push(`Перший платіж менший на ${F.money(r.paymentDiff, c)}`);
  else if (r.paymentDiff < -0.005) lines.push(`Перший платіж більший на ${F.money(-r.paymentDiff, c)}`);
  if (r.upfront > 0) {
    lines.push(r.breakEvenMonth != null
      ? `Разові витрати ${F.money0(r.upfront, c)} окупляться за ${r.breakEvenMonth} міс.`
      : `Разові витрати ${F.money0(r.upfront, c)} не окупляться`);
  }
  hero.innerHTML = `
    <div class="hero-label">${r.worthIt ? '👍 Рефінансування вигідне' : '👎 Рефінансування невигідне'}</div>
    <div class="hero-value">${r.worthIt ? 'Заощадите' : 'Втратите'} ${F.money(Math.abs(r.saved), c)}</div>
    <div class="hero-sub">${lines.map(esc).join('<br>')}</div>`;
  const row = (label, a, b) => {
    const best = Math.abs(a - b) < 0.005 ? '' : a < b ? 'a' : 'b';
    return `<tr><td>${label}</td><td class="${best === 'a' ? 'best' : ''}">${F.money0(a, c)}</td><td class="${best === 'b' ? 'best' : ''}">${F.money0(b, c)}</td></tr>`;
  };
  $('#refi-table').innerHTML = `<table><thead><tr><th></th><th>Зараз</th><th>Після</th></tr></thead><tbody>
    ${row('Перший платіж', r.current.firstPayment, r.offer.firstPayment)}
    ${row('Відсотки', r.current.totalInterest, r.offer.totalInterest)}
    ${row('Разові витрати', 0, r.upfront)}
    ${row('Усього до сплати', r.current.totalPaid, r.offer.totalPaid + r.penalty)}
    <tr><td>Термін</td><td>${F.term(r.current.months)}</td><td>${F.term(r.offer.months)}</td></tr>
  </tbody></table>`;
}

// ---------- Історія ----------

function historySummary(item) {
  const calc = compute(formFromJson(item.form));
  const c = cur();
  if (calc.error) return { line: calc.error, pay: '' };
  const r = calc.result;
  return {
    line: `${F.money0(r.input.amount, c)} · ${F.percent(r.input.annualRate)} · ${F.term(r.months)}`,
    pay: isClassicAnnuity(r.input) ? `${F.money0(r.firstPayment, c)}/міс.` : `до ${F.money0(r.maxPayment, c)}`,
  };
}

function renderHistory() {
  const list = state.history;
  $('#history').innerHTML = list.length === 0
    ? '<div class="card"><p class="empty">Тут з\'являться збережені розрахунки. На вкладці «Кредит» натисніть 🔖, щоб зберегти поточний.</p></div>'
    : list.map((item) => {
      const s = historySummary(item);
      const d = new Date(item.createdAt);
      return `<div class="hist" data-id="${item.id}">
        <div><b>${esc(item.name)}</b><small>${esc(s.line)}</small>
          <small><span class="pay-val">${esc(s.pay)}</span> · ${d.toLocaleDateString('uk-UA')}</small></div>
        <button class="icon danger" data-del="${item.id}" title="Видалити"><svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4l1-2zM6 8h12l-1 13H7L6 8zm4 2v9h1.5v-9H10zm3.5 0v9H15v-9h-1.5z"/></svg></button>
      </div>`;
    }).join('');
  $('#history-note').textContent = S.hasCloud()
    ? 'Історія зберігається у вашому Telegram і доступна на всіх пристроях.'
    : 'Історія зберігається на цьому пристрої.';
}

function bindHistory() {
  $('#history').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const id = Number(del.dataset.del);
      const item = state.history.find((x) => x.id === id);
      state.history = S.removeHistory(state.history, id);
      renderHistory();
      haptic('warning');
      toast('Розрахунок видалено', 'Повернути', () => {
        state.history = S.restoreHistory(state.history, item);
        renderHistory();
      });
      return;
    }
    const card = e.target.closest('[data-id]');
    if (!card) return;
    const item = state.history.find((x) => x.id === Number(card.dataset.id));
    if (!item) return;
    haptic();
    openForm(formFromJson(item.form), item.name);
  });
}

function openSaveDialog() {
  if (state.calc?.error) {
    haptic('error');
    toast('Спершу виправте дані розрахунку');
    return;
  }
  const r = state.calc.result;
  const name = currentProduct()?.title ?? `Кредит ${F.money0(r.input.amount, cur())}`;
  openSheet(`
    <h2>Зберегти розрахунок</h2>
    <label class="field"><span>Назва</span><div class="input"><input id="s-name" value="${esc(name)}" maxlength="60"></div></label>
    <div class="actions"><button class="btn" id="s-ok">Зберегти</button></div>`, (root) => {
    $('#s-ok', root).addEventListener('click', () => {
      const item = {
        id: Date.now(),
        name: $('#s-name', root).value.trim() || name,
        createdAt: Date.now(),
        form: state.form,
      };
      state.history = S.addHistory(state.history, item);
      closeSheet();
      haptic('success');
      renderHistory();
      toast('Збережено в історію');
    });
  });
}

// ---------- Налаштування ----------

function processLogo(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 360 / img.width, 120 / img.height);
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * scale));
      cv.height = Math.max(1, Math.round(img.height * scale));
      const ctx = cv.getContext('2d');
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      let url = cv.toDataURL('image/png');
      if (url.length > 60000) {
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, cv.width, cv.height);
        url = cv.toDataURL('image/jpeg', 0.85);
      }
      URL.revokeObjectURL(img.src);
      resolve(url);
    };
    img.onerror = () => reject(new Error('Не вдалося прочитати зображення'));
    img.src = URL.createObjectURL(file);
  });
}

function openSettings() {
  const s = state.settings;
  openSheet(`
    <h2>Налаштування</h2>
    <div class="sub">Валюта</div>
    <div class="chips" id="st-cur">${CURRENCIES.map((x) => `<button data-v="${x}" class="${x === cur() ? 'on' : ''}">${x}</button>`).join('')}</div>
    <small class="help">Змінюється лише позначка, курси не конвертуються.</small>

    <div class="sub-title">Профіль компанії</div>
    <small class="help" style="margin-bottom:10px">Для шапки комерційних пропозицій і PDF.</small>
    <label class="field"><span>Компанія</span><div class="input"><input id="st-company" value="${esc(s.company)}"></div></label>
    <label class="field"><span>Менеджер</span><div class="input"><input id="st-manager" value="${esc(s.manager)}"></div></label>
    <div class="row2">
      <label class="field"><span>Телефон</span><div class="input"><input id="st-phone" inputmode="tel" value="${esc(s.phone)}"></div></label>
      <label class="field"><span>E-mail</span><div class="input"><input id="st-email" inputmode="email" value="${esc(s.email)}"></div></label>
    </div>
    <div class="logo-row">
      ${state.logo ? `<img src="${state.logo}" alt="Логотип">` : '<span class="empty">Логотип не вибрано</span>'}
      <label class="btn ghost" style="padding:8px 12px">${state.logo ? 'Змінити' : 'Вибрати логотип'}<input type="file" id="st-logo" accept="image/*" hidden></label>
      ${state.logo ? '<button class="link" id="st-logo-del" style="color:var(--red)">Прибрати</button>' : ''}
    </div>
    <small class="help">${S.hasCloud() ? 'Історія, валюта й профіль синхронізуються через ваш Telegram. Логотип зберігається лише на цьому пристрої.' : 'Дані зберігаються на цьому пристрої.'}</small>
    <div class="actions"><button class="btn" id="st-ok">Готово</button></div>`, (root) => {
    $('#st-cur', root).addEventListener('click', (e) => {
      const b = e.target.closest('button[data-v]');
      if (!b) return;
      haptic();
      state.settings.currency = b.dataset.v;
      $$('#st-cur button', root).forEach((x) => x.classList.toggle('on', x === b));
    });
    $('#st-logo', root).addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        state.logo = await processLogo(file);
        S.saveLogo(state.logo);
        saveProfile(root);
        openSettings();
      } catch (err) {
        toast(err.message);
      }
    });
    $('#st-logo-del', root)?.addEventListener('click', () => {
      state.logo = null;
      S.removeLogo();
      saveProfile(root);
      openSettings();
    });
    $('#st-ok', root).addEventListener('click', () => {
      saveProfile(root);
      closeSheet();
    });
  });
}

function saveProfile(root) {
  Object.assign(state.settings, {
    company: $('#st-company', root).value.trim(),
    manager: $('#st-manager', root).value.trim(),
    phone: $('#st-phone', root).value.trim(),
    email: $('#st-email', root).value.trim(),
  });
  S.saveSettings(state.settings);
  fillInputs();
  refresh();
  renderAllPages();
}

// ---------- Поділитися ----------

function shareText() {
  const calc = state.calc;
  if (!calc || calc.error) return null;
  const r = calc.result;
  const i = r.input;
  const f = state.form;
  const c = cur();
  const lines = ['💰 Розрахунок кредиту'];
  if (currentProduct()) lines.push(currentProduct().title);
  lines.push('');
  if (i.propertyPrice != null) lines.push(`Вартість: ${F.money0(i.propertyPrice, c)}, аванс ${F.money0(i.propertyPrice - i.amount, c)}`);
  lines.push(`Сума: ${F.money0(i.amount, c)}`);
  lines.push(`Ставка: ${F.percent(i.annualRate)}${f.p579 ? ` (5-7-9%, ставка банку ${F.percent(bankRateOf(f))})` : ''}`);
  lines.push(`Термін: ${F.term(r.months)}, ${TYPE_TITLES[i.type].toLowerCase()}`);
  lines.push(isClassicAnnuity(i)
    ? `Платіж: ${F.money(r.firstPayment, c)}/міс.`
    : `Платіж: від ${F.money0(r.minPayment, c)} до ${F.money0(r.maxPayment, c)}`);
  lines.push(`Переплата: ${F.money0(r.overpayment, c)} (${F.percent(r.overpaymentPercent)})`);
  if (r.compensation > 0) lines.push(`Компенсація держави: ${F.money0(r.compensation, c)}`);
  if (r.saved > 0) lines.push(`Економія від дострокових: ${F.money0(r.saved, c)}`);
  lines.push(`Разом: ${F.money0(r.totalPaid, c)}`);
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
  if (tg?.initData) {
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

function renderAllPages() {
  if (state.page === 'schedule') renderSchedule();
  if (state.page === 'compare') renderCompare();
  if (state.page === 'history') renderHistory();
}

function showPage(page) {
  state.page = page;
  $$('.page').forEach((p) => { p.hidden = p.id !== `page-${page}`; });
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.page === page));
  renderAllPages();
}

$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-page]');
  if (!b || b.dataset.page === state.page) return;
  haptic();
  showPage(b.dataset.page);
  window.scrollTo({ top: 0 });
});
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-settings]')) openSettings();
});
if (ver('7.0')) {
  tg.SettingsButton.show();
  tg.SettingsButton.onClick(openSettings);
}

// ---------- Сторінка збереження файлу (відкривається в браузері) ----------

async function exportMode(encoded) {
  document.body.classList.add('export-mode');
  $$('.page').forEach((p) => { p.hidden = p.id !== 'page-export'; });
  try {
    const payload = decodePayload(encoded);
    const file = await makeFile(payload);
    $('#export-title').textContent = 'Файл готовий';
    $('#export-text').textContent = `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} КБ`;
    const dl = $('#export-download');
    dl.hidden = false;
    dl.onclick = () => download(file);
    if (canShareFiles(file)) {
      const sh = $('#export-share');
      sh.hidden = false;
      sh.onclick = () => shareFile(file);
    }
    download(file);
  } catch (e) {
    $('#export-title').textContent = 'Не вдалося створити файл';
    $('#export-text').textContent = e.message;
  }
}

// ---------- Старт ----------

const exportHash = location.hash.startsWith('#export=') ? location.hash.slice(8) : null;
if (exportHash) {
  exportMode(exportHash);
} else {
  bindForm();
  bindSchedule();
  bindProducts();
  bindCompare();
  bindRefi();
  bindHistory();
  fillInputs();
  refresh();
  renderHistory();
  loadCatalog();
  S.syncSettings(state.settings).then((s) => {
    if (!s) return;
    state.settings = s;
    fillInputs();
    refresh();
    renderAllPages();
  });
  S.syncHistory(state.history).then((list) => {
    if (!list) return;
    state.history = list;
    renderHistory();
  });
}
