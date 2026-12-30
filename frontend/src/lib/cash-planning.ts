export type CashPlan = { invoice_id?:number; purchase_id?:number; party_id?:number; shared_keywords?:string[]; variable_public_payment?: boolean; contract_end_date?: string | null; execution_confirmed?: boolean; execution_reviewed?: boolean; match_keywords?: string; match_days?: number; review_note?: string; reviewed_at?: string; id: number; title: string; direction: "IN" | "OUT"; amount: number; planned_date: string; account_id: number | null; account_name: string | null; original_date: string; original_amount: number; counterparty_name: string; category_name: string; certainty: "CONFIRMED" | "ESTIMATED"; card_issuer: "BC" | "HANA" | null; billing_month: string | null; memo: string; status: string; version: number; settled: number; remaining: number };
export type UndatedPlan = Omit<CashPlan,"planned_date"|"original_date"> & {planned_date:null;original_date:string|null};
export type CashAccount = { id: number; alias: string; bank_name: string; bank_code?: string; account_num_masked: string; balance: number | null; balance_at: string | null; last_sync_at: string | null; last_sync_error: string | null };
export type CashDay = { date: string; account_id: number; income: number; expense: number; transfer: number };
export type CashBalance = { date: string; account_id: number; balance: number | null; balance_at: string | null };
export type CashForecastCarry = Pick<CashPlan, "account_id" | "card_issuer"> & { net: number };
export type CashData = { plans: CashPlan[]; accounts: CashAccount[]; days: CashDay[]; balances: CashBalance[]; forecastCarry?: CashForecastCarry[] };
export const cashMoney = (v: unknown) => v == null ? "미확인" : `${Number(v).toLocaleString("ko-KR")}원`;
export const seoulToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
export function shiftDate(date: string, days: number) { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
export function shiftMonth(month: string, offset: number) {
  const [year, current] = month.split("-").map(Number);
  return new Date(Date.UTC(year, current - 1 + offset, 1)).toISOString().slice(0, 7);
}
export function monthBounds(month: string) { const [y, m] = month.split("-").map(Number); return { from: `${month}-01`, to: `${month}-${new Date(Date.UTC(y, m, 0)).getUTCDate()}` }; }
export function planStatus(plan: CashPlan, today = seoulToday()) {
  if (plan.status === "VOID") return "취소";
  if (plan.execution_confirmed) return "완료";
  if (plan.execution_confirmed === undefined && Number(plan.remaining) <= 0 && !hasPendingAmount(plan)) return "완료";
  if (Number(plan.settled) > 0) return "집행 연결 · 확정 대기";
  if (plan.execution_reviewed && plan.direction === "IN" && plan.review_note?.startsWith("미집행 확인:")) return "입금 대기";
  if (plan.execution_reviewed) return "재확인 필요";
  if (shiftDate(plan.planned_date, plan.match_days ?? 10) < today) return "거래 미확인";
  return "예정";
}
export const hasPendingAmount = (plan: Pick<CashPlan,"amount">) => Number(plan.amount) === 0;
export function matchesPlanAmount(plan: CashPlan, { from, to }: { from: string; to: string }) {
  if (!from && !to) return true;
  const amount = Number(plan.amount);
  return !hasPendingAmount(plan) && (!from || amount >= Number(from)) && (!to || amount <= Number(to));
}
export const isOpenPlan = (plan: CashPlan) => plan.status !== "VOID" && !plan.execution_confirmed && (plan.execution_confirmed !== undefined || hasPendingAmount(plan) || Number(plan.remaining) > 0);

export const needsIncomeCheck = (plan: CashPlan, today: string) =>
  plan.direction === "IN" && isOpenPlan(plan) && plan.planned_date <= today;

// Card bills are already plans: split them out rather than counting them twice.
export function cashTotals(days: CashDay[], plans: CashPlan[]) {
  let income = 0, expense = 0, plannedIn = 0, plannedOut = 0, cardOut = 0;
  for (const day of days) { income += Number(day.income); expense += Number(day.expense); }
  for (const plan of plans) {
    if (!isOpenPlan(plan)) continue;
    const remaining = Number(plan.remaining);
    if (plan.direction === "IN") plannedIn += remaining;
    else if (plan.card_issuer) cardOut += remaining;
    else plannedOut += remaining;
  }
  return { income, expense, plannedIn, plannedOut, cardOut, net: income - expense + plannedIn - plannedOut - cardOut };
}

export type BankTrack = "HANA" | "IBK";
export const bankTracks: { id: BankTrack; label: string; card: string }[] = [{ id: "HANA", label: "하나은행", card: "하나카드" }, { id: "IBK", label: "기업은행", card: "BC카드" }];
export type CalendarBank = typeof bankTracks[number] & {
  hasAccount: boolean;
  currentBalance: number | null;
  projected: Map<string, number | null>;
  actual: Map<string, CashDay[]>;
  pending: Map<string, CashPlan[]>;
};

export function dayBalance(bank: CalendarBank, date: string, today: string) {
  return date === today ? bank.currentBalance : bank.projected.get(date) ?? null;
}

export function calendarSummary(banks: CalendarBank[], date: string, today: string) {
  const pending = banks.flatMap(bank => bank.pending.get(date) ?? []);
  const totals = cashTotals(banks.flatMap(bank => bank.actual.get(date) ?? []), pending);
  return {
    income: totals.income, expense: totals.expense,
    plannedIn: totals.plannedIn, plannedOut: totals.plannedOut + totals.cardOut,
    unknown: pending.filter(hasPendingAmount).length,
    // A positive balance elsewhere cannot cover a shortfall in the paying bank.
    shortage: banks.some(bank => (dayBalance(bank, date, today) ?? 0) < 0),
  };
}

export function accountTrack(account?: CashAccount): BankTrack | null {
  if (!account) return null;
  if (["HANA", "081", "81"].includes(account.bank_code ?? "") || /하나|hana/i.test(account.bank_name)) return "HANA";
  if (["IBK", "003", "3"].includes(account.bank_code ?? "") || /기업|ibk/i.test(account.bank_name)) return "IBK";
  return null;
}
export function planTrack(plan: Pick<CashPlan, "account_id" | "card_issuer">, accounts: CashAccount[]): BankTrack | null {
  if (plan.card_issuer) return plan.card_issuer === "BC" ? "IBK" : "HANA";
  return accountTrack(accounts.find(a => a.id === plan.account_id));
}

export function projectCashBalances(
  balances: CashBalance[], accountIds: number[], plans: CashPlan[], today: string, carry: number,
) {
  const selected = new Set(accountIds);
  const byDate = new Map<string, CashBalance[]>();
  for (const snapshot of balances) {
    if (!selected.has(snapshot.account_id)) continue;
    const rows = byDate.get(snapshot.date) ?? [];
    rows.push(snapshot);
    byDate.set(snapshot.date, rows);
  }

  const planNet = new Map<string, number>();
  for (const plan of plans) {
    if (!isOpenPlan(plan) || plan.planned_date < today) continue;
    const net = Number(plan.remaining) * (plan.direction === "IN" ? 1 : -1);
    planNet.set(plan.planned_date, (planNet.get(plan.planned_date) ?? 0) + net);
  }

  const result = new Map<string, number | null>();
  let pending = carry;
  for (const date of [...byDate.keys()].sort()) {
    const rows = byDate.get(date)!;
    if (date >= today) pending += planNet.get(date) ?? 0;
    const known = rows.length === selected.size && rows.every(row => row.balance != null);
    const actual = rows.reduce((sum, row) => sum + Number(row.balance), 0);
    result.set(date, known ? actual + (date >= today ? pending : 0) : null);
  }
  return result;
}

export const signedCashMoney = (v: number) => `${v > 0 ? "+" : ""}${cashMoney(v)}`;

export const withinCashTolerance = (expected: number, actual: number) => expected > 0 && Math.abs(actual - expected) <= Math.max(expected * .2, 10000);
