"use client";
import {taxLabel} from "@/lib/equipment";
import { useAccountingStep } from "./use-accounting-step";
import {AccountingLinks} from "./accounting-links";
import { AccountingRecordTable } from "./accounting-record-table";
import { useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown, ChevronLeft, ChevronRight, Link2, Pencil } from "lucide-react";
import { invoiceDisplayStatus, invoiceStatusKey, type Invoice } from "@/lib/tax-invoices";
import { monthBounds } from "@/lib/cash-planning";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { SearchField } from "./search-field";
import { CashDialog } from "./cash-dialog";
import { api } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import { cashMoney as money, seoulToday, signedCashMoney } from "@/lib/cash-planning";
import { ledgerAmounts, vatBreakdown, vatTotals, type InvoiceRecommendation, type LedgerRow } from "@/lib/counterparty-ledger";
import { AccountingLoader } from "./loading-indicator";

type Data = { documentRows?:LedgerRow[]; rows: LedgerRow[]; recommendations: Recommendation[]; opening: { counterparty: string; receivable: number; payable: number }[]; parties: string[]; from: string; to: string };
type Recommendation = { rowId: number; date: string; counterparty: string; description: string; awaitingReceipt: boolean; invoice: InvoiceRecommendation };
type Batch = { candidates: Recommendation[]; year: number; quarter: number; plans: boolean; party: string };
const kinds: Record<string,string> = { SALE: "매출", PURCHASE: "매입", RECEIPT: "수금", PAYMENT: "지급" };
function searchKey(name:string) {
 return name.normalize("NFKC").toLowerCase().replace(/\s+/g,"");
}
export function CounterpartyLedger() {
 const today=seoulToday();
 const [year,setYear]=useState(Number(today.slice(0,4))),[quarter,setQuarter]=useState(Math.ceil(Number(today.slice(5,7))/3));
 function moveQuarter(step:number) {
  const index=year*4+quarter-1+step;
  setYear(Math.floor(index/4));
  setQuarter(index%4+1);
 }
 const [party,setParty]=useState(""),[mode,setMode]=useAccountingStep<"sales" | "purchases">("sales","tab"),[editor,setEditor]=useAccountingStep<LedgerRow|"new"|null>(null);
 const [purchase,setPurchase]=useAccountingStep<LedgerRow|null>(null);
 const [linkRow,setLinkRow]=useAccountingStep<LedgerRow|null>(null);
 const [batch,setBatch]=useAccountingStep<Batch|null>(null);
 const [batchMessage,setBatchMessage]=useState("");
 const [summaryOpen,setSummaryOpen]=useAccountingStep(false);
 const [plans,setPlans]=useState(true);
 const data=useApiQuery<Data>(`/accounting/counterparty-ledger?year=${year}&quarter=${quarter}&plans=${plans}`);
 const detail=vatBreakdown(data.data?.documentRows??data.data?.rows??[]);
 const totals=useMemo(()=>vatTotals(data.data?.documentRows??data.data?.rows??[]),[data.data]);
 const matches=useMemo(()=>{
  const key=searchKey(party);
  return (name:string)=>searchKey(name).includes(key);
 },[party]);
 const ledger=useMemo(()=>{
  const byParty=new Map<string,LedgerRow[]>();
  for(const row of data.data?.rows??[]){
   if((!matches(row.counterparty))||!(mode==="sales"?["SALE","RECEIPT"]:["PURCHASE","PAYMENT"]).includes(row.kind))continue;
   const entries=byParty.get(row.counterparty);
   if(entries)entries.push(row);else byParty.set(row.counterparty,[row]);
  }
  return {byParty,parties:Array.from(new Set([...(data.data?.parties??[]),...byParty.keys(),...(data.data?.opening??[]).map(r=>r.counterparty)])).filter(name=>matches(name)&&(byParty.has(name)||data.data?.opening.some(r=>r.counterparty===name&&Number(mode==="sales"?r.receivable:r.payable)!==0))),opening:new Map((data.data?.opening??[]).map(row=>[row.counterparty,row]))};
 },[data.data,matches,mode]);
 const balances=useMemo(()=>{
   let receivable=0, payable=0;
   for(const opening of data.data?.opening??[]) {
     if(!matches(opening.counterparty)) continue;
     receivable+=Number(opening.receivable);
     payable+=Number(opening.payable);
   }
   for(const row of data.data?.rows??[]) {
     if(!matches(row.counterparty)) continue;
     const amount=Number(row.amount);
     switch(row.kind) {
       case "SALE": receivable+=amount; break;
       case "RECEIPT": receivable-=amount; break;
       case "PURCHASE": payable+=amount; break;
       case "PAYMENT": payable-=amount; break;
     }
   }
   return {receivable,payable};
 },[data.data,matches]);
 const recommendations = mode === "sales"
   ? (data.data?.recommendations ?? []).filter(row => matches(row.counterparty)) : [];
 const invoiceCounts = new Map<string, Set<number>>();
 {
   for (const row of data.data?.documentRows ?? data.data?.rows ?? []) {
     const key=mode==="sales" ? (row.kind==="SALE" && !row.invoice_deleted && row.invoice_id) : (row.kind==="PURCHASE" && row.purchase_approval && row.id);
     if(!key || (!matches(row.counterparty))) continue;
     const month = row.date.slice(0, 7);
     const invoices = invoiceCounts.get(month) ?? new Set<number>();
     invoices.add(key);
     invoiceCounts.set(month, invoices);
   }
 }
 const ledgerType=mode==="sales"?"외상매출금":"외상매입금 · 미지급금";
 const ledgerColumns=6+(plans?0:3);
 const paymentMonth=quarter===4?`${year+1}년 1월`:`${year}년 ${quarter*3+1}월`;
 return <div className="cash-workspace accounting-office ledger-workspace"><header className="cash-page-heading"><h1>거래처 원장 · 부가세</h1><AccountingLinks directoryOnly/><button className="cash-create" style={{visibility:plans?"hidden":"visible"}} disabled={plans || !data.data} onClick={()=>setEditor("new")}>거래 등록</button></header>
 <div className="ledger-toolbar">
 <div className="accounting-filter-bar"><label>자료 기준<select value={plans?"plans":"manual"} onChange={e=>{setPlans(e.target.value==="plans");setParty("");}}><option value="plans">거래처 원장 (11월까지 원본)</option><option value="manual">수동 등록 원장</option></select></label><label>연도 <input aria-label="원장 연도" type="number" min="2000" max="2100" value={year} onChange={e=>{const n=Number(e.target.value);if(n>=2000&&n<=2100)setYear(n);}} /></label><div className="accounting-month-field"><span>조회 분기</span><div className="cash-month"><button aria-label="이전 분기" disabled={year===2000&&quarter===1} onClick={()=>moveQuarter(-1)}><ChevronLeft /></button><select aria-label="조회 분기" value={quarter} onChange={e=>setQuarter(Number(e.target.value))}>{[1,2,3,4].map(q=><option key={q} value={q}>{q}분기 ({q*3-2}~{q*3}월)</option>)}</select><button aria-label="다음 분기" disabled={year===2100&&quarter===4} onClick={()=>moveQuarter(1)}><ChevronRight /></button></div></div><button onClick={()=>void data.refetch()}>새로고침</button><button disabled={!data.data} onClick={()=>window.print()}>인쇄</button></div>
 {data.data&&<p className="ledger-print-context">
   {data.data.from} ~ {data.data.to} · {plans?"거래처 원장 (11월까지 원본)":"수동 등록 원장"} · {ledgerType} · {party||"전체 거래처"}
 </p>}
 {data.data&&<aside className="ledger-overview" aria-label="분기 요약">
   <dl><div><dt>받을 잔액</dt><dd>{money(balances.receivable)}</dd></div>
   <div><dt>지급할 잔액</dt><dd>{money(balances.payable)}</dd></div>
   <div><dt>부가세 {totals.net<0?"환급":"납부"} 예상</dt><dd>{money(Math.abs(totals.net))}</dd></div></dl>
   <button type="button" aria-haspopup="dialog" onClick={()=>setSummaryOpen(true)}>분기 요약 상세</button>
 </aside>}</div>
 {summaryOpen && data.data && <CashDialog title={`${year}년 ${quarter}분기 요약 상세`} onClose={()=>setSummaryOpen(false)}>
   <div className="ledger-summary-detail">
     <p>{data.data.from} ~ {data.data.to} · {plans?"거래처 원장 (11월까지 원본)":"수동 등록 원장"}</p>
     <section><h3>{party||"전체 거래처"} · 분기 말 잔액</h3>
       <dl><dt>받을 잔액</dt><dd>{money(balances.receivable)}</dd><dt>지급할 잔액</dt><dd>{money(balances.payable)}</dd></dl>
     </section>
     <section><h3>전체 거래처 · 예상 부가세</h3>
       <dl><dt>과세 매입 공급가액</dt><dd>{money(detail.taxable)}</dd>
       <dt>면세 매입</dt><dd>{money(detail.exempt)}</dd><dt>영세율 매입</dt><dd>{money(detail.zero)}</dd>
       {detail.unknown!==0&&<><dt>유형 미확인 매입</dt><dd>{money(detail.unknown)}</dd></>}
       <dt>공제 미확인 세액</dt><dd>{money(detail.pending)}</dd><dt>불공제 세액</dt><dd>{money(detail.blocked)}</dd>
       <dt>매출세액</dt><dd>{money(totals.sales)}</dd>
       <dt>공제 대상 매입세액</dt><dd>{money(totals.purchases)}</dd>
       <dt>{totals.net<0?"환급":"납부"} 예상 차액</dt><dd><strong>{money(Math.abs(totals.net))}</strong></dd>
       <dt>납부 준비월</dt><dd>{paymentMonth}</dd></dl>
     </section>
     <section><h3>계산 기준</h3><p>{plans?"국세청 전송이 완료된 매출은 세금계산서의 작성일과 세액을 반영합니다. 같은 거래처·월·금액의 입금 계획과 일치하면 한 번만 집계합니다. 계획 없이 확인한 입금도 세금계산서와 한 쌍으로 일치하면 수금에 포함합니다. 매입은 승인번호가 확인된 전자계산서와 세금계산서를 집계합니다. 면세 매입은 공제할 세액이 없으며, 공제 미확인 세액은 공제액에서 제외합니다. 예상 부가세는 매출계산서 세액에서 공제 대상으로 표시한 매입계산서 세액을 뺀 금액입니다.":"등록한 거래 전체 기준의 단순 추정입니다. 매출·매입의 부가세만 집계하며 수금·지급은 세액을 늘리지 않습니다. 예정고지·기납부세액·가산세·기타 공제는 반영하지 않았습니다. 은행 입출금 및 세금계산서 화면의 자료는 자동 합산되지 않으므로 증빙별로 한 번씩 등록하세요. 매입 공제 여부는 증빙을 확인해 지정하세요."} <a href="https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=7693&mi=2310" target="_blank" rel="noreferrer">국세청 계산 기준</a></p></section>
   </div>
 </CashDialog>}
 {data.isError&&<p role="alert">{data.error.message}</p>}{data.isPending&&<AccountingLoader centered />}
 {data.data&&<>
 <div className="ledger-controls">
 <div className="ledger-view"><h2>거래처별 원장</h2><div className="cash-segment" role="group" aria-label="원장 종류">
   <button type="button" aria-pressed={mode==="sales"} className={mode==="sales" ? "selected" : ""} onClick={()=>setMode("sales")}>매출·수금</button>
   <button type="button" aria-pressed={mode==="purchases"} className={mode==="purchases" ? "selected" : ""} onClick={()=>setMode("purchases")}>매입·지급</button>
 </div></div>
 <div className="accounting-filter-bar"><label>거래처 검색<span className="ledger-party-search"><SearchField placeholder="거래처명 일부 입력" list="ledger-search-options" value={party} onValueChange={setParty}/><ChevronDown size={17} strokeWidth={1.8} aria-hidden /></span></label>
 <datalist id="ledger-search-options">{ledger.parties.map(p=><option key={p} value={p}/>)}</datalist>
 <button type="button" disabled={!party} onClick={()=>setParty("")}>전체 보기</button>
 <button type="button" className="cash-create" aria-haspopup="dialog" style={{visibility:mode==="sales"?"visible":"hidden"}} disabled={mode!=="sales" || data.isFetching}
   onClick={()=>{setBatchMessage("");setBatch({candidates:recommendations,year,quarter,plans,party});}}>세금계산서 일괄 연결<span className="ledger-batch-count"> ({recommendations.length}건)</span></button>
 </div></div>
 {<p className="ledger-invoice-counts ledger-screen-only" aria-live="polite">
   <span>거래처 {ledger.parties.length}곳</span><span>월별 세금계산서</span>
   {[quarter*3-2,quarter*3-1,quarter*3].map(month=><span key={month}>{month}월 <strong>{invoiceCounts.get(`${year}-${String(month).padStart(2,"0")}`)?.size ?? 0}건</strong></span>)}
 </p>}
 {batchMessage && mode==="sales" && <p role="status">{batchMessage}</p>}
 {!ledger.parties.length&&<p className="cash-empty">{party?"일치하는 거래처가 없습니다.":plans?"이 기간에 반영할 세금계산서나 확정 계획이 없습니다.":"등록된 거래가 없습니다."}</p>}
 {ledger.parties.map(name=>{
  const entries=ledger.byParty.get(name)??[],opening=ledger.opening.get(name);
  let balance=Number(mode==="sales"?opening?.receivable??0:opening?.payable??0),debits=0,credits=0;
  if(!entries.length && !balance) return null;
  return <section className="cash-panel" key={name}><div className="cash-panel-heading"><h2>{name}</h2></div><div className="cash-table-scroll"><AccountingRecordTable largeTextCardsUntil={plans ? 1239 : 1599} primary={[0,1,4]} className={`cash-table ledger-table ledger-${mode} ${plans?"":"ledger-manual"}`}>
    <colgroup><col className="ledger-date"/><col/><col span={3} className="ledger-amount"/>
      <col className="ledger-invoice"/>
      {!plans&&<><col span={2} className="ledger-amount"/><col className="ledger-action"/></>}
    </colgroup><thead><tr className="ledger-print-party"><th colSpan={ledgerColumns} scope="colgroup">{name}</th></tr><tr>{["일자","적요",mode==="sales"?"매출 (차변)":"지급 (차변)",mode==="sales"?"수금 (대변)":"매입 (대변)",mode==="sales"?"받을 잔액 (차변)":"지급할 잔액",mode==="sales"?"세금계산서":"출금 연결",...(plans?[]:["공급가액","부가세","관리"])].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>{balance!==0 && <tr><td colSpan={4}>전기 이월</td><td className="number">{signedCashMoney(balance)}</td><td/>{!plans&&<td colSpan={3}/>}</tr>}{entries.map(r=>{
   const {debit,credit}=ledgerAmounts(r,mode);
   debits+=debit;
   credits+=credit;
   balance+=mode==="sales"?debit-credit:credit-debit;
   return <tr key={r.kind+"-"+r.id}><td>{r.date}</td><td>
     <span className="ledger-entry-kind" data-kind={r.kind}>{kinds[r.kind]}</span>
     {r.source_account && r.source_account!=="외상매출금" && <span className="ledger-account-name">{r.source_account} · </span>}
     {r.purchase_approval?r.description.replace(" · "+r.purchase_approval,""):r.description}
     {r.tax_type&&<small>{taxLabel(r.tax_type)}</small>}{!plans&&!r.purchase_approval&&r.kind==="PURCHASE"&&(r.deductible?" · 공제":" · 불공제")}
   </td><td className="number">{debit?money(debit):"—"}</td><td className="number">{credit?money(credit):"—"}</td><td className="number">{signedCashMoney(balance)}</td>{mode==="sales"&&<td>{r.kind==="SALE"&&(!r.source_account||!!r.invoice_id)?<div className="ledger-invoice-actions">
     {r.invoice_id && !r.invoice_deleted ? <>
       <Link href={`/accounting/tax-invoices/${r.invoice_id}`} className="ledger-invoice-status"
         data-state={invoiceStatusKey({status:r.invoice_status!,nts_state:r.nts_state??null})}>
         {invoiceDisplayStatus({status:r.invoice_status!,nts_state:r.nts_state??null})}<ArrowUpRight className="ledger-screen-only" aria-hidden />
       </Link>
       {r.id > 0 && (!plans || r.invoice_link_saved == null || Boolean(r.invoice_link_saved)) && <button type="button" className="ledger-invoice-edit" aria-label="연결 변경" title="연결 변경" onClick={()=>setLinkRow(r)}><Pencil aria-hidden /></button>}
     </> : <>
       <button type="button" className="ledger-invoice-connect" onClick={()=>setLinkRow(r)}>
         <Link2 aria-hidden />{r.invoice_deleted?"다시 연결":"연결하기"}
       </button>
       <span className="ledger-print-only">{r.invoice_deleted?"삭제된 문서":"미연결"}</span>
     </>}
   </div>:"—"}</td>}{mode==="purchases"&&<td>{r.purchase_id?<Link href={"/accounting/tax-invoices/purchases/"+r.purchase_id}>계산서 보기</Link>:r.purchase_approval?<button className="ledger-invoice-connect" onClick={()=>setPurchase(r)}>{r.purchase_bank_id?"지급 연결됨":"출금 연결"}</button>:"—"}</td>}{!plans&&<><td className="number">{["SALE","PURCHASE"].includes(r.kind)?money(Number(r.amount)-Number(r.vat)):"—"}</td><td className="number">{["SALE","PURCHASE"].includes(r.kind)?money(r.vat):"—"}</td><td>{!r.purchase_approval&&<button onClick={()=>setEditor(r)}>수정</button>}</td></>}</tr>;
    })}</tbody>
    {entries.length>0 && <tfoot><tr>
      <th scope="row" colSpan={2}>조회 기간 합계</th>
      <td className="number">{money(debits)}</td>
      <td className="number">{money(credits)}</td>
      <td className={Math.round(balance*100)!==0?"number ledger-balance-outstanding":"number"}>{signedCashMoney(balance)}</td>
      {ledgerColumns>5 && <td colSpan={ledgerColumns-5}/>}
    </tr></tfoot>}</AccountingRecordTable></div></section>;
 })}</>}{purchase&&<PurchaseBankPicker row={purchase} close={()=>setPurchase(null)} saved={()=>{setPurchase(null);void data.refetch();}}/>}{linkRow&&<LedgerInvoicePicker row={linkRow} plans={plans} close={()=>setLinkRow(null)} saved={()=>{setLinkRow(null);void data.refetch();}}/>}{batch&&<LedgerInvoiceBatch {...batch}
   close={()=>setBatch(null)} refresh={()=>data.refetch()} saved={linked=>{
     setBatch(null);
     setBatchMessage(`세금계산서 ${linked}건을 연결했습니다.`);
   }} />}{editor&&<LedgerEditor key={editor==="new"?"new":editor.id} row={editor==="new"?null:editor} parties={data.data?.parties??[]} onClose={()=>setEditor(null)} onSaved={()=>{setEditor(null);void data.refetch();}}/>}</div>;
}
function LedgerInvoiceBatch({candidates,year,quarter,plans,party,close,refresh,saved}:Batch & {
 close:()=>void; refresh:()=>Promise<unknown>; saved:(linked:number)=>void;
}) {
 const [selected,setSelected]=useState(()=>new Set(candidates.map(({rowId})=>rowId)));
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const allSelected=selected.size===candidates.length;
 async function save() {
   setBusy(true);
   setError("");
   try {
     const links=candidates.filter(({rowId})=>selected.has(rowId))
       .map(({rowId,invoice})=>({rowId,invoiceId:invoice.id}));
     const result=await api<{linked:number}>("/accounting/counterparty-ledger/invoice-links",{
       method:"POST",body:JSON.stringify({year,quarter,plans,links}),
     });
     await refresh();
     saved(result.linked);
   } catch(e) {
     setError(e instanceof Error?e.message:"세금계산서를 연결하지 못했습니다.");
     void refresh();
   } finally {
     setBusy(false);
   }
 }
 return <CashDialog title="세금계산서 일괄 연결" wide onClose={close} closeDisabled={busy}>
   <p>{year}년 {quarter}분기 · {party || "전체 거래처"} · {plans ? "거래처 원장 (11월까지 원본)" : "수동 등록 원장"}</p>
   {candidates.some(row=>row.awaitingReceipt) && <p className="cash-muted">원장 반영 대기 건은 계산서 증빙만 연결됩니다. 입금 확인은 입출금 계획에서 진행하세요.</p>}
   {candidates.length ? <form className="cash-form" onSubmit={event=>{event.preventDefault();void save();}}>
     <div className="cash-table-scroll"><AccountingRecordTable primary={[0,1,3]} className="cash-table ledger-invoice-batch">
       <thead><tr>
         <th scope="col"><input type="checkbox" aria-label="추천 문서 전체 선택" checked={allSelected} disabled={busy}
           ref={input=>{if(input)input.indeterminate=selected.size>0&&!allSelected;}}
           onChange={event=>setSelected(new Set(event.target.checked?candidates.map(({rowId})=>rowId):[]))}/></th>
         <th scope="col">원장 거래</th><th scope="col">추천 문서</th><th scope="col" className="number">합계금액</th>
       </tr></thead>
       <tbody>{candidates.map(({invoice,...row})=><tr key={row.rowId}>
         <td><input type="checkbox" aria-label={`${row.date} ${row.counterparty} ${row.description} 선택`} checked={selected.has(row.rowId)} disabled={busy}
           onChange={event=>{
             const next=new Set(selected);
             if(event.target.checked)next.add(row.rowId);else next.delete(row.rowId);
             setSelected(next);
           }}/></td>
         <td><strong>{row.description}</strong><small>{row.date} · {row.counterparty}{row.awaitingReceipt && " · 원장 반영 대기"}</small></td>
         <td><strong>{invoice.name}</strong><small className="ledger-invoice-address" title={invoice.address || undefined}>{invoice.address || "—"}</small></td>
         <td className="number">{money(invoice.amount)}</td>
       </tr>)}</tbody>
     </AccountingRecordTable></div>
     {error && <p role="alert">{error}</p>}
     <footer><button type="submit" className="cash-create" disabled={busy||!selected.size}>
       {busy ? "연결 중…" : `선택한 ${selected.size}건 연결`}
     </button></footer>
   </form> : <p className="cash-empty">연결할 국세청 전송 완료 추천 문서가 없습니다.</p>}
 </CashDialog>;
}

function LedgerInvoicePicker({row,plans,close,saved}:{row:LedgerRow;plans:boolean;close:()=>void;saved:()=>void}) {
 const [month,setMonth]=useState(row.date.slice(0,7));
 const [search,setSearch]=useState(""),[page,setPage]=useState(1);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 const keyword=useDebouncedValue(search.trim());
 const bounds=monthBounds(month || row.date.slice(0,7));
 const query=useApiQuery<{rows:Invoice[];total:number}>(`/accounting/tax-invoices?${new URLSearchParams({...bounds,condition:"corpName",status:"ISSUED",keyword,page:String(page)})}`,!!month);
 async function save(invoiceId:number|null) {
   setBusy(true);setError("");
   try {
     await api(`/accounting/counterparty-ledger/${row.id}/invoice`,{method:"PUT",body:JSON.stringify({plans,invoiceId,previousId:row.invoice_id??null})});
     saved();
   } catch(e){setError(e instanceof Error?e.message:"연결을 저장하지 못했습니다.");}
   finally{setBusy(false);}
 }
 const invoices=query.data?.rows.filter(i=>i.environment!=="test")??[];
 return <CashDialog title="세금계산서 연결" onClose={close} closeDisabled={busy}>
   <p><strong>{row.counterparty}</strong> · {row.description} · {money(row.amount)}</p>
   <div className="accounting-filter-bar ledger-invoice-filters"><label>작성월<input type="month" value={month} onChange={e=>{setMonth(e.target.value);setPage(1);}}/></label>
   <label>공급받는자<SearchField aria-label="공급받는자" autoFocus value={search} onValueChange={value=>{setSearch(value);setPage(1);}}/></label></div>
   {query.isFetching&&<AccountingLoader/>}{query.isError&&<p role="alert">{query.error.message}</p>}
   {month&&query.isSuccess&&<div className="cash-table-scroll"><AccountingRecordTable primary={[0,1,2]} className="cash-table"><thead><tr>{["작성일","공급받는자","합계금액","연결"].map(h=><th key={h}>{h}</th>)}</tr></thead>
   <tbody>{invoices.map(i=><tr key={i.id}><td>{i.write_date}</td><td><Link href={`/accounting/tax-invoices/${i.id}`} target="_blank">{i.customer_name} ↗</Link></td><td>{money(i.total_amount)}</td><td><button disabled={busy||i.id===row.invoice_id} onClick={()=>void save(i.id)}>{i.id===row.invoice_id?"연결됨":"선택"}</button></td></tr>)}
   {!invoices.length&&<tr><td colSpan={4}>표시할 발급 문서가 없습니다.</td></tr>}</tbody></AccountingRecordTable></div>}
   {Number(query.data?.total)>30&&<div className="list-pagination"><button disabled={page===1} onClick={()=>setPage(page-1)}>이전</button> {page} <button disabled={page*30>=Number(query.data?.total)} onClick={()=>setPage(page+1)}>다음</button></div>}
   {row.invoice_id&&<button disabled={busy} onClick={()=>void save(null)}>연결 해제</button>}{error&&<p role="alert">{error}</p>}
 </CashDialog>;
}
function LedgerEditor({row,parties,onClose,onSaved}:{row:LedgerRow|null;parties:string[];onClose:()=>void;onSaved:()=>void}) {
 const [form,setForm]=useState({date:row?.date??seoulToday(),counterparty:row?.counterparty??"",kind:row?.kind??"SALE",description:row?.description??"",amount:String(row?.amount??""),vat:String(row?.vat??"0"),deductible:Boolean(row?.deductible)}),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const taxable=["SALE","PURCHASE"].includes(form.kind);
 const field=(key:string,value:string|boolean)=>setForm(f=>({...f,[key]:value}));
 async function save(cancel=false){setBusy(true);setError("");try{await api(`/accounting/counterparty-ledger${row?`/${row.id}`:""}${cancel?"/cancel":""}`,{method:cancel||!row?"POST":"PUT",body:JSON.stringify(cancel?{version:row?.version}:{...form,amount:Number(form.amount),vat:taxable?Number(form.vat):0,deductible:form.kind==="PURCHASE"&&form.deductible,version:row?.version??0})});onSaved();}catch(e){setError(e instanceof Error?e.message:"저장하지 못했습니다.");}finally{setBusy(false);}}
 return <CashDialog title={row?"원장 거래 수정":"원장 거래 등록"} onClose={onClose} closeDisabled={busy}><form className="cash-form" onSubmit={e=>{e.preventDefault();void save();}}><fieldset disabled={busy}><div className="cash-form-grid"><label>일자<input required type="date" min="2000-01-01" max="2100-12-31" value={form.date} onChange={e=>field("date",e.target.value)}/></label><label>구분<select value={form.kind} onChange={e=>field("kind",e.target.value)}>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label><label className="wide">거래처<input required maxLength={200} list="ledger-parties" value={form.counterparty} onChange={e=>field("counterparty",e.target.value)}/><datalist id="ledger-parties">{parties.map(p=><option key={p}>{p}</option>)}</datalist></label><label className="wide">적요<input required maxLength={500} value={form.description} onChange={e=>field("description",e.target.value)}/></label><label>{taxable?"합계금액 (부가세 포함)":"금액"}<input required type="number" min="1" max="999999999999" step="1" value={form.amount} onChange={e=>field("amount",e.target.value)}/></label>{taxable&&<label>부가세<input required type="number" min="0" max={Number(form.amount)||0} step="1" value={form.vat} onChange={e=>field("vat",e.target.value)}/><button type="button" onClick={()=>field("vat",String(Math.floor(Number(form.amount)/11)))}>10% 과세 포함액으로 계산</button></label>}{form.kind==="PURCHASE"&&<label className="cash-check"><input type="checkbox" checked={form.deductible} onChange={e=>field("deductible",e.target.checked)}/>매입세액 공제 대상</label>}</div></fieldset>{taxable&&<p>공급가액 {money(Number(form.amount)-Number(form.vat))} · 면세·영세율 거래는 부가세 0원으로 입력하세요. 수정세금계산서 등 감액 거래는 현재 지원하지 않습니다.</p>}{error&&<p role="alert">{error}</p>}<footer>{row&&<button className="accounting-cancel" disabled={busy} type="button" onClick={()=>{if(window.confirm("이 원장 거래를 취소할까요?"))void save(true);}}>거래 취소</button>}<button className="cash-create" disabled={busy}>{busy?"저장 중…":"저장"}</button></footer></form></CashDialog>;
}

export function PurchaseBankPicker({row,close,saved}:{row:LedgerRow;close:()=>void;saved:()=>void}) {
 const path=`/accounting/counterparty-ledger/${row.id}/purchase-bank`;
 const query=useApiQuery<{id:number;date:string;description:string;amount:number}[]>(path);
 const [busy,setBusy]=useState(false),[error,setError]=useState("");
 async function save(bankId:number|null){
  setBusy(true);
  try{await api(path,{method:"PUT",body:JSON.stringify({bankId,previousId:row.purchase_bank_id??null})});saved();}
  catch(e){setError(e instanceof Error?e.message:"저장하지 못했습니다.");setBusy(false);}
 }
 return <CashDialog title="매입 세금계산서 · 출금 연결" onClose={close} closeDisabled={busy}>
  <h3>{row.counterparty} · {money(row.amount)}</h3><p>작성일 {row.date} · 승인번호 {row.purchase_approval}</p>
  <AccountingRecordTable primary={[0,1,2]} className="cash-table"><thead><tr><th>출금일</th><th>적요</th><th>금액</th><th>연결</th></tr></thead><tbody>
   {query.data?.map(b=><tr key={b.id}><td>{b.date}</td><td>{b.description}</td><td>{money(b.amount)}</td><td><button disabled={busy} onClick={()=>void save(b.id===row.purchase_bank_id?null:b.id)}>{b.id===row.purchase_bank_id?"연결 해제":"선택"}</button></td></tr>)}
  </tbody></AccountingRecordTable>{query.data?.length===0&&<p>금액이 일치하는 출금이 없습니다.</p>}{(error||query.error)&&<p role="alert">{error||String(query.error)}</p>}
 </CashDialog>;
}
