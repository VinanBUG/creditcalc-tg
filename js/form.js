// Форма калькулятора: перевірка введення й перетворення на вхідні дані.
// Копія domain/LoanForm.kt і domain/Refinance.kt. Ключі збігаються з products.json.

import {
  MAX_MONTHS, PaymentType, amountForPayment, calculate, isoDate, loanInput, parseDate, rowRegular,
  termForPayment, today,
} from './calc.js';

export const DEFAULT_UIRD = 13.1;

/** Поточний UIRD 3M (оновлюється з products.json). */
export const market = { uird: DEFAULT_UIRD, uirdDate: null };

export const CalcGoal = { PAYMENT: 'PAYMENT', AMOUNT: 'AMOUNT', TERM: 'TERM' };

export function defaultForm() {
  return {
    amount: '500000',
    rate: '18',
    term: '5',
    termUnit: 'YEARS',
    type: PaymentType.ANNUITY,
    goal: CalcGoal.PAYMENT,
    desired: '15000',
    fee1: '0',
    feeM: '0',
    feeF: '0',
    start: isoDate(today()),
    priceMode: false,
    price: '1000000',
    adv: '20',
    insY: '0',
    insP: '0',
    other: '0',
    grace: '0',
    season: [6, 10],
    intWithP: false,
    rateChange: false,
    rateChangeMonth: '37',
    newRate: '20',
    product: null,
    dayCount: false,
    floating: false,
    margin: '4',
    vat: '0',
    p579: false,
    clientRate: '7',
    early: [],
  };
}

export function parseNum(s) {
  const v = Number(String(s ?? '').trim().replace(/[\s  ]/g, '').replace(',', '.'));
  return String(s ?? '').trim() === '' || !Number.isFinite(v) ? null : v;
}

export function parseOrZero(s) {
  return String(s ?? '').trim() === '' ? 0 : parseNum(s);
}

export const isSpecial = (type) => type === PaymentType.SEASONAL || type === PaymentType.FINAL_STEPS;

/** Ставка банку: введена або UIRD + маржа. */
export function bankRate(f) {
  if (f.floating) {
    const m = parseOrZero(f.margin);
    return m == null ? null : market.uird + m;
  }
  return parseNum(f.rate);
}

/** Ставка, яку фактично сплачує клієнт. */
export function payRate(f) {
  return f.p579 ? parseNum(f.clientRate) : bankRate(f);
}

export function termMonths(f) {
  const t = parseNum(f.term);
  if (t == null) return null;
  return Math.round(f.termUnit === 'YEARS' ? t * 12 : t);
}

/** Повертає { input } або { error }. */
export function evaluate(f) {
  const err = (error) => ({ error });
  const type = f.type;
  if (isSpecial(type) && f.goal !== CalcGoal.PAYMENT) return err('Для сезонного графіка можна розрахувати лише платіж');
  const bank = bankRate(f);
  if (bank == null) return err(f.floating ? 'Вкажіть маржу банку' : 'Вкажіть відсоткову ставку');
  if (bank < 0 || bank > 500) return err('Ставка має бути від 0 до 500%');
  const rate = payRate(f);
  if (rate == null) return err('Вкажіть ставку для клієнта за програмою');
  if (rate < 0 || (rate > bank && f.p579)) return err('Ставка за програмою має бути не більшою за ставку банку');
  const vat = parseOrZero(f.vat);
  if (vat == null) return err('Невірний ПДВ');
  if (vat < 0 || vat > 50) return err('ПДВ має бути від 0 до 50%');

  let months = null;
  if (f.goal !== CalcGoal.TERM) {
    const m = termMonths(f);
    if (m == null) return err('Вкажіть термін кредиту');
    if (m < 1) return err('Термін має бути більше нуля');
    if (m > MAX_MONTHS) return err('Максимальний термін — 100 років');
    months = m;
  }

  let payment = 0;
  if (f.goal !== CalcGoal.PAYMENT) {
    payment = parseNum(f.desired);
    if (payment == null || payment <= 0) return err('Вкажіть бажаний щомісячний платіж');
  }

  let propertyPrice = null;
  let loanAmount;
  if (f.goal === CalcGoal.AMOUNT) {
    loanAmount = amountForPayment(payment, rate, months, type);
  } else if (f.priceMode) {
    const p = parseNum(f.price);
    if (p == null || p <= 0) return err('Вкажіть вартість майна');
    const adv = parseOrZero(f.adv);
    if (adv == null) return err('Невірний аванс');
    if (adv < 0 || adv >= 100) return err('Аванс має бути від 0 до 99%');
    propertyPrice = p;
    loanAmount = p * (1 - adv / 100);
  } else {
    loanAmount = parseNum(f.amount);
    if (loanAmount == null || loanAmount <= 0) return err('Вкажіть суму кредиту');
  }

  const finalMonths = months ?? termForPayment(loanAmount, payment, rate, type);
  if (finalMonths == null) return err('Платіж замалий — він не покриває навіть відсотки');
  if (finalMonths > MAX_MONTHS) return err('Термін перевищує 100 років — збільште платіж');

  const fee1 = parseOrZero(f.fee1);
  if (fee1 == null) return err('Невірна разова комісія');
  const feeM = parseOrZero(f.feeM);
  if (feeM == null) return err('Невірна щомісячна комісія');
  const feeF = parseOrZero(f.feeF);
  if (feeF == null) return err('Невірні щомісячні витрати');
  const insF = parseOrZero(f.insY);
  if (insF == null) return err('Невірна сума страховки');
  const insP = parseOrZero(f.insP);
  if (insP == null) return err('Невірний тариф страховки');
  const other = parseOrZero(f.other);
  if (other == null) return err('Невірні разові витрати');

  let grace = 0;
  if (!isSpecial(type)) {
    const g = parseOrZero(f.grace);
    if (g == null) return err('Невірна відстрочка');
    grace = Math.round(g);
    if (grace < 0 || grace >= finalMonths) return err('Відстрочка має бути меншою за термін кредиту');
  }

  if (type === PaymentType.SEASONAL && f.season.length === 0) return err('Виберіть хоча б один місяць погашення');

  let changeMonth = 0;
  let rate2 = rate;
  if (f.rateChange) {
    const cm = parseNum(f.rateChangeMonth);
    if (cm == null) return err('Вкажіть, з якого місяця змінюється ставка');
    changeMonth = Math.round(cm);
    if (changeMonth < 2 || changeMonth > finalMonths) return err(`Місяць зміни ставки має бути від 2 до ${finalMonths}`);
    rate2 = parseNum(f.newRate);
    if (rate2 == null) return err('Вкажіть нову ставку');
    if (rate2 < 0 || rate2 > 500) return err('Нова ставка має бути від 0 до 500%');
  }

  return {
    input: loanInput(loanAmount, rate, finalMonths, type, parseDate(f.start), {
      oneTimeFeePercent: fee1,
      monthlyFeePercent: feeM,
      monthlyFixedFee: feeF,
      earlyPayments: f.early ?? [],
      propertyPrice,
      insuranceYearlyFixed: insF,
      insuranceYearlyPercent: insP,
      otherOneTimeCosts: other,
      graceMonths: grace,
      seasonMonths: [...f.season],
      interestWithPrincipal: f.intWithP,
      rateChangeMonth: changeMonth,
      newAnnualRate: rate2,
      dayCount: f.dayCount,
      vatPercent: vat,
      marketRate: f.p579 ? bank : null,
    }),
  };
}

/** Повертає { result } або { error }. */
export function compute(f) {
  const e = evaluate(f);
  return e.error ? { error: e.error } : { result: calculate(e.input) };
}

/** Заповнює форму з шаблону products.json (відсутні поля — типові). */
export function formFromJson(o) {
  const f = { ...defaultForm(), ...o };
  f.season = Array.isArray(o.season) ? o.season.map(Number) : defaultForm().season;
  f.early = Array.isArray(o.early) ? o.early : [];
  return f;
}

// ---------- Рефінансування ----------

export function defaultRefi() {
  return {
    balance: '400000',
    rate: '28',
    monthsLeft: '36',
    type: PaymentType.ANNUITY,
    newRate: '17',
    newTerm: '36',
    newFeePct: '1',
    newOther: '0',
    penaltyPct: '0',
  };
}

export function computeRefi(f, start = today()) {
  const err = (error) => ({ error });
  const inRange = (v, a, b) => v != null && v >= a && v <= b;
  const b = parseNum(f.balance);
  if (b == null || b <= 0) return err('Вкажіть залишок боргу');
  const r1 = parseNum(f.rate);
  if (!inRange(r1, 0, 500)) return err('Вкажіть ставку поточного кредиту');
  const n1 = parseNum(f.monthsLeft) == null ? null : Math.round(parseNum(f.monthsLeft));
  if (!inRange(n1, 1, MAX_MONTHS)) return err('Вкажіть, скільки місяців лишилося');
  const r2 = parseNum(f.newRate);
  if (!inRange(r2, 0, 500)) return err('Вкажіть нову ставку');
  const n2 = parseNum(f.newTerm) == null ? null : Math.round(parseNum(f.newTerm));
  if (!inRange(n2, 1, MAX_MONTHS)) return err('Вкажіть термін нового кредиту');
  const fee = parseOrZero(f.newFeePct);
  if (fee == null) return err('Невірна комісія');
  const other = parseOrZero(f.newOther);
  if (other == null) return err('Невірні витрати');
  const pen = parseOrZero(f.penaltyPct);
  if (pen == null) return err('Невірний штраф');

  const current = calculate(loanInput(b, r1, n1, f.type, start));
  const offer = calculate(loanInput(b, r2, n2, f.type, start, { oneTimeFeePercent: fee, otherOneTimeCosts: other }));
  const penalty = b * pen / 100;
  const upfront = offer.oneTimeFee + offer.otherOneTime + penalty;
  const saved = current.totalPaid - offer.totalPaid - penalty;

  let breakEvenMonth = upfront <= 0 ? 0 : null;
  if (breakEvenMonth === null) {
    let cumulative = -upfront;
    const len = Math.max(current.rows.length, offer.rows.length);
    for (let k = 0; k < len; k++) {
      cumulative += (current.rows[k] ? rowRegular(current.rows[k]) : 0) - (offer.rows[k] ? rowRegular(offer.rows[k]) : 0);
      if (cumulative >= 0) {
        breakEvenMonth = k + 1;
        break;
      }
    }
  }
  return {
    result: {
      current,
      offer,
      upfront,
      penalty,
      saved,
      paymentDiff: current.firstPayment - offer.firstPayment,
      breakEvenMonth,
      worthIt: saved > 0,
    },
  };
}
