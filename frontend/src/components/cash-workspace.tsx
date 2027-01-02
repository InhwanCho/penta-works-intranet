"use client";
import { createPortal } from "react-dom";
import { useAccountingStep } from "./use-accounting-step";
import {AccountingLinks} from "./accounting-links";
import { AccountingRecordTable, useAccountingCards } from "./accounting-record-table";
import { CashPlanDetail } from "./cash-plan-detail";
import { SearchField } from "./search-field";
import { useDebouncedValue } from "@/lib/use-debounced-value";

import { memo, useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useOfficePathname } from "./office-tab-context";
import { TableColumnFilter, emptyColumnFilter, type ColumnFilterValue } from "./table-column-filter";
import { MatchRuleEditor } from "./match-rule-editor";
import { usePreferences } from "./preferences-provider";
import { CashDialog } from "./cash-dialog";
import { PlanAmountInput, PlanChoice, PlanScheduleFields, planOccurrences } from "./cash-plan-fields";
import { AccountingLoader } from "./loading-indicator";
import { CalendarDays, Check, ChevronLeft, ChevronRight, CreditCard, Plus, RefreshCw, Search, X } from "lucide-react";
import { api, request } from "@/lib/api";
import { apiKey, staleTime } from "@/lib/query-client";
import { useApiQuery } from "@/lib/use-api-query";
import { calendarSummary, dayBalance, type CalendarBank, accountTrack, planTrack, bankTracks, cashTotals, projectCashBalances, cashMoney as money, isOpenPlan, hasPendingAmount, needsIncomeCheck, monthBounds, planStatus, seoulToday, shiftDate, shiftMonth, type UndatedPlan, type CashAccount, type CashData, type CashPlan } from "@/lib/cash-planning";
import { minute } from "@/lib/accounting-format";

type View = "overview" | "calendar" | "plans" | "bills";
const labels = { overview: "대시보드", calendar: "자금달력", plans: "입출금 계획", bills: "카드 결제예정" };
const errorText = (e: unknown) => e instanceof Error ? e.message : "처리하지 못했습니다.";

export function CashWorkspace({ view, visible: panelVisible = true, actionHost }: { view: View; visible?: boolean; actionHost?: HTMLDivElement | null }) {
  const pathname = usePathname();
  const active = useOfficePathname() === pathname && panelVisible;
  const today = seoulToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [monthDirection, setMonthDirection] = useState(0);
  const [track, setTrack] = useState("");
  const [account, setAccount] = useState("");
  const [searchInput, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(searchInput);
  const search = active && searchInput ? debouncedSearch : "";

  const defaultFilter = view === "bills" ? "all" : "open";
  const [filter, setFilter] = useState(defaultFilter);
  const [direction, setDirection] = useState("");
  const [scheduleFilter,setScheduleFilter]=useState<ColumnFilterValue>(emptyColumnFilter);
  const [selected, setSelected] = useState(today);
  const [detailDate, setDetailDate] = useAccountingStep<string | null>(null);
  const [mode, setMode] = useState<"month" | "week">("month");
  const [editor, setEditor] = useAccountingStep<CashPlan | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const plansOnly = view === "plans" || view === "bills";
  const calendarView = view === "overview" || view === "calendar";
  const { largeText } = usePreferences();
  const simpleDashboard = view === "overview" && largeText;
  const bounds = monthBounds(month);
  const gridStart = shiftDate(bounds.from, -(new Date(`${bounds.from}T12:00:00Z`).getUTCDay() + 6) % 7);
  const gridEnd = shiftDate(gridStart, 41);
  const data = useApiQuery<CashData>(
    `/accounting/cash?from=${calendarView ? gridStart : bounds.from}&to=${calendarView ? gridEnd : bounds.to}&view=${view}&includeEarlier=false`, active,
  );
  const ready = !!data.data;
  const historyPath = `/accounting/cash/earlier-plans?before=${bounds.from}&billsOnly=${view === "bills"}`;
  const history = useInfiniteQuery({
    queryKey: apiKey(historyPath),
    initialPageParam: null as CashPlan | null,
    enabled: active && ready && (view === "overview" || plansOnly),
    staleTime: staleTime(historyPath),
    queryFn: ({ pageParam, signal }) => request<{ plans: CashPlan[]; hasMore: boolean }>(
      pageParam ? `${historyPath}&afterDate=${pageParam.planned_date}&afterId=${pageParam.id}` : historyPath,
      { signal },
    ),
    getNextPageParam: page => page.hasMore ? page.plans.at(-1) : undefined,
  });
  const accounts = useMemo(() => data.data?.accounts ?? [], [data.data]);
  const accountFilter = useCallback((p: CashPlan) =>
    (!account || String(p.account_id) === account) && (!track || planTrack(p, accounts) === track), [account, track, accounts]);
  const plans = useMemo(() => (data.data?.plans ?? []).filter(accountFilter), [data.data, accountFilter]);
  const earlier = useMemo(() => history.data?.pages.flatMap(page => page.plans.filter(accountFilter)) ?? [], [history.data, accountFilter]);
  const days = useMemo(() => (data.data?.days ?? []).filter(d => (!account || String(d.account_id) === account) && (!track || accountTrack(accounts.find(a => a.id === d.account_id)) === track)), [data.data, account, track, accounts]);
  const { balances, forecastCarry } = data.data ?? {};
  const banks = useMemo(() => !calendarView ? [] : bankTracks.filter(bank => !track || bank.id === track).map(bank => {
    const accountIds = accounts.filter(a => (!account || String(a.id) === account) && accountTrack(a) === bank.id).map(a => a.id);
    const bankPlans = plans.filter(p => planTrack(p, accounts) === bank.id);
    const carry = (forecastCarry ?? []).filter(p =>
      (!account || String(p.account_id) === account) && planTrack(p, accounts) === bank.id,
    ).reduce((sum, p) => sum + Number(p.net), 0);
    return {
      ...bank,
      hasAccount: accountIds.length > 0,
      currentBalance: accountIds.length ? accounts
        .filter(a => accountIds.includes(a.id))
        .reduce<number | null>((sum, a) => sum == null || a.balance == null ? null : sum + Number(a.balance), 0) : null,
      actual: groupByDate(days.filter(day => accountIds.includes(day.account_id)), day => day.date),
      pending: groupByDate(bankPlans.filter(isOpenPlan), plan => plan.planned_date),
      projected: projectCashBalances(balances ?? [], accountIds, bankPlans, today, carry),
    };
  }), [calendarView, accounts, account, balances, days, forecastCarry, plans, today, track]);
  const monthPlans = useMemo(() => plans.filter(p => p.planned_date >= bounds.from && p.planned_date <= bounds.to), [plans, bounds.from, bounds.to]);
  const open = useMemo(() => view === "overview" ? monthPlans.filter(isOpenPlan) : [], [monthPlans, view]);
  const reviewPlans = useMemo(() => [...earlier, ...monthPlans].filter(p => view !== "overview" || !p.planned_date.startsWith("2026-10-")), [earlier, monthPlans, view]);
  const dueInMonth = useMemo(() => view === "overview" ? reviewPlans.filter(p => isOpenPlan(p) && shiftDate(p.planned_date, p.match_days ?? 10) < today) : [], [reviewPlans, view, today]);
  const incomeAttention = useMemo(() => view === "overview" || view === "plans" ? reviewPlans.filter(p => needsIncomeCheck(p, today)) : [], [reviewPlans, view, today]);
  const listFilter = useCallback((p: CashPlan) => {
    if (view === "plans" && p.planned_date.startsWith("2026-10-")) return false;
    if (p.status === "VOID" && filter !== "with-cancelled") return false;
    if (direction && p.direction !== direction) return false;
    if (view === "plans" && ((scheduleFilter.from && p.planned_date < scheduleFilter.from) || (scheduleFilter.to && p.planned_date > scheduleFilter.to) || (scheduleFilter.selected !== null && !scheduleFilter.selected.includes(planStatus(p,today))))) return false;
    if (search && !`${p.title} ${p.counterparty_name} ${p.category_name}`.toLowerCase().includes(search.toLowerCase())) return false;
    switch (filter) {
      case "income-attention": return needsIncomeCheck(p, today);
      case "open": return isOpenPlan(p);
      case "late": return isOpenPlan(p) && shiftDate(p.planned_date, p.match_days ?? 10) < today;
      case "done": return planStatus(p, today) === "완료";
      default: return true;
    }
  }, [direction, search, filter, today, scheduleFilter, view]);
  const visible = useMemo(() => plansOnly ? monthPlans.filter(listFilter).sort((a,b)=>scheduleFilter.sort ? (a.planned_date.localeCompare(b.planned_date)||a.id-b.id)*(scheduleFilter.sort==="desc"?-1:1) : 0) : [], [monthPlans, plansOnly, listFilter, scheduleFilter.sort]);
  const visibleEarlier = useMemo(() => plansOnly ? earlier.filter(listFilter).sort((a,b)=>scheduleFilter.sort ? (a.planned_date.localeCompare(b.planned_date)||a.id-b.id)*(scheduleFilter.sort==="desc"?-1:1) : 0) : [], [earlier, plansOnly, listFilter, scheduleFilter.sort]);
  const historyPending = history.isFetching && !history.data;
  const partialHistory = history.isPending || history.isError || history.hasNextPage;
  function refresh() {
    void data.refetch();
    if (history.data) void history.refetch();
  }
  const historyControls = <>
    {historyPending && <p className="cash-guidance" role="status">이전 달 미처리 계획을 불러오는 중…</p>}
    {history.isError && <p className="cash-guidance" role="alert">{history.error.message} <button onClick={() => void (history.isFetchNextPageError ? history.fetchNextPage() : history.refetch())}>다시 불러오기</button></p>}
    {history.hasNextPage && !history.isFetchNextPageError && <div className="cash-panel-heading"><button type="button" disabled={history.isFetching} onClick={() => void history.fetchNextPage()}>{history.isFetchingNextPage ? "불러오는 중…" : "이전 계획 더 보기"}</button></div>}
  </>;
  const changeMonth = useCallback((value: string) => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value) || value === month) return;
    setMonthDirection(value < month ? -1 : 1);
    setMonth(value);
    setSelected(`${value}-01`);
  }, [month]);
  const move = useCallback((amount: number) => changeMonth(shiftMonth(month, amount)), [month, changeMonth]);
  const selectWeekDate = useCallback((date: string) => {
    changeMonth(date.slice(0, 7));
    setSelected(date);
  }, [changeMonth]);
  const createForDay = useCallback((date: string) => {
    setSelected(date);
    setEditor("new");
  }, [setEditor]);
  const openDate = useCallback((date: string) => {
    setSelected(date);
    setDetailDate(date);
  }, [setDetailDate]);
  const detailPlans = detailDate ? plans.filter(p => p.planned_date === detailDate && p.status !== "VOID") : [];
  function saved(message: string) { setEditor(null); setNotice(message); }
  const actions = <div className="cash-actions">{view==="overview"&&<AccountingLinks/>}<button onClick={refresh} disabled={!data.data || data.isFetching} aria-label={labels[view] + " 새로고침"}><RefreshCw /></button><button className="cash-create" disabled={!ready} onClick={() => setEditor("new")}><Plus />{view === "bills" ? "청구액 등록" : "계획 등록"}</button></div>;
  return <div className="cash-workspace accounting-office" data-dashboard={view === "overview" || undefined}>
    {actionHost ? createPortal(actions, actionHost) : (
      <header className={view === "plans" ? "cash-page-heading cash-plan-heading" : "cash-page-heading"}>
        <div><span className="cash-eyebrow">회계 · 자금관리</span><h1>{labels[view]}</h1></div>
        {actions}
      </header>
    )}
    {data.isError && <p role="alert" className="cash-error">{data.error.message}<button onClick={() => void data.refetch()}>다시 불러오기</button></p>}
    {data.isPending && !calendarView && <AccountingLoader centered />}
    {notice && <p className="cash-notice" role="status">{notice}<button aria-label="알림 닫기" onClick={() => setNotice("")}><X /></button></p>}
    {(calendarView || ready) && <>
      {plans.some(p => p.card_issuer && accountTrack(accounts.find(a => a.id === p.account_id)) !== planTrack(p, accounts)) && <p className="cash-guidance">카드 결제은행과 등록 계좌가 다른 계획이 있습니다. BC카드는 기업은행, 하나카드는 하나은행 계좌로 계획을 수정해주세요. 은행별 예정액은 카드 결제은행 기준입니다.</p>}
      <div className={plansOnly ? "cash-plan-filter-card" : undefined}>
        <div className="accounting-filter-bar"><div className="accounting-month-field"><span>기준월</span><div className="cash-month"><button aria-label="이전 달" onClick={() => move(-1)}><ChevronLeft /></button><label><span className="sr-only">조회 월</span><input type="month" value={month} onChange={e => changeMonth(e.target.value)} /></label><button aria-label="다음 달" onClick={() => move(1)}><ChevronRight /></button><button onClick={() => { changeMonth(today.slice(0, 7)); setSelected(today); }}>이번 달</button></div></div><label>은행<select aria-label="은행별 보기" value={track} onChange={e => { setTrack(e.target.value); setAccount(""); }}><option value="">전체 은행</option>{bankTracks.map(t => <option key={t.id} value={t.id}>{t.label} · {t.card}</option>)}</select></label><label className="accounting-account-field">계좌<select aria-label="계좌 필터" value={account} onChange={e => setAccount(e.target.value)}><option value="">전체 계좌</option>{accounts.filter(a => !track || accountTrack(a) === track).map(a => <option key={a.id} value={a.id}>{a.alias}</option>)}</select></label>
          {calendarView && <div className="cash-segment" aria-label="달력 보기">{(["month", "week"] as const).map(m => <button key={m} aria-pressed={mode === m} className={mode === m ? "selected" : ""} onClick={() => setMode(m)}>{m === "month" ? "월간" : "주간"}</button>)}</div>}
        </div>
        {plansOnly && <div className="cash-list-filters"><div className="cash-segment">{[["open", "미처리"], ...(view === "plans" ? [["income-attention", "입금 확인 필요"]] : []), ["late", "거래 미확인"], ["done", "완료"], ["all", "전체"], ["with-cancelled", "취소 포함"]].map(([id, text]) => <button key={id} aria-pressed={filter === id} className={filter === id ? "selected" : ""} onClick={() => setFilter(id)}>{text}</button>)}</div><SearchField wrapperClassName="cash-search" leading={<Search aria-hidden />} placeholder="거래처, 항목 검색" aria-label="계획 검색" value={searchInput} onValueChange={setSearch} /></div>}
      </div>

      {(view === "calendar" || view === "overview") && <section className="cash-panel cash-calendar-panel">{view === "calendar" && <h2>자금 일정</h2>}<CashCalendar showSummary={view === "overview"} accounts={accounts} start={gridStart} month={month} selected={selected} setSelected={selectWeekDate}
        onCreate={createForDay} onOpenDate={openDate} onMoveMonth={move} monthDirection={monthDirection} ready={ready} loading={data.isPending} mode={mode}
        banks={banks} account={account} simpleDashboard={simpleDashboard} />
      </section>}
      {view === "overview" && ready && <>
        {open.some(p => !planTrack(p, accounts)) && <p className="cash-guidance">은행 미지정 계획 {open.filter(p => !planTrack(p, accounts)).length}건은 은행별 합계에서 제외됩니다. 계획에서 입출금 계좌를 지정해주세요.</p>}
        <section className="cash-panel" id="cash-priority-plans"><div className="cash-panel-heading"><h2>먼저 확인할 계획</h2><Link href="/accounting/plans">입출금 계획으로 →</Link></div><BankPlanTables accounts={accounts} plans={[...incomeAttention, ...dueInMonth.filter(p => p.direction !== "IN"), ...open.filter(p => p.planned_date >= today && !p.planned_date.startsWith("2026-10-") && !needsIncomeCheck(p, today))].slice(0, 5)} onEdit={setEditor} empty={partialHistory ? "현재 조회한 계획 중 확인할 항목이 없습니다." : "기한이 지났거나 처리가 필요한 계획이 없습니다."} />{historyControls}</section>
      </>}
      {(view === "plans" || view === "bills") && <>
        {view === "bills" && <div className="cash-guidance"><CreditCard /><div><strong>사용내역과 결제예정액은 따로 관리합니다.</strong><p>청구서를 확인한 금액만 ‘확정’으로 등록하세요. 승인내역 합계는 자동으로 청구액이 되지 않습니다. 카드사별 결제월 합계로 등록하며, 은행 출금 내역을 확인하면 중복 집계하지 않습니다.</p></div><Link href="/accounting/cards/upload">사용내역 업로드 →</Link></div>}
        <section className="cash-panel"><div className="cash-panel-heading"><h2>{view === "bills" ? "월별 카드 결제예정" : "계획 목록"} <small>{visible.length}건</small></h2><span className="cash-muted">{month}</span></div><BankPlanTables accounts={accounts} plans={visible} directionFilter={view === "plans" ? {value:direction,onChange:setDirection,schedule:scheduleFilter,onSchedule:setScheduleFilter} : undefined} onEdit={setEditor} empty={search ? "검색 조건에 맞는 계획이 없습니다." : "등록된 계획이 없습니다. 계획을 등록하면 달력에도 표시됩니다."} /></section>
        {filter !== "done" && (earlier.length > 0 || historyPending || history.isError || history.hasNextPage) && <section className="cash-panel">
          <div className="cash-panel-heading"><h2>이전 달 미처리 계획 <small>{visibleEarlier.length}건</small></h2></div>
          {(visibleEarlier.length > 0 || (!historyPending && !history.isError)) && <BankPlanTables accounts={accounts} plans={visibleEarlier} directionFilter={view === "plans" ? {value:direction,onChange:setDirection,schedule:scheduleFilter,onSchedule:setScheduleFilter} : undefined} onEdit={setEditor} empty="현재 조회한 이전 계획 중 조건에 맞는 항목이 없습니다." />}
          {historyControls}
        </section>}
      </>}
    </>}
    {detailDate && <CashDialog title={new Intl.DateTimeFormat("ko-KR", {month:"long",day:"numeric",weekday:"short",year:"numeric"}).format(new Date(detailDate+"T12:00:00"))} onClose={() => setDetailDate(null)}>
      <div className="day-sheet">
        <div className="cash-actions">
          <button aria-label="전날" disabled={detailDate <= gridStart} onClick={() => openDate(shiftDate(detailDate,-1))}><ChevronLeft /></button>
          <button aria-label="다음 날" disabled={detailDate >= gridEnd} onClick={() => openDate(shiftDate(detailDate,1))}><ChevronRight /></button>
          <button className="cash-create" onClick={() => setEditor("new")}><Plus />계획 등록</button>
        </div>
        {view === "overview" && ready && <DayBankSummary banks={banks} date={detailDate} today={today} />}
        <h3>입출금 계획 · {detailPlans.length}건</h3>
        {data.isError ? <p role="alert">{data.error.message}</p> : data.isPending ? <AccountingLoader centered /> :
          detailPlans.length ? <div className="day-plan-scroll">
            <AccountingRecordTable primary={[1,3,4]} className="day-plan-table" aria-label="입출금 계획">
              <thead><tr><th>구분</th><th>항목</th><th>계좌</th><th>상태</th><th>예정 금액</th></tr></thead>
              <tbody>{detailPlans.map(plan => {
                const status = planStatus(plan, today);
                const done = status === "완료";
                const incoming = plan.direction === "IN";
                const account = accounts.find(a => a.id === plan.account_id);
                const bank = bankTracks.find(b => b.id === accountTrack(account));
                return <tr key={plan.id} className={done ? "day-plan-done" : undefined} onClick={() => setEditor(plan)}>
                  <td><span className={incoming ? "cash-plan-direction in" : "cash-plan-direction out"}>{incoming ? "입금" : "출금"}</span></td>
                  <td><button type="button" onClick={event => { event.stopPropagation(); setEditor(plan); }}>{plan.title}{plan.card_issuer && plan.certainty === "ESTIMATED" && " (예상)"}</button></td>
                  <td>{bank?.label ?? plan.account_name?.match(/하나은행|기업은행/)?.[0] ?? "계좌 미지정"}</td>
                  <td>{done ? <span className="day-complete"><Check aria-hidden />완료</span> : status}</td>
                  <td>{hasPendingAmount(plan) ? "금액 미정" : money(plan.amount)}
                    {Number(plan.settled) > 0 && <small>실제 {money(plan.settled)}</small>}
                  </td>
                </tr>;
              })}</tbody>
            </AccountingRecordTable>
          </div> : <p className="cash-muted">등록된 계획이 없습니다.</p>}
        {data.data && <><h3>실제 은행거래</h3><DayTransactions key={detailDate} date={detailDate} account={account} track={track} accounts={accounts} /></>}
      </div>
    </CashDialog>}
    {editor === "new" && <CashDialog title={view === "bills" ? "카드 청구액 등록" : "입출금 계획 등록"} onClose={()=>setEditor(null)}>
      <PlanEditor plan={null} bill={view==="bills"} date={calendarView ? selected : month+"-15"} accounts={accounts} onSaved={saved}/>
    </CashDialog>}
    {editor && editor !== "new" && <CashDialog title="입출금 상세" backLabel={detailDate?"날짜 상세":"이전"} onClose={()=>setEditor(null)}>
      <CashPlanDetail key={editor.id} plan={editor} accounts={accounts} onSaved={saved} />
    </CashDialog>}
  </div>;
}

function groupByDate<T>(rows: T[], date: (row: T) => string) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const key = date(row), entries = grouped.get(key);
    if (entries) entries.push(row); else grouped.set(key, [row]);
  }
  return grouped;
}

type DirectionFilter = {value:string;onChange:(value:string)=>void;schedule:ColumnFilterValue;onSchedule:(value:ColumnFilterValue)=>void};

function BankPlanTables({ plans, onEdit, empty, directionFilter }: { directionFilter?:DirectionFilter; accounts: CashAccount[]; plans: CashPlan[]; onEdit: (p: CashPlan) => void; empty: string }) {
  return <PlanTable plans={plans} onEdit={onEdit} empty={empty} directionFilter={directionFilter} />;
}

function PlanTable({ plans, onEdit, empty, directionFilter }: { directionFilter?:DirectionFilter; plans: CashPlan[]; onEdit: (p: CashPlan) => void; empty: string }) {
  if (!plans.length && !directionFilter) return <div className="cash-empty"><CalendarDays /><p>{empty}</p></div>;
  const today = seoulToday();
  return <div className="cash-table-scroll"><AccountingRecordTable primary={[0,1,2,4]} className={directionFilter ? "cash-table compact-plan-list" : "cash-table"}><thead><tr><th>{directionFilter ? <TableColumnFilter label="예정일 / 상태" dates value={directionFilter.schedule} onChange={directionFilter.onSchedule} options={["예정","거래 미확인","집행 연결 · 확정 대기","입금 대기","재확인 필요","완료","취소"].map(value=>({value,label:value}))}/> : "예정일 / 상태"}</th><th>{directionFilter ? <TableColumnFilter label="입출금" value={{...emptyColumnFilter,selected:directionFilter.value ? directionFilter.value==="NONE"?[]:[directionFilter.value] : null}} onChange={next=>directionFilter.onChange(next.selected===null||next.selected.length===2?"":next.selected[0]??"NONE")} options={[{value:"IN",label:"입금"},{value:"OUT",label:"출금"}]} /> : "입출금"}</th><th>계획 / 거래처</th><th>계좌</th><th>예상 금액</th><th>실제 입출금</th><th>관리</th></tr></thead><tbody>{!plans.length && <tr><td colSpan={7}><div className="cash-empty">조건에 맞는 계획이 없습니다. 열 필터를 변경하거나 전체를 선택해주세요.</div></td></tr>}{plans.map(p => <tr key={p.id}><td>{p.planned_date} <small>{planStatus(p,today)}</small></td><td><span className={`cash-plan-direction ${p.direction === "IN" ? "in" : "out"}`}>{p.direction === "IN" ? "입금" : "출금"}</span></td><td title={directionFilter ? [p.title,p.counterparty_name,p.category_name,p.memo].filter(Boolean).join("\n") : undefined}>
    <strong>{p.title}</strong>
    {directionFilter ? (p.counterparty_name && !p.title.includes(p.counterparty_name) && <small> · {p.counterparty_name}</small>) : <><small>{p.counterparty_name || p.category_name || "—"}</small>{p.memo && <small className="cash-memo">{p.memo}</small>}</>}
    {directionFilter && p.status === "VOID" && p.memo?.split("\n").filter(line => line.startsWith("취소 사유:")).map((line, index) => <small key={index} className="cash-memo">{line}</small>)}
    </td><td title={p.account_name || undefined}>{directionFilter ? p.account_name?.match(/기업은행|하나은행/)?.[0] || p.account_name || "미지정" : p.account_name || "미지정"}</td><td className="number">{hasPendingAmount(p) ? "금액 미정" : money(p.amount)}</td><td className="number">{Number(p.settled) > 0 ? money(p.settled) : directionFilter ? "—" : "아직 없음"}</td><td><div className="cash-actions cash-plan-actions"><button onClick={() => onEdit(p)}>{directionFilter ? "수정" : "계획 수정"}</button></div></td></tr>)}</tbody></AccountingRecordTable></div>;
}

type DaySummary = ReturnType<typeof calendarSummary>;

function describeDay(s: DaySummary) {
  return [
    s.shortage && "잔액 부족",
    s.income > 0 && "실제 입금 " + money(s.income),
    s.expense > 0 && "실제 출금 " + money(s.expense),
    s.plannedIn > 0 && "입금 예정 " + money(s.plannedIn),
    s.plannedOut > 0 && "출금 예정 " + money(s.plannedOut),
    s.unknown > 0 && `금액 미정 ${s.unknown}건`,
  ].filter(Boolean).join(", ") || undefined;
}

// The cell width and the font can both change while the dashboard stays open.
// Keep the alternatives in the same grid slot so switching never resizes a week.
function fitCalendarAmount(cell: HTMLSpanElement | null) {
  if (!cell) return;
  const options = Array.from(cell.children);
  const observer = new ResizeObserver(() => {
    const width = cell.getBoundingClientRect().width;
    const visible = options.find(option => option.getBoundingClientRect().width <= width) ?? options.at(-1);
    for (const option of options) option.toggleAttribute("data-visible", option === visible);
  });
  observer.observe(cell);
  for (const option of options) observer.observe(option);
  return () => observer.disconnect();
}

function AmountOptions({ value, sign = "" }: { value: number; sign?: string }) {
  const man = Math.round(value / 10000);
  const eok = Math.round(value / 1000000) / 100;
  return <>
    <span>{sign}{value.toLocaleString("ko-KR")}</span>
    {value % 10000 === 0 && value !== 0 && <span>{sign}{(value / 10000).toLocaleString("ko-KR")}만</span>}
    {Math.abs(value) >= 10000 && value % 10000 !== 0 && <span>약 {sign}{man.toLocaleString("ko-KR")}만</span>}
    {Math.abs(value) >= 100000000 && <span>{value % 1000000 !== 0 && "약 "}{sign}{eok}억</span>}
  </>;
}

function CalendarAmount({ value, outgoing = false }: { value: number; outgoing?: boolean }) {
  if (value <= 0) return null;
  const sign = outgoing ? "−" : "+";
  const label = outgoing ? "출금" : "입금";
  return <span key={value} ref={fitCalendarAmount} className="calendar-amount" data-flow={outgoing ? "out" : "in"}
    title={label + " " + money(value)}>
    <AmountOptions value={value} sign={sign} />
    <span>{sign} {label}</span>
  </span>;
}

function CalendarFlows({ summary: s, plans }: { summary: DaySummary; plans: number }) {
  const actual = s.income > 0 || s.expense > 0;
  const planned = s.plannedIn > 0 || s.plannedOut > 0 || s.unknown > 0;
  return <>
    {actual && s.shortage && <span className="calendar-period">실제</span>}
    <CalendarAmount value={s.income} />
    <CalendarAmount value={s.expense} outgoing />
    {planned && actual ? <span className="calendar-period">예정 {plans}건{s.unknown > 0 && <span>금액 미정 {s.unknown}건</span>}</span> : <>
      {planned && s.shortage && <span className="calendar-period">예정</span>}
      <CalendarAmount value={s.plannedIn} />
      <CalendarAmount value={s.plannedOut} outgoing />
      {s.unknown > 0 && <span className="calendar-unknown">미정 {s.unknown}건</span>}
    </>}
  </>;
}

function CalendarDayLabel({ summary: s }: { summary: DaySummary }) {
  if (s.shortage) return <span className="calendar-shortage">잔액 부족</span>;
  if (s.income > 0 || s.expense > 0) return <span className="calendar-period">실제</span>;
  if (s.plannedIn > 0 || s.plannedOut > 0 || s.unknown > 0) return <span className="calendar-period">예정</span>;
  return null;
}

function DayBankSummary({ banks, date, today }: { banks: CalendarBank[]; date: string; today: string }) {
  return <div className="day-bank-summary">
    {banks.filter(bank => bank.hasAccount || bank.pending.has(date)).map(bank => {
      const balance = dayBalance(bank, date, today);
      const s = calendarSummary([bank], date, today);
      return <section key={bank.id} aria-label={bank.label}>
        <h4>{bank.label}</h4>
        <div>{date > today ? "예상 잔액" : date === today ? "현재 잔액" : "확인 잔액"}
          <strong data-negative={s.shortage || undefined}>{money(balance)}</strong>
        </div>
        {s.income > 0 && <div>실제 입금<strong>{money(s.income)}</strong></div>}
        {s.expense > 0 && <div>실제 출금<strong>{money(s.expense)}</strong></div>}
        {s.plannedIn > 0 && <div>입금 예정<strong>{money(s.plannedIn)}</strong></div>}
        {s.plannedOut > 0 && <div>출금 예정<strong>{money(s.plannedOut)}</strong></div>}
        {s.unknown > 0 && <div>금액 미정<strong>{s.unknown}건</strong></div>}
      </section>;
    })}
  </div>;
}

const CashCalendar = memo(function CashCalendar({ showSummary, accounts, start, month, selected, setSelected, onCreate, onOpenDate, onMoveMonth, monthDirection, ready, loading, mode, banks, account, simpleDashboard }: {
  showSummary: boolean; accounts: CashAccount[]; start: string; month: string; selected: string; setSelected: (d: string) => void;
  onCreate: (d: string) => void; onOpenDate: (d: string) => void; onMoveMonth: (direction: number) => void; monthDirection: number;
  ready: boolean; loading: boolean; mode: "month" | "week";
  banks: CalendarBank[]; account: string; simpleDashboard: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const gesture = useRef<{ id: number; x: number; y: number; dragging: boolean } | null>(null);
  const dragged = useRef(false);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    dragged.current = false;
    const scroll = event.currentTarget.parentElement;
    if (scroll && scroll.scrollWidth > scroll.clientWidth) return;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false };
  }

  function drag(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (!start.dragging) {
      if (Math.max(Math.abs(x), Math.abs(y)) < 10) return;
      if (Math.abs(x) < Math.abs(y) * 1.25) {
        gesture.current = null;
        return;
      }
      start.dragging = true;
      dragged.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      event.currentTarget.dataset.dragging = "true";
    }
    event.currentTarget.style.setProperty("--calendar-drag", `${x * 0.55}px`);
  }

  function endDrag(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    gesture.current = null;
    delete event.currentTarget.dataset.dragging;
    event.currentTarget.style.removeProperty("--calendar-drag");
    const travel = event.clientX - start.x;
    if (event.type === "pointerup" && start.dragging && Math.abs(travel) >= 48) {
      onMoveMonth(travel < 0 ? 1 : -1);
    }
  }

  const today = seoulToday();
  const weekStart = shiftDate(selected, -(new Date(`${selected}T12:00:00Z`).getUTCDay() + 6) % 7);
  const lastDay = monthBounds(month).to;
  const visibleDays = Math.ceil(((Date.parse(lastDay) - Date.parse(start)) / 86400000 + 1) / 7) * 7;
  const mobile = useAccountingCards();
  const dates = Array.from({ length: mode === "month" ? visibleDays : 7 }, (_, i) => shiftDate(mode === "month" ? start : weekStart, i));
  const focusDay = dates.includes(selected) ? selected : month+"-01";
  const canSummarize = simpleDashboard && !mobile;
  const compact = canSummarize && !expanded;
  const linked = banks.filter(bank => bank.hasAccount);
  function isQuiet(date: string) {
    return !banks.some(bank => bank.pending.get(date)?.length ||
      bank.actual.get(date)?.some(day => Number(day.income) || Number(day.expense) || Number(day.transfer)));
  }
  function balanceTotal(date: string, simple = false) {
    if (!showSummary || !ready || (!simple && linked.length < 2)) return null;
    const total = linked.reduce<number | null>((sum, bank) => {
      const amount = dayBalance(bank, date, today);
      return sum == null || amount == null ? null : sum + amount;
    }, linked.length ? 0 : null);
    if (simple) return <span key={total ?? "unknown"} className="calendar-amount calendar-rest" ref={fitCalendarAmount}
      data-negative={total != null && total < 0 || undefined} title={money(total)}>
      {total != null && <AmountOptions value={total} />}
      <span>{total == null ? "미확인" : "잔액 보기"}</span>
    </span>;
    return <span className="calendar-balance-total" data-negative={total != null && total < 0 || undefined}>
      <span>{date > today ? "예상 합계" : "합계"}</span>
      <strong>{total == null ? "미확인" : mobile ? money(total) : total.toLocaleString("ko-KR")}</strong>
    </span>;
  }
  return <>
    {(mode === "week" || canSummarize) && <div className="cash-calendar-legend">
      {compact && <span className="calendar-flow-key"><span>＋ 입금</span><span>− 출금</span> (원)</span>}
      <div className="cash-actions">
        {canSummarize && <button type="button" onClick={() => setExpanded(!expanded)}>{expanded ? "간단히 보기" : "은행별로 보기"}</button>}
        {mode === "week" && <>
          <button aria-label="이전 주" onClick={() => setSelected(shiftDate(selected, -7))}><ChevronLeft /></button>
          <button aria-label="다음 주" onClick={() => setSelected(shiftDate(selected, 7))}><ChevronRight /></button>
        </>}
      </div>
    </div>}
    {mobile ? <section className="mobile-cash-calendar" aria-label="날짜별 자금 현황" aria-busy={loading}>
    <div className="mobile-date-picker">
      {["월","화","수","목","금","토","일"].map(day=><span key={day}>{day}</span>)}
      {dates.map(date=><button type="button" key={date} aria-label={date} aria-pressed={date===focusDay}
        aria-current={date===today?"date":undefined} data-outside={date.slice(0,7)!==month}
        onClick={()=>setSelected(date)}>
        {date.slice(0,7)!==month && <span className="calendar-month-label">{Number(date.slice(5,7))}월</span>}
        <time dateTime={date}>{Number(date.slice(8))}</time>
      </button>)}
    </div>
    <article className="account-record"><h3>{focusDay} 자금 현황</h3>
      {ready && banks.map(bank=>{
        const balance = dayBalance(bank, focusDay, today);
        return <p key={bank.id}>{bank.label} {focusDay>today?"예상 잔액":"잔액"} <strong>{balance==null?"미확인":money(balance)}</strong></p>;
      })}
      {balanceTotal(focusDay)}
      <div className="cash-actions">
        <button type="button" disabled={!ready} onClick={()=>onOpenDate(focusDay)}>날짜 상세</button>
        {showSummary && ready && isQuiet(focusDay) && <button type="button" aria-label={focusDay+" 계획 등록"} onClick={()=>onCreate(focusDay)}>＋ 계획 등록</button>}
      </div>
    </article>
  </section> : <div className={`cash-calendar-scroll ${mode === "month" ? "cash-calendar-swipe" : ""}`} aria-busy={loading}>
    <div className="cash-calendar-drag"
      onPointerDown={mode === "month" ? startDrag : undefined} onPointerMove={mode === "month" ? drag : undefined}
      onPointerUp={mode === "month" ? endDrag : undefined} onPointerCancel={endDrag}
      onLostPointerCapture={event => { if (event.target === event.currentTarget) endDrag(event); }}
      onPointerLeave={event => { if (!gesture.current?.dragging) endDrag(event); }}
      onClickCapture={event => {
        if (!dragged.current || !event.detail) return;
        dragged.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}>
    <div key={mode === "month" ? month : "week"} className={`cash-calendar ${mode}${mode === "month" && monthDirection ? " cash-calendar-enter" : ""}`}
      data-compact={compact || undefined} data-direction={monthDirection < 0 ? "previous" : "next"}>
      <div className="cash-weekdays">{["월", "화", "수", "목", "금", "토", "일"].map(d => <span key={d}>{d}</span>)}</div>
      <div className="cash-date-grid" data-single-bank={banks.length === 1 ? true : undefined}>
        {dates.map(date => {
          const summary = compact && ready ? calendarSummary(banks, date, today) : null;
          const quiet = showSummary && ready && isQuiet(date);
          const tracks = !ready || compact ? [] : banks.map(bank => {
            const pending = bank.pending.get(date) ?? [];
            const { income, expense, plannedIn, plannedOut, cardOut } = cashTotals(bank.actual.get(date) ?? [], pending);
            const flows = [
              { label: "입금", amount: income, direction: "IN", planned: false },
              { label: "출금", amount: expense, direction: "OUT", planned: false },
              { label: "입금 예정", amount: plannedIn, direction: "IN", planned: true },
              { label: "출금 예정", amount: plannedOut + cardOut, direction: "OUT", planned: true },
            ].filter(flow => flow.amount > 0);
            return { bank, pending, flows };
          });
          const flowCount = tracks.reduce((count, t) => count + t.flows.length, 0);
          // Count flow categories, not transactions. Keep each bank's largest movement
          // and every unknown amount visible, with the full breakdown in the date dialog.
          const dense = showSummary && flowCount > 3;
          const hidden = dense ? flowCount - tracks.filter(t => t.flows.length).length : 0;
          return <div key={date} className="cash-date-cell" data-quiet={quiet || undefined}>
            <button className={`cash-date ${selected === date ? "selected" : ""} ${date.slice(0, 7) !== month ? "outside" : ""}`} aria-label={`${date} 상세`} title={summary ? describeDay(summary) : undefined} aria-current={date === today ? "date" : undefined}
              aria-pressed={selected === date}
              aria-haspopup="dialog" disabled={!ready} onClick={() => onOpenDate(date)}>
              <span className="cash-day-number">
                <time dateTime={date}>{date.slice(0, 7) !== month && `${Number(date.slice(5, 7))}/`}{Number(date.slice(8))}</time>
                {summary && (quiet && !summary.shortage
                  ? <span className="calendar-period">{date > today ? "예상 잔액" : "잔액"}</span>
                  : <CalendarDayLabel summary={summary} />)}
                {hidden > 0 && <span className="calendar-plan-count">외 {hidden}개</span>}
              </span>
              {summary && <CalendarFlows summary={summary} plans={banks.reduce((n, bank) => n + (bank.pending.get(date)?.length ?? 0), 0)} />}
              {tracks.map(({ bank, pending, flows }) => {
                const visible = dense && flows.length ? [flows.reduce((a, b) => b.amount > a.amount ? b : a)] : flows;
                const balance = dayBalance(bank, date, today);
                const unknown = pending.filter(hasPendingAmount);
                const preview = (direction: string) => {
                  const items = pending.filter(p => p.direction === direction && (Number(p.remaining) > 0 || hasPendingAmount(p)));
                  if (!items.length) return null;
                  const largest = items.reduce((a,b) => Number(b.remaining) > Number(a.remaining) ? b : a);
                  return <span className="cash-calendar-plan-preview" title={items.map(p => p.title).join(", ")}>
                    <span>{largest.title}{largest.card_issuer && largest.certainty === "ESTIMATED" && " (예상)"}</span>
                    {items.length > 1 && <small>외 {items.length - 1}건</small>}
                  </span>;
                };
                return <span className="cash-calendar-track" key={bank.id} data-bank={bank.id}>
                  <span className="cash-calendar-balance" title={date === today ? "최근 수집된 계좌 잔액" : date > today ? "예상 잔액" : "확인 잔액"} data-negative={balance !== null && balance < 0 ? true : undefined}>
                    <b>{bank.label}</b>
                    <strong>{balance == null ? "미확인" : balance.toLocaleString("ko-KR")}</strong>
                  </span>
                  {visible.map(flow => <span key={flow.label} className="calendar-flow">
                    {flow.planned && !dense && preview(flow.direction)}
                    <span className={flow.direction === "IN" ? "flow-in" : "flow-out"}>
                      {flow.label} <span>{money(flow.amount)}</span>
                    </span>
                  </span>)}
                  {!dense && !flows.some(flow => flow.planned) && unknown.length > 0 && preview(unknown[0].direction)}
                  {unknown.length > 0 && <span>금액 미정 {unknown.length}건</span>}
                </span>;
              })}
              {(!compact || quiet) && balanceTotal(date, compact)}
            </button>
          </div>;
        })}
      </div>
    </div></div></div>}
    {showSummary && ready && <section className="cash-low-balances">
      <div className="cash-panel-heading">
        <h2>{lastDay < today ? "월간 잔액 현황" : "월말까지 자금 전망"}</h2>
        <Link href="/accounting/banks">은행거래 보기 →</Link>
      </div>
      {!accounts.length && <p>연결된 계좌가 없습니다.</p>}
      <div className="cash-outlook-grid">{banks.filter(bank => !account || bank.hasAccount).map(bank => {
        const bankAccounts = accounts.filter(a => accountTrack(a) === bank.id && (!account || String(a.id) === account));
        const totals = cashTotals(
          Array.from(bank.actual.values()).flat().filter(day => day.date.startsWith(month)),
          Array.from(bank.pending.values()).flat().filter(plan => plan.planned_date.startsWith(month)),
        );
        const historical = lastDay < today;
        const first = historical || month > today.slice(0, 7) ? month + "-01" : today;
        let lowest: {date: string; amount: number} | null = null;
        let shortage: {date: string; amount: number} | null = null;
        for (let date = first; date <= lastDay; date = shiftDate(date, 1)) {
          const amount = bank.projected.get(date);
          if (amount == null) { lowest = null; break; }
          if (!shortage && amount < 0) shortage = {date, amount};
          if (!lowest || amount < lowest.amount) lowest = {date, amount};
        }
        return <article key={bank.id} data-shortage={Boolean(lowest && shortage)}>
          <div className="outlook-heading"><h3>{bank.label}</h3><span>{bank.card} 결제계좌</span></div>
          {lowest ? <>
            <p>{shortage ? <><button onClick={() => onOpenDate(shortage.date)}>{Number(shortage.date.slice(8))}일</button>에 처음으로 <strong>{money(-shortage.amount)}</strong> {historical ? "부족했습니다." : "부족할 전망입니다."}</>
              : historical ? "월중 잔액이 0원 이상이었습니다." : "월말까지 잔액 부족 예상일이 없습니다."}</p>
            <div>최저 {historical ? "확인" : "예상"} 잔액 <button onClick={() => onOpenDate(lowest.date)}>{Number(lowest.date.slice(8))}일 · {money(lowest.amount)}</button></div>
          </> : <p>잔액 미확인</p>}
          <div className="outlook-details">
            {bankAccounts.map(a => <div key={a.id}>
              <div className="outlook-balance"><span>현재 잔액</span><b>{a.balance == null ? "미확인" : money(a.balance)}</b></div>
              <small>{a.account_num_masked} · {minute(a.balance_at)} 기준</small>
              {a.last_sync_error && <p className="cash-error">수집 확인 필요 · {a.last_sync_error}</p>}
            </div>)}
            <table aria-label={bank.label + " 월간 입출금"}>
              <thead><tr><th scope="col">구분</th><th scope="col">입금</th><th scope="col">출금</th></tr></thead>
              <tbody>
                <tr><th scope="row">월 실적</th>
                  <td><span aria-hidden="true">입금</span>{money(totals.income)}</td>
                  <td><span aria-hidden="true">출금</span>{money(totals.expense)}</td>
                </tr>
                <tr><th scope="row">남은 계획</th>
                  <td><span aria-hidden="true">입금</span>{money(totals.plannedIn)}</td>
                  <td><span aria-hidden="true">출금</span>{money(totals.plannedOut + totals.cardOut)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </article>;
      })}</div>
      <small className="cash-muted">월 실적은 내부이체 제외 · 남은 출금 계획은 카드대금 포함</small>
    </section>}</>;
});

function DayTransactions({ date, account, track, accounts }: { date: string; account: string; track: string; accounts: CashAccount[] }) {
  return <>{accounts.filter(a => (!track || accountTrack(a) === track) && (!account || String(a.id) === account)).map(a =>
    <AccountDayTransactions key={a.id} date={date} account={String(a.id)}
      bank={bankTracks.find(b => b.id === accountTrack(a))?.label ?? a.bank_name} />
  )}</>;
}
function AccountDayTransactions({ date, account, bank }: { date: string; account: string; bank: string }) {
  const [page, setPage] = useState(1);
  const rows = useApiQuery<{ total: number; rows: { id: number; trans_at: string; description: string; user_memo?: string; counterparty_text: string; alias: string; deposit_amount: number; withdraw_amount: number; classification: string }[] }>(`/accounting/bank-transactions?from=${date}&to=${date}&page=${page}${account ? `&source=${account}` : ""}`);
  useEffect(() => { setPage(1); }, [date, account]);
  return <div className="cash-day-actual" aria-busy={rows.isFetching}>{rows.isPending && <AccountingLoader />}{rows.isError && <p role="alert">{rows.error.message}</p>}{rows.data?.rows.map(r => {
    const description = [r.description || r.counterparty_text || "은행거래", r.user_memo, r.classification === "INTERNAL_TRANSFER" && "내부이체"].filter(Boolean).join(" · ");
    const deposit = Number(r.deposit_amount);
    return <div key={r.id} className="day-transaction">
      <span>{bank}</span><time dateTime={r.trans_at}>{minute(r.trans_at).slice(-5)}</time>
      <span className="day-description" title={description}>{description}</span>
      <strong data-flow={deposit > 0 ? "IN" : "OUT"}>{deposit > 0 ? "+" : "−"}{money(deposit || Number(r.withdraw_amount))}</strong>
    </div>;
  })}{rows.data?.total === 0 && <p className="cash-muted">{bank} · 거래 없음</p>}{!!rows.data && rows.data.total > 50 && <div className="cash-actions"><button disabled={page === 1} onClick={() => setPage(p => p - 1)}>이전</button><span>{page} / {Math.ceil(rows.data.total / 50)}</span><button disabled={page * 50 >= rows.data.total} onClick={() => setPage(p => p + 1)}>다음</button></div>}</div>;
}

type PurchasePlanDraft = { path: string; title: string; counterparty: string; amount: number };

export function PlanEditor({ plan, bill, date, accounts, onSaved, defaultUndated=false, purchaseDraft }: {
  defaultUndated?:boolean; purchaseDraft?: PurchasePlanDraft; plan: CashPlan | UndatedPlan | null; bill: boolean; date: string; accounts: CashAccount[]; onSaved: (message: string) => void }) {
  const [datePending,setDatePending]=useState(plan ? plan.planned_date===null : defaultUndated);
  const [form, setForm] = useState({ title: plan?.title ?? purchaseDraft?.title ?? (bill ? "법인카드 결제대금" : ""), direction: plan?.direction ?? "OUT", amount: String(plan?.amount || purchaseDraft?.amount || ""), amountPending: !!plan && hasPendingAmount(plan), plannedDate: plan?.planned_date ?? date, accountId: String(plan?.account_id ?? ""), counterparty: plan?.counterparty_name ?? purchaseDraft?.counterparty ?? "", category: plan?.category_name ?? "", certainty: plan?.certainty ?? "ESTIMATED", memo: plan?.memo ?? "", repeat: "once", endMonth: "", oneTimeMonthEnd: false, previousBusinessDay: !plan && !bill && !purchaseDraft, nextBusinessDay: false, cardIssuer: plan?.card_issuer ?? (bill ? "BC" : ""), billingMonth: plan?.billing_month?.slice(0, 7) ?? "" });
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [requestKey] = useState(() => crypto.randomUUID());
  type RuleData = { plan: CashPlan; effectiveKeywords: string[] };
  const rulePath = `/accounting/cash/plans/${plan?.id}/match-rule`;
  const rules = useApiQuery<RuleData>(rulePath, !!plan);
  const [savedVersion,setSavedVersion] = useState(0);
  const version = Math.max(savedVersion,plan?.version ?? 0);
  const currentRule = rules.data;
  async function saveRule(keywords: string, days: number) {
    if (!plan || busy) return false;
    setBusy(true); setError("");
    try {
      const saved = await api<RuleData>(rulePath, {method:"PUT", body:JSON.stringify({version, keywords, days})});
      setSavedVersion(saved.plan.version);
      return true;
    } catch (cause) { setError(errorText(cause)); return false; }
    finally { setBusy(false); }
  }
  const eligibleAccounts = useMemo(() => accounts.filter(a => !form.cardIssuer || accountTrack(a) === (form.cardIssuer === "BC" ? "IBK" : "HANA")), [accounts, form.cardIssuer]);
  useEffect(() => {
    if (form.cardIssuer && !eligibleAccounts.some(a => String(a.id) === form.accountId)) {
      setForm(f => ({ ...f, accountId: eligibleAccounts.length === 1 ? String(eligibleAccounts[0].id) : "" }));
    }
  }, [form.cardIssuer, form.accountId, eligibleAccounts]);
  const field = (key: keyof typeof form, value: string | boolean) => setForm(f => ({ ...f, [key]: value }));
  const months = datePending ? 1 : planOccurrences(form);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!Number.isInteger(months) || months < 1 || months > 200) {
      setError("종료월을 확인해주세요. 최대 200회차를 등록할 수 있습니다.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const path = purchaseDraft?.path ?? `/accounting/cash/plans${plan ? `/${plan.id}` : ""}`;
      const body = {
        ...form, datePending, plannedDate: datePending ? null : form.plannedDate,
        previousBusinessDay: !datePending && form.previousBusinessDay,
        nextBusinessDay: !datePending && form.nextBusinessDay,
        amount: form.direction === "OUT" && form.amountPending ? null : Number(form.amount),
        accountId: form.accountId ? Number(form.accountId) : null,
        months, quarterEnd: form.repeat === "quarter",
        monthEnd: !datePending && (form.repeat === "end" || (form.repeat === "once" && form.oneTimeMonthEnd)),
        cardIssuer: form.cardIssuer || null,
        billingMonth: form.cardIssuer ? `${form.billingMonth || form.plannedDate.slice(0, 7)}-01` : null,
        version, requestKey,
      };
      await api(path, { method: plan ? "PUT" : "POST", body: JSON.stringify(body) });
      onSaved(purchaseDraft ? "출금 계획을 등록하고 계산서에 연결했습니다." : plan ? "계획을 수정했습니다." : `${months}건의 계획을 등록했습니다.`);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function cancel() { if (!plan || !window.confirm("이 계획을 취소할까요? 기존 기록은 보존됩니다.")) return; setBusy(true); setError(""); try { await api(`/accounting/cash/plans/${plan.id}/cancel`, { method: "POST", body: JSON.stringify({ version }) }); onSaved("계획을 취소했습니다."); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } }
  async function restore() {
    if (!plan || busy) return;
    setBusy(true); setError("");
    try {
      await api(`/accounting/cash/plans/${plan.id}/restore`, { method: "POST", body: JSON.stringify({ version }) });
      onSaved("계획을 복원했습니다.");
    } catch (error) { setError(errorText(error)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save} className="cash-form" aria-busy={busy}><fieldset disabled={busy || plan?.status === "VOID"}><div className="cash-form-grid">
    <label className="wide">항목명<input required maxLength={255} value={form.title} onChange={e => field("title", e.target.value)} placeholder="예: 11월 유지보수료, 급여, 카드대금" /></label>
    <PlanChoice label="구분" value={form.direction} disabled={!!form.cardIssuer || !!purchaseDraft} options={[["IN", "입금"], ["OUT", "출금"]]} onChange={v => field("direction", v)} />
    <div>
      {!(form.direction === "OUT" && form.amountPending) && <label>예정금액 (원)<PlanAmountInput value={form.amount} onChange={v => field("amount", v)} /></label>}
      {form.direction === "OUT" && !purchaseDraft && <label className="cash-check"><input type="checkbox" checked={form.amountPending}
        disabled={!!plan && Number(plan.settled) > 0} onChange={e => { field("amountPending", e.target.checked); if (e.target.checked) field("certainty", "ESTIMATED"); }} />금액 미정</label>}
    </div>
    {plan?.contract_end_date && <p>계약 종료일　<strong>{plan.contract_end_date}</strong></p>}
    {!bill && form.repeat==="once" && (!plan || plan.planned_date===null) && <label className="cash-check"><input type="checkbox" checked={datePending}
      onChange={event=>{setDatePending(event.target.checked);if(!event.target.checked) field("plannedDate","");}} />날짜 미정 (일회성)</label>}
    {!bill && !datePending && <div className="wide"><PlanScheduleFields value={form} single={!!plan || !!purchaseDraft} onChange={schedule => setForm(current => ({ ...current, ...schedule }))} /></div>}
    {bill && <PlanChoice label="카드사" value={form.cardIssuer} options={[["BC", "BC카드"], ["HANA", "하나카드"]]} onChange={v => { field("cardIssuer", v); field("direction", "OUT"); }} />}
    <PlanChoice label="입출금 계좌" value={form.accountId} options={[["", form.cardIssuer ? "선택" : "미지정"], ...eligibleAccounts.map(a => [String(a.id), a.alias] as [string, string])]} onChange={v => field("accountId", v)} />
    {bill && <p>하나카드는 23일, BC카드는 25일이며, 휴일이면 다음 은행 영업일로 반영됩니다.</p>}
    {bill && <label>결제월<input required type="month" value={form.billingMonth || form.plannedDate.slice(0, 7)} onChange={e => {field("billingMonth", e.target.value);field("plannedDate",e.target.value ? e.target.value+(form.cardIssuer==="HANA"?"-23":"-25") : "");}} /></label>}
    {bill && !plan && <PlanChoice label="일정" value={form.repeat} options={[["once","한 번"],["day","매월 결제일"]]} onChange={v=>field("repeat",v)}/>}
    {bill && !plan && form.repeat==="day" && <label>종료월<input required type="month" min={form.billingMonth || form.plannedDate.slice(0,7)} value={form.endMonth} onChange={e=>field("endMonth",e.target.value)}/></label>}
  </div></fieldset>
  {!bill && !plan && <details className="review-disclosure">
    <summary>거래처·분류 입력</summary>
    <div className="review-disclosure-body cash-form-grid">
      <label>거래처<input maxLength={200} value={form.counterparty} onChange={event => field("counterparty", event.target.value)} /></label>
      <label>분류<input maxLength={100} value={form.category} onChange={event => field("category", event.target.value)} /></label>
    </div>
  </details>}
  {plan && currentRule && <MatchRuleEditor plan={currentRule.plan} effectiveKeywords={currentRule.effectiveKeywords} disabled={busy || plan.status === "VOID"} onSave={saveRule} />}
  {plan && !currentRule && (rules.isError ? <p role="alert">식별 규칙을 불러오지 못했습니다. <button type="button" onClick={() => void rules.refetch()}>다시 불러오기</button></p> : <p role="status">식별 규칙을 불러오는 중…</p>)}
  {plan && <p className="cash-muted">최초 계획 {plan.original_date || "날짜 미정"} · {Number(plan.original_amount) === 0 ? "금액 미정" : money(plan.original_amount)}<br />확인된 금액 {money(plan.settled)} · 이 건만 수정합니다.</p>}
  {!plan && form.repeat === "quarter" && months > 0 && <p className="cash-muted">선택한 기간의 3·6·9·12월 말일에 총 {months}건을 등록합니다.</p>}
  {!plan && form.repeat !== "quarter" && months > 1 && <p className="cash-muted">첫 달부터 {months}개월을 한 번에 등록합니다. 지정한 날짜가 없는 달은 말일을 기준으로 계산합니다.</p>}
  {!datePending && (form.previousBusinessDay || form.nextBusinessDay) && <p className="cash-muted">휴일 조정은 2030년까지 적용됩니다.</p>}
  {error && <p role="alert" className="cash-error">{error}</p>}<footer>
    {plan?.status === "VOID" ? <button type="button" className="cash-create" disabled={busy} onClick={() => void restore()}>{busy ? "복원 중…" : "계획 복원"}</button> : <>
      {plan && <button type="button" className="accounting-cancel" disabled={busy || Number(plan.settled) > 0} onClick={() => void cancel()}>계획 취소</button>}
      <button type="submit" className="cash-create" disabled={busy}>{busy ? "저장 중…" : plan ? "변경 저장" : purchaseDraft ? "등록하고 연결" : "계획 등록"}</button>
    </>}
  </footer></form>;
}
