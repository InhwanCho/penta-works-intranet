"use client";
import { AccountingRecordTable } from "./accounting-record-table";
import { CashPlanDetail } from "./cash-plan-detail";
import { SearchField } from "./search-field";
import { useId, useState } from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { useApiQuery } from "@/lib/use-api-query";
import { api } from "@/lib/api";
import { cashMoney as money, shiftDate, planStatus, hasPendingAmount, matchesPlanAmount, type CashPlan } from "@/lib/cash-planning";
import { connectionReason, minute } from "@/lib/accounting-format";
import { AccountingLoader } from "./loading-indicator";
import { TableColumnFilter, emptyColumnFilter } from "./table-column-filter";

type BankReviewData = {
  receiptParties?: string[];
  invoices?: { id: number; write_date: string; customer_name: string; total_amount: number }[];
  suggestedWorkDate?: string;
  suggestedReviewNote?: string;
  transaction: { id: number; available: number; trans_at: string; description: string; deposit_amount: number; withdraw_amount: number; account_name: string; reviewed_without_plan: boolean; review_version: number; review_note: string; reviewed_at: string | null; review_invoice_id?: number | null; receipt_party?: string | null; classification: string };
  plans: (CashPlan & { linked_amount: number; recommended: boolean; match_reason: string; reversal: boolean })[];
};
export function BankExecutionReview({ id, date, onCompleted, enterWorkDate = false }: { enterWorkDate?: boolean; id: number; date: string; onCompleted: () => void }) {
  const [from, setFrom] = useState(shiftDate(date, -45));
  const [to, setTo] = useState(shiftDate(date, 45));
  const [search, setSearch] = useState("");
  const [plannedDate, setPlannedDate] = useState(emptyColumnFilter);
  const [amount, setAmount] = useState(emptyColumnFilter);
  const [selected, setSelected] = useState<CashPlan | null>(null);
  const [receiptParty, setReceiptParty] = useState("");
  const [invoiceId, setInvoiceId] = useState("");
  const [noteOverride, setNoteOverride] = useState<string | null>(null);
  const [workDateOverride, setWorkDateOverride] = useState<string | null>(null);
  const [withoutPlanOpen, setWithoutPlanOpen] = useState(enterWorkDate);
  const withoutPlanId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = !!from && !!to && to >= from && (Date.parse(to) - Date.parse(from)) / 86400000 < 200;
  const path = `/accounting/cash/bank-transactions/${id}/review`;
  const data = useApiQuery<BankReviewData>(`${path}?from=${from}&to=${to}`, valid);
  const bank = data.data?.transaction;
  const suggestedDate = data.data?.suggestedWorkDate ?? "";
  const workDate = workDateOverride ?? suggestedDate;
  const suggestedNote = receiptParty ? receiptParty + " 누적 외상매출금 수금" : invoiceId ? "세금계산서와 일치하는 일회성 수금" : data.data?.suggestedReviewNote ?? "";
  const note = noteOverride ?? suggestedNote;
  const notePrefix = workDate ? `작업·배송일 ${workDate} · ` : "";
  const reviewNote = notePrefix + note.trim();
  async function confirm(confirmed: boolean) {
    if (!bank || busy || (confirmed && (!note.trim() || reviewNote.length > 1000))) return;
    setBusy(true); setError("");
    try { await api(path, { method: "POST", body: JSON.stringify({ confirmed, note: confirmed ? reviewNote : bank.review_note, version: bank.review_version, amount: Number(bank.deposit_amount) + Number(bank.withdraw_amount), receiptParty: confirmed && receiptParty ? receiptParty : null, ...(confirmed && invoiceId ? { invoiceId: Number(invoiceId) } : {}) }) }); if (!confirmed) { setInvoiceId(""); setReceiptParty(""); setNoteOverride(null); } await data.refetch(); }
    catch(e) { setError(e instanceof Error ? e.message : "저장하지 못했습니다."); } finally { setBusy(false); }
  }
  if (selected && bank) return <CashPlanDetail key={selected.id} plan={selected} transaction={bank}
    initialTab="confirm" focusTransactionDate onBack={()=>setSelected(null)} backLabel="거래의 계획 목록" onSaved={onCompleted}/>;
  const shownPlans = data.data?.plans.filter(p =>
    `${p.title} ${p.counterparty_name}`.includes(search) &&
    (!plannedDate.from || p.planned_date >= plannedDate.from) &&
    (!plannedDate.to || p.planned_date <= plannedDate.to) &&
    matchesPlanAmount(p, amount)
  ) ?? [];
  if (plannedDate.sort) {
    const order = plannedDate.sort === "asc" ? 1 : -1;
    shownPlans.sort((a, b) => order * a.planned_date.localeCompare(b.planned_date));
  }
  const filtered = search || plannedDate.from || plannedDate.to || amount.from || amount.to;
  return <div className="cash-match">
    {data.isLoading && <AccountingLoader label="연결할 계획을 찾는 중" />}{data.isError && <p role="alert" className="cash-error">{data.error.message}</p>}
    {bank && <><div className="cash-match-summary"><strong>{bank.description || "은행거래"}</strong><span>{minute(bank.trans_at)} · {bank.account_name} · {Number(bank.deposit_amount) ? "입금" : "출금"} {money(Number(bank.deposit_amount) + Number(bank.withdraw_amount))}</span>{!bank.reviewed_without_plan && <small>미연결 금액 {money(bank.available)}</small>}</div>
    {error && <p role="alert" className="cash-error">{error}</p>}
    {bank.reviewed_without_plan ? <form aria-busy={busy} onSubmit={e => e.preventDefault()}><p role="status">계획 없는 거래로 확인 완료했습니다.</p><p>{bank.review_note} · {minute(bank.reviewed_at)}</p>{bank.receipt_party && <p>{bank.receipt_party} 원장에 수금 반영</p>}{bank.review_invoice_id && <p><Link href={`/accounting/tax-invoices/${bank.review_invoice_id}`}>연결된 세금계산서 보기</Link> · 거래처 원장에 수금 반영</p>}<button disabled={busy || data.isFetching} onClick={() => void confirm(false)}>확인 해제 · 계획에 연결하기</button></form> : <>
      {Number(bank.available) === Number(bank.deposit_amount) + Number(bank.withdraw_amount) && bank.classification !== "INTERNAL_TRANSFER" &&
        <div className="bank-no-plan">
          <button type="button" className="bank-no-plan-toggle" aria-expanded={withoutPlanOpen} aria-controls={withoutPlanId}
            disabled={busy} onClick={() => setWithoutPlanOpen(open => !open)}>
            해당하는 계획이 없는 거래인가요? <ChevronDown aria-hidden />
          </button>
          <div id={withoutPlanId} className="bank-no-plan-panel" data-open={withoutPlanOpen} inert={!withoutPlanOpen}>
            <div className="bank-no-plan-content">
              <form aria-busy={busy} onSubmit={event => { event.preventDefault(); void confirm(true); }}>
                {!!data.data?.receiptParties?.length && <label>거래처 원장 수금
                  <select value={receiptParty} disabled={busy || !!invoiceId} onChange={event => setReceiptParty(event.target.value)}>
                    <option value="">거래처 선택 안 함</option>
                    {data.data.receiptParties.map(name => <option key={name} value={name}>{name}</option>)}
                  </select>
                </label>}
                {!receiptParty && Number(bank.deposit_amount)>0 && !!data.data?.invoices?.length && <label>매출 세금계산서
                  <select value={invoiceId} onChange={event => setInvoiceId(event.target.value)} disabled={busy}>
                    <option value="">선택 안 함</option>
                    {data.data.invoices.map(invoice => <option key={invoice.id} value={invoice.id}>
                      {invoice.write_date} · {invoice.customer_name} · {money(invoice.total_amount)}
                    </option>)}
                  </select>
                  {invoiceId && <small>확인하면 거래처 원장에 수금으로 기록됩니다.</small>}
                </label>}
                <label>작업·배송일 (선택)<input type="date" value={workDate} onChange={event => setWorkDateOverride(event.target.value)} disabled={busy} /></label>
                <p className="cash-muted">{suggestedDate && workDateOverride === null
                  ? "은행 적요에서 읽은 날짜입니다. 실제 작업·배송일과 다르면 수정하세요."
                  : "적요나 청구서에서 확인한 작업·배송 건의 날짜를 입력하세요."}</p>
                <label className="execution-note">확인 사유
                  <textarea required maxLength={1000 - notePrefix.length} value={note} onChange={event => setNoteOverride(event.target.value)} disabled={busy}
                    placeholder="예: 무한로지스 택배·퀵 비용, 10/23 배송분 청구서 확인" />
                </label>
                {reviewNote.length > 1000 && <p role="alert" className="cash-error">확인 사유를 조금 줄여주세요.</p>}
                <button className="cash-create" disabled={busy || data.isFetching || !note.trim() || reviewNote.length > 1000}>계획 없는 거래로 확인 완료</button>
              </form>
            </div>
          </div>
        </div>}
      <h3>1. 이 거래에 해당하는 계획을 선택하세요</h3><p className="cash-muted">추천 계획이 먼저 나옵니다. 연결된 계획은 기간과 관계없이 표시합니다. 합산·반환 거래도 해당 계획에서 확인할 수 있습니다.</p>
      <div className="cash-list-filters"><label>계획 시작일<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><label>계획 종료일<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label><label>계획 검색<SearchField placeholder="계획명, 거래처" value={search} onValueChange={setSearch} /></label></div>
      {!valid && <p role="alert">계획 검색 기간은 200일 이내로 선택해주세요.</p>}
      <div className="cash-table-scroll review-match-scroll" tabIndex={0} role="region" aria-label="연결 가능한 계획">
        <AccountingRecordTable primary={[0,1,2]} className="cash-table review-match-table">
          <thead><tr><th scope="col"><TableColumnFilter label="예정일" dates value={plannedDate} onChange={setPlannedDate} /></th><th scope="col">계획명</th><th scope="col" className="number"><TableColumnFilter label="예상 금액" amounts value={amount} onChange={setAmount} /></th><th scope="col">상태</th><th scope="col">연결 근거</th><th scope="col">선택</th></tr></thead>
          <tbody>{shownPlans.map(p => (
            <tr key={p.id}>
              <td>{p.planned_date}</td><td><strong>{p.title}</strong></td><td className="number">{hasPendingAmount(p) ? "금액 미정" : money(p.amount)}</td><td>{planStatus(p)}</td>
              <td>{Number(p.linked_amount) !== 0 ? `이 거래와 연결됨 · ${money(p.linked_amount)}` : connectionReason(p.match_reason)}</td>
              <td><button type="button" disabled={data.isFetching} onClick={() => setSelected(p)}>{Number(p.linked_amount) !== 0 ? "연결 내역·확인" : p.recommended ? "추천 계획 확인" : "이 계획 선택"}</button></td>
            </tr>
          ))}</tbody>
        </AccountingRecordTable>
      </div>
      {data.data && shownPlans.length === 0 && <p>{filtered ? "검색·필터 조건에 맞는 계획이 없습니다." : "조회 기간에 연결할 계획이 없습니다. 기간을 넓히거나 계획을 등록하세요."}</p>}
      <Link href="/accounting/plans">새 입출금 계획 등록 →</Link>
    </>}</>}
  </div>;
}
