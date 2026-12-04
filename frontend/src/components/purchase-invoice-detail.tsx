"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { useApiQuery } from "@/lib/use-api-query";
import { invoiceMoney } from "@/lib/tax-invoices";
import { purchaseDescription, type PurchaseInvoice } from "@/lib/purchase-invoices";
import { AccountingLoader } from "./loading-indicator";
import { PurchaseBankPicker } from "./counterparty-ledger";

export function PurchaseInvoiceDetail({ id }: { id: string }) {
  const query = useApiQuery<PurchaseInvoice>(`/accounting/counterparty-ledger/purchase-invoices/${id}`);
  const [linking, setLinking] = useState(false);
  const invoice = query.data;
  return <div className="purchase-invoice-detail">
    <div className="cash-panel-heading"><h3>매입 세금계산서 상세</h3><Link className="tax-back" href="/accounting/tax-invoices/purchases"><ArrowLeft size={16} />매입 목록으로</Link></div>
    {query.isLoading && <AccountingLoader label="매입 세금계산서를 불러오는 중" />}
    {query.isError && <p role="alert">{query.error.message} <button onClick={() => void query.refetch()}>다시 불러오기</button></p>}
    {invoice && <>
      <article className="invoice-paper">
        <header><h2>매입 세금계산서</h2><strong className="tax-badge">{invoice.purchase_bank_id ? "지급 연결됨" : "출금 미연결"}</strong></header>
        <div className="invoice-identifiers"><div>국세청 승인번호 <b>{invoice.purchase_approval}</b></div></div>
        <dl className="invoice-amounts">
          <div><dt>공급자</dt><dd>{invoice.counterparty}</dd></div>
          <div><dt>작성일자</dt><dd>{invoice.date}</dd></div>
          <div><dt>품목 / 적요</dt><dd>{purchaseDescription(invoice)}</dd></div>
          <div><dt>공급가액</dt><dd>{invoiceMoney(Number(invoice.amount) - Number(invoice.vat))}</dd></div>
          <div><dt>세액</dt><dd>{invoiceMoney(invoice.vat)}</dd></div>
          <div><dt>합계금액</dt><dd>{invoiceMoney(invoice.amount)}</dd></div>
        </dl>
        <div className="invoice-summary"><span>합계금액</span><strong>{invoiceMoney(invoice.amount)}</strong></div>
      </article>
      <section className="cash-panel">
        <div className="cash-panel-heading"><h3>출금 연결</h3><button onClick={() => setLinking(true)}>{invoice.purchase_bank_id ? "연결 변경 / 해제" : "출금 찾아 연결"}</button></div>
        {invoice.purchase_bank_id ? <dl className="invoice-amounts">
          <div><dt>출금일시</dt><dd>{invoice.bank_date || "—"}</dd></div>
          <div><dt>계좌</dt><dd>{[invoice.bank_account_name, invoice.bank_account_masked].filter(Boolean).join(" · ") || "—"}</dd></div>
          <div><dt>적요</dt><dd>{invoice.bank_description || "—"}</dd></div>
          <div><dt>출금액</dt><dd>{invoice.bank_amount == null ? "—" : invoiceMoney(invoice.bank_amount)}</dd></div>
        </dl> : <p>아직 연결된 출금이 없습니다.</p>}
      </section>
      {linking && <PurchaseBankPicker row={invoice} close={() => setLinking(false)} saved={() => { setLinking(false); void query.refetch(); }} />}
    </>}
  </div>;
}
