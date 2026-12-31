"use client";
import {taxLabel} from "@/lib/equipment";

import { useAccountingStep } from "./use-accounting-step";
import { AccountingRecordTable } from "./accounting-record-table";

import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { useApiQuery } from "@/lib/use-api-query";
import { api } from "@/lib/api";
import { invoiceMoney, type InvoiceSource } from "@/lib/tax-invoices";
import { purchaseDescription, purchaseDocument, purchasePaymentStatus, type PurchaseInvoice } from "@/lib/purchase-invoices";
import type { CashAccount } from "@/lib/cash-planning";
import { AccountingLoader } from "./loading-indicator";
import { InvoiceDetail } from "./invoice-detail";
import { useOfficeTabActive } from "./office-tab-context";
import { PurchaseBankPicker } from "./counterparty-ledger";
import { CashDialog } from "./cash-dialog";
import { PlanEditor } from "./cash-workspace";

export function PurchaseInvoiceDetail({ id,onBack }: { id: string;onBack:()=>void }) {
  const query = useApiQuery<PurchaseInvoice>(`/accounting/counterparty-ledger/purchase-invoices/${id}`);
  const source = useApiQuery<InvoiceSource>(`/accounting/counterparty-ledger/purchase-invoices/${id}/source`, !!query.data);
  const active = useOfficeTabActive();
  const [linking, setLinking] = useAccountingStep(false);
  const invoice = query.data;
  const document = invoice && source.data ? purchaseDocument(invoice, source.data) : null;
  return <>
    <header className="cash-page-heading cash-plan-heading tax-page-heading"><h2 className="tax-page-title">매입 증빙 상세</h2><button type="button" className="tax-back" onClick={onBack}><ArrowLeft size={16} />목록으로</button></header>
    {query.isLoading && <AccountingLoader label="매입 증빙을 불러오는 중" />}
    {query.isError && <p role="alert">{query.error.message} <button onClick={() => void query.refetch()}>다시 불러오기</button></p>}
    {invoice && <>
      <section className="purchase-payment-summary">
       <strong>{taxLabel(invoice.tax_type)}</strong><span>{invoice.date} · {invoice.counterparty} · {invoice.purchase_approval}</span>
       <span>공급가액 {invoiceMoney(Number(invoice.amount)-Number(invoice.vat))} · 세액 {invoiceMoney(invoice.vat)}</span>
       {invoice.original_purchase_id&&<span>기존 원장 연결 완료</span>}
       {Number(invoice.tax_type)===1&&!!Number(invoice.vat)&&<select aria-label="매입세액 공제 여부" disabled={query.isFetching}
         value={Number(invoice.deductible)?"yes":Number(invoice.deduction_reviewed)?"no":""}
         onChange={async e=>{
          try{await api("/accounting/equipment/deduction",{method:"POST",body:JSON.stringify({id:invoice.id,version:invoice.version,deductible:e.target.value==="yes"})});await query.refetch();}
          catch(err){alert((err as Error).message);}
         }}><option value="" disabled>공제 미확인</option><option value="yes">공제</option><option value="no">불공제</option></select>}
      </section>
      <div className="cash-actions invoice-actions">
        <a href="https://www.hometax.go.kr/" target="_blank" rel="noopener noreferrer">홈택스 열기 ↗</a>
        {!invoice.card_transaction_id && !Number(invoice.plan_paid) && <button onClick={() => setLinking(true)}>{invoice.purchase_bank_id ? "출금 연결 변경 / 해제" : "출금 찾아 연결"}</button>}
        <button disabled={!document} onClick={() => window.print()}><Printer size={16} />인쇄 / PDF 저장</button>
      </div>
      <section className="purchase-payment-summary" aria-label="지급 확인 내역">
        <span className={`tax-badge ${purchasePaymentStatus(invoice) !== "출금 미확인" ? "transmitted" : "unknown"}`}>{purchasePaymentStatus(invoice)}</span>
        {invoice.card_transaction_id ? <>
          <span>{invoice.card_date}</span><span>{invoice.card_merchant}</span>
          <strong>{invoiceMoney(invoice.card_amount ?? 0)}</strong>
          {invoice.card_amount != null && Number(invoice.amount) !== Number(invoice.card_amount) && <span>계산서와 {invoiceMoney(Math.abs(Number(invoice.amount) - Number(invoice.card_amount)))} 차이</span>}
        </> : purchasePaymentStatus(invoice) === "출금 확인" ? <>
          <span>{invoice.bank_date}</span>
          <span>{[invoice.bank_account_name, invoice.bank_account_masked].filter(Boolean).join(" · ")}</span>
          <span>{invoice.bank_description}</span>
          <strong>{invoice.bank_amount == null ? "—" : invoiceMoney(invoice.bank_amount)}</strong>
        </> : Number(invoice.plan_paid)>0 ? <span>지급 {invoiceMoney(invoice.plan_paid??0)} · 잔액 {invoiceMoney(Number(invoice.amount)-Number(invoice.plan_paid))}</span> : <span>출금 연결 후 지급 여부를 확인할 수 있습니다.</span>}
      </section>
      {Number(invoice.amount) > 0 && <PurchasePlanSection key={id} invoice={invoice} />}
      <p className="invoice-lookup-help">홈택스 로그인 후 ‘전자(세금)계산서 조회 → 발급 목록조회’에서 매입을 선택하고 작성일자로 조회하세요.</p>
      {source.isLoading && <AccountingLoader label="세금계산서 원본 상세를 불러오는 중" />}
      {source.isError && <p className="error" role="alert">원본 상세를 불러오지 못했습니다. {source.error.message} <button onClick={() => void source.refetch()}>원본 다시 조회</button></p>}
      {document && <InvoiceDetail invoice={document} purchase paymentStatus={purchasePaymentStatus(invoice)} /> }
      {active && document && createPortal(<div className="invoice-print"><InvoiceDetail invoice={document} purchase paymentStatus={purchasePaymentStatus(invoice)} /></div>, window.document.body)}
      {linking && <PurchaseBankPicker row={invoice} close={() => setLinking(false)} saved={() => { setLinking(false); void query.refetch(); }} />}
    </>}
  </>;
}

type CashPlanCandidate = {
  id: number;
  title: string;
  amount: number;
  planned_date: string | null;
  original_date: string | null;
  account_name: string | null;
  status: string;
  party_match?: number | boolean;
  amount_match?: number | boolean;
};

function PurchasePlanSection({ invoice }: { invoice: PurchaseInvoice }) {
  const path = `/accounting/counterparty-ledger/purchase-invoices/${invoice.id}/cash-plan`;
  const [expanded, setExpanded] = useState(false);
  const [creating, setCreating] = useAccountingStep(false);
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [repeat,setRepeat] = useState(false);
  const [adjust,setAdjust] = useState(false);
  const query = useApiQuery<{ rule?: {month_offset:number;adjust_amount:boolean}; linked: CashPlanCandidate | null; candidates: CashPlanCandidate[] }>(path);
  const searchQuery = useApiQuery<{ candidates: CashPlanCandidate[] }>(`${path}?search=${encodeURIComponent(search)}`, expanded && !!search);
  const accounts = useApiQuery<(CashAccount & { active: boolean | number; currency: string })[]>("/accounting/bank-accounts", creating);
  const linked = query.data?.linked;
  const results = search ? searchQuery : query;

  async function save(planId: number | null) {
    setBusy(true);
    setError("");
    try {
      await api(path, { method: "PUT", body: JSON.stringify({ planId, previousId: linked?.id ?? null, repeat, adjust }) });
      await query.refetch();
      setRepeat(false); setAdjust(false); setExpanded(false);
      setInput("");
      setSearch("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "계획 연결을 저장하지 못했습니다.");
      void query.refetch();
    } finally {
      setBusy(false);
    }
  }

  return <section className="purchase-payment-summary purchase-plan-summary" aria-label="출금 계획">
    <strong>출금 계획</strong>
    {query.isLoading && <AccountingLoader label="출금 계획을 확인하는 중" />}
    {query.isError && <span role="alert">{query.error.message} <button onClick={() => void query.refetch()}>다시 조회</button></span>}
    {query.data?.rule && <span>반복 연결 중 · 작성월 기준 {query.data.rule.month_offset}개월 차이 · {query.data.rule.adjust_amount ? "금액 자동 갱신" : "동일 금액만"} <button disabled={busy} onClick={()=>{setRepeat(false);setAdjust(false);setExpanded(true);}}>설정 변경</button></span>}
    {linked && <>
      <span>{linked.title} · {linked.planned_date ?? "날짜 미정"} · {invoiceMoney(linked.amount)}</span>
      {linked.status === "VOID" && <span className="tax-badge unknown">취소된 계획</span>}
      <button disabled={busy || query.isFetching} onClick={() => void save(null)}>연결 해제</button>
    </>}
    {query.data && <button aria-expanded={expanded} disabled={busy} onClick={() => setExpanded(!expanded)}>
      {expanded ? "후보 닫기" : linked ? "연결 변경" : `기존 계획 후보${query.data.candidates.length ? ` · ${query.data.candidates.length}건` : ""}`}
    </button>}
    {query.data && !linked && <button disabled={busy || query.isFetching} onClick={() => setCreating(true)}>새 출금 계획 등록</button>}
    {error && <span role="alert">{error}</span>}
    {expanded && <div className="purchase-plan-candidates">
      <label><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/> 다음 달부터 같은 거래처·품목에 이 계획명, 계좌, 지급월 간격 적용</label>
      {repeat && <label><input type="checkbox" checked={adjust} onChange={e=>setAdjust(e.target.checked)}/> 추정 계획 금액도 계산서와 맞추기</label>}
      {linked && <button disabled={busy} onClick={()=>void save(linked.id)}>현재 연결에 적용</button>}
      <form className="purchase-plan-search" onSubmit={(event) => { event.preventDefault(); setSearch(input.trim()); }}>
        <input aria-label="출금 계획 검색" placeholder="계획명 또는 거래처 검색" maxLength={100} value={input} onChange={(event) => setInput(event.target.value)} />
        <button type="submit" disabled={busy}>검색</button>
        {search && <button type="button" onClick={() => { setInput(""); setSearch(""); }}>추천 보기</button>}
      </form>
      {results.isLoading && <AccountingLoader label="출금 계획을 찾는 중" />}
      {results.isError && <p role="alert">{results.error.message} <button onClick={() => void results.refetch()}>다시 조회</button></p>}
      {results.data?.candidates.length === 0 && <p>작성월 전후 1개월과 날짜 미정 계획에서 후보를 찾지 못했습니다.</p>}
      {!!results.data?.candidates.length && <div className="cash-table-scroll">
        <AccountingRecordTable primary={[0,1,2]} className="cash-table">
          <thead><tr><th>예정일</th><th>계획 / 계좌</th><th className="number">계획액</th><th>추천 근거</th><th>연결</th></tr></thead>
          <tbody>{results.data.candidates.map((plan) => <tr key={plan.id}>
            <td>{plan.planned_date ?? "날짜 미정"}</td>
            <td>{plan.title}{plan.account_name && <small>{plan.account_name}</small>}</td>
            <td className="number">{invoiceMoney(plan.amount)}</td>
            <td>{[plan.party_match ? "거래처" : "", plan.amount_match ? "금액 일치" : ""].filter(Boolean).join(" · ") || "검색 결과"}</td>
            <td><button disabled={busy || results.isFetching || query.isFetching} onClick={() => void save(plan.id)}>연결</button></td>
          </tr>)}</tbody>
        </AccountingRecordTable>
      </div>}
    </div>}
    {creating && <CashDialog title="새 출금 계획 등록" onClose={() => { setCreating(false); void query.refetch(); }}>
      {accounts.isLoading && <AccountingLoader label="출금 계좌를 불러오는 중" />}
      {accounts.isError && <p role="alert">{accounts.error.message} <button onClick={() => void accounts.refetch()}>다시 조회</button></p>}
      {accounts.data && <PlanEditor plan={null} bill={false} date="" defaultUndated
        accounts={accounts.data.filter((account) => account.active && account.currency === "KRW")}
        purchaseDraft={{
          path,
          title: [invoice.counterparty, purchaseDescription(invoice)].filter((part) => part && part !== "—").join(" ").slice(0, 255),
          counterparty: invoice.counterparty,
          amount: Number(invoice.amount),
        }}
        onSaved={() => { setCreating(false); setExpanded(false); setSearch(""); setInput(""); void query.refetch(); }} />}
    </CashDialog>}
  </section>;
}
