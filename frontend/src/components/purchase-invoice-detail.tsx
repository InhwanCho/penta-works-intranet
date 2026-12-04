"use client";

import Link from "next/link";
import { useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { useApiQuery } from "@/lib/use-api-query";
import { invoiceMoney, type InvoiceSource } from "@/lib/tax-invoices";
import { purchaseDocument, purchasePaymentStatus, type PurchaseInvoice } from "@/lib/purchase-invoices";
import { AccountingLoader } from "./loading-indicator";
import { InvoiceDetail } from "./invoice-detail";
import { useOfficeTabActive } from "./office-tab-context";
import { PurchaseBankPicker } from "./counterparty-ledger";

export function PurchaseInvoiceDetail({ id }: { id: string }) {
  const query = useApiQuery<PurchaseInvoice>(`/accounting/counterparty-ledger/purchase-invoices/${id}`);
  const source = useApiQuery<InvoiceSource>(`/accounting/counterparty-ledger/purchase-invoices/${id}/source`, !!query.data);
  const active = useOfficeTabActive();
  const [linking, setLinking] = useState(false);
  const invoice = query.data;
  const document = invoice && source.data ? purchaseDocument(invoice, source.data) : null;
  return <>
    <header className="cash-page-heading cash-plan-heading tax-page-heading"><h2 className="tax-page-title">매입 세금계산서 상세</h2><Link className="tax-back" href="/accounting/tax-invoices/purchases"><ArrowLeft size={16} />목록으로</Link></header>
    {query.isLoading && <AccountingLoader label="매입 세금계산서를 불러오는 중" />}
    {query.isError && <p role="alert">{query.error.message} <button onClick={() => void query.refetch()}>다시 불러오기</button></p>}
    {invoice && <>
      <div className="cash-actions invoice-actions">
        <a href="https://www.hometax.go.kr/" target="_blank" rel="noopener noreferrer">홈택스 열기 ↗</a>
        {!invoice.card_transaction_id && <button onClick={() => setLinking(true)}>{invoice.purchase_bank_id ? "출금 연결 변경 / 해제" : "출금 찾아 연결"}</button>}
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
        </> : <span>출금 연결 후 지급 여부를 확인할 수 있습니다.</span>}
      </section>
      <p className="invoice-lookup-help">홈택스 로그인 후 ‘전자(세금)계산서 조회 → 발급 목록조회’에서 매입을 선택하고 작성일자로 조회하세요.</p>
      {source.isLoading && <AccountingLoader label="세금계산서 원본 상세를 불러오는 중" />}
      {source.isError && <p className="error" role="alert">원본 상세를 불러오지 못했습니다. {source.error.message} <button onClick={() => void source.refetch()}>원본 다시 조회</button></p>}
      {document && <InvoiceDetail invoice={document} purchase paymentStatus={purchasePaymentStatus(invoice)} /> }
      {active && document && createPortal(<div className="invoice-print"><InvoiceDetail invoice={document} purchase paymentStatus={purchasePaymentStatus(invoice)} /></div>, window.document.body)}
      {linking && <PurchaseBankPicker row={invoice} close={() => setLinking(false)} saved={() => { setLinking(false); void query.refetch(); }} />}
    </>}
  </>;
}
