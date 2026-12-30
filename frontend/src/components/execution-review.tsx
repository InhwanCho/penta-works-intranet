"use client";
import { useAccountingStep } from "./use-accounting-step";
import { AccountingRecordTable } from "./accounting-record-table";
import { CashPlanDetail } from "./cash-plan-detail";
import { OfficeToast, useOfficeToast } from "./office-toast";
import { SearchField } from "./search-field";
import { useOfficeTabActive } from "./office-tab-context";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { api } from "@/lib/api";
import { useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useApiQuery } from "@/lib/use-api-query";
import { cashMoney as money, monthBounds, shiftDate, seoulToday, shiftMonth, matchesPlanAmount, type CashPlan, type UndatedPlan, type CashData } from "@/lib/cash-planning";
import { minute } from "@/lib/accounting-format";
import { CashDialog } from "./cash-dialog";
import { AccountingLoader } from "./loading-indicator";
import { BankCollectionHelp, type BankCollectionAccount } from "./bank-collection-help";
import { BankExecutionReview } from "./bank-execution-review";
import { PlanEditor } from "./cash-workspace";
import { TableColumnFilter, emptyColumnFilter, type ColumnFilterValue } from "./table-column-filter";
import { planStatus } from "@/lib/cash-planning";
import { uniqueRecommendation } from "@/lib/execution-recommendations";

type Candidate = { id: number; trans_at: string; description: string; counterparty_text: string; account_name: string; available: number; reversal: boolean; recommended: boolean; reason: string };
type ReviewPlan = CashPlan & { recommendations: Candidate[] };
type BatchItem = { plan: ReviewPlan; transaction?: Candidate };
type BankTransaction = Candidate & { bank_account_id: number; deposit_amount: number; withdraw_amount: number; review_note?: string; reviewed_at?: string };
type ReviewData = { plans: ReviewPlan[]; unlinked: BankTransaction[]; reviewedTransactions?: BankTransaction[]; accounts: BankCollectionAccount[] };
const statusLabels: Record<ReturnType<typeof planStatus> | "반환 확인",string> = {
  "예정":"예정",
  "거래 미확인":"미확인", "집행 연결 · 확정 대기":"확정 대기",
  "입금 대기":"입금 대기", "재확인 필요":"재확인", "반환 확인":"반환 확인", "완료":"완료", "취소":"취소",
};
const shortStatus = (status:keyof typeof statusLabels) => statusLabels[status];
const reviewStatus = (p: ReviewPlan) => p.status !== "VOID" && Number(p.settled) > 0 && p.recommendations.some(c => c.reversal) ? "반환 확인" : planStatus(p);
const needsReview = (p: ReviewPlan) => p.status !== "VOID" && (!p.execution_confirmed || (Number(p.settled) > 0 && p.recommendations.some(c => c.reversal)));
const readyToConfirm = (p: ReviewPlan) => p.status !== "VOID" && !p.execution_confirmed
  && Number(p.amount) > 0 && Number(p.settled) === Number(p.amount) && !p.recommendations.some(c => c.reversal);
const batchAmount = ({ plan, transaction }: BatchItem) => Number(transaction?.available ?? plan.settled);

export function ExecutionReview() {
  const [selected, setSelected] = useState<number[]>([]);
  const [batch, setBatch] = useAccountingStep<BatchItem[] | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchResults, setBatchResults] = useState<Record<number,string>>({});
  const [toast, setToast] = useOfficeToast<{completed: number; failures: string[]}>();
  const [month, setMonth] = useState(seoulToday().slice(0, 7));
  const [tab, setTab] = useAccountingStep("all","tab");
  const [editor, setEditor] = useAccountingStep<CashPlan | UndatedPlan | "new" | null>(null);
  const [notice, setNotice] = useState("");
  const [direction, setDirection] = useState("");
  const [bankDate, setBankDate] = useState<ColumnFilterValue>(emptyColumnFilter);
  const [bankAccounts, setBankAccounts] = useState<ColumnFilterValue>(emptyColumnFilter);
  const [bankDirection, setBankDirection] = useState<ColumnFilterValue>(emptyColumnFilter);
  const [account, setAccount] = useState("");
  const [statusFilter,setStatusFilter] = useState<ColumnFilterValue>(emptyColumnFilter);
  const [schedule, setSchedule] = useState<ColumnFilterValue>(emptyColumnFilter);
  const [amount, setAmount] = useState(emptyColumnFilter);
  const [searchInput, setSearch] = useState("");
  const debouncedSearch=useDebouncedValue(searchInput);
  const search = searchInput ? debouncedSearch : "";
  const [editing, setEditing] = useAccountingStep<{ plan: CashPlan; suggested?: Candidate } | null>(null);
  const [bank, setBank] = useAccountingStep<BankTransaction | null>(null);
  const active = useOfficeTabActive();
  function changeMonth(value: string) {
    setMonth(value);
    setSchedule(previous => ({...previous, from:"", to:""}));
    setBankDate(emptyColumnFilter);
    setSelected([]);
  }
  const arrowMonth = month || seoulToday().slice(0, 7);
  const bounds = monthBounds(month);
  const data = useApiQuery<ReviewData>(`/accounting/cash/review?from=${bounds.from}&to=${bounds.to}`, active && !!month);
  const workspace = useApiQuery<CashData>(`/accounting/cash?from=${bounds.from}&to=${bounds.to}&view=plans&includeEarlier=false`, active && !!month);
  const undated=useApiQuery<UndatedPlan[]>("/accounting/cash/undated-plans",active);
  const undatedRows=(undated.data ?? []).filter(p=>(!account || String(p.account_id)===account) &&
    (p.title+" "+p.counterparty_name+" "+(p.memo ?? "")).toLowerCase().includes(search.toLowerCase()));
  const accounts = workspace.data?.accounts ?? [];
  // Keep earlier open plans for cross-month matching and duplicate checks.
  const matchingPlans: ReviewPlan[] = [...(data.data?.plans ?? []), ...(workspace.data?.plans ?? []).filter(p => p.status === "VOID").map(p => ({...p, recommendations: []}))];
  const monthPlans = matchingPlans.filter(p => p.planned_date >= bounds.from && p.planned_date <= bounds.to);
  const plans = monthPlans.filter(p => p.status !== "VOID");
  const cancelled = monthPlans.filter(p => p.status === "VOID");
  const showSelection = tab !== "undated" && tab !== "bank" && tab !== "cancelled";
  function openPlanOnDoubleClick(event: React.MouseEvent<HTMLTableRowElement>, plan: CashPlan | UndatedPlan) {
    if (!workspace.data || (event.target instanceof Element && event.target.closest("button, a, input, label, select"))) return;
    if (plan.planned_date && plan.status !== "VOID" && (plan.execution_confirmed || plan.planned_date <= shiftDate(seoulToday(), (plan as CashPlan).match_days ?? 10))) setEditing({plan:plan as CashPlan});
    else setEditor(plan);
  }
  const saved = (message: string) => { setEditor(null); setSelected([]); setNotice(message); void data.refetch(); void workspace.refetch(); void undated.refetch(); };
  const pending = plans.filter(needsReview);
  const recommended = pending.filter(p => !p.execution_confirmed && p.recommendations.some(transaction => transaction.recommended));
  const completed = plans.filter(p => p.execution_confirmed && !needsReview(p));
  const standalone = data.data?.reviewedTransactions ?? [];
  const visible = (tab === "cancelled" ? cancelled : tab === "done" ? completed : tab === "plans" ? pending : tab === "recommended" ? recommended : plans).filter(p =>
    `${p.title} ${p.counterparty_name} ${p.memo} ${p.card_issuer === "BC" ? "BC카드 기업카드 비씨카드" : ""}`.toLowerCase().replace(/\s/g, "").includes(search.toLowerCase().replace(/\s/g, "")) &&
    (!direction || p.direction === direction) && (!account || String(p.account_id) === account) &&
    (!schedule.from || p.planned_date >= schedule.from) && (!schedule.to || p.planned_date <= schedule.to) &&
    (statusFilter.selected === null || statusFilter.selected.includes(shortStatus(reviewStatus(p)))) && matchesPlanAmount(p, amount)
  ).sort((a,b) => (a.planned_date.localeCompare(b.planned_date) || a.id - b.id) * (schedule.sort === "desc" ? -1 : 1));
  const bankRows = (tab === "done" ? standalone : data.data?.unlinked ?? []).filter(t =>
    `${t.description} ${t.counterparty_text}`.includes(search) && (!account || String(t.bank_account_id) === account) &&
    (!bankDate.from || t.trans_at.slice(0,10) >= bankDate.from) && (!bankDate.to || t.trans_at.slice(0,10) <= bankDate.to) &&
    (bankAccounts.selected === null || bankAccounts.selected.includes(String(t.bank_account_id))) &&
    (bankDirection.selected === null || bankDirection.selected.includes(Number(t.deposit_amount) > 0 ? "IN" : "OUT")));
  if (bankDate.sort) {
    const order = bankDate.sort === "asc" ? 1 : -1;
    bankRows.sort((a,b) => order * (a.trans_at.localeCompare(b.trans_at) || a.id - b.id));
  }
  const bankRecommendations = new Map<number,string[]>();
  for (const plan of matchingPlans.filter(p=>!p.execution_confirmed && p.status!=="VOID")) {
    for (const candidate of plan.recommendations.filter(c=>c.recommended)) {
      const labels=bankRecommendations.get(candidate.id) ?? [];
      labels.push(plan.title + (candidate.reason.includes("2건 합계") ? " · 2건 합산" : ""));
      bankRecommendations.set(candidate.id,labels);
    }
  }
  const eligible = visible.flatMap<BatchItem>(plan => {
    if (readyToConfirm(plan)) return [{plan}];
    const transaction = plan.status !== "VOID" && !plan.execution_confirmed && Number(plan.settled) === 0 ? uniqueRecommendation(plan, matchingPlans) : undefined;
    return transaction ? [{plan, transaction}] : [];
  });
  const selectedRows = eligible.filter(row => selected.includes(row.plan.id));
  async function confirmBatch() {
    if (!batch || batchBusy) return;
    setBatchBusy(true);
    const failures: string[] = [];
    setToast(null);
    for (const {plan, transaction} of batch) {
      try {
        const items = transaction ? [{transactionId:transaction.id,amount:Number(transaction.available),requestKey:crypto.randomUUID()}] : [];
        await api(`/accounting/cash/plans/${plan.id}/review`, {method:"POST",body:JSON.stringify({version:plan.version,complete:true,note:plan.review_note ?? "",items})});
        setBatchResults(previous=>({...previous,[plan.id]:"확인 완료"}));
      } catch (error) {
        const reason = error instanceof Error ? error.message : "개별 확인해주세요.";
        failures.push(plan.title + " · " + reason);
        setBatchResults(previous => ({...previous, [plan.id]: reason}));
      }
    }
    setSelected([]);
    setBatch(null);
    setToast({completed: batch.length - failures.length, failures});
    setBatchBusy(false);
    void data.refetch();
  }
  return <div className="cash-workspace accounting-office execution-review review-hub">
    <header className="accounting-section-head"><h2>입출금 계획</h2><div className="cash-actions"><button className="cash-create" disabled={!workspace.data} onClick={() => setEditor("new")}>계획 등록</button></div></header>
    {toast && <OfficeToast
      tone={toast.failures.length ? (toast.completed ? "warning" : "failure") : "success"}
      onClose={() => setToast(null)}
    >
      <strong>{toast.failures.length
        ? `입출금 확인 완료 ${toast.completed}건 · 확인 필요 ${toast.failures.length}건`
        : `선택한 입출금 ${toast.completed}건을 확인했습니다.`}</strong>
      {toast.failures.length > 0 && <details open>
        <summary>확인 필요 내역</summary>
        <ul className="review-toast-errors">{toast.failures.map((failure,index) => <li key={index}>{failure}</li>)}</ul>
      </details>}
    </OfficeToast>}
    {notice && <p role="status">{notice}</p>}
    <div className="review-toolbar accounting-filter-bar"><div className="accounting-month-field">
      <span>기준월</span>
      <div className="cash-month">
        <button type="button" disabled={tab==="undated"} aria-label="이전 달" onClick={() => changeMonth(shiftMonth(arrowMonth, -1))}><ChevronLeft /></button>
        <input disabled={tab==="undated"} aria-label="기준월" type="month" value={month} onChange={event => changeMonth(event.target.value)} />
        <button type="button" disabled={tab==="undated"} aria-label="다음 달" onClick={() => changeMonth(shiftMonth(arrowMonth, 1))}><ChevronRight /></button>
      </div>
    </div><label>검색<SearchField aria-label="검색" value={searchInput} placeholder="계획명 또는 통장 적요" onValueChange={value => {setSearch(value);setSelected([]);}} /></label><label>계좌<select value={account} onChange={e => {setAccount(e.target.value);setSelected([]);}}><option value="">전체 계좌</option>{accounts.map(a => <option key={a.id} value={a.id}>{a.alias}</option>)}</select></label><small style={{visibility:tab==="undated"?"hidden":"visible"}}>전후 10일 기본 · ±20% 또는 차액 1만 원 이하 정상</small></div>
    <nav className="review-tabs" aria-label="목록 필터"><button aria-pressed={tab === "all"} onClick={() => {setSelected([]);setTab("all");}}>전체 계획 <b>{plans.length}</b></button><button aria-pressed={tab === "plans"} onClick={() => {setSelected([]);setTab("plans");}}>확인할 계획 <b>{pending.length}</b></button><button aria-pressed={tab === "recommended"} onClick={() => {setSelected([]);setTab("recommended");}}>추천 거래만 <b>{recommended.length}</b></button><button aria-pressed={tab === "bank"} onClick={() => {setSelected([]);setTab("bank");}}>계획 외 거래(은행) <b>{data.data?.unlinked.length ?? 0}</b></button><button aria-pressed={tab === "done"} onClick={() => {setSelected([]);setTab("done");}}>완료 내역 <b>{completed.length + standalone.length}</b></button>
      <button aria-pressed={tab==="undated"} onClick={()=>{setSelected([]);setTab("undated");}}>날짜 미정 <b>{undated.data?.length ?? 0}</b></button><button aria-pressed={tab==="cancelled"} onClick={()=>{setSelected([]);setStatusFilter(emptyColumnFilter);setTab("cancelled");}}>취소 <b>{cancelled.length}</b></button></nav>
    {tab==="undated" && <section className="review-plan-list" aria-label="날짜 미정 일회성 계획">
      {undated.isLoading && <AccountingLoader />}
      {undated.isError && <p role="alert">{undated.error.message}</p>}
      <div className="cash-table-scroll"><AccountingRecordTable primary={[0,1,3,4]} className="cash-table"><thead><tr><th>구분</th><th>계획명</th><th>계좌</th><th>금액</th><th>일정</th></tr></thead>
      <tbody>{undatedRows.map(p=><tr key={p.id} onDoubleClick={event => openPlanOnDoubleClick(event, p)}><td>{p.direction==="IN"?"입금":"출금"}</td><td>{p.title}</td><td>{p.account_name || "미지정"}</td><td>{Number(p.amount)?money(p.amount):"금액 미정"}</td><td><button onClick={()=>setEditor(p)}>예정일 지정·수정</button></td></tr>)}</tbody></AccountingRecordTable></div>
      {undated.data && !undatedRows.length && <p className="cash-empty">표시할 날짜 미정 계획이 없습니다.</p>}
    </section>}
    {workspace.isError && <p role="alert" className="cash-error">{workspace.error.message}</p>}
    {data.isLoading && <AccountingLoader label="계획에 맞는 통장 거래를 찾는 중" />}{data.isError && <p role="alert" className="cash-error">{data.error.message}</p>}
    {showSelection && <div className="review-batch-toolbar"><strong>{selectedRows.length}건 선택</strong><button className="cash-create" disabled={!selectedRows.length || data.isFetching} onClick={()=>{setBatch(selectedRows);setBatchResults({});}}>선택한 추천 거래 확인</button><small>추천이 한 건인 계획과 연결 금액이 일치하는 계획을 함께 확인할 수 있습니다. 금액 차이·반환 등은 개별 확인이 필요할 수 있습니다.</small></div>}
    {tab !== "undated" && tab !== "bank" && <section className="review-plan-list" aria-label="계획 확인 목록"><div className="cash-table-scroll"><AccountingRecordTable largeTextCardsUntil={1239} primary={tab === "recommended" ? [0,4,6,7] : showSelection ? [0,2,4,6] : [1,3,5]} className="cash-table review-compact-table"><thead><tr>{showSelection && <th className="review-select-cell"><input type="checkbox" aria-label="확인 가능한 계획 전체 선택" disabled={!eligible.length || data.isFetching} checked={eligible.length>0 && selectedRows.length===eligible.length} ref={node=>{if(node)node.indeterminate=selectedRows.length>0 && selectedRows.length<eligible.length;}} onChange={e=>setSelected(e.target.checked?eligible.map(row=>row.plan.id):[])} /></th>}<th><TableColumnFilter label="예정일" dates value={schedule} options={[]} onChange={next => {setSchedule(next);setSelected([]);}} /></th><th><TableColumnFilter label="상태" value={statusFilter} onChange={next=>{setStatusFilter(next);setSelected([]);}} options={Array.from(new Set(Object.values(statusLabels))).filter(value=>tab==="cancelled" ? value==="취소" : value!=="취소").map(value=>({value,label:value}))} /></th><th><TableColumnFilter label="입출금" value={{...emptyColumnFilter,selected:direction ? direction === "NONE" ? [] : [direction] : null}} onChange={next => {setDirection(next.selected === null || next.selected.length === 2 ? "" : next.selected[0] ?? "NONE");setSelected([]);}} options={[{value:"IN",label:"입금"},{value:"OUT",label:"출금"}]} /></th><th>계획명</th><th>은행</th><th className="review-amount"><TableColumnFilter label="예상 금액" amounts value={amount} onChange={next => {setAmount(next);setSelected([]);}} /></th><th>추천 거래 / 실제 입출금</th><th>확인</th></tr></thead><tbody>{visible.map(p => {
      const candidates = p.recommendations.filter(c => c.recommended);
      const suggested = !p.execution_confirmed ? uniqueRecommendation(p, matchingPlans) : undefined;

      const planDetails = [p.counterparty_name || p.category_name, p.account_name].filter(Boolean).join(" · ");
      const waitingNote = p.review_note?.startsWith("미집행 확인:") ? p.review_note.slice(7).trim() : "";
      return <tr key={p.id} onDoubleClick={event => openPlanOnDoubleClick(event, p)}>{showSelection && <td className="review-select-cell"><input type="checkbox" aria-label={`${p.title} 선택`} title={eligible.some(row=>row.plan.id===p.id)?"다중 확인에 포함":"개별 확인이 필요한 계획"} disabled={data.isFetching || !eligible.some(row=>row.plan.id===p.id)} checked={selectedRows.some(row=>row.plan.id===p.id)} onChange={e=>setSelected(ids=>e.target.checked?[...ids,p.id]:ids.filter(id=>id!==p.id))}/></td>}<td>{p.planned_date}</td><td><span className="plan-status-chip" title={reviewStatus(p)} aria-label={reviewStatus(p)} data-status={shortStatus(reviewStatus(p))}>{shortStatus(reviewStatus(p))}</span></td><td>{p.direction === "IN" ? "입금" : "출금"}</td><td className="review-plan-info" title={[p.title,planDetails,p.memo].filter(Boolean).join("\n")}><button type="button" className="review-plan-title" aria-label={`${p.title} ${p.status === "VOID" ? "계획 보기" : "계획 수정"}`} title={[p.title,planDetails,p.memo].filter(Boolean).join("\n")} disabled={!workspace.data} onClick={() => setEditor(p)}>{p.title}{(p.invoice_id||p.purchase_id)?" · 계산서 연결":""}{p.card_issuer === "BC" && !/BC|비씨/i.test(p.title) && " (BC카드)"}{p.card_issuer && p.certainty === "ESTIMATED" && " · 예상"}</button></td><td>{p.account_name?.match(/기업은행|하나은행/)?.[0] || p.account_name || "—"}</td><td className="number review-amount">{Number(p.amount) ? money(p.amount) : "금액 미정"}</td><td className="review-actual">{p.status === "VOID" ? <span>—</span> : p.execution_confirmed ? <><strong>{money(p.settled)}</strong><small>{p.reviewed_at ? minute(p.reviewed_at) : "기존 확인 내역"}</small></> : candidates.length ? <>{candidates.slice(0,1).map(c => <div className="review-transaction-line" title={[c.description,c.trans_at,c.account_name].join(" · ")} key={c.id}><span className="suggestion-label">추천</span><strong>{money(c.available)}</strong><span className="suggestion-description">{c.description || c.counterparty_text || "—"}</span><time>{c.trans_at.slice(5,10).replace("-","/")}</time></div>)}{candidates.length>1 && <small>외 {candidates.length-1}건</small>}</> : Number(p.settled)>0 ? <><strong>{money(p.settled)}</strong><small>연결된 거래 확인 필요</small></> : <><span>—</span>{waitingNote && <small>{waitingNote}</small>}</>}
        
      </td><td>{p.status !== "VOID" && <button className="review-plan-action" onClick={() => setEditing({plan:p,suggested})}>{p.execution_confirmed && !needsReview(p) ? "내역 보기" : p.direction==="IN" ? "입금 확인" : "출금 확인"}</button>}</td></tr>;
    })}</tbody></AccountingRecordTable></div>{data.data && !visible.length && <p className="cash-empty">{(amount.from || amount.to) ? "금액 조건에 맞는 계획이 없습니다." : tab === "cancelled" ? "취소된 계획이 없습니다." : tab === "done" ? "완료된 계획이 없습니다." : tab === "recommended" ? "조건에 맞는 추천 거래가 없습니다." : "확인할 계획이 없습니다."}</p>}</section>}
    {(tab === "bank" || tab === "done") && <section className="review-plan-list" aria-label="은행거래 확인 목록"><h3>{tab === "done" ? "계획 없이 확인한 거래" : "계획에 아직 연결되지 않은 거래"}</h3><p className="cash-muted">{tab === "done" ? "확인 사유를 보거나 확인을 해제할 수 있습니다." : "해당 계획을 찾아 연결하거나, 계획 없는 거래로 확인하세요. 일부 연결된 거래는 남은 금액을 표시합니다."}</p><div className="cash-table-scroll"><AccountingRecordTable primary={[0,3,4]} className="cash-table"><thead><tr>
      <th><TableColumnFilter label="거래일시" dates value={bankDate} onChange={setBankDate} options={[]} /></th>
      <th><TableColumnFilter label="계좌" value={bankAccounts} onChange={setBankAccounts} options={accounts.map(a => ({value:String(a.id), label:a.alias}))} /></th>
      <th><TableColumnFilter label="입출금" value={bankDirection} onChange={setBankDirection} options={[{value:"IN",label:"입금"},{value:"OUT",label:"출금"}]} /></th>
      <th>적요</th><th className="number">{tab === "done" ? "거래금액" : "미연결 금액"}</th><th>확인</th>
    </tr></thead><tbody>{bankRows.map(t => <tr key={t.id}>
      <td>{minute(t.trans_at)}</td><td>{t.account_name}</td><td><span className={Number(t.deposit_amount)>0 ? "bank-flow-badge deposit" : "bank-flow-badge withdrawal"}>{Number(t.deposit_amount)>0 ? "입금" : "출금"}</span></td>
      <td>{t.description || t.counterparty_text || "은행거래"}{tab === "bank" ? bankRecommendations.get(t.id)?.map(label => <small key={label}>추천 · {label}</small>) : <small>{t.review_note}</small>}</td>
      <td className="number">{money(tab === "done" ? Number(t.deposit_amount)+Number(t.withdraw_amount) : t.available)}</td>
      <td><button onClick={() => setBank(t)}>{tab === "done" ? "확인 내역 보기" : "계획 연결·확인"}</button></td>
    </tr>)}</tbody></AccountingRecordTable></div>{data.data && !bankRows.length && <p className="cash-empty">표시할 거래가 없습니다.</p>}</section>}
    {tab!=="undated" && <BankCollectionHelp accounts={data.data?.accounts} />}
    {editor === "new" && <CashDialog title="입출금 계획 등록" onClose={()=>setEditor(null)}>
      <PlanEditor plan={null} defaultUndated={tab==="undated"} bill={false} date={month===seoulToday().slice(0,7)?seoulToday():bounds.from} accounts={accounts} onSaved={saved}/>
    </CashDialog>}
    {editor && editor !== "new" && <CashDialog title="입출금 상세" onClose={()=>setEditor(null)}>
      <CashPlanDetail plan={editor} accounts={accounts} initialTab="info" onSaved={saved}/>
    </CashDialog>}
    {batch && <CashDialog title="선택한 입출금 확인" wide closeDisabled={batchBusy} onClose={()=>{if(!batchBusy)setBatch(null);}}><div className="review-batch-dialog" aria-busy={batchBusy}><p><strong>선택 {batch.length}건 중 예산과 다른 거래 {batch.filter(row=>Number(row.plan.amount)!==batchAmount(row)).length}건</strong> · 추천 거래는 연결 후 완료하며, 이미 연결된 거래는 완료 처리합니다.</p>
      <div className="cash-table-scroll"><AccountingRecordTable primary={[0,2,4]} className="cash-table review-batch-table"><thead><tr>
        {["계획 / 은행 거래","예산","반영금액","예산 대비 차액","결과"].map(label=><th scope="col" key={label}>{label}</th>)}
      </tr></thead><tbody>{batch.map(row=>{
        const {plan,transaction} = row;
        const amount = batchAmount(row);
        const difference=amount-Number(plan.amount);
        return <tr key={plan.id}>
          <td className="batch-comparison"><strong>{plan.title}</strong><span aria-hidden="true"> · </span>{transaction ? transaction.description || transaction.counterparty_text || "적요 없음" : "기존 연결"}</td>
          <td className="number">{money(plan.amount)}</td><td className="number">{money(amount)}</td>
          <td className="number">{difference===0 ? "일치" : <strong>{money(Math.abs(difference))} {difference>0?"초과":"미달"}</strong>}</td>
          <td>{batchResults[plan.id] ?? "확인 대기"}</td>
        </tr>;
      })}</tbody></AccountingRecordTable></div><footer><button disabled={batchBusy} onClick={()=>setBatch(null)}>취소</button><button className="cash-create" disabled={batchBusy} onClick={()=>void confirmBatch()}>{batchBusy?"처리 중…":`${batch.length}건 확인 완료`}</button></footer></div></CashDialog>}
    {editing && <CashDialog title="입출금 상세" onClose={()=>setEditing(null)}>
      <CashPlanDetail plan={editing.plan} transaction={editing.suggested} accounts={accounts} initialTab="confirm"
        onSaved={message=>{setEditing(null);saved(message);}}>
        {!editing.plan.execution_confirmed && Number(editing.plan.settled) === 0 && <details className="review-disclosure pending-execution-disclosure"><summary>아직 집행되지 않았나요?<ChevronDown size={16} aria-hidden="true"/></summary><PendingExecution plan={editing.plan} onSaved={() => setEditing(null)} /></details>}
      </CashPlanDetail>
    </CashDialog>}
    {bank && <CashDialog title="은행거래 연결·확인" wide onClose={() => setBank(null)}><BankExecutionReview id={bank.id} date={bank.trans_at.slice(0,10)} onCompleted={() => setBank(null)} /></CashDialog>}
  </div>;
}

function PendingExecution({ plan, onSaved }: { plan: CashPlan; onSaved: () => void }) {
  const [note,setNote] = useState(plan.review_note?.startsWith("미집행 확인:") ? plan.review_note.slice(7).trim() : "");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  return <form className="cash-form" aria-busy={busy} onSubmit={async e => {
    e.preventDefault();setBusy(true);setError("");
    try { await api(`/accounting/cash/plans/${plan.id}/review`,{method:"POST",body:JSON.stringify({version:plan.version,complete:false,note:`미집행 확인: ${note.trim()}`,items:[]})});onSaved(); }
    catch(e) {setError(e instanceof Error ? e.message : "저장하지 못했습니다.");} finally {setBusy(false);}
  }}><strong>{plan.title} · {plan.planned_date}</strong><p>입출금이 아직 발생하지 않았음을 기록합니다. 계획과 잔여 예산은 유지되고, 이후 거래가 들어오면 다시 추천됩니다.</p><label className="execution-note">미집행 사유 / 다음 확인 일정<textarea required maxLength={990} value={note} onChange={e=>setNote(e.target.value)} placeholder="예: 거래처 지급 지연, 11월 20일 다시 확인" /></label><p>일정·금액이 바뀌거나 계획이 취소됐다면 입출금 계획에서 수정·취소하세요.</p>{error && <p role="alert" className="cash-error">{error}</p>}<footer><button className="cash-create" disabled={busy || !note.trim()}>미집행으로 기록</button></footer></form>;
}
