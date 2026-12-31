"use client";
import { useAccountingStep } from "./use-accounting-step";
import sp from "./card-spending.module.css";
import { FilePicker } from "@/components/file-picker";
import { AccountingRecordTable } from "./accounting-record-table";
import { CashPlanDetail } from "./cash-plan-detail";
import type { CashPlan } from "@/lib/cash-planning";
import { CashDialog } from "./cash-dialog";
import LoadingIndicator, { AccountingLoader } from "./loading-indicator";
import { useEffect, useId, useState } from "react";
import Link from "next/link";
import { useOfficePathname } from "./office-tab-context";
import { Landmark, CreditCard, Upload, History, Trash2, Undo2, ArrowLeft, Check, FileSpreadsheet } from "lucide-react";
import { api } from "@/lib/api";
import { minute } from "@/lib/accounting-format";
import { monthBounds, seoulToday, shiftMonth } from "@/lib/cash-planning";
import { useApiQuery } from "@/lib/use-api-query";
import { BankCollectionHelp, type BankCollectionAccount } from "./bank-collection-help";
import { AccountingMonthNavigation } from "./accounting-month-navigation";
import { SearchField } from "./search-field";
import { TableColumnFilter, emptyColumnFilter } from "./table-column-filter";

const cardStatuses = ["신규", "정상", "취소", "승인취소", "청구", "청구취소"].map(value => ({ value, label: value }));
const bankDirections = [{ value:"IN", label:"입금" }, { value:"OUT", label:"출금" }];

type Source = BankCollectionAccount & { id: number; issuer?: string; bank_code?: string; bank_name?: string; account_num_masked?: string; card_num_masked?: string };
type Row = Record<string, string | number | null>;
type Transactions = { rows: Row[]; total: number; summary: Record<string, string | number> };
type Result = { researchLinked?: number; total: number; inserted: number; updated: number; unchanged: number };
type Preview = Result & { newCards?: string[]; departments?: Record<string, number>; bill?: {statementDate:string;plannedDate:string;amount:number}; fileHash: string; netAmount: string | number; rows: { row: number; cardNumber: string; date: string; merchant: string; amount: number | string; status: string; approvalStatus: string }[] };
type UploadRecord = { legacy_baseline: boolean | number; id: number; filename: string; issuer: string; row_count: number; inserted_count: number; updated_count: number; status: string; created_at: string };
const money = (v: unknown) => v === null || v === undefined ? "—" : `${Number(v).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}원`;

function defaultStartDate(date: string, bank: boolean) {
  const [year, month] = date.split("-").map(Number);
  return new Date(Date.UTC(year, bank ? month - 1 : month - 2, 1)).toISOString().slice(0, 10);
}
function Mark({ code, bank = false }: { code: unknown; bank?: boolean }) { const name = String(code ?? ""); return <span className={`finance-mark ${name.toLowerCase()}`} aria-hidden>{bank ? <Landmark /> : <CreditCard />}<b>{({ IBK: "기업", HANA: "하나", BC: "BC" } as Record<string, string>)[name] ?? (bank ? "은행" : "카드")}</b></span>; }
const formatResult = (r: Result) => `신규 ${r.inserted}건 · 갱신 ${r.updated}건 · 중복 ${r.unchanged}건${r.researchLinked == null ? "" : " · 연구비 자동 연결 " + r.researchLinked + "건"}`;

export function AccountingTransactions({ compactHeader = false, oneOff = false, active = true }: { compactHeader?: boolean; oneOff?: boolean; active?: boolean }) {
  const path = useOfficePathname();
  const bank = !path.startsWith("/accounting/cards");
  const upload = path === "/accounting/cards/upload";
  const [analysis, setAnalysis] = useAccountingStep(false,"tab");
  const fieldId = useId();
  const [defaultDates] = useState(() => {
    const date = seoulToday();
    return { from: defaultStartDate(date, bank && !oneOff), to: date };
  });
  const [from, setFrom] = useState(defaultDates.from);
  const [to, setTo] = useState(defaultDates.to);
  const [dateSort, setDateSort] = useState(emptyColumnFilter.sort);
  const [sourcesFilter, setSourcesFilter] = useState(emptyColumnFilter);
  const [direction, setDirection] = useState(emptyColumnFilter);
  const [cardStatus, setCardStatus] = useState(emptyColumnFilter);
  const [amount, setAmount] = useState(emptyColumnFilter);
  const [ranges,setRanges]=useState<Record<string,typeof emptyColumnFilter>>({});
  const [linked,setLinked]=useState("");
  const [note,setNote]=useState("");
  const numericColumns:Record<string,string>={"입금":"deposit_amount","출금":"withdraw_amount","거래후잔액":"balance_after"};
  const source = sourcesFilter.selected?.length === 1 ? sourcesFilter.selected[0] : "";
  const [review,setReview]=useState("");
  const [description, setDescription] = useState("");
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const searchId = fieldId + "-search";
  const sourceId = fieldId + "-source";
  const searchLabel = oneOff ? "적요·확인 사유 검색" : bank ? "적요 검색" : "가맹점 검색";
  useEffect(()=>{
    const timer=window.setTimeout(()=>{setDescription(descriptionDraft.trim());setPage(1);},300);
    return ()=>window.clearTimeout(timer);
  },[descriptionDraft]);
  const [page, setPage] = useState(1);
  const [management, setManagement] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [cardDetail, setCardDetail] = useAccountingStep<Row | null>(null);
  const [detailPlanId, setDetailPlanId] = useAccountingStep<number | null>(null);
  const detail = useApiQuery<{plan: CashPlan}>(`/accounting/cash/plans/${detailPlanId}/match-rule`, detailPlanId !== null);
  const [memoRow, setMemoRow] = useAccountingStep<Row | null>(null);
  const status = useApiQuery<{ schemaReady: boolean; autoSyncEnabled: boolean; bankReady: boolean }>("/accounting/status", active);
  const enabled = status.data?.schemaReady === true;
  const accounts = useApiQuery<Source[]>("/accounting/bank-accounts", active && enabled && !upload && (bank || !!cardDetail));
  const cards = useApiQuery<Source[]>("/accounting/cards", active && enabled && !bank && !upload);
  const sources = bank ? accounts : cards;
  const validDates = !!from && !!to && to >= from && (Date.parse(to) - Date.parse(from)) / 86400000 < 200;
  const query = new URLSearchParams({ from, to, page: String(page), ...(source ? { source } : {}), ...(description ? { description } : {}) });
  if (oneOff || (bank && review)) query.set("review", oneOff ? "oneOff" : review);
  if(bank){
    for(const [label,range] of Object.entries(ranges)){
      if(range.from)query.set("min"+numericColumns[label],range.from);
      if(range.to)query.set("max"+numericColumns[label],range.to);
    }
    if(!oneOff && linked)query.set("linked",linked);
    if(oneOff && note)query.set("note",note);
  }
  if (dateSort === "asc") query.set("ascending", "true");
  if (!source && sourcesFilter.selected !== null) query.set(bank ? "accounts" : "cards", sourcesFilter.selected.join(",") || "0");
  if (bank && direction.selected !== null && direction.selected.length < 2) query.set("direction",direction.selected[0] ?? "NONE");
  if (!bank && cardStatus.selected !== null) query.set("statuses", cardStatus.selected.join(",") || "NONE");
  if (amount.from) query.set("minAmount", amount.from);
  if (amount.to) query.set("maxAmount", amount.to);
  const transactions = useApiQuery<Transactions>(`/accounting/${bank ? "bank" : "card"}-transactions?${query}`, active && enabled && !upload && validDates);
  const hintIds = bank ? transactions.data?.rows.map(r=>Number(r.id)).join(",") ?? "" : "";
  const hints = useApiQuery<{id:number;linked:{id:number;title:string}[];recommended:{id:number;title:string;paired?:boolean}[]}[]>(`/accounting/cash/bank-hints?ids=${hintIds}`, active && bank && !oneOff && !!hintIds);
  const uploads = useApiQuery<UploadRecord[]>("/accounting/card-uploads", active && enabled && management && !bank);
  const removed = useApiQuery<Row[]>("/accounting/card-transactions/removed", active && enabled && management && !bank);
  const issuerSelection = !bank && sourcesFilter.selected?.length
    ? ["BC","HANA"].find(code=>{
      const ids=cards.data?.filter(c=>c.issuer===code).map(c=>String(c.id))??[];
      return ids.length===sourcesFilter.selected?.length && ids.every(id=>sourcesFilter.selected?.includes(id));
    }) : undefined;
  const sourceOptions = (sources.data ?? []).map(item => ({
    value:String(item.id), label:`${bank ? item.bank_name : item.alias} · ${item.account_num_masked ?? item.card_num_masked ?? ""}`,
  }));
  function moveMonth(offset: -1 | 1) {
    const anchor = (to || from || defaultDates.to).slice(0, 7);
    const next = monthBounds(shiftMonth(anchor, offset));
    setFrom(next.from);
    setTo(next.to);
    setPage(1);
  }
  function renderHeader(label: string) {
    if(bank && numericColumns[label])return <TableColumnFilter label={label} amounts allowNegative={label==="거래후잔액"} value={ranges[label]??emptyColumnFilter} onChange={next=>{setRanges(prev=>({...prev,[label]:next}));setPage(1);}}/>;
    if(bank && ["적요","연결 계획","확인 사유"].includes(label)){
      const value=label==="적요"?descriptionDraft:label==="연결 계획"?linked:note;
      return <TableColumnFilter label={label} textSearch value={{...emptyColumnFilter,from:value}}
        onChange={({from})=>{
          if(label==="적요"){
            setDescriptionDraft(from);
            setDescription(from);
          } else if(label==="연결 계획") setLinked(from);
          else setNote(from);
          setPage(1);
        }} />;
    }
    switch (label) {
      case "거래일시": case "사용일":
        return <TableColumnFilter label={label} dates value={{
          ...emptyColumnFilter, from:from===defaultDates.from?"":from, to:to===defaultDates.to?"":to, sort:dateSort,
        }} onChange={next => {setFrom(next.from || defaultDates.from);setTo(next.to || defaultDates.to);setDateSort(next.sort);setPage(1);}} />;
      case "계좌": case "카드":
        return <TableColumnFilter label={label} value={sourcesFilter} options={sourceOptions}
          onChange={next => {setSourcesFilter(next);setPage(1);}} />;
      case "입출금":
        return <TableColumnFilter label={label} value={direction} options={bankDirections}
          onChange={next => {setDirection(next);setPage(1);}} />;
      case "상태":
        return <TableColumnFilter label={label} value={cardStatus} options={cardStatuses}
          onChange={next => {setCardStatus(next);setPage(1);}} />;
      case "거래 금액": case "순승인":
        return <TableColumnFilter label={label} amounts allowNegative={!bank} value={amount}
          onChange={next => {setAmount(next);setPage(1);}} />;
      default:return label;
    }
  }
  async function act(action: () => Promise<string>) { setBusy(true); setError(""); setMessage(""); try { setMessage(await action()); } catch (e) { setError(e instanceof Error ? e.message : "처리하지 못했습니다."); } finally { setBusy(false); } }
  return <div className="accounting-dashboard accounting-workspace accounting-office"><div className="accounting-layout accounting-single-layout">
    <main className="accounting-work-main accounting-live">
      {status.isError && <p role="alert" className="error">{status.error.message}</p>}
      {status.data && !enabled && <p role="alert">회계 DB 업데이트가 필요합니다.</p>}
      {upload ? <CardUpload enabled={enabled} /> : <>
        {!compactHeader && <header className="accounting-section-head"><div><h2>{bank ? "은행거래" : "카드내역"}</h2></div>{bank && <Link className="accounting-back" href="/accounting/plans">입출금 확인 →</Link>}</header>}
        {!bank && <nav className={sp.tabs} aria-label="카드 보기">
          <button aria-pressed={!analysis} onClick={()=>setAnalysis(false)}>카드내역</button>
          <button aria-pressed={analysis} onClick={()=>setAnalysis(true)}>지출 분석</button>
        </nav>}
        {!bank && analysis ? <Spending cards={cards.data ?? []} enabled={active && enabled}/> : <>
        <div className="accounting-filter-bar accounting-filter-spaced">
          <div className={bank ? "accounting-source-field bank-source-field" : "accounting-source-field"}>
            <label htmlFor={sourceId}>{bank ? "조회 계좌" : "조회 카드"}</label>
            <select id={sourceId} value={issuerSelection || source || (sourcesFilter.selected === null ? "" : "multiple")} onChange={event => {
              setSourcesFilter({...emptyColumnFilter,selected:["BC","HANA"].includes(event.target.value) ? (cards.data??[]).filter(c=>c.issuer===event.target.value).map(c=>String(c.id)) : event.target.value ? [event.target.value] : null});
              setPage(1);
            }}>
              <option value="">전체 {bank ? "계좌" : "카드"} ({sources.data?.length ?? 0})</option>
              {!bank && <IssuerOptions/>}
              {!issuerSelection && sourcesFilter.selected !== null && !source && <option value="multiple" disabled>선택 {sourcesFilter.selected.length}개</option>}
              {sources.data?.map(s => <option key={s.id} value={s.id}>{bank ? s.bank_name : s.alias} · {s.account_num_masked ?? s.card_num_masked}</option>)}
            </select>
          </div>
          {bank && !oneOff && <label>확인 여부<select value={review} onChange={e=>{setReview(e.target.value);setPage(1);}}><option value="">전체</option><option value="checked">확인</option><option value="pending">미확인</option></select></label>}
          <form className="bank-description-search" onSubmit={event => {
            event.preventDefault();
            setDescription(descriptionDraft.trim());
            setPage(1);
          }}>
            <label htmlFor={searchId}>{searchLabel}</label>
            <SearchField id={searchId} maxLength={200}
              placeholder={oneOff ? "적요 또는 확인 사유" : bank ? "예: BMW, 건강보험" : "가맹점명"} value={descriptionDraft}
              onValueChange={value => {
                setDescriptionDraft(value);
                if (!value) { setDescription(""); setPage(1); }
              }} />
          </form>
          <AccountingMonthNavigation label="조회 기간" onMove={moveMonth}>
            <div className="accounting-date-range">
              <label>시작일<input type="date" value={from} onChange={e => { setFrom(e.target.value); setPage(1); }} /></label>
              <label>종료일<input type="date" value={to} onChange={e => { setTo(e.target.value); setPage(1); }} /></label>
            </div>
          </AccountingMonthNavigation>
          {!bank && <div className="card-upload-actions">
            <button className="accounting-history-toggle" aria-expanded={management} onClick={() => setManagement(v => !v)}>
              <History /><span className="history-toggle-label">
                <span style={{visibility:management?"hidden":"visible"}}>업로드·삭제 관리</span>
                <span style={{visibility:management?"visible":"hidden"}}>관리 닫기</span>
              </span>
            </button>
            <Link className="accounting-primary-link" href="/accounting/cards/upload"><Upload />카드내역 업로드</Link>
          </div>}
        </div>
        {oneOff && <p className="cash-muted">계획 없이 확인 완료한 일회성 거래를 적요와 확인 사유로 찾아볼 수 있습니다.</p>}
        {sources.isError && <p role="alert" className="error">{sources.error.message}</p>}
        {bank && !oneOff && <div className="accounting-filter-bar accounting-filter-actions"><button disabled={busy || !enabled || transactions.isFetching || !status.data?.bankReady} onClick={() => void act(async () => { const r = await api<{ count: number }>("/accounting/bank-accounts/refresh", { method: "POST" }); return `${r.count}개 계좌를 확인했습니다.`; })}>새로고침</button><button disabled={busy || !status.data?.bankReady || !source || !validDates} onClick={() => void act(async () => { const r = await api<Result>("/accounting/bank-transactions/sync", { method: "POST", body: JSON.stringify({ accountId: Number(source), from, to }) }); return formatResult(r); })}>{busy ? "수집 중…" : "선택 계좌·기간 수집"}</button><small>{source ? `마지막 수집 ${minute(accounts.data?.find(a => String(a.id) === source)?.last_sync_at)}` : "계좌를 선택하면 해당 기간을 수집할 수 있습니다."}</small></div>}
        {bank && accounts.data?.filter(a => a.last_sync_error).map(a => <p key={a.id} role="alert" className="error">{a.bank_name}: {a.last_sync_error}</p>)}
        {!validDates && <p className="error" role="alert">조회 기간을 200일 이내로 선택해주세요.</p>}
        {error && <p role="alert" className="error">{error}</p>}{message && <p role="status" className="accounting-result">{message}</p>}
        {management && !bank && <section className="accounting-management"><h3><History />업로드 이력</h3><p>신규·갱신 내역만 되돌립니다. 중복 거래는 유지됩니다. 기존 파일은 현재 내역 제거만 지원합니다. 이후 변경되거나 장부에 연결된 거래가 있으면 전체 되돌리기를 중단합니다.</p>{uploads.isError && <p className="error">{uploads.error.message}</p>}{uploads.data?.map(u => <div className="upload-history-row" key={u.id}><FileSpreadsheet /><div><strong>{u.filename}</strong><small>{minute(u.created_at)} · 신규 {u.inserted_count} · 갱신 {u.updated_count}</small></div><button disabled={busy || u.status !== "APPLIED"} onClick={() => { if (!window.confirm(u.legacy_baseline ? `${u.filename}의 현재 거래를 목록에서 제거할까요? 제거한 거래에서 복원할 수 있습니다.` : `${u.filename} 업로드의 신규·갱신 내역을 되돌릴까요?`)) return; void act(async () => { const r = await api<{ count: number }>(`/accounting/card-uploads/${u.id}/rollback`, { method: "POST" }); return `${r.count}건을 되돌렸습니다.`; }); }}><Undo2 />{u.status === "APPLIED" ? (u.legacy_baseline ? "파일 내역 제거" : "전체 되돌리기") : "되돌림 완료"}</button></div>)}{uploads.data?.length === 0 && <p>이력 기능 적용 후 업로드한 파일이 없습니다. 이전 거래는 목록에서 개별 제거할 수 있습니다.</p>}
          <h3><Trash2 />제거한 거래</h3>{removed.isError && <p className="error">{removed.error.message}</p>}{removed.data?.map(r => <div className="upload-history-row" key={r.id}><CreditCard /><div><strong>{r.merchant_name}</strong><small>{r.alias} · {r.approval_date} · {money(r.net_approval_amount)}</small></div><button disabled={busy} onClick={() => void act(async () => { await api(`/accounting/card-transactions/${r.id}/restore`, { method: "POST" }); return "거래를 복원했습니다."; })}><Undo2 />복원</button></div>)}{removed.data?.length === 0 && <p>제거한 거래가 없습니다.</p>}
        </section>}
        {bank && hints.isError && <p className="cash-muted">계획 연결·추천 표시를 불러오지 못했습니다. 거래 내역은 정상 조회할 수 있습니다.</p>}
        {transactions.isError && <p role="alert" className="error">{transactions.error.message}</p>}{(status.isPending || (transactions.isPending && enabled && validDates)) && <AccountingLoader centered />}
        {transactions.data && validDates && <>
          <div className="accounting-totals">{bank && description && <span>‘{description}’ 검색 결과</span>}<span>{transactions.data.total.toLocaleString()}건</span>{bank ? <><span>입금 <strong className="money-in">{money(transactions.data.summary.depositAmount)}</strong></span><span>출금 <strong>{money(transactions.data.summary.withdrawAmount)}</strong></span></> : <><span>순승인 합계 <strong>{money(transactions.data.summary.netAmount)}</strong></span>{transactions.data.summary.billedAmount != null && <span>청구금액 합계 <strong>{money(transactions.data.summary.billedAmount)}</strong></span>}</>}</div>
          <div className="accounting-table-scroll"><AccountingRecordTable largeTextCardsUntil={bank ? 1239 : 1759} primary={bank ? (oneOff ? [0,3,4,5,8] : [0,3,5,6,8]) : [0,2,3,6,12]} className={bank?"bank-dense-table":undefined}><thead><tr>{(bank ? ["거래일시", "입출금", "계좌", "적요", ...(!oneOff?["연결 계획"]:[]), "입금", "출금", "거래후잔액", ...(oneOff ? ["확인 사유"] : []), "메모"] : ["사용일", "카드", "가맹점", "순승인", "순매입", "청구금액", "상태", "청구월", "결제일", "결제계좌", "청구확정", "비고", "청구정보", ...(management ? ["관리"] : [])]).map(h => <th key={h} scope="col">{renderHeader(h)}</th>)}</tr></thead><tbody>{transactions.data.rows.map(r => <tr key={r.id}>{bank ? <><td><time>{minute(r.trans_at)}</time></td><td>
            <span className={Number(r.deposit_amount) > 0 ? "money-in" : undefined}>{Number(r.deposit_amount) > 0 ? "입금" : "출금"}</span>
          </td><td>{r.bank_name}</td><td className="finance-description">
            <div className="bank-description-layout">
              <div>{r.description || r.counterparty_text || "—"}{r.description && r.counterparty_text && r.counterparty_text!==r.description && <small className="finance-subtext">거래처/입금자 · {r.counterparty_text}</small>}{r.user_memo && <small className="finance-subtext bank-user-memo">{r.user_memo}</small>}</div>
            </div>
          </td>{!oneOff&&<td className="bank-links">{hints.data?.find(h=>h.id===Number(r.id))?.linked.map(p=><button type="button" onClick={()=>setDetailPlanId(p.id)} className="bank-plan-hint linked" key={`linked-${p.id}`}>연결 · {p.title}</button>)}{hints.data?.find(h=>h.id===Number(r.id))?.recommended.slice(0,2).map(p=><small className="bank-plan-hint recommended" key={`recommended-${p.id}`}>추천 후보 · {p.title}{p.paired && " · 2건 합산"}</small>)}</td>}<td className="number money-in">{Number(r.deposit_amount) ? money(r.deposit_amount) : "—"}</td><td className="number">{Number(r.withdraw_amount) ? money(r.withdraw_amount) : "—"}</td><td className="number">{money(r.balance_after)}</td>{oneOff && <td className="finance-description">{r.review_note || "—"}<small>{minute(r.reviewed_at)}</small></td>}<td className="bank-memo-cell"><button type="button" className="bank-memo-action" onClick={() => setMemoRow(r)}>{r.user_memo ? "메모 수정" : "메모 추가"}</button></td></> : <><td>{r.approval_date}{r.date_basis==="결제일"&&<small className="finance-subtext">결제일 기준</small>}</td><td><div className="finance-table-source"><Mark code={r.issuer} /><span>{r.alias}<small>{r.card_num_masked}</small></span></div></td><td className="finance-description">{r.merchant_name}</td><td className="number">{money(r.net_approval_amount)}</td><td className="number">{money(r.net_purchase_amount)}</td><td className="number">{money(r.billed_amount)}</td><td><span className="finance-status">{r.approval_status}</span>{r.purchase_status && <small className="finance-subtext">{r.purchase_status}</small>}</td><td>{String(r.billing_month ?? "").slice(0, 7) || "—"}</td><td>{r.payment_date || "—"}</td><td>{r.payment_account || "미지정"}</td><td>{r.certainty === "CONFIRMED" ? "확정" : "미확정"}</td><td>{r.cash_memo || "—"}</td><td><button onClick={() => setCardDetail(r)}>수정</button>
            {(r.research_expense_id || Number(r.research_eligible) === 1) ? (
              <Link className="finance-subtext" href={"/research-notes?tab=costs&card=" + r.id}>
                {r.research_expense_id ? "연구비 보기" : "연구비 등록"}
              </Link>
            ) : null}
          </td>{management && <td><button className="finance-remove" disabled={busy} onClick={() => { if (!window.confirm("이 거래를 목록에서 제거할까요? 제거한 거래에서 복원할 수 있습니다.")) return; void act(async () => { await api(`/accounting/card-transactions/${r.id}`, { method: "DELETE" }); return "거래를 제거했습니다. 관리 화면에서 복원할 수 있습니다."; }); }}><Trash2 />제거</button></td>}</>}</tr>)}</tbody></AccountingRecordTable>{!transactions.data.total && <div className="finance-empty">{bank ? <Landmark /> : <CreditCard />}<strong>{oneOff ? "조건에 맞는 일회성 거래가 없습니다." : "조건에 맞는 내역이 없습니다."}</strong>{!oneOff && <span>{bank ? "수집 완료 후 자동으로 반영됩니다." : "카드내역 파일을 업로드하면 여기에 표시됩니다."}</span>}{!bank && <Link href="/accounting/cards/upload">카드내역 업로드 →</Link>}</div>}</div>
          {transactions.data.total > 50 && <div className="accounting-pagination list-pagination"><button disabled={page <= 1 || busy} onClick={() => setPage(p => p - 1)}>이전</button><span>{page} / {Math.ceil(transactions.data.total / 50)}</span><button disabled={page * 50 >= transactions.data.total || busy} onClick={() => setPage(p => p + 1)}>다음</button></div>}
        </>}
        {bank && !oneOff && <BankCollectionHelp accounts={accounts.data} />}
        </>}
      </>}
    </main></div>{detailPlanId !== null && <CashDialog title="입출금 상세" onClose={()=>setDetailPlanId(null)}>
      {detail.data ? <CashPlanDetail plan={detail.data.plan} initialTab="confirm" onSaved={()=>setDetailPlanId(null)}/>
        : detail.isError ? <p role="alert">{detail.error.message}</p> : <AccountingLoader/>}
    </CashDialog>}{memoRow && <BankMemoEditor row={memoRow} onClose={() => setMemoRow(null)} onSaved={() => { setMemoRow(null); void transactions.refetch(); }} />}{cardDetail && <CardCashEditor row={cardDetail} accounts={accounts.data ?? []} onClose={() => setCardDetail(null)} onSaved={() => { setCardDetail(null); void transactions.refetch(); }} />}</div>;
}

function BankMemoEditor({ row, onClose, onSaved }: { row: Row; onClose: () => void; onSaved: () => void }) {
  const previousMemo = String(row.user_memo ?? "");
  const [memo, setMemo] = useState(previousMemo);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <CashDialog title="은행거래 메모" onClose={() => { if (!busy) onClose(); }}>
    <form className="cash-form" onSubmit={async e => {
      e.preventDefault();
      setBusy(true);
      setError("");
      try {
        await api(`/accounting/bank-transactions/${row.id}/memo`, { method: "PUT", body: JSON.stringify({ memo, previousMemo }) });
        onSaved();
      } catch (e) {
        setError(e instanceof Error ? e.message : "메모를 저장하지 못했습니다.");
      } finally { setBusy(false); }
    }}>
      <p>{minute(row.trans_at)} · {row.description || row.counterparty_text || "은행거래"}</p>
      <div className="cash-form-grid"><label className="wide">메모<textarea rows={4} maxLength={1000} value={memo} disabled={busy} onChange={e => setMemo(e.target.value)} /></label></div>
      {error && <p role="alert" className="cash-error">{error}</p>}
      <footer><button className="cash-create" disabled={busy || memo.trim() === previousMemo}>{busy ? "저장 중…" : "저장"}</button></footer>
    </form>
  </CashDialog>;
}

function CardCashEditor({ row, accounts, onClose, onSaved }: { row: Row; accounts: Source[]; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({ billingMonth: String(row.billing_month ?? "").slice(0, 7), paymentDate: String(row.payment_date ?? ""), accountId: String(row.cash_account_id ?? ""), certainty: String(row.certainty ?? "ESTIMATED"), memo: String(row.cash_memo ?? "") });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const eligible = accounts.filter(a => row.issuer === "BC" ? ["IBK", "003", "3"].includes(a.bank_code ?? "") || /기업/.test(a.bank_name ?? "") : ["HANA", "081", "81"].includes(a.bank_code ?? "") || /하나/.test(a.bank_name ?? ""));
  const field = (key: keyof typeof form, value: string) => setForm(f => ({ ...f, [key]: value }));
  return <CashDialog title="카드 사용내역 청구정보" onClose={onClose} closeDisabled={busy}><form className="cash-form" onSubmit={async e => {
    e.preventDefault(); setBusy(true); setError("");
    try { await api(`/accounting/card-transactions/${row.id}/cash-details`, { method: "PUT", body: JSON.stringify({ ...form, billingMonth: form.billingMonth ? `${form.billingMonth}-01` : null, paymentDate: form.paymentDate || null, accountId: form.accountId ? Number(form.accountId) : null, version: Number(row.cash_version ?? 0) }) }); onSaved(); }
    catch (e) { setError(e instanceof Error ? e.message : "저장하지 못했습니다."); } finally { setBusy(false); }
  }}><p>{row.date_basis==="결제일"?"결제일 ":""}{row.approval_date} · {row.merchant_name} · {money(row.net_approval_amount)}</p><fieldset disabled={busy}><div className="cash-form-grid"><label>청구월<input type="month" min="2000-01" max="2100-12" required={form.certainty === "CONFIRMED"} value={form.billingMonth} onChange={e => field("billingMonth", e.target.value)} /></label><label>결제일<input type="date" min="2000-01-01" max="2100-12-31" required={form.certainty === "CONFIRMED"} value={form.paymentDate} onChange={e => field("paymentDate", e.target.value)} /></label><label>결제계좌<select required={form.certainty === "CONFIRMED"} value={form.accountId} onChange={e => field("accountId", e.target.value)}><option value="">미지정</option>{eligible.map(a => <option key={a.id} value={a.id}>{a.alias} · {a.account_num_masked}</option>)}</select></label><label>청구확정 여부<select value={form.certainty} onChange={e => field("certainty", e.target.value)}><option value="ESTIMATED">미확정</option><option value="CONFIRMED">확정</option></select></label><label className="wide">비고<textarea maxLength={2000} value={form.memo} onChange={e => field("memo", e.target.value)} /></label></div></fieldset><p className="cash-guidance">하나카드 보안 명세서를 저장하면 이달 청구 합계가 카드 결제예정에 자동 반영됩니다.</p>{error && <p role="alert" className="cash-error">{error}</p>}<footer><button className="cash-create" disabled={busy}>{busy ? "저장 중…" : "저장"}</button></footer></form></CashDialog>;
}

function CardUpload({ enabled }: { enabled: boolean }) {
  const [issuer, setIssuer] = useState("BC"); const [files, setFiles] = useState<File[]>([]); const [preview, setPreview] = useState<Preview | null>(null); const [saved, setSaved] = useState<(Result & { bill?: Preview["bill"] }) | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [register,setRegister]=useState(false);
  const newCards=preview?.newCards??[];
  const reset = () => { setRegister(false); setPreview(null); setSaved(null); setError(""); };
  async function process(commit: boolean) { setBusy(true); setError(""); try { if (!files.length) throw new Error("파일을 선택해주세요."); if (files.some(file => file.size > 5 * 1024 * 1024)) throw new Error("파일은 최대 5MB입니다."); const body = new FormData(); for (const file of files) body.append("file", file); body.append("issuer", issuer); if (commit) { if (!preview) throw new Error("파일을 먼저 확인해주세요."); body.append("fileHash", preview.fileHash); if(register) for(const number of newCards) body.append("newCards",number); const result = await api<Result>("/accounting/card-import/commit", { method: "POST", body }); setSaved({ ...result, bill: preview.bill }); setPreview(null); } else { setPreview(null); setPreview(await api<Preview>("/accounting/card-import/preview", { method: "POST", body })); } } catch (e) { setError(e instanceof Error ? e.message : "업로드에 실패했습니다."); } finally { setBusy(false); } }
  return <><Link className="accounting-back" href="/accounting/cards"><ArrowLeft />카드내역으로</Link><header className="accounting-section-head"><div><h2><Upload />카드내역 업로드</h2></div></header>
    {saved ? <div className="finance-upload-success"><Check /><h3>저장했습니다.</h3><p>{formatResult(saved)}</p>
      {saved.bill && <p>출금 계획 1건 반영 · {saved.bill.plannedDate} · {issuer === "BC" ? "BC카드" : "하나카드"} <strong>{money(saved.bill.amount)}</strong> · <Link href="/accounting/plans">입출금 계획 보기</Link></p>}<Link className="accounting-primary-link" href="/accounting/cards">카드내역 보기</Link><button onClick={() => { reset(); setFiles([]); }}>다른 파일 올리기</button></div> : <>
      <div className="finance-upload-fields">
        <label>카드사<select disabled={busy} value={issuer} onChange={e => { setIssuer(e.target.value); reset(); setFiles([]); }}>
          <option value="BC">BC카드</option><option value="HANA">하나카드</option>
        </select></label>
        <FilePicker title="카드내역 파일" accept=".pdf,.html,.htm,.xls,.xlsx" multiple disabled={busy}
          names={files.map(file => file.name)} onFiles={selected => {
            const pdfBatch = selected.every(file => /\.pdf$/i.test(file.name));
            if (!pdfBatch && selected.length > 1) {
              setError("BC 명세서 PDF만 여러 개 선택할 수 있습니다.");
              return;
            }
            const next = pdfBatch && files.every(file => /\.pdf$/i.test(file.name))
              ? [...files, ...selected.filter(file => !files.some(previous =>
                  previous.name === file.name && previous.size === file.size && previous.lastModified === file.lastModified))]
              : selected;
            if (next.length > 10) { setError("PDF는 최대 10개까지 선택할 수 있습니다."); return; }
            if (pdfBatch) setIssuer("BC");
            if (/\.html?$/i.test(selected[0].name)) setIssuer("HANA");
            setFiles(next);
            reset();
          }}>
          BC 명세서 PDF는 함께 또는 하나씩 추가 선택 · 하나카드 보안메일 HTML · 엑셀 · 파일당 5MB
        </FilePicker>
      </div>
      {files.length > 0 && files.every(file => /\.pdf$/i.test(file.name)) && <section aria-label="선택한 명세서">
        <strong>선택한 명세서 {files.length}개</strong>
        <ul>{files.map((file, index) => <li key={index}>{file.name} <button type="button" disabled={busy}
          aria-label={file.name + " 선택 해제"} onClick={() => { setFiles(files.filter((_, i) => i !== index)); reset(); }}>선택 해제</button></li>)}</ul>
      </section>}
      {error && <p className="error" role="alert">{error}</p>}{busy && <LoadingIndicator compact label="파일을 처리하는 중" />}
      {newCards.length>0 && <section className="finance-upload-fields" aria-label="미등록 카드">
        <strong>처음 보는 {issuer==="HANA"?"하나카드":"BC카드"} {newCards.length}장</strong>
        <div>{newCards.map(number=><div key={number}>{number}</div>)}</div>
        <span>카드번호를 확인하세요. 기존 카드와 합치지 않고 명세서를 저장할 때 함께 등록합니다.</span>
        <button type="button" aria-pressed={register} disabled={busy} onClick={()=>setRegister(!register)}>
          {register?"등록 선택 취소":"신규카드 등록"}
        </button>
        <span role="status">{register?"등록 선택 완료 · 아래에서 내역을 저장하세요.":"신규카드 등록을 선택해야 저장할 수 있습니다."}</span>
      </section>}
      {preview?.bill && <p className="cash-guidance">명세서 원결제일 {preview.bill.statementDate} · 입출금 계획에는 {preview.bill.plannedDate} {issuer === "BC" ? "BC카드" : "하나카드"} 결제예정 {money(preview.bill.amount)}으로 반영됩니다.</p>}
      {preview?.departments && <ul>{Object.entries(preview.departments).map(([department, amount]) =>
        <li key={department}>부서 {department} · {money(amount)}</li>
      )}</ul>}
      {preview && <><div className="accounting-totals"><strong>전체 {preview.total}건</strong><span>{formatResult(preview)}</span><strong>{money(preview.netAmount)}</strong></div><p>처음 {preview.rows.length}건 미리보기입니다. 저장은 파일 전체에 적용됩니다.</p><div className="accounting-table-scroll"><AccountingRecordTable primary={[1,2,3]}><thead><tr><th>카드</th><th>사용일</th><th>가맹점</th><th>금액</th><th>반영</th></tr></thead><tbody>{preview.rows.map((r, i) => <tr key={i}><td>{r.cardNumber}</td><td>{r.date}</td><td>{r.merchant}</td><td className="number">{money(r.amount)}</td><td>{({ NEW: "신규", UPDATE: "갱신", UNCHANGED: "중복" } as Record<string, string>)[r.status]}</td></tr>)}</tbody></AccountingRecordTable></div></>}
      <div className="finance-upload-actions"><button className="primary" disabled={!enabled || !files.length || busy || (newCards.length>0 && !register)} onClick={() => void process(!!preview)}>{preview ? <Check /> : <FileSpreadsheet />}{preview ? register ? "신규카드와 내역 저장" : "확인한 내역 저장" : "파일 내용 확인"}</button></div>
    </>}
  </>;
}

function IssuerOptions(){
  return <><option value="BC">BC카드 전체</option><option value="HANA">하나카드 전체</option></>;
}
const spendGroups = [
  ["운송비", /택배|퀵서비스|퀵배송|퀵로지|용달|화물|특송|로젠|한진택배|대한통운|경동물류|경동합동|일양로지스|우체국소포|배송비|운송비|DHL|FEDEX/i],
  ["레저", /골프|컨트리\s*클럽|컨트리구락부|스크린골|시네마|메가박스|CGV|극장|영화관|볼링|당구|노래연습장|노래방|테마파크|놀이공원|뮤지컬|박물관|레저|레져|실크밸리|낚시|피싱/i],
  ["차량정비", /타이어|카센[타터]|자동차.*(공업|정비|수리|검사)|차량정비|오토큐|애니오토|블루핸즈|현대써비스|현대서비스|스피드메이트|공임나라|모터스|덴트|광택|카서비스|엔진오일|판금|휠얼라인/],
  ["차량·교통", /하이패스|차지비|주유|석유|충전|주차|택시|철도|고속도로|통행료|렌터카|자동차|세차|파킹|한울에너지|랜스타오일|자연에너지|도로공사|모빌리티|에쓰오일|오일뱅크|카카오\s*T\s*대리|하이플러스|비케이에너지|KH에너지|에스제이에너지/i],
  ["식사·카페", /쿠팡이츠|청담미역|만다복|단팥빵|묵밥|불백|곤드레밥|식당|급식|커피|카페|치킨|국밥|한식|분식|갈비|삼겹|순대|김밥|버거|밥집|해장|국수|중화|식품|베이커리|김치|찌개|우동|칼국|냉면|초밥|샤브|도시락|맥도날드|스타벅스|파리바게|봄봄|배달|디저트|제과|피자|족발|푸드|짬뽕|짬봉|반점|중식|차이나|락차이|양꼬치|장어|횟집|봉포회가|일만수산|참치|매운탕|코다리|생선구이|해물|낙지|해산물|쭈꾸미|복랭삼|거궁송도|맛사랑|돈소금|설렁탕|감자탕|추어탕|곰탕|삼계탕|두부|만두|면옥|쌀국수|우렁|한우|화로|구이|고깃집|고기집|뒷고기|곱창|갈매기살|송도갈매기|스테이크|오리고기|닭강정|닭볶음|떡집|떡볶이|돈까스|돈카츠|스시|라멘|덮밥|정식|쌈밥|들밥|백반|식탁|맛집|양식당|파스타|샌드위치|샐러드|브런치|토스트|빵집|빵방|다방|투썸|더벤티|이디야|엔제리너스|할리스|빽다방|공차|배스킨|뚜레쥬르|베이글|할매집|맷돌로만|롯데리아|COFFEE|CAFE|BAKERY/i],
  ["쇼핑·물품", /마트|코오롱인더스트리.*FnC|편의점|쿠팡|네이버|다이소|이마트|세븐일레븐|지에스25|GS25|CU |씨유|코스트코|문구|철물|상사|공구|유통|스토어|전자상가|11번가|옥션|지마켓|G마켓|TAOBAO|정육점|지에스\(GS\)25|그립\(Grip\)|볼트|타올/i],
  ["출장·숙박", /호텔|모텔|숙박|야놀자|여기어때|항공|에어비앤비|여행|리조트|펜션|아고다|콘도/],
  ["통신·정기비", /SMS이용요금|메시지|통신|텔레콤|SKT|연회비|보험|인터넷|도시가스|한국전력|OPENAI|GOOGLE|MICROSOFT|AWS|ADOBE|유플러스|KT유선/i],
  ["기타", /.*/]
] as const;
type SpendRow={merchant:string;periodMonth:number;cardId:number;qty:number;spend:number};
function Spending({cards,enabled}:{cards:Source[];enabled:boolean}){
  const [year,setYear]=useState(Number(seoulToday().slice(0,4)));
  const [month,setMonth]=useAccountingStep(0);
  const [card,setCard]=useState("");
  const data=useApiQuery<SpendRow[]>("/accounting/card-spending?year="+year,enabled);
  const rows=(data.data??[]).filter(r=>!card||String(r.cardId)===card||cards.some(c=>c.id===r.cardId&&c.issuer===card));
  const groups=spendGroups.map(([name])=>({name,total:0,count:0,shops:new Map<string,number>()}));
  const months=Array<number>(12).fill(0);
  let total=0,count=0;
  for(const r of rows){
    const amount=Number(r.spend);
    months[r.periodMonth-1]+=amount;
    if(month&&Number(r.periodMonth)!==month)continue;
    const group=groups[spendGroups.findIndex(([,pattern])=>pattern.test(r.merchant.replace(/\s+/g," ")))];
    total+=amount;count+=Number(r.qty);
    group.total+=amount;group.count+=Number(r.qty);
    group.shops.set(r.merchant,(group.shops.get(r.merchant)??0)+amount);
  }
  const max=Math.max(1,...months.map(Math.abs));
  const palette=["#2596a6","#ac699c","#bd6541","#477dc5","#119583","#d99036","#9368bf","#cc647a","#8896a9"];
  const positive=groups.reduce((sum,g)=>sum+Math.max(0,g.total),0);
  let cursor=0;
  const ranked=groups.map((g,i)=>({...g,color:palette[i]})).sort((a,b)=>b.total-a.total);
  const stops=ranked.map(g=>{
    const start=cursor;
    cursor+=Math.max(0,g.total)*100/(positive||1);
    return g.color+" "+start+"% "+cursor+"%";
  });
  function stepMonth(delta:number){
    const next=month ? month+delta : delta>0 ? 1 : 12;
    if(next<1 || next>12) setYear(year+delta);
    setMonth(next<1?12:next>12?1:next);
  }
  const peak=months.indexOf(Math.max(...months))+1;
  return <section className={sp.report}>
    <div className={sp.filters}>
      <div className={sp.year}>
      <button disabled={year<=1900} onClick={()=>setYear(year-1)} aria-label="이전 연도">‹</button>
      <strong>{year}년</strong>
      <button disabled={year>=9998} onClick={()=>setYear(year+1)} aria-label="다음 연도">›</button>
      </div>
      <div className={sp.year}>
      <button aria-label="이전 월" disabled={year===1900&&month===1} onClick={()=>stepMonth(-1)}>‹</button>
      <select aria-label="분석 기간" value={month} onChange={e=>setMonth(Number(e.target.value))}>
        <option value={0}>연간 전체</option>{months.map((_,i)=><option key={i} value={i+1}>{i+1}월</option>)}
      </select>
      <button aria-label="다음 월" disabled={year===9998&&month===12} onClick={()=>stepMonth(1)}>›</button>
      </div>
      <select aria-label="분석 카드" value={card} onChange={e=>setCard(e.target.value)}>
        <option value="">전체 카드</option><IssuerOptions/>{cards.map(c=><option key={c.id} value={c.id}>{c.issuer} · {c.card_num_masked?.slice(-4)}</option>)}
      </select>
    </div>
    <p>청구월 기준 · 청구월이 없으면 승인월, 청구액이 없으면 순매입액 또는 순승인액으로 집계합니다.</p>
    {data.isError?<p role="alert">{data.error.message}</p>:!data.data?<AccountingLoader/>:!rows.length?<p>이 연도에 등록된 카드내역이 없습니다.</p>:<>
      <div key={[year,month,card].join(":")} className={sp.metrics}>
        <div><span>{month?month+"월":"연간"} 지출 · {count.toLocaleString()}건</span><strong>{money(total)}</strong></div>
        <div><span>가장 큰 지출 · {count?ranked[0].name:"—"}</span><strong>{money(ranked[0].total)}</strong></div>
        <div><span>연중 최대 · {peak}월</span><strong>{money(months[peak-1])}</strong></div>
      </div>
      <div className={sp.charts}>
        <div className={sp.panel}>
          <h3>항목별 비중</h3>
          <div key={[year,month,card].join(":")} className={sp.ring} aria-hidden style={{background:positive?"conic-gradient("+stops.join(",")+")":"var(--line)"}}>
            <strong>{month?month+"월":year+"년"}</strong>
          </div>
          {ranked.map(g=><div className={sp.legend} key={g.name}>
            <span><em style={{background:g.color}}/>{g.name}</span>
            <b>{positive?(Math.max(0,g.total)*100/positive).toFixed(1)+"%":"—"}</b>
          </div>)}
          {ranked.some(g=>g.total<0)&&<p>비중은 순지출이 양수인 항목만 계산합니다.</p>}
        </div>
        <div className={sp.panel}>
          <h3>월별 지출</h3>
          <p>월을 선택하면 상세 내역이 바뀝니다. 다시 누르면 연간으로 돌아갑니다.</p>
          {months.map((v,i)=><button className={sp.bar} key={i} aria-pressed={month===i+1} onClick={()=>setMonth(month===i+1?0:i+1)}>
            <span>{i+1}월</span><span><i style={{width:Math.abs(v)/max*100+"%"}}/></span><b>{money(v)}</b>
          </button>)}
        </div>
      </div>
      <h3>항목별 상세</h3>
      <p>가맹점명으로 자동 분류합니다. 각 항목을 열어 가맹점별 금액을 확인하세요.</p>
      {ranked.map(g=><details key={g.name+year+month+card}>
        <summary><em style={{background:g.color}}/>{g.name} · {g.count}건 <strong>{money(g.total)}</strong></summary>
        {!g.count&&<p>이 항목에 거래가 없습니다.</p>}
        {[...g.shops].sort((a,b)=>b[1]-a[1]).map(([name,v])=><div key={name}><span>{name}</span><b>{money(v)}</b></div>)}
      </details>)}
    </>}
  </section>
}
