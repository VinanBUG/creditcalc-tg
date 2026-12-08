// Розрахунок кредиту. Точна копія формул Android-застосунку (domain/LoanCalculator.kt).

export const PaymentType = {
  ANNUITY: 'ANNUITY',
  DIFFERENTIATED: 'DIFFERENTIATED',
  SEASONAL: 'SEASONAL',
  FINAL_STEPS: 'FINAL_STEPS',
};

export const EarlyMode = { REDUCE_TERM: 'REDUCE_TERM', REDUCE_PAYMENT: 'REDUCE_PAYMENT' };

export const MAX_MONTHS = 1200;

// ---------- Дати (без часових поясів) ----------

export function date(y, m, d) {
  return { y, m, d };
}

export function parseDate(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return { y, m, d };
}

export function today() {
  const t = new Date();
  return { y: t.getFullYear(), m: t.getMonth() + 1, d: t.getDate() };
}

export function isoDate(dt) {
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.y}-${p(dt.m)}-${p(dt.d)}`;
}

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Як LocalDate.plusMonths: день обрізається до кінця місяця. */
export function plusMonths(dt, k) {
  const total = dt.y * 12 + (dt.m - 1) + k;
  const y = Math.floor(total / 12);
  const m = total - y * 12 + 1;
  return { y, m, d: Math.min(dt.d, daysInMonth(y, m)) };
}

function epochDay(dt) {
  return Math.round(Date.UTC(dt.y, dt.m - 1, dt.d) / 86400000);
}

// ---------- Вхідні дані ----------

/** Створює вхідні дані з типовими значеннями (аналог LoanInput). */
export function loanInput(amount, annualRate, termMonths, type, startDate, opts = {}) {
  return {
    amount,
    annualRate,
    termMonths,
    type,
    startDate,
    oneTimeFeePercent: 0,
    monthlyFeePercent: 0,
    monthlyFixedFee: 0,
    earlyPayments: [],
    propertyPrice: null,
    insuranceYearlyFixed: 0,
    insuranceYearlyPercent: 0,
    otherOneTimeCosts: 0,
    graceMonths: 0,
    seasonMonths: [],
    interestWithPrincipal: false,
    rateChangeMonth: 0,
    newAnnualRate: 0,
    dayCount: false,
    vatPercent: 0,
    marketRate: null,
    ...opts,
  };
}

export const annualInsurance = (i) =>
  i.insuranceYearlyFixed + (i.propertyPrice ?? i.amount) * i.insuranceYearlyPercent / 100;
export const advance = (i) => (i.propertyPrice != null ? Math.max(0, i.propertyPrice - i.amount) : 0);
export const oneTimeFee = (i) => i.amount * i.oneTimeFeePercent / 100;
export const annualRateAt = (i, month) =>
  i.rateChangeMonth > 0 && month >= i.rateChangeMonth ? i.newAnnualRate : i.annualRate;
export const monthlyRate = (i, month) => annualRateAt(i, month) / 100 / 12;
export const dateOf = (i, month) => plusMonths(i.startDate, month);
export const daysIn = (i, month) => epochDay(dateOf(i, month)) - epochDay(dateOf(i, month - 1));
export const periodRate = (i, month) =>
  i.dayCount ? annualRateAt(i, month) / 100 * daysIn(i, month) / 365 : monthlyRate(i, month);
export const isClassicAnnuity = (i) =>
  i.type === PaymentType.ANNUITY && i.graceMonths === 0 && i.rateChangeMonth === 0;

// ---------- Формули ----------

export function annuityPayment(amount, rate, months) {
  if (months <= 0) return amount;
  if (rate === 0) return amount / months;
  return amount * rate / (1 - Math.pow(1 + rate, -months));
}

function nper(amount, rate, payment) {
  if (rate === 0) return amount / payment;
  return -Math.log(1 - amount * rate / payment) / Math.log(1 + rate);
}

/** Максимальна сума кредиту для заданого щомісячного (першого) платежу. */
export function amountForPayment(payment, annualRate, months, type) {
  const r = annualRate / 100 / 12;
  if (type === PaymentType.DIFFERENTIATED) return payment / (1 / months + r);
  return r === 0 ? payment * months : payment * (1 - Math.pow(1 + r, -months)) / r;
}

/** Термін (місяців) для заданого платежу; null — якщо платіж не покриває відсотки. */
export function termForPayment(amount, payment, annualRate, type) {
  const r = annualRate / 100 / 12;
  if (payment <= amount * r) return null;
  const n = type === PaymentType.DIFFERENTIATED ? amount / (payment - amount * r) : nper(amount, r, payment);
  return Math.max(1, Math.ceil(n - 1e-6));
}

const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);

export function calculate(input, withBaseline = true) {
  const n = input.termMonths;
  const type = input.type;
  const grace = type === PaymentType.ANNUITY || type === PaymentType.DIFFERENTIATED
    ? Math.min(Math.max(input.graceMonths, 0), n - 1)
    : 0;
  const season = new Set(input.seasonMonths);

  // Вага погашення тіла в кожному місяці (0 — тіло не гаситься).
  const weight = new Array(n + 2).fill(0);
  for (let m = 1; m <= n; m++) {
    switch (type) {
      case PaymentType.ANNUITY:
      case PaymentType.DIFFERENTIATED:
        weight[m] = m > grace ? 1 : 0;
        break;
      case PaymentType.SEASONAL:
        weight[m] = m === n || season.has(plusMonths(input.startDate, m).m) ? 1 : 0;
        break;
      case PaymentType.FINAL_STEPS:
        weight[m] = m === n ? 5 : m === n - 1 ? 3 : m === n - 2 ? 2 : 0;
        break;
    }
  }
  const weightLeft = new Array(n + 2).fill(0);
  const eventsLeft = new Array(n + 2).fill(0);
  for (let m = n; m >= 1; m--) {
    weightLeft[m] = weightLeft[m + 1] + weight[m];
    eventsLeft[m] = eventsLeft[m + 1] + (weight[m] > 0 ? 1 : 0);
  }

  let balance = input.amount;
  let annuity = annuityPayment(balance, monthlyRate(input, grace + 1), eventsLeft[1]);
  let level = balance / Math.max(eventsLeft[1], 1);
  let accrued = 0;
  const monthlyFee = input.amount * input.monthlyFeePercent / 100 + input.monthlyFixedFee;
  const yearlyInsurance = annualInsurance(input);
  const rows = [];

  let month = 1;
  while (balance > 0.005 && month <= MAX_MONTHS) {
    const r = monthlyRate(input, month);
    if (type === PaymentType.ANNUITY && month > 1 && month === input.rateChangeMonth && month <= n) {
      if (eventsLeft[month] > 0) annuity = annuityPayment(balance, r, eventsLeft[month]);
    }

    const interestAccrued = balance * periodRate(input, month);
    const isEvent = month >= n || weight[month] > 0;
    let principal = 0;
    if (isEvent) {
      if (type === PaymentType.ANNUITY) principal = annuity - interestAccrued;
      else if (type === PaymentType.FINAL_STEPS) {
        principal = month <= n && weightLeft[month] > 0 ? balance * weight[month] / weightLeft[month] : balance;
      } else principal = level;
      const last = month >= n || eventsLeft[month + 1] === 0;
      if (last || principal > balance) principal = balance;
      if (principal < 0) principal = 0;
    }
    balance -= principal;

    let interest;
    if (type === PaymentType.SEASONAL && input.interestWithPrincipal) {
      accrued += interestAccrued;
      if (isEvent) {
        interest = accrued;
        accrued = 0;
      } else interest = 0;
    } else interest = interestAccrued;

    let extra = 0;
    let mode = null;
    for (const e of input.earlyPayments) {
      const applies = e.recurring ? month >= e.month : month === e.month;
      if (applies && e.amount > 0) {
        extra += e.amount;
        if (mode === null) mode = e.mode;
      }
    }
    extra = Math.min(extra, balance);
    balance -= extra;
    if (balance < 0.005) balance = 0;
    if (balance === 0 && accrued > 0) {
      interest += accrued;
      accrued = 0;
    }

    rows.push({
      index: month,
      date: dateOf(input, month),
      payment: principal + interest,
      principal,
      interest,
      fee: monthlyFee,
      insurance: (month - 1) % 12 === 0 ? yearlyInsurance : 0,
      extra,
      balance,
      vat: input.vatPercent > 0 ? (principal + extra) * input.vatPercent / (100 + input.vatPercent) : 0,
      days: daysIn(input, month),
    });

    if (extra > 0 && balance > 0 && mode === EarlyMode.REDUCE_PAYMENT && month < n) {
      const left = eventsLeft[month + 1];
      if (left > 0) {
        annuity = annuityPayment(balance, monthlyRate(input, month + 1), left);
        level = balance / left;
      }
    }
    month++;
  }

  const baseline = withBaseline && input.earlyPayments.length > 0
    ? calculate({ ...input, earlyPayments: [] }, false)
    : null;

  const warnings = [];
  if (type === PaymentType.SEASONAL) {
    if (season.size < 2) {
      warnings.push('Банки зазвичай вимагають погашати тіло кредиту не рідше 2 разів на 12 місяців.');
    }
    let firstEvent = n;
    for (let m = 1; m <= n; m++) if (weight[m] > 0) { firstEvent = m; break; }
    if (firstEvent > 6 && n > 6) {
      warnings.push(`Перше погашення тіла лише на ${firstEvent}-й місяць. Зазвичай банк вимагає перший платіж не пізніше 6-го місяця.`);
    }
  }

  const totalInterest = sum(rows, (x) => x.interest);
  let compensation = 0;
  if (input.marketRate != null && withBaseline) {
    const market = input.marketRate;
    const marketRun = calculate(
      { ...input, annualRate: market, newAnnualRate: market, rateChangeMonth: 0, marketRate: null },
      false,
    );
    compensation = Math.max(0, marketRun.totalInterest - totalInterest);
  }

  const received = input.amount - oneTimeFee(input) - input.otherOneTimeCosts;
  return makeResult({
    input,
    rows,
    totalInterest,
    totalMonthlyFees: sum(rows, (x) => x.fee),
    totalInsurance: sum(rows, (x) => x.insurance),
    totalExtra: sum(rows, (x) => x.extra),
    effectiveRate: effectiveRate(received, rows.map(rowTotal)),
    baseline,
    warnings,
    compensation,
  });
}

export const rowRegular = (row) => row.payment + row.fee;
export const rowTotal = (row) => row.payment + row.fee + row.insurance + row.extra;

function makeResult(r) {
  const rows = r.rows;
  const regular = rows.map(rowRegular);
  r.totalVat = sum(rows, (x) => x.vat);
  r.oneTimeFee = oneTimeFee(r.input);
  r.otherOneTime = r.input.otherOneTimeCosts;
  r.months = rows.length;
  r.totalFees = r.oneTimeFee + r.otherOneTime + r.totalMonthlyFees;
  r.overpayment = r.totalInterest + r.totalFees + r.totalInsurance;
  r.totalPaid = r.input.amount + r.overpayment;
  r.overpaymentPercent = r.input.amount > 0 ? r.overpayment / r.input.amount * 100 : 0;
  r.firstPayment = regular.length ? regular[0] : 0;
  r.lastPayment = regular.length ? regular[regular.length - 1] : 0;
  r.maxPayment = regular.length ? Math.max(...regular) : 0;
  r.minPayment = regular.length ? Math.min(...regular) : 0;
  r.firstDate = rows.length ? rows[0].date : r.input.startDate;
  r.endDate = rows.length ? rows[rows.length - 1].date : r.input.startDate;
  r.saved = r.baseline ? r.baseline.overpayment - r.overpayment : 0;
  r.monthsSaved = r.baseline ? r.baseline.months - r.months : 0;
  return r;
}

/** Підсумки по роках кредиту (від дати видачі). */
export function years(result) {
  const groups = new Map();
  for (const row of result.rows) {
    const y = Math.floor((row.index - 1) / 12) + 1;
    if (!groups.has(y)) groups.set(y, []);
    groups.get(y).push(row);
  }
  return [...groups.entries()].map(([year, list]) => ({
    year,
    from: list[0].date,
    to: list[list.length - 1].date,
    payment: sum(list, (x) => x.payment),
    principal: sum(list, (x) => x.principal),
    interest: sum(list, (x) => x.interest),
    fees: sum(list, (x) => x.fee),
    insurance: sum(list, (x) => x.insurance),
    extra: sum(list, (x) => x.extra),
    balance: list[list.length - 1].balance,
    total: sum(list, rowTotal),
  }));
}

/** Ефективна річна ставка через IRR грошових потоків (метод бісекції). */
function effectiveRate(received, payments) {
  if (received <= 0 || payments.length === 0) return null;
  const npv = (rate) => {
    let d = 1;
    const k = 1 / (1 + rate);
    let s = -received;
    for (const p of payments) {
      d *= k;
      s += p * d;
    }
    return s;
  };
  if (npv(0) <= 0) return 0;
  let lo = 0;
  let hi = 1;
  if (npv(hi) > 0) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (npv(mid) > 0) lo = mid;
    else hi = mid;
  }
  const monthly = (lo + hi) / 2;
  return (Math.pow(1 + monthly, 12) - 1) * 100;
}
