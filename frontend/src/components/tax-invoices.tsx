"use client";
import {taxLabel} from "@/lib/equipment";
import { useAccountingStep } from "./use-accounting-step";
import { customerIssues } from "@/lib/invoice-checks";
import { FilePicker } from "@/components/file-picker";
import { AccountingRecordTable } from "./accounting-record-table";
import { OfficeToast, useOfficeToast } from "./office-toast";
import { RecurringInvoices } from "./recurring-invoices";
import { PurchaseInvoiceDetail } from "./purchase-invoice-detail";
import { purchaseDescription, purchasePaymentStatus, type PurchaseInvoice } from "@/lib/purchase-invoices";
import { SearchField } from "./search-field";
import { AccountingMonthNavigation } from "./accounting-month-navigation";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { monthBounds, shiftMonth } from "@/lib/cash-planning";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useOfficePathname, useOfficeTabActive } from "./office-tab-context";
import { InvoiceDetail } from "./invoice-detail";
import { createPortal } from "react-dom";
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check, CircleHelp, FileText, Pencil, Plus, Printer, RefreshCw, Search, Settings2, Trash2, X } from "lucide-react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { api, request } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import { earliestInvoiceScheduleDate, emptyItem, emptyParty, grossPriceText, invoiceMoney, invoiceDisplayStatus, invoiceStatusKey, invoiceStatuses, invoiceStatusDetail, koreaToday, lineAmounts, newDocument, type InvoiceSource, type Invoice, type InvoiceDocument, type InvoiceItem, type InvoiceSettings, type Party } from "@/lib/tax-invoices";

import { AccountingLoader } from "./loading-indicator";

import { TableColumnFilter, emptyColumnFilter, type ColumnFilterValue } from "./table-column-filter";

const base = "/accounting/tax-invoices";
type Customer = { id: string; party?: Party; name: string; business_no: string | null; source?: "saved" | "history" | "directory"; version?: number };
function recipientRegion(address?: string) {
  const parts = address?.trim().split(/\s+/) ?? [];
  return parts.slice(0, 3).filter((part, index) => index === 0 || /[시군구]$/.test(part)).join(" ");
}
type CustomerPage = { rows: Customer[]; total: number; page: number; pageSize: number };
const mailResults = {
  PENDING:"요청 중", ACCEPTED:"바로빌 접수", FAILED:"발송 거절", UNKNOWN:"결과 미확인",
};
type MailHistory = {savedEmail:string; rows:{
  id:number; recipient:string; sender:string; sent_at:string;
  result:keyof typeof mailResults; provider_code:number|null;
}[]};
type Action = (fn: () => Promise<void>) => Promise<void>;

export function TaxInvoices() {
  const settings = useApiQuery<InvoiceSettings>(`${base}/settings`);
  const router = useRouter();
  const pathname = useOfficePathname();
  const isDetail = /^\/accounting\/tax-invoices\/[1-9]\d*$/.test(pathname);
  const recurring = pathname === base + "/recurring";
  const purchaseView = pathname === base + "/purchases" || pathname.startsWith(base + "/purchases/");
  const purchaseFilters = usePurchaseFilters();
  const purchaseDetailId = pathname.match(/^\/accounting\/tax-invoices\/purchases\/([1-9]\d*)$/)?.[1];
  const detail = useApiQuery<Invoice>(pathname, isDetail);
  const [importSalesOpen, setImportSalesOpen] = useAccountingStep(false);
  const [localSelection, setSelected] = useState<Invoice | "new" | null>(null);
  const sourceRequired = isDetail && detail.data?.environment === "hometax";
  const source = useApiQuery<InvoiceSource>(pathname + "/source", sourceRequired);
  const selected = isDetail ? detail.data ? {...detail.data, ...(sourceRequired ? source.data : undefined)} : null : localSelection;
  const mailEnabled=!!(isDetail && selected && selected!=="new" && selected.environment!=="hometax" &&
    ["ISSUED","CANCELLED","SENDING","UNKNOWN"].includes(selected.status));
  const mail=useApiQuery<MailHistory>(pathname+"/emails",mailEnabled);
  const hasResentEmail = mailEnabled && mail.data?.rows.some(row => row.result === "ACCEPTED" || row.result === "UNKNOWN") === true;
  const providerMail=useApiQuery<{opened:string; rows:{seq:string;type:string;date:string;memo:string}[]}>(pathname+"/emails/provider",hasResentEmail);
  const [recipient,setRecipient]=useAccountingStep<{id:number;email:string}|null>(null);
  const autoSyncPath = useRef("");
  const [syncingPath, setSyncingPath] = useState("");
  const syncTarget = isDetail && selected && selected !== "new" && selected.status === "ISSUED" && !["4","5"].includes(String(selected.nts_state)) ? pathname : "";
  useEffect(() => {
    if (!isDetail) { autoSyncPath.current = ""; return; }
    if (!syncTarget || autoSyncPath.current === syncTarget) return;
    autoSyncPath.current = syncTarget;
    setSyncingPath(syncTarget);
    void api<Invoice>(syncTarget + "/sync", {method:"POST"})
      .catch(() => undefined)
      .finally(() => setSyncingPath(current => current === syncTarget ? "" : current));
  }, [isDetail, syncTarget]);
  const syncing = syncingPath === pathname;
  const [correctId,setCorrectId] = useAccountingStep<number|null>(null);
  const [newTime,setNewTime] = useState("02:00");
  const [reschedule, setReschedule] = useAccountingStep<string | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const writing = localSelection === "new" || editingId !== null;
  const origin=useRef<{list:string;detail:string;panel:number;top:number;left:number;page:number}|null>(null);
  function rememberInvoice(detail:string){
    const root=workspace.current;
    const box=root?.querySelector(".tax-list-scroll");
    origin.current={list:pathname,detail,panel:root?.closest(".office-tab-panel")?.scrollTop??0,
      top:box?.scrollTop??0,left:box?.scrollLeft??0,page:window.scrollY};
  }
  function returnToList(){
    const listPath=purchaseView?base+"/purchases":base;
    if(origin.current?.detail===pathname&&origin.current.list===listPath)router.back();
    else router.replace(listPath);
  }
  useLayoutEffect(() => {
    const panel = workspace.current?.closest<HTMLElement>(".office-tab-panel");
    if (!panel||panel.hidden) return;
    const from=origin.current;
    if(from?.list===pathname&&!writing){
      const restore=()=>{
        panel.scrollTop=from.panel;
        window.scrollTo(0,from.page);
        workspace.current?.querySelector(".tax-list-scroll")?.scrollTo(from.left,from.top);
      };
      restore();
      const frame=requestAnimationFrame(restore);
      return ()=>cancelAnimationFrame(frame);
    }
    if(from?.detail!==pathname)origin.current=null;
    panel.scrollTo({top: 0, behavior: "instant"});
    window.scrollTo({top: 0, behavior: "instant"});
  }, [pathname, writing]);
  const draftDetail = isDetail && selected !== "new" && selected?.id !== editingId;
  const [toast, setToast] = useOfficeToast<{text: string; tone: "success" | "failure" | "warning"}>();
  const [customerManager, setCustomerManager] = useAccountingStep(false);
  const [profile, setProfile] = useAccountingStep(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [month,setMonth]=useState(()=>koreaToday().slice(0,7));
  const monthRange=monthBounds(month);
  const [written,setWritten]=useState(emptyColumnFilter);
  const from=written.from && written.from>monthRange.from ? written.from : monthRange.from;
  const to=written.to && written.to<monthRange.to ? written.to : monthRange.to;
  const [keyword, setKeyword] = useState("");
  const [condition, setCondition] = useState("corpName");
  const listKeyword = useDebouncedValue(keyword.trim());
  const [status, setStatus] = useState<ColumnFilterValue>(emptyColumnFilter);
  const [supplyFilter,setSupplyFilter]=useState(emptyColumnFilter);
  const [bySupply,setBySupply]=useState(true);
  const [sort, setSort] = useState<ColumnFilterValue["sort"]>("");


  const [page, setPage] = useState(1);
  const active = useOfficeTabActive();
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  const validDates = days >= 0 && days < 200;
  const list = useApiQuery<{ rows: Invoice[]; total: number }>(`${base}?${new URLSearchParams({ from, to, keyword: listKeyword, condition, states: status.selected === null ? "" : status.selected.join(",") || "NONE", ...(supplyFilter.from?{supplyFrom:supplyFilter.from}:{}), ...(supplyFilter.to?{supplyTo:supplyFilter.to}:{}), bySupply:String(bySupply), ascending: String(sort === "asc"), page: String(page) })}`, validDates && !selected && !isDetail && !purchaseView && !recurring);
  function changeMonth(next:string){
    if(next){setMonth(next);setWritten(emptyColumnFilter);setPage(1);}
  }
  async function act(action: () => Promise<void>) {
    setBusy(true); setError(""); setMessage("");
    try { await action(); } catch (e) { setError(e instanceof Error ? e.message : "처리하지 못했습니다."); } finally { setBusy(false); }
  }
  function closeEditor() {
    if (isDetail) returnToList();
    setEditingId(null); setSelected(null); setEditorDirty(false);  setError(""); setMessage("");
  }
  function create() { setEditingId(null); setSelected("new");  setError(""); setMessage(""); }
  const currentTab=recurring ? 2 : purchaseView ? 1 : 0;
  const tabs=<div className="cash-segment tax-kind-tabs" role="group" aria-label="세금계산서 종류">
    {["매출","매입","정기발행"].map((label,index)=><button key={label} aria-pressed={currentTab===index} className={currentTab===index?"selected":""} onClick={()=>{if(currentTab!==index)router.push(base+["","/purchases","/recurring"][index]);}}>{label}</button>)}
  </div>;
  const listHeader=<>
    <header className="cash-page-heading cash-plan-heading tax-page-heading">
      <div><h2 className="tax-page-title">세금계산서</h2></div>
      {/* Reserve the actual action height even when large text or narrow screens wrap the buttons. */}
      <div className="tax-actions" inert={currentTab!==0} style={{visibility:currentTab===0?"visible":"hidden"}}>
        <button onClick={() => setCustomerManager(true)}>거래처 관리</button>
        <button disabled={!settings.data || busy} onClick={() => setProfile(true)}><Settings2 size={15} />공급자 설정</button>
      </div>
    </header>
    {tabs}
  </>;
  if(recurring)return <div className="accounting-dashboard tax-workspace accounting-office">
    {listHeader}<RecurringInvoices/>
  </div>;
  if(purchaseView)return <div ref={workspace} className="accounting-dashboard tax-workspace accounting-office">
    {!purchaseDetailId && listHeader}
    <PurchaseInvoices remember={rememberInvoice} onBack={returnToList} detailId={purchaseDetailId} filterState={purchaseFilters} />
  </div>;
  return <div ref={workspace} className="accounting-dashboard tax-workspace accounting-office" data-unsaved={editorDirty} data-navigation-busy={busy}>
    {toast && <OfficeToast tone={toast.tone} onClose={() => setToast(null)}>{toast.text}</OfficeToast>}
    {selected || isDetail ? <header className="cash-page-heading cash-plan-heading tax-page-heading">
      <div><h2 className="tax-page-title">{selected === "new" || (selected?.status === "DRAFT" && !draftDetail) ? "세금계산서 발행" : selected?.status === "SCHEDULED" && !draftDetail ? "예약 내용 수정" : "세금계산서 상세"}</h2></div>
      <button className="tax-back" onClick={closeEditor} disabled={busy}><ArrowLeft size={16} />목록으로</button>
    </header> : listHeader}
    {settings.data?.environment === "test" && <p className="tax-notice">바로빌 테스트 환경입니다.</p>}
    {settings.isError && <p className="error" role="alert">{settings.error.message}</p>}{error && <p className="error" role="alert">{error}</p>}{message && <p className="tax-success" role="status">{message}</p>}{busy && <AccountingLoader label="처리 중" />}
    {customerManager && <CustomerBook close={() => setCustomerManager(false)} />}
    {profile && settings.data && <IssuerSettings settings={settings.data} busy={busy} error={error} close={() => setProfile(false)} act={act} saved={() => { setProfile(false); setMessage("공급자 기본정보를 저장했습니다."); }} />}
    {isDetail && detail.isError && <p role="alert">{detail.error.message}</p>}
    {isDetail && detail.isLoading && <AccountingLoader centered label="세금계산서를 불러오는 중" />}
    {selected && selected !== "new" && (!["DRAFT","SCHEDULED"].includes(selected.status) || draftDetail) ? <>
      <div className="cash-actions invoice-actions">
        <a href="https://www.hometax.go.kr/" target="_blank" rel="noopener noreferrer">홈택스 열기 ↗</a>
        {selected.status === "SCHEDULED" ? <>
          <button disabled={busy} onClick={() => setEditingId(selected.id)}>예약 내용 수정</button>
          <button disabled={busy} onClick={() => {setNewTime(selected.scheduled_time || "02:00"); setReschedule([String(selected.scheduled_date).slice(0,10), earliestInvoiceScheduleDate()].sort()[1]);}}>예약 일시 변경</button>
          <button disabled={busy} onClick={() => void act(async () => {
            if (!window.confirm("예약을 삭제할까요? 이 계산서는 발송되지 않습니다.")) return;
            await api(base + "/" + selected.id + "/reservation?version="+selected.version, {method:"DELETE"});
            router.replace(base); setToast({tone:"success",text:"발급 예약을 삭제했습니다."});
          })}>예약 삭제</button>
        </> : selected.status === "DRAFT" ? <button onClick={() => setEditingId(selected.id)}>이어서 작성</button> :
          <button disabled={busy || syncing} onClick={() => void act(async () => { await api<Invoice>(`${base}/${selected.id}/sync`, { method: "POST" }); await detail.refetch(); })}><RefreshCw size={16} />{syncing ? "상태 조회 중" : "상태 조회"}</button>}
        {["FAILED","CANCELLED"].includes(selected.status) && <button disabled={busy || syncing} onClick={()=>void act(async()=>{
          if(!window.confirm("이 세금계산서를 인트라넷 목록에서 삭제할까요? 발급 이력은 보존됩니다.")) return;
          await api(base+"/"+selected.id+"?version="+selected.version,{method:"DELETE"});
          setSelected(null); setEditingId(null); router.replace(base); setToast({tone:"success",text:"세금계산서를 삭제했습니다."});
        })}>삭제</button>}
        {selected.environment!=="hometax" && selected.status==="ISSUED" && selected.remote_state==="3014" && ["1","5"].includes(String(selected.nts_state)) &&
          <button disabled={busy || syncing} onClick={() => {
            if(!confirmTransmission(selected.customer_name,invoiceMoney(selected.total_amount),false)) return;
            void act(async () => {
              const row=await api<Invoice>(base+"/"+selected.id+"/send-nts",{method:"POST",body:JSON.stringify({version:selected.version,confirmed:true})});
              setToast(row.error_message ? {tone:"warning",text:row.error_message} : {tone:"success",text:"국세청 전송을 요청했습니다. 상태 조회에서 완료 여부를 확인하세요."});
              await detail.refetch();
            });
          }}>{String(selected.nts_state)==="5"?"국세청 재전송":"국세청 즉시 전송"}</button>}
        {selected.status==="ISSUED" && selected.remote_state==="3014" && String(selected.nts_state)==="1" && <button disabled={busy || syncing} onClick={() => void act(async () => {
          if(!window.confirm("바로빌 발급을 취소할까요? 취소되면 목록에서 자동으로 삭제됩니다.")) return;
          const row=await api<Invoice>(base+"/"+selected.id+"/cancel",{method:"POST",body:JSON.stringify({version:selected.version})});
          if (row.status === "CANCELLED") {
            setSelected(null);
            setEditingId(null);
            router.replace(base);
            setToast({tone:"success", text:"바로빌 발급을 취소하고 목록에서 삭제했습니다."});
          } else {
            await detail.refetch();
            setToast({tone:"warning", text:row.error_message || "취소 결과를 확인해주세요."});
          }
        })}>발급취소</button>}
        {selected.environment!=="hometax" && selected.status==="ISSUED" && String(selected.nts_state)==="4" && selected.correction_sign!==-1 && <button disabled={busy} onClick={()=>setCorrectId(selected.id)}>수정발급</button>}
        {mailEnabled && selected.status==="ISSUED" &&
          <button disabled={busy || syncing || !mail.data} onClick={()=>{
            setError("");
            setRecipient({id:selected.id,email:mail.data?.savedEmail || mail.data?.rows.find(r=>r.result==="ACCEPTED")?.recipient || selected.document.customer.email || ""});
          }}>이메일 재발송</button>}
        <button disabled={sourceRequired && !source.data} onClick={() => window.print()}><Printer size={16} />인쇄 / PDF 저장</button>
      </div>
      {mailEnabled && mail.isError && <p role="alert">재발송 이력을 불러오지 못했습니다. <button onClick={()=>void mail.refetch()}>다시 조회</button></p>}
      {mailEnabled && recipient?.id===selected.id && selected.status==="ISSUED" &&
        <Modal title="이메일 재발송" close={()=>{if(!busy)setRecipient(null);}} actions={<>
          <button disabled={busy} onClick={()=>setRecipient(null)}>취소</button>
          <button className="tax-primary" disabled={busy || syncing || !/^[^\s@,;<>]+@[^\s@,;<>]+[.][^\s@,;<>]+$/.test(recipient.email.trim())}
            onClick={()=>{
              const email=recipient.email.trim();
              if(!window.confirm(`${selected.customer_name} · ${selected.write_date} · ${invoiceMoney(selected.total_amount)}\n\n${email} 주소로 기존 계산서를 다시 보낼까요?`)) return;
              void act(async()=>{
                try {
                  const response=await api<{result:keyof typeof mailResults}>(base+"/"+selected.id+"/emails",{
                    method:"POST",body:JSON.stringify({version:selected.version,email,confirmed:true}),
                  });
                  setRecipient(null);
                  setToast(response.result==="ACCEPTED"
                    ? {tone:"success",text:email+" 재발송 요청을 바로빌이 접수했습니다."}
                    : {tone:"warning",text:response.result==="FAILED"?"바로빌이 발송을 거절했습니다. 이력에서 코드를 확인해주세요.":"발송 결과가 불분명합니다. 다시 보내기 전에 바로빌 이력을 확인해주세요."});
                } finally {
                  await Promise.all([detail.refetch(),mail.refetch()]);
                }
              });
            }}>재발송</button>
        </>}>
          <p><strong>{selected.customer_name}</strong> · {selected.write_date} · {invoiceMoney(selected.total_amount)}</p>
          <p>계산서 원본 이메일　{selected.document.customer.email || "미등록"}</p>
          <p>거래처 기본 이메일　{mail.data?.savedEmail || "미등록"}</p>
          <label>받는 이메일<input data-initial-focus type="email" autoComplete="off" maxLength={100} disabled={busy}
            value={recipient.email} onChange={e=>setRecipient({id:selected.id,email:e.target.value})} /></label>
          <p>기존 계산서를 이메일로만 보냅니다. 원본과 거래처 기본정보는 변경되지 않으며 국세청에 다시 전송되지 않습니다.</p>
          {error && <p role="alert">{error} 다시 보내기 전에 재발송 이력을 확인해주세요.</p>}
        </Modal>}
      {mailEnabled && !!mail.data?.rows.length && <section className="invoice-mail-history">
        <div className="tax-section-head"><h3>이메일 재발송 이력</h3>
          {hasResentEmail && <button type="button" disabled={providerMail.isFetching} onClick={()=>void providerMail.refetch()}>새로 조회</button>}
        </div>
        <div><AccountingRecordTable primary={[0,1,4]}><thead><tr><th>구분</th><th>기록 시각</th><th>수신 주소 / 메모</th><th>요청자</th><th>처리 결과</th></tr></thead>
          <tbody>
            {mail.data.rows.map(row=><tr key={row.id}><td>재발송 요청</td><td>{row.sent_at}</td><td>{row.recipient}</td><td>{row.sender}</td>
              <td>{mailResults[row.result]}{row.result==="FAILED" && ` (${row.provider_code})`}{row.result==="UNKNOWN" && " · 바로빌 이력 확인 필요"}</td></tr>)}
            {hasResentEmail && providerMail.data?.rows.map(row=><tr key={row.seq}><td>바로빌 발송</td>
              <td>{row.date.replace(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/,"$1-$2-$3 $4:$5:$6")}</td><td>{row.memo || "—"}</td><td>—</td><td>{row.type}</td></tr>)}
          </tbody>
        </AccountingRecordTable></div>
        {hasResentEmail && <>
          {providerMail.isFetching && <AccountingLoader label="바로빌 이메일 발송 이력을 불러오는 중" />}
          {providerMail.isError && <p role="alert">{providerMail.error.message}</p>}
          {providerMail.data && <p>{providerMail.data.rows.length===0 && "바로빌 이메일 이력 없음 · "}계산서 이메일 개봉 상태　<strong>{providerMail.data.opened==="1"?"개봉":providerMail.data.opened==="0"?"미개봉":"미확인"}</strong></p>}
        </>}
      </section>}
      {selected.status === "SCHEDULED" && reschedule !== null && <Modal title="예약 일시 변경" close={() => setReschedule(null)} actions={<button disabled={busy || !newTime || reschedule < earliestInvoiceScheduleDate()} type="button" onClick={() => void act(async () => {
        await api(base + "/" + selected.id + "/schedule", {method:"PUT", body:JSON.stringify({version:selected.version,date:reschedule,time:newTime})});
        await detail.refetch(); setReschedule(null); setMessage("예약일을 변경했습니다.");
      })}>변경 저장</button>}>
        <label>발급일 <input type="date" min={earliestInvoiceScheduleDate()} value={reschedule} onChange={e => setReschedule(e.target.value)} /></label>
        <label>시간 (한국시간)<input type="time" value={newTime} onChange={e=>setNewTime(e.target.value)} /></label><p>예약은 바로빌 발급으로만 처리됩니다.</p>{error && <p role="alert">{error}</p>}
      </Modal>}
      {correctId===selected.id && <CorrectionForm key={selected.id} invoice={selected} close={()=>setCorrectId(null)} done={()=>{setCorrectId(null);void detail.refetch();}}/>}
      {selected.original_id && <Link href={base+"/"+selected.original_id}>원본 세금계산서 보기</Link>}
      {isDetail && !!selected.linkedPlans?.length && <section className="purchase-payment-summary">
        {selected.linkedPlans.map(p=><span key={p.id}>입금계획 #{p.id} · {p.planned_date??"일자 미정"} · {invoiceMoney(p.amount)}</span>)}
        <strong>계산서 잔액 {invoiceMoney(Number(selected.total_amount)-(selected.receipts??[]).reduce((s,r)=>s+Number(r.amount),0))}</strong>
      </section>}
      {isDetail && !!selected.receipts?.length && <section className="purchase-payment-summary" aria-label="확인된 입금 내역">
        <span className="tax-badge transmitted">입금 확인</span>
        {selected.receipts.map(receipt => <span key={receipt.id}>
          {receipt.received_at} · {receipt.account_name} · {receipt.description} · <strong>{invoiceMoney(receipt.amount)}</strong>
        </span>)}
      </section>}
      {!!selected.corrections?.length && <section><h3>수정발급 내역</h3>{Array.from(new Set(selected.corrections.map(r=>r.correction_group))).map(group=>{
        const parts=selected.corrections!.filter(r=>r.correction_group===group);const next=parts.find(p=>p.status!=="ISSUED");
        return <div key={group}><strong>{correctionLabels[parts[0].correction_code]} · {parts.filter(p=>p.status==="ISSUED").length}/{parts.length}장 바로빌 발급 완료</strong>
          {parts.map(p=><p key={p.id}>{p.deleted ? <span>{p.correction_part}번 · {invoiceMoney(p.total_amount)} · {invoiceStatuses[p.status]} (삭제됨)</span> : <Link href={base+"/"+p.id}>{p.correction_part}번 · {invoiceMoney(p.total_amount)} · {invoiceStatuses[p.status]} ↗</Link>}</p>)}
          {next && ["CORRECTION_READY","FAILED"].includes(next.status) && <button disabled={busy} onClick={()=>void act(async()=>{await api(base+"/"+selected.id+"/corrections/"+group+"/resume",{method:"POST"});await detail.refetch();})}>남은 문서 발급</button>}
        </div>;
      })}</section>}
      <p className="invoice-lookup-help">홈택스 로그인 후 ‘전자(세금)계산서 조회 → 발급 목록조회’에서 매출을 선택하고 작성일자로 조회하세요.</p>
      {sourceRequired && source.isLoading && <AccountingLoader label="세금계산서 원본 상세를 불러오는 중" />}
      {sourceRequired && source.isError && <p className="error" role="alert">원본 상세를 불러오지 못했습니다. {source.error.message} <button onClick={() => void source.refetch()}>원본 다시 조회</button></p>}
      {(!sourceRequired || source.data) && <InvoiceDetail invoice={selected} />}
      {active && (!sourceRequired || source.data) && createPortal(<div className="invoice-print"><InvoiceDetail invoice={selected} /></div>, window.document.body)}
    </> : selected && settings.data ? <InvoiceEditor
      key={typeof selected === "string" ? "new" : `${selected.id}-${selected.version}`}
      invoice={selected === "new" ? null : selected} settings={settings.data} busy={busy} act={act} onDirty={setEditorDirty}
      close={closeEditor} error={error}
      onSaved={row => { if (isDetail) void detail.refetch(); else setSelected(row); setEditingId(null); setEditorDirty(false); setMessage("예약 내용을 수정했습니다."); }}
      onIssueError={text => setToast({ tone: "warning", text })}
      onIssued={row => {

        if (row.status === "ISSUED" || row.status === "SCHEDULED") {
          if (isDetail) router.replace(base);
          setEditingId(null); setSelected(null); setEditorDirty(false);
          setToast({ tone: row.error_message ? "warning" : "success", text: row.error_message || (row.status === "SCHEDULED" ? `${row.scheduled_date} ${row.scheduled_time} 바로빌 발급을 예약했습니다.` : row.nts_state==="2" ? "발급 완료. 국세청 전송을 요청했습니다." : "바로빌 발급을 완료했습니다.") });
        } else {
          setSelected(null); setEditorDirty(false); setEditingId(null);
          if (isDetail) void detail.refetch(); else router.push(base + "/" + row.id);
          setToast({ tone: row.status === "FAILED" ? "failure" : "warning", text: [invoiceStatuses[row.status], invoiceStatusDetail(row)].filter(Boolean).join(" · ") });
        }
      }}
    /> : !selected && !isDetail && <>
      <form className="accounting-filter-bar accounting-filter-spaced cash-plan-filter-card" onSubmit={e => e.preventDefault()}>
        <label>검색 조건<select aria-label="검색 조건" value={condition} onChange={e => { setCondition(e.target.value); setPage(1); }}><option value="corpName">상호</option><option value="corpNum">사업자번호</option><option value="mgtNum">관리번호</option></select></label>
        <label>검색어<SearchField wrapperClassName="tax-search-input" leading={<Search size={16} aria-hidden />} aria-label="검색어" placeholder="검색어" value={keyword} onValueChange={value => { setKeyword(value); setPage(1); }} maxLength={200} /></label>
        <InvoiceMonth month={month} change={changeMonth}/>
        <span className="tax-toolbar-spacer" />
        <button type="button" onClick={() => setImportSalesOpen(true)}>홈택스 매출 등록</button>
        <button type="button" className="tax-green" disabled={!settings.data || busy} onClick={create}><Plus size={16} />세금계산서 발행</button>
      </form>
      {importSalesOpen && <HistoricalSalesImport close={() => setImportSalesOpen(false)} saved={result => {
        setImportSalesOpen(false);
        setToast({tone:"success",text:`홈택스 매출 ${result.added}건 등록 · 기존 ${result.existing}건 · 계획 연결 ${result.linked}건`});
      }} />}
      {!validDates && <p className="error" role="alert">조회 기간을 200일 이내로 선택해주세요.</p>}{list.isError && <p className="error" role="alert">{list.error.message}</p>}{list.isLoading && validDates && <AccountingLoader centered label="세금계산서를 불러오는 중" />}
      {list.data && validDates && <><div className="tax-list"><div className="tax-list-scroll"><AccountingRecordTable largeTextCardsUntil={1199} primary={[1,2,3,6]}><thead><tr><th scope="col">번호</th><th>공급받는자</th><th>합계금액</th>
        <th><TableColumnFilter label="상태" value={status} options={[...Object.entries(invoiceStatuses).filter(([id]) => id !== "CANCELLED"), ["TRANSMITTED","국세청 전송 완료"]].map(([value,label]) => ({value,label}))} onChange={value => { setStatus(value); setPage(1); }} /></th>
        <th><TableColumnFilter label="작성일자" dates options={[]} value={{...emptyColumnFilter, from:written.from,to:written.to, sort:bySupply?"":sort}} onChange={value => { setWritten(value); if(value.sort){setBySupply(false);setSort(value.sort);} setPage(1); }} /></th>
        <th aria-sort={!bySupply?"none":sort==="asc"?"ascending":"descending"}><TableColumnFilter label="공급일자" dates value={{...supplyFilter,sort:bySupply?sort||"desc":""}} onChange={next=>{
          setSupplyFilter(next);
          if(next.sort || bySupply){setBySupply(true);setSort(next.sort || "desc");}
          setPage(1);
        }}/></th><th>상세</th></tr></thead><tbody>{list.data.rows.map((row, index) => <tr key={row.id} onDoubleClick={event => { if (!(event.target as Element).closest("a")) { rememberInvoice(base+"/"+row.id); setEditingId(null); router.push(base + "/" + row.id); } }}><td className="invoice-sequence">{sort === "asc" ? (page - 1) * 30 + index + 1 : list.data!.total - (page - 1) * 30 - index}</td><td>{row.customer_name}<small>{taxLabel(row.tax_type)}</small>{row.customer_address && <small>{recipientRegion(row.customer_address)}</small>}<small>{formatBusinessNo(row.customer_business_no ?? "")}</small></td><td className="number">{invoiceMoney(row.total_amount)}</td><td className="tax-status-cell"><span className={`tax-badge ${invoiceStatusKey(row).toLowerCase()}`}>{row.original_id?"수정 · ":""}{invoiceDisplayStatus(row)}</span>{row.status === "SCHEDULED" && <small>{row.scheduled_date} {row.scheduled_time || "02:00"}</small>}{invoiceStatusDetail(row) && <small>{invoiceStatusDetail(row)}</small>}{row.environment === "test" && <small>테스트</small>}</td><td>{row.write_date}{row.nts_expected && <small title="바로빌 익영업일 자동전송 설정 기준">국세청 전송 예정 {row.nts_expected}</small>}</td><td>{row.supply_date || "—"}</td><td><Link href={base + "/" + row.id} onNavigate={()=>{rememberInvoice(base+"/"+row.id);setEditingId(null);}}>상세보기</Link></td></tr>)}</tbody></AccountingRecordTable></div>
        {!list.data.total && <div className="tax-empty"><FileText size={24} /><strong>발행된 세금계산서가 없습니다</strong><p>‘세금계산서 발행’으로 작성을 시작하세요.</p></div>}
        <div className="tax-pagination"><span>총 {list.data.total.toLocaleString()}건</span><div><button disabled={page <= 1 || busy} onClick={() => setPage(p => p - 1)}>이전</button><span>{page} / {Math.max(1, Math.ceil(list.data.total / 30))}</span><button disabled={page * 30 >= list.data.total || busy} onClick={() => setPage(p => p + 1)}>다음</button></div></div>
      </div></>}
    </>}
  </div>;
}

function CustomerBook({ close, onSelect, initialSearch = "" }: { close: () => void; onSelect?: (party: Party) => void; initialSearch?: string }) {
  const [keyword, setKeyword] = useState(initialSearch);
  const query = useDebouncedValue(keyword.trim());
  const [draft, setDraft] = useAccountingStep<Party | null>(null);
  const [version, setVersion] = useState<number | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const scrollBox = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const rows = useInfiniteQuery({
    queryKey: ["api", base + "/customers/scroll", query],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => request<CustomerPage>(base + "/customers?" + new URLSearchParams({ keyword: query, page: String(pageParam) }), { signal }),
    getNextPageParam: last => last.page * last.pageSize < last.total ? last.page + 1 : undefined,
  });
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = rows;
  useEffect(() => { scrollBox.current?.scrollTo(0, 0); }, [query]);
  useEffect(() => {
    if (!end.current || !hasNextPage || isFetching || isFetchNextPageError) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void fetchNextPage({ cancelRefetch: false });
    }, { root: scrollBox.current, rootMargin: "0px 0px 100px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, query]);
  async function save() {
    if (!draft || busy) return;
    if (!/^[0-9]{10}$/.test(draft.corpNum)) {
      setError("사업자번호를 숫자 10자리로 입력해주세요.");
      return;
    }
    setBusy(true); setError("");
    try { await api(`${base}/customers`, { method: "POST", body: JSON.stringify({ party: draft, version }) }); await rows.refetch(); setDraft(null); setMessage("거래처를 저장했습니다."); }
    catch(e) { setError(e instanceof Error ? e.message : "저장하지 못했습니다."); }
    finally { setBusy(false); }
  }
  return <><Modal title="거래처 · 자주 사용하는 수신자" close={close} actions={<button type="button" onClick={close}>닫기</button>}>
    <div className="tax-customer-search" onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); } }}><SearchField data-initial-focus aria-label="사업자번호 또는 거래처명" placeholder="사업자번호 또는 거래처명" value={keyword} onValueChange={setKeyword} maxLength={200} /><button type="button" onClick={() => { setDraft(emptyParty()); setVersion(undefined); setError(""); }}>수신자 등록</button></div>
    <p>등록한 거래처와 이전 세금계산서의 최근 수신자 정보를 검색합니다. 사업자번호는 하이픈 없이도 검색할 수 있습니다.</p>
    {!draft && error && <p className="error" role="alert">{error}</p>}{rows.isError && <p role="alert">{rows.error.message}</p>}{message && <p role="status">{message}</p>}
    {rows.isLoading && <AccountingLoader label="거래처를 불러오는 중" />}
    <div ref={scrollBox} className="tax-picker-table tax-recipient-scroll"><AccountingRecordTable primary={[1,2]}><thead><tr><th>구분</th><th>상호 / 사업자번호</th><th>수신자 / 이메일</th><th>관리</th></tr></thead><tbody>{rows.data?.pages.flatMap(page => page.rows).map(customer => {
      const c = customer.source === "history" && customer.party && !customer.party.contactName ? { ...customer, party: { ...customer.party, contactName: "담당자" } } : customer;
      return <tr key={c.id}><td>{c.source === "saved" ? "등록 거래처" : c.source === "directory" ? "기존 거래처" : "이전 발행 정보"}</td><td>{c.name}{c.party?.addr && <small>{recipientRegion(c.party.addr)}</small>}<small>{formatBusinessNo(c.business_no ?? "")}</small></td><td>{c.party?.contactName}<small>{c.party?.email}</small></td><td><div className="tax-actions">{onSelect && c.party && <button type="button" onClick={() => onSelect(c.party!)}>불러오기</button>}<button type="button" onClick={() => { setDraft(c.party ?? emptyParty()); setVersion(c.source === "saved" ? c.version : undefined); setError(""); }}>{c.source === "saved" ? "수정" : "수신자로 등록"}</button></div></td></tr>; })}</tbody></AccountingRecordTable>
      <div ref={end} aria-hidden="true" />
      {rows.isFetchingNextPage && <AccountingLoader label="거래처를 더 불러오는 중" />}
      {rows.isFetchNextPageError && <button type="button" onClick={() => void rows.fetchNextPage()}>다시 불러오기</button>}
    </div>
    {!rows.isFetching && rows.data?.pages[0]?.total === 0 && <p>일치하는 거래처가 없습니다. 수신자를 등록하거나 발행 화면에서 직접 입력해주세요.</p>}
  </Modal>
    {draft && <Modal title={version === undefined ? "수신자 등록" : "수신자 수정"} close={() => { if (!busy) setDraft(null); }} actions={<>
      <button type="button" disabled={busy} onClick={() => setDraft(null)}>취소</button>
      <button type="button" className="tax-primary" disabled={busy} onClick={() => void save()}>거래처 저장</button>
    </>}>
      {error && <p className="error" role="alert">{error}</p>}
      <fieldset disabled={busy}><PartyCard title="공급받는자" tone="customer" value={draft} onChange={value => { setDraft(value); if (value.corpNum !== draft.corpNum || value.taxRegId !== draft.taxRegId) setVersion(undefined); }} /></fieldset>
    </Modal>}
  </>;
}

function SectionHead({ title, action }: { title: string; action?: ReactNode }) {
  return <header className="tax-section-head"><h3>{title}</h3>{action}</header>;
}
function RequiredMark() {
  return <span className="tax-required" aria-hidden="true"> *</span>;
}
function confirmTransmission(customer:string, amount:string, issuing:boolean) {
  return window.confirm([`${customer} · ${amount}`, issuing ? "지금 발급하고 국세청에 즉시 전송할까요?" : "이 계산서를 국세청에 즉시 전송할까요?", "전송 후에는 발급을 취소할 수 없습니다. 변경하려면 수정세금계산서가 필요합니다."].join("\n\n"));
}

function IssueTimingHelp() {
  return <div className="tax-transmission-help">발급·국세청 전송 시점<InvoiceHelp label="발급·국세청 전송 시점 안내">
    <strong>언제 발급되고 전송되나요?</strong>
    <span><b>바로빌 발급</b> · 지금 발급합니다. 국세청 즉시 전송을 선택하면 발급 직후 전송을 요청합니다.</span>
    <span><b>예약 발급</b> · 선택한 일시(한국시간)에 바로빌에서 발급합니다.</span>
    <span><b>국세청 전송</b> · 바로빌 기본 설정에서는 실제 발급일의 다음 영업일 오후 2시부터 순차 전송합니다.</span>
  </InvoiceHelp></div>;
}

function InvoiceHelp({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return <span className={`tax-help${open ? " is-open" : ""}`} onMouseLeave={() => setOpen(false)}>
    <button type="button" aria-label={label} aria-describedby={id} aria-expanded={open} onClick={() => setOpen(true)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={e => { if (e.key === "Escape") { setOpen(false); e.stopPropagation(); } }}><CircleHelp size={15} /></button>
    <span id={id} role="tooltip" className="tax-help-tooltip">{children}</span>
  </span>;
}
function PurposeHelp() {
  return <InvoiceHelp label="청구와 영수 선택 안내"><strong>어떤 것을 선택하나요?</strong><span><b>청구</b> · 아직 대금을 받지 않았을 때</span><span><b>영수</b> · 이미 대금을 받았을 때</span><span>계산서 발행 후 입금받는 거래라면 ‘청구’를 선택하세요.</span></InvoiceHelp>;
}
function RadioField<T extends number|string>({ label, value, options, onChange, help }: { label: string; value: T; options: { value: T; label: string; disabled?: boolean }[]; onChange?: (value: T) => void; help?: ReactNode }) {
  const group=useId();
  return <div className="tax-labeled"><span className="tax-option-label">{label}{onChange && <RequiredMark />}{help}</span><div className="tax-radio-options" role="radiogroup" aria-label={label} aria-required={!!onChange}>{options.map(option => <label key={option.value} title={option.disabled ? "현재 지원하지 않는 발행 방식입니다." : undefined}><input type="radio" name={group} value={option.value} checked={value === option.value} disabled={option.disabled} onChange={() => onChange?.(option.value)} />{option.label}</label>)}</div></div>;
}
const requiredPartyFields = new Set<keyof Party>(["corpNum", "corpName", "ceoName", "addr", "bizType", "bizClass", "contactName", "email"]);
const partyRows: { key: keyof Party; label: string; placeholder?: string; type?: string }[][] = [
  [{ key: "corpNum", label: "사업자번호", placeholder: "숫자 10자리" }, { key: "taxRegId", label: "종사업장", placeholder: "예) 0001" }],
  [{ key: "corpName", label: "상호", placeholder: "법인명" }, { key: "ceoName", label: "대표자" }],
  [{ key: "addr", label: "주소" }],
  [{ key: "bizType", label: "업태" }, { key: "bizClass", label: "종목" }],
  [{ key: "contactName", label: "담당자" }, { key: "email", label: "이메일", type: "email" }],
  [{ key: "tel", label: "연락처", placeholder: "02-1234-1234", type: "tel" }, { key: "hp", label: "휴대폰", placeholder: "010-0000-0000", type: "tel" }],
];
function formatBusinessNo(value: string) {
  const digits = value.replace(/[^0-9]/g, "").slice(0, 10);
  return [digits.slice(0, 3), digits.slice(3, 5), digits.slice(5)].filter(Boolean).join("-");
}

function CustomerNotice({issues}: {issues:ReturnType<typeof customerIssues>}) {
  const messages=Object.values(issues);
  return messages.length ? <p className="invoice-required-info" role="status">발급 전에 거래처 정보를 확인해 주세요. {messages.join(" · ")}</p> : null;
}

function PartyCard({ issues, value, onChange, title, tone, locked = false }: { issues?:ReturnType<typeof customerIssues>; value: Party; onChange?: (value: Party) => void; title: string; tone: string; locked?: boolean }) {
  const fieldId = useId();
  return <section className={`tax-party ${tone}`} aria-label={title}>
    <div className="tax-party-vertical" aria-hidden="true">{[...title].map((character, i) => <span key={i}>{character}</span>)}</div>
    <div className="tax-party-body">{partyRows.map((row, ri) => <div className="tax-party-row" key={ri}>{row.map(field => <Fragment key={field.key}><label className="tax-party-label" htmlFor={`${fieldId}-${field.key}`}>{field.label}{requiredPartyFields.has(field.key) && <RequiredMark />}</label><div className="tax-party-value"><input aria-invalid={issues?.[field.key] ? true : undefined} aria-required={requiredPartyFields.has(field.key)} id={`${fieldId}-${field.key}`} aria-label={`${title} ${field.label}`} readOnly={locked} type={field.type || "text"} inputMode={field.key === "corpNum" ? "numeric" : undefined} maxLength={field.key === "corpNum" ? undefined : 200}
      value={field.key === "corpNum" ? formatBusinessNo(value.corpNum) : value[field.key] || ""}
      onKeyDown={e => { if (field.key === "corpNum" && e.key === "-") e.preventDefault(); }}
      onChange={e => onChange?.({ ...value, [field.key]: field.key === "corpNum" ? e.target.value.replace(/[^0-9]/g, "").slice(0, 10) : e.target.value })} placeholder={locked ? undefined : field.placeholder} /></div></Fragment>)}</div>)}</div>
  </section>;
}
function HistoricalSalesImport({ close, saved }: { close: () => void; saved: (result: { added: number; existing: number; linked: number }) => void }) {
  const [file, setFile] = useState<File>();
  const [linkPlans, setLinkPlans] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save() {
    if (!file || busy) return;
    setBusy(true);
    setError("");
    const body = new FormData();
    body.append("file",file);
    try { saved(await api<{ added: number; existing: number; linked: number }>(base + "/historical-sales?linkPlans=" + linkPlans, {method:"POST",body})); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "매출을 등록하지 못했습니다."); }
    finally { setBusy(false); }
  }
  return <Modal title="홈택스 기존 매출 등록" close={() => { if (!busy) close(); }} actions={
    <button type="button" className="tax-primary" disabled={!file || busy} onClick={() => void save()}>{busy ? "등록 중…" : "기존 매출 등록"}</button>
  }>
    <p>홈택스 매출 XLS에서 인터넷발급 내역을 가져옵니다. 승인번호가 같은 건은 건너뜁니다.</p>
    <FilePicker title="홈택스 매출 XLS" accept=".xls" disabled={busy} names={file ? [file.name] : []} onFiles={([selected]) => setFile(selected)} />
    <label className="cash-check"><input type="checkbox" disabled={busy} checked={linkPlans} onChange={event => setLinkPlans(event.target.checked)} />거래처·월·금액이 일치하는 입금 계획 연결</label>
    {error && <p role="alert" className="error">{error}</p>}
  </Modal>;
}

function Modal({ title, close, children, actions }: {
  title: string; close: () => void; children: ReactNode; actions?: ReactNode;
}) {
  const backdropPressed = useRef(false);
  const ref = useRef<HTMLElement>(null);
  const closeRef = useRef(close);
  useEffect(() => { closeRef.current = close; }, [close]);
  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (ref.current?.querySelector<HTMLElement>("[data-initial-focus]") ?? ref.current)?.focus();
    const listener = (event: KeyboardEvent) => {
      if (!ref.current?.contains(document.activeElement)) return;
      if (event.key === "Escape") { event.preventDefault(); closeRef.current(); }
      if (event.key === "Tab") {
        const nodes = ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]');
        if (!nodes?.length) return;
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener("keydown", listener);
    return () => { document.removeEventListener("keydown", listener); previouslyFocused?.focus(); };
  }, []);
  return <div className="tax-modal-backdrop"
    onPointerDown={event => { backdropPressed.current = event.target === event.currentTarget; }}
    onClick={event => {
      if (backdropPressed.current && event.target === event.currentTarget) close();
      backdropPressed.current = false;
    }}><section ref={ref} tabIndex={-1} className="tax-modal" onKeyDown={event => { if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault(); }} role="dialog" aria-modal="true" aria-label={title}><header><h3>{title}</h3><button type="button" className="modal-close-button" onClick={close} aria-label="닫기"><X aria-hidden /></button></header><div className="tax-modal-body">{children}</div>{actions && <footer className="tax-actions">{actions}</footer>}</section></div>;
}
const correctionLabels = ["","기재사항 착오정정","공급가액 변동","재화의 환입","계약의 해제","내국신용장 등 사후개설","착오에 의한 이중발급"];
type PreviewPart = { document: InvoiceDocument; supply: number; tax: number };

function CorrectionForm({invoice, close, done}: {invoice: Invoice; close: () => void; done: () => void}) {
  const [code,setCode] = useState(1);
  const [date,setDate] = useState(koreaToday);
  const [decrease,setDecrease] = useState(false);
  const [gross,setGross] = useState("");
  const [quantities,setQuantities] = useState(invoice.document.items.map(() => "0"));
  const [replacement,setReplacement] = useState(invoice.document);
  const correctionIssues = code===1 ? customerIssues(replacement.customer,invoice.issuer?.corpNum) : {};
  const [requestKey] = useState(() => crypto.randomUUID());
  const [preview,setPreview] = useState<PreviewPart[] | null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const currentTotal = (invoice.corrections ?? []).reduce(
    (total, correction) => correction.status === "ISSUED" ? total + BigInt(correction.total_amount) : total,
    BigInt(invoice.total_amount)
  );
  const difference = BigInt(gross || "0");
  const adjustedTotal = decrease ? currentTotal - difference : currentTotal + difference;
  const adjustmentSummary = <div className="invoice-adjustment-summary" role="status">
    <span>변경 전 합계 {invoiceMoney(currentTotal)} {decrease ? "−" : "+"} 변동 차액 {invoiceMoney(difference)}</span>
    <strong>변경 후 합계 (부가세 포함) {invoiceMoney(adjustedTotal)}</strong>
    {adjustedTotal < BigInt(0) && <span className="error">감액 금액이 변경 전 합계를 초과합니다.</span>}
  </div>;
  async function submit() {
    setBusy(true); setError("");
    try {
      const body=JSON.stringify({version:invoice.version,code,date,decrease,gross:code===2?gross:null,quantities,replacement:code===1?replacement:null,requestKey});
      const url=base+"/"+invoice.id+"/corrections";
      if(preview) { await api(url,{method:"POST",body}); done(); }
      else setPreview(await api<PreviewPart[]>(url+"/preview",{method:"POST",body}));
    } catch(e) { setError(e instanceof Error?e.message:"수정발급 결과를 확인해주세요."); }
    finally { setBusy(false); }
  }
  return <Modal title="수정세금계산서 발급" close={() => {if(!busy) close();}} actions={<>
    {preview && <button disabled={busy} onClick={() => setPreview(null)}>내용 수정</button>}
    <button className="tax-primary" disabled={busy || Object.keys(correctionIssues).length>0 || code===0 || (code===2 && (difference===BigInt(0) || adjustedTotal<BigInt(0)))} onClick={() => void submit()}>{busy?"처리 중…":preview?`수정세금계산서 ${preview.length}장 발급`:"발급 내용 확인"}</button></>}>
    <p>{invoice.customer_name} · 원본 승인번호 {invoice.nts_key} · {invoiceMoney(invoice.total_amount)}</p>
    {preview ? <><h4>{correctionLabels[code]}</h4>{code===2 && adjustmentSummary}{preview.map((p,i)=><p key={i}>{i+1}번 · {p.document.writeDate} · {p.document.customer.corpName} · 공급가액 {invoiceMoney(p.supply)} · 세액 {invoiceMoney(p.tax)} · 합계 {invoiceMoney(BigInt(p.supply)+BigInt(p.tax))}</p>)}</> :
    <fieldset disabled={busy} className="invoice-correction-form"><label>수정 사유<select data-initial-focus value={[3,5,6].includes(code)?0:code} onChange={e=>{setCode(Number(e.target.value)); setError("");}}>
      <option value={1}>입력 오류 (기재사항 착오정정)</option>
      <option value={2}>발급 후 금액 변경 (공급가액 변동)</option>
      <option value={4}>계약이 해제됐어요 (계약의 해제)</option>
      <option value={0}>기타 사유</option>
      </select></label>
    {[0,3,5,6].includes(code) && <label>기타 수정 사유<select value={code} onChange={e=>{setCode(Number(e.target.value)); setError("");}}>
      <option value={0} disabled>사유를 선택하세요</option>
      {[3,5,6].map(reason=><option key={reason} value={reason}>{correctionLabels[reason]}</option>)}
    </select></label>}
    {code===4 && <p>원본 금액 전액을 음수로 발급합니다. 실제 계약이 해제된 날짜를 입력하세요.</p>}
    {code>=2 && code<=5 && <label>{["","","변동일","반품일","계약 해제일","개설·발급일"][code]}<input type="date" min={invoice.document.writeDate} max={koreaToday()} value={date} onChange={e=>setDate(e.target.value)}/></label>}
    {code>=2 && code<=4 && /^\d{4}-\d{2}-\d{2}$/.test(date) && <p>발급기한 {new Date(Date.UTC(Number(date.slice(0,4)),Number(date.slice(5,7)),10)).toISOString().slice(0,10)}</p>}
    {code===2 && <><label>증감 구분<select value={decrease?"minus":"plus"} onChange={e=>setDecrease(e.target.value==="minus")}><option value="plus">증액</option><option value="minus">감액</option></select></label><label>변동 차액 (부가세 포함)<input inputMode="numeric" value={gross && Number(gross).toLocaleString("ko-KR")} onChange={e=>setGross(e.target.value.replace(/[^0-9]/g,"").slice(0,14))}/></label>{adjustmentSummary}<div>
      <strong>변동 차액 입력 방법</strong>
      <ol>
        <li>거래 금액이 실제로 변경된 날짜를 변동일에 입력하세요.</li>
        <li>변경 전후의 부가세 포함 합계를 비교해 증액 또는 감액을 선택하세요.</li>
        <li>전체 수량에 대해 달라진 금액만 원 단위로 입력하세요. 감액도 양수로 입력하면 자동으로 음수가 적용됩니다.</li>
      </ol>
      <p>증액 예시 · 합계가 110,000원에서 132,000원이 되면 ‘증액’을 선택하고 22,000원을 입력합니다.</p>
      <p>감액 예시 · 합계가 110,000원에서 88,000원이 되면 ‘감액’을 선택하고 22,000원을 입력합니다.</p>
      <p>‘발급 내용 확인’을 누르면 차액의 공급가액과 세액을 확인할 수 있습니다. 10% 과세 거래에서 위 감액 예시는 공급가액 −20,000원, 세액 −2,000원으로 표시됩니다.</p>
    </div></>}
    {(code===3 || code===5) && invoice.document.items.map((item,i)=><label key={i}>{item.name} · 대상 수량 (원본 {item.quantity})<input type="number" min="0" step="any" max={item.quantity} value={quantities[i]} onChange={e=>setQuantities(quantities.map((v,j)=>i===j?e.target.value:v))}/></label>)}
    {code===6 && <p>중복 발급된 이 원본을 음수 1장으로 상쇄합니다.</p>}
    {code===1 && <>
      <CustomerNotice issues={correctionIssues}/><PartyCard issues={correctionIssues} title="공급받는자" tone="customer" value={replacement.customer} onChange={customer=>setReplacement({...replacement,customer})}/>
      <label>비고<input value={replacement.remark||""} onChange={e=>setReplacement({...replacement,remark:e.target.value})}/></label>
      <label>과세 유형<select value={replacement.taxType} onChange={e=>setReplacement({...replacement,taxType:Number(e.target.value)})}>{(invoice.document.taxType===3?[3]:[1,2]).map(t=><option key={t} value={t}>{["","과세","영세율","면세"][t]}</option>)}</select></label>
      {replacement.items.map((item,i)=><div className="invoice-correction-item" key={i}>
        {(["date","name","specification","quantity",item.supplyAmount!=null?"supplyAmount":item.grossUnitPrice!=null?"grossUnitPrice":"unitPrice","note"] as const).map(k=><label key={k}>{{date:"공급일자",name:"품목",specification:"규격",quantity:"수량",grossUnitPrice:"세금 포함 단가",supplyAmount:"공급가액",unitPrice:"단가",note:"비고"}[k]}<input type={k==="date"?"date":"text"} value={item[k]??""} onChange={e=>setReplacement({...replacement,items:replacement.items.map((v,j)=>i===j?{...v,[k]:e.target.value}:v)})}/></label>)}
        {replacement.items.length>1 && <button onClick={()=>setReplacement({...replacement,items:replacement.items.filter((_,j)=>i!==j)})}>품목 삭제</button>}
      </div>)}<button onClick={()=>setReplacement({...replacement,items:[...replacement.items,emptyItem(replacement.writeDate)]})}>품목 추가</button>
    </>}</fieldset>}
    {error && <p role="alert" className="error">{error}</p>}
  </Modal>;
}

function IssuerSettings({ settings, busy, error, close, act, saved }: { settings: InvoiceSettings; busy: boolean; error: string; close: () => void; act: Action; saved: () => void }) {
  const [issuer, setIssuer] = useState(settings.issuer);
  return <Modal title="공급자 기본정보" close={() => { if (!busy) close(); }} actions={<><button className="accounting-cancel" disabled={busy} onClick={close}>취소</button><button disabled={busy || !settings.issueReady} onClick={() => void act(async () => { await api(`${base}/settings/import`, { method: "POST", body: JSON.stringify({ version: settings.version }) }); saved(); })}><RefreshCw size={16} />바로빌 정보 가져오기</button><button disabled={busy} className="tax-primary" onClick={() => void act(async () => { await api(`${base}/settings`, { method: "PUT", body: JSON.stringify({ issuer, version: settings.version }) }); saved(); })}>저장</button></>}>
    {error && <p className="error" role="alert">{error}</p>}<p>펜타웍스 공급자 정보는 작성 시 자동으로 입력됩니다.</p><fieldset disabled={busy}><PartyCard value={issuer} onChange={setIssuer} title="공급자" tone="supplier" /></fieldset>
  </Modal>;
}

function InvoiceEditor({ invoice, settings, busy, act, onSaved, onIssued, onIssueError, onDirty, close, error }: {
  invoice: Invoice | null; settings: InvoiceSettings; busy: boolean; act: Action; onSaved: (row: Invoice) => void;
  onIssued: (row: Invoice) => void; onIssueError: (text: string) => void;
  onDirty: (dirty: boolean) => void; close: () => void; error: string;
}) {
  const [document, setDocument] = useState<InvoiceDocument>(() => invoice?.document || newDocument());
  const [requestKey] = useState(() => crypto.randomUUID());
  const [mode,setMode] = useState(invoice?.status==="SCHEDULED"?"scheduled":"normal");
  const scheduleMode=mode==="scheduled";
  const immediate=mode==="immediate";
  const [scheduleTime,setScheduleTime]=useState("02:00");
  const [scheduleDate, setScheduleDate] = useState(() => invoice?.scheduled_date?.slice(0,10) || earliestInvoiceScheduleDate());
  function selectIssueMode(nextMode: string) {
    setMode(nextMode);
    if (nextMode === "immediate") {
      window.alert("국세청 즉시 전송\n\n최종 확인하면 바로빌에서 세금계산서를 발급하고 곧바로 국세청에 전송을 요청합니다. 국세청 전송 후 내용을 변경하려면 수정세금계산서를 발급해야 합니다.");
    } else if (nextMode === "scheduled") {
      window.alert("예약 발급\n\n예약을 확정하면 지정한 날짜와 시간(한국시간)에 바로빌에서 발급합니다. 국세청에는 실제 발급일의 다음 영업일 오후 2시부터 순차 전송합니다.");
    }
  }
  const modePicker=<div className="tax-issue-mode"><RadioField label="발급 방식" value={mode} onChange={selectIssueMode}
    options={[{value:"normal",label:"바로빌 발급",disabled:busy},{value:"immediate",label:"국세청 즉시 전송",disabled:busy},{value:"scheduled",label:"예약 발급",disabled:busy}]} /></div>;
  const [review, setReview] = useState(false);
  const delivery=useApiQuery<{nextDay:boolean}>(base+"/delivery-check?taxType="+document.taxType,review);
  const [issuer, setIssuer] = useState<Party>(() => invoice?.issuer || settings.issuer);
  const [issuerDraft, setIssuerDraft] = useState<Party>(issuer);
  const [issuerEditing, setIssuerEditing] = useState(false);
  const [picker, setPicker] = useAccountingStep(false);
  const [productPicker, setProductPicker] = useAccountingStep(false);
  const [productSearch, setProductSearch] = useState("");
  const debouncedProductSearch=useDebouncedValue(productSearch);
  const [pickedProducts, setPickedProducts] = useState<number[]>([]);
  const [dirty, setDirty] = useState(!invoice);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    onDirty(dirty || issuerEditing);
    if (!dirty && !issuerEditing) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty, issuerEditing, onDirty]);
  const editable = !invoice || ["DRAFT","SCHEDULED"].includes(invoice.status);
  const amounts = useMemo(() => document.items.map(item => lineAmounts(item, document.taxType)), [document.items, document.taxType]);
  const totals = useMemo(() => {
    const supply = amounts.reduce((sum, row) => sum + row.supply, BigInt(0));
    const tax = amounts.reduce((sum, row) => sum + row.tax, BigInt(0));
    return { supply, tax, total: supply + tax };
  }, [amounts]);
  const products = useApiQuery<InvoiceItem[]>(`${base}/products?keyword=${encodeURIComponent(debouncedProductSearch)}`, productPicker);
  const monthStart = `${document.writeDate.slice(0, 7)}-01`;
  const monthEnd = document.writeDate ? `${document.writeDate.slice(0, 7)}-${String(new Date(Number(document.writeDate.slice(0, 4)), Number(document.writeDate.slice(5, 7)), 0).getDate()).padStart(2, "0")}` : "";
  const update = (next: InvoiceDocument) => { setDocument(next); setDirty(true); setReview(false); };
  const setItem = (i: number, key: keyof InvoiceItem, value: string) => update({ ...document, items: document.items.map((item, j) => j === i ? { ...item, [key]: value } : item) });
  function changeWriteDate(writeDate: string) {
    const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(writeDate);
    if (!match) { update({ ...document, writeDate }); return; }
    const month = writeDate.slice(0, 7);
    const lastDay = new Date(Number(match[1]), Number(match[2]), 0).getDate();
    update({ ...document, writeDate, items: document.items.map(item => item.date && item.date.slice(0, 7) !== month
      ? { ...item, date: `${month}-${String(Math.min(Number(item.date.slice(8, 10)), lastDay)).padStart(2, "0")}` } : item) });
  }
  const pendingInvoice = useRef(invoice);
  async function persist() {
    const current = pendingInvoice.current;
    const saved = await api<Invoice>(current ? `${base}/${current.id}` : base, { method: current ? "PUT" : "POST", body: JSON.stringify({ requestKey, version: current?.version || 0, document, issuer }) });
    pendingInvoice.current = saved;
    return saved;
  }
  const issues=customerIssues(document.customer,issuer.corpNum);
  const invalidCustomer=Object.keys(issues).length>0;
  function submitReviewedInvoice() {
    if(invalidCustomer) return;
    const confirmed = immediate && confirmTransmission(document.customer.corpName, invoiceMoney(totals.total), true);
    if (immediate && !confirmed) return;
    void act(async () => {
      try {
        const row = invoice && !dirty ? invoice : await persist();
        const payload = scheduleMode
          ? {version:row.version, date:scheduleDate, time:scheduleTime}
          : {version:row.version, immediate, confirmed};
        const result = await api<Invoice>(`${base}/${row.id}/${scheduleMode ? "schedule" : "issue"}`, {
          method: scheduleMode ? "PUT" : "POST",
          body: JSON.stringify(payload),
        });
        onIssued(result);
        setReview(false);
      } catch (cause) {
        onIssueError(cause instanceof Error ? cause.message : "발급 결과를 확인해주세요.");
        throw cause;
      }
    });
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (invalidCustomer || busy || issuerEditing || !editable || !formRef.current?.reportValidity()) return;
    if (invoice?.status === "SCHEDULED") void act(async () => onSaved(await persist()));
    else if (settings.issueReady) setReview(true);
  }
  function addProducts() {
    const rows = pickedProducts.map(i => products.data?.[i]).filter((row): row is InvoiceItem => !!row).map(row => ({ ...row, date: document.writeDate, quantity: "1", supplyAmount:null, grossUnitPrice: grossPriceText(row, document.taxType), unitPrice: "", note: "" }));
    const items = [...document.items];
    if (rows.length && items.length === 1 && !items[0].name && !items[0].unitPrice && !items[0].grossUnitPrice && !items[0].supplyAmount) items.splice(0, 1);
    update({ ...document, items: [...items, ...rows].slice(0, 99) }); setProductPicker(false); setPickedProducts([]);
  }
  return <form ref={formRef} onSubmit={submit} className="tax-editor">
    <fieldset className="tax-sheet" disabled={busy || !editable}>
      <section className="tax-section">
        <SectionHead title="발행 옵션" action={<span className="tax-required-note"><RequiredMark /> 발급 시 필수 항목</span>} />
        <IssueTimingHelp />
        <div className="tax-option-top tax-issue-fields">
          <label className="tax-labeled tax-write-date"><span>{scheduleMode ? "예약 발급일자" : "작성일자"} <RequiredMark /></span>
            {scheduleMode ? <input type="date" aria-label="예약 발급일자" required min={earliestInvoiceScheduleDate()} value={scheduleDate}
              disabled={invoice?.status==="SCHEDULED"} onChange={e=>setScheduleDate(e.target.value)} />
              : <input type="date" aria-label="작성일자" required max={koreaToday()} value={document.writeDate} onChange={e=>changeWriteDate(e.target.value)} />}
          </label>
          <div className="tax-labeled"><span>거래처 <span className="tax-required">*</span></span><button className="tax-client-trigger" type="button" onClick={() => setPicker(true)}><span className={document.customer.corpName ? "" : "placeholder"}>{document.customer.corpName || "사업자번호로 거래처 검색"}</span><Search size={16} /></button></div>
        </div>
        {invoice?.status==="SCHEDULED" ? <p>발급 방식　예약 발급</p> : modePicker}
        <div className="tax-option-radios">
          <RadioField label="청구 / 영수" help={<PurposeHelp />} value={document.purposeType} options={[{ value: 2, label: "청구" }, { value: 1, label: "영수" }]} onChange={purposeType => update({ ...document, purposeType })} />
          <RadioField label="과세 유형" value={document.taxType} options={[{ value: 1, label: "과세" }, { value: 2, label: "영세" }, { value: 3, label: "면세" }]} onChange={taxType => update({ ...document, taxType })} />
          <RadioField label="계산서 유형" value={1} options={[{ value: 1, label: "일반" }, { value: 2, label: "수정", disabled: true }]} />
          <RadioField label="발행 방향" value={1} options={[{ value: 1, label: "정발행" }, { value: 2, label: "역발행", disabled: true }]} />
        </div>
        <label className="tax-memo">메모<textarea value={document.remark} maxLength={150} rows={2} onChange={e => update({ ...document, remark: e.target.value })} placeholder="상단 비고 (선택)" /></label>
      </section>
      <section className="tax-section"><SectionHead title="공급자 / 공급받는자" action={editable && <div className="tax-actions tax-issuer-actions"><span>공급자</span>{issuerEditing ? <><button className="accounting-cancel" type="button" onClick={() => setIssuerEditing(false)}>취소</button><button type="button" onClick={() => { setIssuer(issuerDraft); setIssuerEditing(false); setDirty(true); setReview(false); }}><Check size={14} />적용</button></> : <button type="button" aria-label="공급자 수정" onClick={() => { setIssuerDraft({ ...issuer }); setIssuerEditing(true); setReview(false); }}><Pencil size={14} />수정</button>}</div>} />{issuerEditing && <p className="tax-issuer-edit-note">수정한 공급자 정보는 이 세금계산서에만 적용됩니다. 수정 후 ‘적용’을 눌러주세요.</p>}<div className="tax-parties"><PartyCard title="공급자" tone="supplier" value={issuerEditing ? issuerDraft : issuer} onChange={setIssuerDraft} locked={!editable || !issuerEditing} /><PartyCard issues={issues} title="공급받는자" tone="customer" value={document.customer} onChange={customer => update({ ...document, customer })} locked={!editable} /></div></section>
      <section className="tax-section tax-items">
        <SectionHead title="품목" action={editable && <div className="tax-actions"><button type="button" onClick={() => { setProductPicker(true); setPickedProducts([]); }}><Search size={16} />제품 선택</button><button type="button" disabled={document.items.length >= 99} onClick={() => update({ ...document, items: [...document.items, emptyItem(document.writeDate)] })}><Plus size={16} />품목 추가</button></div>} />
        <p className="tax-item-note">금액 옆의 원을 눌러 입력 방식을 선택하세요. 공급가액은 수량 전체의 세전 금액입니다.<br/>※ 공급일자는 작성일자와 동일한 월({document.writeDate.slice(0, 7)})의 날짜만 선택할 수 있습니다.</p>
        <div className="tax-items-scroll"><AccountingRecordTable largeTextCardsUntil={1639} primary={[1,2,4,5,6,7]}><thead><tr>{["순번", "공급일자", "품목명", "규격", "수량", "세금 포함 단가", "공급가액", "세액", "비고", ""].map((h, i) => <th key={i}>{h}{["공급일자", "품목명", "수량"].includes(h) && <RequiredMark />}</th>)}</tr></thead><tbody>{document.items.map((item, i) => {
          const amount = amounts[i];
          const direct = item.supplyAmount != null;
          const gross = grossPriceText(item,document.taxType);
          const supply = String(item.supplyAmount ?? (gross ? amount.supply : ""));
          function changePrice(bySupply:boolean,value:string) {
            const next={...item,unitPrice:"",grossUnitPrice:bySupply?null:value,supplyAmount:bySupply?value:null};
            update({...document,items:document.items.map((row,j)=>i===j?next:row)});
          }
          function priceCell(bySupply:boolean){
            const selected=bySupply===direct;
            const title=bySupply?"공급가액":"세금 포함 단가";
            const value=bySupply?supply:gross;
            const label=(i+1)+"번 "+title;
            const converted=lineAmounts({...item,supplyAmount:bySupply?value:null,grossUnitPrice:bySupply?null:value},document.taxType);
            const difference=converted.supply+converted.tax-amount.supply-amount.tax;
            const warning=!selected && difference!==BigInt(0)
              ? "전환 시 합계 "+(difference>0?"+":"")+invoiceMoney(difference) : "";
            return <div className="tax-price-choice" title={warning||title+" 입력"}>
              <button type="button" aria-label={label+" 입력 선택"} aria-pressed={selected}
                onClick={e=>{
                  if(warning && !window.confirm(warning+"입니다. 입력 방식을 바꿀까요?"))return;
                  const cell=e.currentTarget.parentElement;
                  if(!selected)changePrice(bySupply,value);
                  requestAnimationFrame(()=>cell?.querySelector("input")?.select());
                }}>
                <i aria-hidden="true"/>
                {!selected && <span>{value?invoiceMoney(value):"—"}</span>}
              </button>
              {selected && <input aria-label={label} inputMode="numeric" required value={value.replace(/\B(?=(\d{3})+(?!\d))/g,",")}
                onChange={e=>{const digits=e.target.value.replaceAll(",","");if(/^\d{0,14}$/.test(digits))changePrice(bySupply,digits);}} placeholder="0"/>}
            </div>;
          }
          return <tr key={i}><td className="tax-line-number">{i + 1}</td><td><input aria-label={`${i + 1}번 공급일자`} type="date" required min={monthStart} max={monthEnd} value={item.date} onChange={e => setItem(i, "date", e.target.value)} /></td><td><input aria-label={`${i + 1}번 품목명`} required maxLength={100} value={item.name} onChange={e => setItem(i, "name", e.target.value)} placeholder="품목명" /></td><td><input aria-label={`${i + 1}번 규격`} maxLength={100} value={item.specification} onChange={e => setItem(i, "specification", e.target.value)} placeholder="EA" /></td><td><input aria-label={`${i + 1}번 수량`} type="number" min={Number(item.quantity) % 1 || 1} step="1" onKeyDown={e => { if (["-", "+", "e", "E"].includes(e.key)) e.preventDefault(); }} required value={item.quantity} onChange={e => { if (/^\d*(?:\.\d{0,4})?$/.test(e.target.value)) setItem(i, "quantity", e.target.value); }} /></td><td>{priceCell(false)}</td><td>{priceCell(true)}</td><td className="number">{invoiceMoney(amount.tax)}</td><td><input aria-label={`${i + 1}번 비고`} maxLength={100} value={item.note} onChange={e => setItem(i, "note", e.target.value)} placeholder="비고" /></td><td>{editable && document.items.length > 1 && <button className="tax-remove" type="button" aria-label={`${i + 1}번 품목 삭제`} onClick={() => update({ ...document, items: document.items.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>}</td></tr>;
        })}</tbody><tfoot><tr><td colSpan={6} className="number">합계</td><td className="number">{invoiceMoney(totals.supply)}</td><td className="number">{invoiceMoney(totals.tax)}</td><td colSpan={2} className="number tax-total">총액 {invoiceMoney(totals.total)}</td></tr></tfoot></AccountingRecordTable></div>
      </section>
    </fieldset>
    <CustomerNotice issues={issues}/>
    <footer className="tax-editor-footer"><button className="accounting-cancel" type="button" onClick={close} disabled={busy}>취소</button><button type="submit" className="tax-primary" disabled={invalidCustomer || busy || issuerEditing || (invoice?.status !== "SCHEDULED" && !settings.issueReady)}>{invoice?.status === "SCHEDULED" ? "예약 내용 저장" : "발행 / 예약"}</button></footer>
    {picker && <CustomerBook close={() => setPicker(false)} initialSearch={document.customer.corpNum} onSelect={customer => { update({ ...document, customer }); setPicker(false); }} />}
    {productPicker && <Modal title="제품 선택" close={() => setProductPicker(false)} actions={<><span className="tax-modal-picked">{pickedProducts.length}개 선택</span><button className="accounting-cancel" type="button" onClick={() => setProductPicker(false)}>취소</button><button type="button" className="tax-primary" disabled={!pickedProducts.length} onClick={addProducts}>선택</button></>}>
      <SearchField wrapperClassName="tax-picker-search" leading={<Search size={16} aria-hidden />} aria-label="제품 검색" placeholder="품목명 검색" value={productSearch} onValueChange={value => { setProductSearch(value); setPickedProducts([]); }} /><p className="tax-picker-hint">이전에 작성한 세금계산서의 품목을 선택할 수 있습니다.</p>
      {products.isError && <p className="error" role="alert">{products.error.message}</p>}<div className="tax-picker-table"><AccountingRecordTable primary={[0,1,3]}><thead><tr><th>선택</th><th>품목명</th><th>규격</th><th>세금 포함 단가</th></tr></thead><tbody>{products.data?.map((item, i) => <tr key={i}><td><input type="checkbox" aria-label={`${item.name} 선택`} checked={pickedProducts.includes(i)} onChange={e => setPickedProducts(e.target.checked ? [...pickedProducts, i] : pickedProducts.filter(index => index !== i))} /></td><td>{item.name}</td><td>{item.specification}</td><td className="number">{Number(grossPriceText(item, document.taxType)).toLocaleString("ko-KR")}원</td></tr>)}</tbody></AccountingRecordTable>{products.isLoading && <AccountingLoader label="품목을 불러오는 중" />}{products.data?.length === 0 && <p>저장된 품목이 없습니다. 품목 표에 직접 입력해주세요.</p>}</div>
    </Modal>}
    {review && <Modal title="발급 전 확인" close={() => { if (!busy) setReview(false); }} actions={<>
      <button className="accounting-cancel" type="button" disabled={busy} onClick={() => setReview(false)}>취소</button>
      <button type="button" className="tax-primary" onClick={submitReviewedInvoice}
        disabled={invalidCustomer || busy || delivery.isFetching || !delivery.data?.nextDay || delivery.isError || (scheduleMode && (!scheduleTime || scheduleDate < earliestInvoiceScheduleDate()))}>
        <Check size={16} />{scheduleMode ? "예약 확정" : immediate ? "발급 및 국세청 즉시 전송" : settings.environment === "test" ? "테스트 발급" : "바로빌 발급"}
      </button>
    </>}>
      {modePicker}
      {delivery.isLoading && <p>바로빌 국세청 전송 설정을 확인하고 있습니다.</p>}
      {delivery.isError && <div role="alert"><p className="error">{delivery.error.message}</p><button type="button" onClick={()=>void delivery.refetch()}>설정 다시 확인</button></div>}
      <p role="status">{immediate ? "지금 발급하고 국세청 전송을 바로 요청합니다. 전송 후에는 발급을 취소할 수 없습니다." :
        (scheduleMode ? "예약한 일시에 바로빌에서 발급합니다." : "지금 바로빌에서 발급합니다.")+" 국세청에는 발급 다음 영업일 오후 2시부터 순차 전송합니다."}</p>
      {scheduleMode && <div><label>예약 발급일 <input type="date" min={earliestInvoiceScheduleDate()} value={scheduleDate} onChange={e => setScheduleDate(e.target.value)} /></label>
        <label>발급 시간 (한국시간)<input type="time" value={scheduleTime} onChange={e=>setScheduleTime(e.target.value)} /></label><p>내일부터 예약할 수 있습니다. 예약 발급에는 즉시 전송이 적용되지 않습니다.</p></div>}
      {error && <p className="error" role="alert">{error}</p>}<p><strong>{issuer.corpName}</strong> → <strong>{document.customer.corpName}</strong></p><p>계산서 작성일자 {document.writeDate} · {document.purposeType === 1 ? "영수" : "청구"} · {invoiceMoney(totals.total)}</p><p>공급받는자 이메일: {document.customer.email || "미입력"}</p>
    </Modal>}
  </form>;
}

function InvoiceMonth({month,change}:{month:string;change:(next:string)=>void}){
 return <div className="accounting-month-field"><span>작성월</span><AccountingMonthNavigation label="작성월" onMove={n=>change(shiftMonth(month,n))}><input aria-label="작성월" type="month" value={month} onChange={e=>change(e.target.value)}/></AccountingMonthNavigation></div>;
}

function usePurchaseFilters() {
 const [condition,setCondition]=useState("corpName");
 const [keyword,setKeyword]=useState("");
 const [month,setMonth]=useState(()=>koreaToday().slice(0,7));
 const [filters,setFilters]=useState<Record<string,ColumnFilterValue>>({});
 return {condition,setCondition,keyword,setKeyword,month,setMonth,filters,setFilters};
}

function PurchaseInvoices({detailId,filterState,remember,onBack}:{remember:(url:string)=>void;onBack:()=>void;detailId?:string;filterState:ReturnType<typeof usePurchaseFilters>}){
 const router=useRouter();
 const {condition,setCondition,keyword,setKeyword,month,setMonth,filters,setFilters}=filterState;
 const normalize=(value:string)=>value.replace(/[\s-]/g,"").toLowerCase();
 const search=normalize(keyword);
 const query=useApiQuery<PurchaseInvoice[]>(`/accounting/counterparty-ledger/purchase-invoices?month=${month}`, !detailId);
 const columns=[
  {label:"공급자",kind:"text",read:(r:PurchaseInvoice)=>r.counterparty},
  {label:"합계금액",kind:"amount",read:(r:PurchaseInvoice)=>Number(r.amount)},
  {label:"지급 상태",kind:"text",read:purchasePaymentStatus},
  {label:"작성일자",kind:"date",read:(r:PurchaseInvoice)=>r.date},
  {label:"품목 / 적요",kind:"text",read:purchaseDescription},
  {label:"결제일시",kind:"date",read:(r:PurchaseInvoice)=>r.card_date??r.bank_date?.slice(0,10)??""},
  {label:"결제액",kind:"amount",read:(r:PurchaseInvoice)=>r.card_amount??r.bank_amount??0},
 ];
 const rows=(query.data??[]).filter(r=>normalize(condition==="corpName"?r.counterparty:condition==="description"?purchaseDescription(r):r.purchase_approval??"").includes(search)).filter(r=>columns.every(({label,kind,read})=>{
  const f=filters[label];
  if(!f)return true;
  const v=read(r);
  if(kind==="amount")return (!f.from||Number(v)>=Number(f.from))&&(!f.to||Number(v)<=Number(f.to));
  if(kind==="date")return (!f.from||String(v)>=f.from)&&(!f.to||String(v)<=f.to);
  return f.selected===null||f.selected.includes(String(v));
 }));
 if(filters["작성일자"]?.sort==="asc")rows.sort((a,b)=>a.date.localeCompare(b.date));
 function changeMonth(next:string){if(next){setMonth(next);setFilters({});}}
 if(detailId)return <PurchaseInvoiceDetail onBack={onBack} key={detailId} id={detailId}/>;
 return <section className="purchase-invoice-list"><div className="accounting-filter-bar accounting-filter-spaced cash-plan-filter-card">
 <label>검색 조건<select value={condition} onChange={e=>setCondition(e.target.value)}><option value="corpName">상호</option><option value="description">품목 / 적요</option><option value="approval">승인번호</option></select></label>
 <label>검색어<SearchField wrapperClassName="tax-search-input" leading={<Search size={16} aria-hidden/>} placeholder="검색어" value={keyword} onValueChange={setKeyword} maxLength={200}/></label>
 <InvoiceMonth month={month} change={changeMonth}/></div>
 <div className="tax-list"><div className="tax-list-scroll"><AccountingRecordTable largeTextCardsUntil={1359} primary={[1,2,3,8]}><thead><tr><th>번호</th>{columns.map(({label,kind,read})=><th key={label}><TableColumnFilter label={label} dates={kind==="date"} amounts={kind==="amount"} allowNegative value={filters[label]??emptyColumnFilter} options={kind==="text"?Array.from(new Set((query.data??[]).map(r=>String(read(r))))).sort().map(value=>({value,label:value})):[]} onChange={next=>setFilters(prev=>({...prev,[label]:next}))}/></th>)}<th>상세</th></tr></thead><tbody>{rows.map((r,index)=><tr key={r.id} onDoubleClick={event=>{if(!(event.target as Element).closest("a,button")){remember(base+"/purchases/"+r.id);router.push(base+"/purchases/"+r.id);}}}><td className="invoice-sequence">{rows.length-index}</td><td>{r.counterparty}<small>{taxLabel(r.tax_type)}</small></td><td className="number">{invoiceMoney(r.amount)}</td><td className="tax-status-cell"><span className={`tax-badge ${purchasePaymentStatus(r)!=="출금 미확인"?"transmitted":"unknown"}`}>{purchasePaymentStatus(r)}</span></td><td>{r.date}</td><td>{purchaseDescription(r)}</td><td>{r.card_date || r.bank_date || "—"}{r.bank_account_name && <small>{r.bank_account_name}</small>}</td><td className="number">{r.card_amount!=null?invoiceMoney(r.card_amount):r.bank_amount==null?"—":invoiceMoney(r.bank_amount)}</td><td><Link href={`${base}/purchases/${r.id}`} onNavigate={()=>remember(base+"/purchases/"+r.id)}>상세보기</Link></td></tr>)}</tbody></AccountingRecordTable></div><div className="tax-pagination"><span>총 {rows.length.toLocaleString()}건</span></div></div>
 {query.isLoading&&<AccountingLoader centered label="매입 계산서를 불러오는 중"/>}{query.isError&&<p role="alert">{query.error.message}</p>}{Boolean(query.data?.length)&&rows.length===0&&<p className="cash-empty">필터 조건에 맞는 계산서가 없습니다.</p>}{query.data?.length===0&&<p className="cash-empty">이 달에 등록된 매입 세금계산서가 없습니다.</p>}
 </section>;
}
