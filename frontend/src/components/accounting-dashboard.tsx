"use client";
import { useOfficePathname, useOfficeTabActive } from "./office-tab-context";
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
const TaxInvoices = dynamic(() => import("./tax-invoices").then(m => m.TaxInvoices));
const AccountingTransactions = dynamic(() => import("./accounting-transactions").then(m => m.AccountingTransactions));
const VendorWorkTracking = dynamic(() => import("./vendor-work-tracking").then(m => m.VendorWorkTracking));
const BankTransfers = dynamic(() => import("./bank-transfers").then(m => m.BankTransfers));
const CashWorkspace = dynamic(() => import("./cash-workspace").then(m => m.CashWorkspace));

const Balances = dynamic(() => import("./party-balances").then(m => m.PartyBalances));
const Forecast = dynamic(() => import("./finance-outlook").then(m => m.Forecast));
const ExecutionReview = dynamic(() => import("./execution-review").then(m => m.ExecutionReview));
const Financing = dynamic(() => import("./financing").then(m => m.Financing));
const CounterpartyLedger = dynamic(() => import("./counterparty-ledger").then(m => m.CounterpartyLedger));

function CardWorkspace() {
  const active = useOfficeTabActive();
  const [bills,setBills]=useState(false);
  const [billsOpened,setBillsOpened]=useState(false);
  useEffect(()=>{
    if (window.location.hash==="#bills") { setBills(true);setBillsOpened(true); }
  },[]);
  return <section className="accounting-office cash-workspace card-workspace">
    <header className="cash-page-heading"><h1>카드내역 · 결제예정</h1></header>
    <div className="cash-segment" aria-label="카드 조회 구분">
      <button type="button" aria-pressed={!bills} className={!bills?"selected":""} onClick={()=>{setBills(false);window.history.replaceState(window.history.state,"",window.location.pathname+window.location.search);}}>카드 사용내역</button>
      <button type="button" aria-pressed={bills} className={bills?"selected":""} onClick={()=>{setBills(true);setBillsOpened(true);window.history.replaceState(window.history.state,"","#bills");}}>결제예정</button>
    </div>
    <div hidden={bills}><AccountingTransactions active={active && !bills} /></div>
    {billsOpened && <div hidden={!bills}><CashWorkspace view="bills" visible={bills} /></div>}
  </section>;
}

function BankWorkspace() {
  const active = useOfficeTabActive();
  const [tab, setTab] = useState<"transactions" | "vendors" | "oneOff" | "transfer">("transactions");
  return <section className="accounting-office cash-workspace">
    <header className="accounting-section-head"><h2>은행거래</h2><Link className="accounting-back" href="/accounting/plans">입출금 확인 →</Link></header>
    <div className="cash-segment" aria-label="은행거래 조회 구분">
      <button type="button" className={tab==="transactions" ? "selected" : ""} aria-pressed={tab==="transactions"} onClick={() => setTab("transactions")}>은행거래 내역</button>
      <button type="button" className={tab==="vendors" ? "selected" : ""} aria-pressed={tab==="vendors"} onClick={() => setTab("vendors")}>업체별 작업·배송비</button>
      <button type="button" className={tab==="oneOff" ? "selected" : ""} aria-pressed={tab==="oneOff"} onClick={() => setTab("oneOff")}>일회성 거래</button>
      <button type="button" className={tab==="transfer" ? "selected" : ""} aria-pressed={tab==="transfer"} onClick={() => setTab("transfer")}>내부이체</button>
    </div>
    <div hidden={tab!=="transactions"}><AccountingTransactions compactHeader active={active && tab==="transactions"} /></div>
    <div hidden={tab!=="vendors"}><VendorWorkTracking active={active && tab==="vendors"} /></div>
    <div hidden={tab!=="oneOff"}>
      <AccountingTransactions compactHeader oneOff active={active && tab==="oneOff"} />
    </div>
    <div hidden={tab!=="transfer"}><BankTransfers active={active && tab==="transfer"} /></div>
  </section>;
}

export function AccountingDashboard() {
  const pathname = useOfficePathname();
  if (pathname === "/accounting/financing") return <Financing />;
  if (pathname === "/accounting/receivables") return <Balances />;
  if (pathname === "/accounting/forecast") return <Forecast />;
  if (pathname === "/accounting/plans") return <ExecutionReview />;
  if (pathname === "/accounting/ledger") return <CounterpartyLedger />;
  if (pathname.startsWith("/accounting/tax-invoices")) return <TaxInvoices />;
  if (pathname === "/accounting/cards") return <CardWorkspace />;
  if (pathname === "/accounting/banks") return <BankWorkspace />;
  if (pathname.startsWith("/accounting/banks") || pathname.startsWith("/accounting/cards")) return <AccountingTransactions key={pathname} />;
  return <CashWorkspace key={pathname} view={pathname === "/accounting/card-bills" ? "bills" : pathname === "/accounting" ? "overview" : "plans"} />;
}
