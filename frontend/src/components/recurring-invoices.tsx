"use client";
import { useAccountingStep } from "./use-accounting-step";
import { customerIssues, manualSelections, duplicateGroups, validNumber } from "@/lib/invoice-checks";

import { useState } from "react";
import { CalendarDays, Copy, ChevronDown, ArrowLeft, ArrowRight, Pencil } from "lucide-react";
import { SearchField } from "./search-field";
import { api } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import { monthBounds, shiftMonth } from "@/lib/cash-planning";
import { koreaToday, invoiceMoney, type InvoiceDocument, type Party } from "@/lib/tax-invoices";

const issueTime="09:00";
const path="/accounting/tax-invoices/recurring";
type Bill={id:number;document:InvoiceDocument;total_amount:number;supply_amount:number;tax_amount:number};
type Source=Bill & {issuedDate:string;registered:boolean};
type Selection={source:Source;customer:Party;contact:string;email:string;names:string[];remark:string};
const states={REVIEW:"확인 대기",APPROVED:"승인 완료",ACTIVE:"자동발행 중",PROCESSING:"발행 중",PAUSED:"일시정지",HOLD:"확인 필요",ENDED:"종료"};
type CalendarDates=Record<string,string>;
type Series=Bill & {previous_business_day:boolean;attempted:boolean|number;state:keyof typeof states;version:number;next_date:string;issue_time:string;issue_day:number;end_month?:string;message?:string;issuer:Party;last_status?:string};

function suggest(value:string,date:string){
  const [year,month]=date.split("-");
  return (value||"").replace(/(?<!\d)(?:(\d{4})(년\s*))?(0?[1-9]|1[012])월/g,(text,y,space,m)=>
    (y && year!==y)||Number(m)!==Number(month) ? text : (y?"{YYYY}"+space:"")+(m.startsWith("0")?"{MM}":"{M}")+"월");
}
function render(value:string,month:string){
  const prior=shiftMonth(month,-1), bounds=monthBounds(month);
  return value.replaceAll("{YYYY}",month.slice(0,4)).replaceAll("{MM}",month.slice(5))
    .replaceAll("{M}",String(Number(month.slice(5)))).replaceAll("{전월}",prior.replace("-","년 ")+"월")
    .replaceAll("{월초}",bounds.from).replaceAll("{월말}",bounds.to);
}
function itemDetails(p:Selection){
  return p.source.document.items.map((i,n)=><span key={n}>{i.supplyAmount!=null ? "수량 "+i.quantity+" · 공급가액 "+invoiceMoney(i.supplyAmount) : i.quantity==null || (i.unitPrice==null && i.grossUnitPrice==null) ?
          p.names.length===1?"수량·단가 누락으로 수량 1, 단가 "+invoiceMoney(p.source.supply_amount)+" 적용":"수량·단가 누락으로 개별 발급 필요":
          "수량 "+i.quantity+" × "+(i.grossUnitPrice??i.unitPrice)+"원"+(i.grossUnitPrice!=null?" (세금 포함)":"")} {i.specification} {i.note}</span>);
}

function addressLine(customer:Party){
  return "주소 · "+(customer.addr?.trim()||"주소 없음");
}

function summary(b:Bill){
  const d=b.document;
  return <div className="repeat-summary">
    <strong>{d.customer.corpName} · {invoiceMoney(b.total_amount)}</strong>
    <span>{addressLine(d.customer)}</span>
    <span>{d.customer.corpNum} · {d.purposeType===2?"청구":"영수"} · {["","과세","영세율","면세"][d.taxType]}</span>
    <span>공급가 {invoiceMoney(b.supply_amount)} · 세액 {invoiceMoney(b.tax_amount)}</span>
  </div>;
}

// The office header is fixed. Moving the document as well as the tab would hide the toolbar.
function alignInTab(target:HTMLElement | null,offset:number){
  const panel=target?.closest<HTMLElement>(".office-tab-panel");
  if(!target || !panel)return;
  window.scrollTo(0,0);
  panel.scrollTop+=target.getBoundingClientRect().top-panel.getBoundingClientRect().top-offset;
}

function SourceGroup({rows,chosen,manual,toggle}:{
  rows:Source[];chosen:Set<number>;manual:Map<number,string>;toggle:(source:Source)=>void;
}){
  const selected=rows.filter(r=>chosen.has(r.id)).length;
  const registered=rows.filter(r=>r.registered).length;
  const names=[...new Set(rows.map(r=>r.document.customer.corpName))];
  const numbers=new Set(rows.map(r=>r.document.customer.corpNum?.replace(/\D/g,"")));
  const reason=numbers.size===1 && rows[0].document.customer.corpNum?.replace(/\D/g,"")
    ? "사업자번호 · 금액 일치"
    : new Set(names.map(n=>n?.replace(/\s/g,"").toLowerCase())).size===1?"상호 · 금액 일치":"상호 또는 사업자번호와 금액 일치";
  const items=(r:Source)=>r.document.items.map(i=>i.name).join(", ");
  const addresses=new Set(rows.map(r=>r.document.customer.addr?.trim().replace(/\s+/g," ")||""));
  const differentAddresses=addresses.size>1;
  const remarks=new Set(rows.map(r=>r.document.remark));
  const variants=[...new Set(rows.map(items))];
  const itemSummary=variants.slice(0,2).join(" / ");
  const monthOnly=variants.length>1 && new Set(variants.map(text=>text.replace(/\d{1,2}월/g,"{M}월"))).size===1;
  function highlight(text:string){
    if(monthOnly)return text.split(/(\d{1,2}월)/).map((part,i)=>i%2?<span key={i} className="rc-difference">{part}</span>:part);
    return variants.length>1?<span className="rc-difference">{text}</span>:text;
  }
  return <details className="rc-group">
    <summary className="repeat-choice">
      <Copy size={16} aria-hidden/>
      <strong className="rc-source-name">{names.join(" / ")}<span className="rc-manual">{reason}{differentAddresses && (addresses.has("")?" · 주소 확인":" · 주소 다름")}</span>
        {differentAddresses && rows.filter(r=>chosen.has(r.id)).map(r=>
          <small key={r.id} style={{display:"block"}}>선택 · {r.document.customer.addr?.trim()||"주소 없음"}</small>)}
      </strong>
      <span className="rc-source-item">{monthOnly?highlight(itemSummary):itemSummary}{variants.length>2 && " 외 "+(variants.length-2)+"종"}</span>
      <span className="rc-source-date">{rows.length}건{registered>0 && " · 등록됨 "+registered+"건"}</span>
      <strong className="rc-source-amount">각 {invoiceMoney(rows[0].total_amount)}</strong>
      <span className="rc-source-type">{selected?selected+"건 선택":rows.length+"건 비교"} <ChevronDown size={15}/></span>
    </summary>
    <div className="rc-comparison">
      <strong>매월 반복할 내역만 선택하세요.</strong> 선택한 금액은 월 합계에 바로 반영됩니다.
      {selected>0 && selected+registered>1 && <strong className="rc-manual">선택 또는 등록된 내역이 여러 건입니다. 별도 계약인지 확인하세요.</strong>}
      {rows.map(r=>{
        const d=r.document,c=d.customer;
        const missing=Object.values(customerIssues(c));
        const other=manual.get(r.id)?.replace(/^중복 의심( · )?/,"");
        return <label className="repeat-choice" key={r.id}>
          <input type="checkbox" disabled={!!r.registered} checked={chosen.has(r.id)} onChange={()=>toggle(r)}/>
          <span className="rc-source-name"><b>{c.corpName}</b> · {c.corpNum||"번호 없음"}
            <small>주소　<span className={differentAddresses?"rc-difference":""}>{c.addr?.trim()||"주소 없음"}</span></small>
            <small>{c.contactName} {c.email}</small>
            {!r.registered && missing.length>0 && <span className="rc-manual">입력 필요 · {missing.join(", ")}</span>}
          </span>
          <span className="rc-source-item"><b>{highlight(items(r))}</b>
            <small>비고　<span className={remarks.size>1?"rc-difference":""}>{d.remark||"없음"}</span></small>
            {other && <span className="rc-manual">{other}</span>}
          </span>
          <span className="rc-source-date">발행 {r.issuedDate}<small>작성 {d.writeDate}</small></span>
          <span className="rc-source-type">{r.registered?"등록됨":d.purposeType===2?"청구":"영수"}</span>
          <strong className="rc-source-amount">{invoiceMoney(r.total_amount)}</strong>
        </label>;
      })}
    </div>
  </details>;
}

function scheduledLabel(nominal:string,adjust:boolean,calendar?:CalendarDates){
  if(!adjust)return dated(nominal);
  if(!calendar)return "영업일 확인 중";
  const actual=calendar[nominal];
  if(!actual)return nominal.slice(0,7)+" 자동발행 보류 · 직접 확인";
  return actual===nominal?dated(actual):nominal.slice(-2)+"일 → "+dated(actual);
}

function Reschedule({row,busy,cancel,save,calendar}:{row:Series;calendar?:CalendarDates;busy:boolean;cancel:()=>void;save:(date:string,monthly:boolean)=>void}){
  const [date,setDate]=useState(row.next_date);
  const [monthly,setMonthly]=useState(false);
  const month=row.next_date.slice(0,7);
  const following=shiftMonth(month,1);
  const hasNext=!row.end_month || following<=row.end_month.slice(0,7);
  const bounds=monthBounds(month);
  const today=koreaToday();
  const minimum=today>bounds.from?today:bounds.from;
  const valid=date>=minimum && date<=bounds.to && new Date(date+"T"+row.issue_time+"+09:00").getTime()>Date.now();
  const day=monthly?Number(date.slice(-2)):row.issue_day;
  const next=following+"-"+String(Math.min(day,Number(monthBounds(following).to.slice(-2)))).padStart(2,"0");
  const changed=date!==row.next_date || day!==row.issue_day;
  return <form className="repeat-summary rc-reschedule" onSubmit={e=>{
    e.preventDefault();
    if(valid && changed && !busy)save(date,monthly);
  }}>
    <div className="repeat-actions">
      <label>발행 예정일 <input style={{width:"auto"}} type="date" required min={minimum} max={bounds.to} value={date} disabled={busy}
        onChange={e=>setDate(e.target.value)}/></label>
      <span>{row.issue_time} (한국 시간)</span>
    </div>
    {hasNext && <div className="repeat-actions" role="radiogroup" aria-label="변경 범위">
      <label><input type="radio" name="scope" disabled={busy} checked={!monthly} onChange={()=>setMonthly(false)}/>이번 회차만 변경</label>
      <label><input type="radio" name="scope" disabled={busy} checked={monthly} onChange={()=>setMonthly(true)}/>이후 매월 발행일도 변경</label>
    </div>}
    <div aria-live="polite">{valid?<>
      <strong>작성일·공급일 {date}</strong>
      {hasNext?<> · 다음 회차 {scheduledLabel(next,row.previous_business_day,calendar)} (매월 {day===31?"말일":day+"일"})</>:" · 마지막 회차"}
      {hasNext && day>=29 && day<31 && <div>해당 날짜가 없는 달은 말일에 발행합니다.</div>}
    </>:<span role="alert">해당 월 안에서 발행 시각이 지나지 않은 날짜를 선택하세요.</span>}</div>
    <div className="repeat-actions">
      <button type="button" disabled={busy} onClick={cancel}>취소</button>
      <button type="submit" className="tax-primary" disabled={busy||!valid||!changed}>변경 저장</button>
    </div>
  </form>;
}

function canReschedule(row:Series){
  return !row.attempted && row.state!=="ENDED" && row.state!=="PROCESSING" &&
    new Date(monthBounds(row.next_date.slice(0,7)).to+"T"+row.issue_time+"+09:00").getTime()>Date.now();
}

function dated(value:string){
  return value+" ("+"일월화수목금토"[new Date(value+"T00:00Z").getUTCDay()]+")";
}

function BatchSchedule({rows,busy,error,cancel,save,calendar}:{calendar?:CalendarDates;
  rows:Series[];busy:boolean;error:string;cancel:()=>void;
  save:(selected:Series[],date:string,monthly:boolean)=>void;
}){
  const months=[...new Set(rows.map(r=>r.next_date.slice(0,7)))].sort();
  const [month,setMonth]=useState(months[0]);
  const [source,setSource]=useState("");
  const [date,setDate]=useState("");
  const [monthly,setMonthly]=useState(false);
  const [review,setReview]=useState(false);
  const [ids,setIds]=useState<Set<number>>(new Set());
  const candidates=rows.filter(r=>r.next_date.startsWith(month));
  const dates=[...new Set(candidates.map(r=>r.next_date))].sort();
  const visible=candidates.filter(r=>!source || r.next_date===source);
  const selected=visible.filter(r=>ids.has(r.id));
  const all=selected.length===visible.length;
  const bounds=monthBounds(month);
  const today=koreaToday();
  const min=today>bounds.from?today:bounds.from;
  const valid=date>=min && date<=bounds.to && selected.every(r=>new Date(date+"T"+r.issue_time+"+09:00").getTime()>Date.now());
  const day=Number(date.slice(-2));
  const following=shiftMonth(month,1);
  const lastDay=Number(monthBounds(following).to.slice(-2));
  const changes=selected.filter(r=>date!==r.next_date || (monthly && day!==r.issue_day));
  function toggle(id:number){
    const next=new Set(ids);
    if(next.has(id))next.delete(id);else next.add(id);
    setIds(next);
  }
  function showReview(value:boolean){
    setReview(value);
    requestAnimationFrame(()=>alignInTab(document.getElementById("repeat-top"),8));
  }
  return <section className="repeat repeat-config rc-batch" id="repeat-top">
    <header className="rc-tools">
      <button disabled={busy} onClick={()=>review?showReview(false):cancel()}><ArrowLeft size={16}/>{review?"선택 수정":"목록으로"}</button>
      <h2>{review?"변경 내역 확인":"발행일 일괄 변경"}</h2>
      <strong className="rc-total" aria-live="polite">{review?changes.length+"건 변경":selected.length+"건 선택"}</strong>
      {!review && <button className="rc-next" disabled={!valid||!changes.length} onClick={()=>showReview(true)}>변경 내역 확인</button>}
    </header>
    {error && <strong role="alert">{error} 목록으로 돌아가 최신 일정을 확인해주세요.</strong>}
    {!review?<div className="rc-batch-options">
      <div className="repeat-actions">
        <label>발행 월<select value={month} onChange={e=>{setMonth(e.target.value);setSource("");setIds(new Set());setDate("");setMonthly(false);}}>
          {months.map(m=><option key={m}>{m}</option>)}
        </select></label>
        <label>기존 예정일<select value={source} onChange={e=>{setSource(e.target.value);setIds(new Set());}}>
          <option value="">전체 날짜</option>
          {dates.map(d=><option key={d} value={d}>{dated(d)}{d===bounds.to?" · 말일":""}</option>)}
        </select></label>
        <label>새 발행일<input type="date" min={min} max={bounds.to} value={date} onChange={e=>setDate(e.target.value)}/></label>
        {date && valid && <strong>{dated(date)}</strong>}
      </div>
      <div className="repeat-actions" role="radiogroup" aria-label="변경 범위">
        <label><input type="radio" name="batch-scope" checked={!monthly} onChange={()=>setMonthly(false)}/>이번 회차만 변경</label>
        <label><input type="radio" name="batch-scope" checked={monthly} onChange={()=>setMonthly(true)}/>이후 매월 발행일도 변경</label>
      </div>
      {date && !valid?<strong role="alert">같은 달 안에서 선택한 모든 건의 발행 시각이 지나지 않은 날을 선택하세요.</strong>:
        date && selected.length>0 && !changes.length?<strong>이미 같은 일정입니다. 다른 날짜를 선택하세요.</strong>:
        <span>변경 가능한 건만 표시합니다. 발행 월이나 기존 예정일을 바꾸면 선택이 해제됩니다.</span>}
    </div>:<div className="rc-batch-options">
      <strong>작성일·공급일 {dated(date)} · {monthly?"이후 매월 "+(day===31?"말일":day+"일")+" 발행":"이번 회차만 변경"}</strong>
      <span>발행 시각과 승인·일시정지 상태는 유지됩니다. {monthly && day>=29 && day<31 && "해당 날짜가 없는 달은 말일에 발행합니다."}</span>
      {changes.length<selected.length && <span>일정이 같은 {selected.length-changes.length}건은 제외했습니다.</span>}
    </div>}
    <div className="rc-batch-list">
      {!review && <label className="rc-batch-all"><input type="checkbox" checked={all}
        ref={el=>{if(el)el.indeterminate=!all && selected.length>0;}}
        onChange={()=>setIds(new Set(all?[]:visible.map(r=>r.id)))}/>현재 목록 전체 선택 ({visible.length}건)</label>}
      {(review?changes:visible).map(r=>{
        const c=r.document.customer;
        const nextDay=monthly?day:r.issue_day;
        const next=following+"-"+String(Math.min(nextDay,lastDay)).padStart(2,"0");
        const details=<>
          <span><strong>{c.corpName}</strong><span>{c.addr?.trim()||"주소 없음"}</span><span>{r.document.items.map(i=>i.name).join(", ")}</span></span>
          <span><strong>{invoiceMoney(r.total_amount)}</strong><span>{states[r.state]} · {r.issue_time}</span></span>
          <span><span>{review?"기존 ":""}{dated(r.next_date)}</span>
          {review && <strong>변경 {dated(date)}</strong>}
          {review?<strong>{r.end_month && r.end_month.slice(0,7)<following?"마지막 회차":"다음 회차 "+scheduledLabel(next,r.previous_business_day,calendar)}</strong>:
            <span>매월 {r.issue_day===31?"말일":r.issue_day+"일"}</span>}</span>
        </>;
        return review?<div className="rc-batch-row" key={r.id}><CalendarDays size={20} aria-hidden/>{details}</div>:
          <label className="rc-batch-row" key={r.id}><input type="checkbox" checked={ids.has(r.id)} onChange={()=>toggle(r.id)}/>{details}</label>;
      })}
    </div>
    {review && <div className="repeat-actions">
      <button className="tax-primary" disabled={busy||!valid||!changes.length} onClick={()=>save(changes,date,monthly)}>
        {busy?"저장 중…":changes.length+"건 변경 저장"}
      </button>
      <button disabled={busy} onClick={()=>showReview(false)}>선택으로 돌아가기</button>
    </div>}
  </section>;
}

export function RecurringInvoices(){
  const current=koreaToday().slice(0,7);
  const [batch,setBatch]=useAccountingStep<Series[]|null>(null);
  const [changing,setChanging]=useState<string|null>(null);
  const [stage,setStage]=useAccountingStep<"list"|"select"|"edit"|"preview">("list",["list","select","edit","preview"]);
  const [month,setMonth]=useState(shiftMonth(current,-1));
  const [start,setStart]=useState(current),[end,setEnd]=useState("");
  const [day,setDay]=useState(31);
  const [search,setSearch]=useState("");
  const [onlyPicked,setOnlyPicked]=useState(false);
  const [expanded,setExpanded]=useState<number[]>([]);
  const [picks,setPicks]=useState<Selection[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const list=useApiQuery<Series[]>(path,stage==="list");
  const [previousBusinessDay,setPreviousBusinessDay]=useState(false);
  const calendar=useApiQuery<CalendarDates>(path+"/calendar",previousBusinessDay || !!list.data?.some(r=>r.previous_business_day));
  const sources=useApiQuery<Source[]>(path+"/sources?month="+month,stage==="select" && Boolean(month));
  function update(p:Selection,change:Partial<Selection>){
    setPicks(old=>old.map(item=>item===p?{...item,...change}:item));
  }
  function move(to:typeof stage){
    setBatch(null);setChanging(null);setStage(to);setError("");setNotice("");
    requestAnimationFrame(()=>alignInTab(document.getElementById("repeat-top"),8));
  }
  async function post(url:string,body:object,success?:string){
    setBusy(true);setError("");setNotice("");
    try{
      await api(url,{method:"POST",body:JSON.stringify(body)});
      setPicks([]);move("list");
      setNotice(success ?? (url===path?"등록했습니다. 발행월에 첫 달 내역을 확인하고 승인해주세요.":"변경했습니다."));
      await list.refetch();
    }catch(e){setError((e as Error).message);if(batch)alignInTab(document.getElementById("repeat-top"),8);}
    finally{setBusy(false);}
  }
  function action(row:Series,key:string,title:string,description=""){
    return <button type="button" className={key==="approve"?"tax-primary":""} disabled={busy} onClick={()=>{
      if(window.confirm([row.document.customer.corpName,addressLine(row.document.customer),invoiceMoney(row.total_amount),row.next_date+" "+row.issue_time,description,title+"하시겠습니까?"].filter(Boolean).join("\n")))
        void post(path+"/"+row.id,{version:row.version,action:key});
    }}>{title}</button>;
  }
  const alerts=<>{error && <strong role="alert">{error}</strong>}{notice && <span role="status">{notice}</span>}</>;
  if(batch)return <BatchSchedule calendar={calendar.data} rows={batch} busy={busy} error={error}
    cancel={()=>{move("list");void list.refetch();}}
    save={(rows,date,monthly)=>void post(path+"/reschedule",{
      targets:rows.map(({id,version})=>({id,version})),date,monthly
    },rows.length+"건의 발행일을 "+dated(date)+"로 변경했습니다.")}/>;
  const eligible=stage==="list"?list.data?.filter(canReschedule)??[]:[];
  if(stage==="list")return <section className="repeat" id="repeat-top">
    <div className="repeat-actions"><button className="tax-primary" disabled={busy} onClick={()=>{setExpanded([]);setMonth(shiftMonth(current,-1));setStart(current);setDay(31);setPreviousBusinessDay(false);setEnd("");setSearch("");setOnlyPicked(false);move("select");}}>지난달 발행 내역 불러오기</button>
      {eligible.length>0 && <button disabled={busy||list.isFetching} onClick={()=>{
        setChanging(null);setError("");setNotice("");setBatch(eligible);
        requestAnimationFrame(()=>alignInTab(document.getElementById("repeat-top"),8));
      }}><CalendarDays size={18}/>발행일 일괄 변경</button>}
      <button onClick={()=>void list.refetch()} disabled={list.isFetching}>새로고침</button></div>
    <p>첫 달은 확인 후 발행합니다. 첫 발행이 성공하면 다음 달부터 같은 금액으로 자동발행합니다.</p>
    {alerts}{list.error?.message}
    {list.isLoading?"불러오는 중…":list.data?.length===0 && <div className="repeat-card">등록한 정기발행이 없습니다.</div>}
    {list.data?.map(row=>{
      const d=row.document,review=row.state==="REVIEW",paused=["PAUSED","HOLD"].includes(row.state);
      const key=row.id+"-"+row.version;
      const canChange=canReschedule(row);
      return <article className="repeat-card" key={row.id}>
        <strong>{states[row.state]}{row.state!=="ENDED" && " · "+row.next_date+" "+row.issue_time}</strong>
        {summary(row)}
        <span>매월 {row.issue_day===31?"말일":row.issue_day+"일"}{row.previous_business_day && " · 휴일이면 직전 영업일"} · {row.end_month?row.end_month.slice(0,7)+"까지":"종료월 없음"}</span>
        {row.message && <strong role="alert">{row.message}</strong>}
        {row.state!=="ENDED" && <>
          <span>{d.customer.contactName} · {d.customer.email}</span>
          {d.items.map((i,n)=><span key={n}>{i.name} · 수량 {i.quantity} {i.specification} {i.note}</span>)}
          {d.remark && <span>비고 {d.remark}</span>}
          {review && <span>공급자 {row.issuer.corpName} · 작성일과 공급일 {row.next_date}</span>}
          {review && current!==row.next_date.slice(0,7) && <span>{current>row.next_date.slice(0,7)?"지난 회차를 건너뛰어 주세요.":"발행월에 승인할 수 있습니다."}</span>}
          {row.state!=="PROCESSING" && (changing===key && canChange ?
            <Reschedule calendar={calendar.data} key={key} row={row} busy={busy} cancel={()=>{setChanging(null);setError("");}}
              save={(date,monthly)=>void post(path+"/"+row.id,{version:row.version,action:"reschedule",date,monthly})}/> :
            <div className="repeat-actions">
            {canChange && <button type="button" disabled={busy} onClick={()=>{setChanging(key);setError("");setNotice("");}}>발행일 변경</button>}
            {review && current===row.next_date.slice(0,7) && action(row,"approve","확인 후 발행","예정 시각이 지났으면 곧바로 발행됩니다. 성공하면 다음 달부터 자동발행합니다.")}
            {paused?action(row,"resume","확인 대기로 변경","다시 승인해야 발행됩니다."):action(row,"pause","일시정지")}
            {action(row,"skip","한 달 건너뛰기","종료월이면 정기발행이 종료됩니다.")}
            {action(row,"end","정기발행 종료")}
          </div>)}
        </>}
      </article>;
    })}
  </section>;

  const preview=stage==="preview";
  const months=start && (!end || end>start)?[start,shiftMonth(start,1)]:start?[start]:[];
  const selecting=stage==="select";
  const chosen=new Set(picks.map(p=>p.source.id));
  const total=invoiceMoney(picks.reduce((sum,p)=>sum+BigInt(p.source.total_amount),BigInt(0)));
  const query=search.trim().toLowerCase();
  const results=(sources.data??[]).filter(({id,document:d})=>
    (!onlyPicked || chosen.has(id)) &&
    [d.customer.corpName,d.customer.corpNum,d.customer.addr||"",...d.items.map(i=>i.name)].some(text=>text.toLowerCase().includes(query)));
  const groups=duplicateGroups(sources.data??[]);
  const manual=manualSelections(sources.data??[],groups);
  const visibleIds=new Set(results.map(r=>r.id));
  const byId=new Map<number,Source[]>();
  const firstVisible=new Set<number>();
  for(const group of groups){
    const first=group.find(r=>visibleIds.has(r.id));
    if(first) firstVisible.add(first.id);
    for(const r of group) byId.set(r.id,group);
  }
  const unregistered=results.filter(s=>!s.registered);
  const available=unregistered.filter(s=>!manual.has(s.id));
  const manualCount=unregistered.length-available.length;
  const remaining=available.filter(s=>!chosen.has(s.id));
  const allSelected=available.length>0 && remaining.length===0;
  function select(rows:Source[]){
    if(picks.length+rows.length>100){
      setError("한 번에 100건까지 등록할 수 있습니다. 검색으로 범위를 좁혀주세요.");
      return;
    }
    setError("");
    setPicks([...picks,...rows.map(source=>{
      const d=source.document;
      return {source,customer:{...d.customer},contact:d.customer.contactName||"",email:d.customer.email||"",
        names:d.items.map(i=>suggest(i.name,d.writeDate)),remark:suggest(d.remark,d.writeDate)};
    })]);
  }
  function toggle(source:Source){
    if(source.registered)return;
    if(chosen.has(source.id))return deselect([source]);
    const others=byId.get(source.id)?.filter(r=>chosen.has(r.id)||r.registered)??[];
    if(others.length && !window.confirm(
      "같은 금액의 관련 내역 "+others.length+"건이 이미 선택 또는 등록되어 있습니다.\n"+
      "이 내역까지 포함하면 "+(others.length+1)+"건, 월 "+invoiceMoney(BigInt(source.total_amount)*BigInt(others.length+1))+"입니다.\n별도 계약으로 추가하시겠습니까?"
    ))return;
    select([source]);
  }
  function deselect(rows:Source[]){
    const ids=new Set(rows.map(s=>s.id));
    const next=picks.filter(p=>!ids.has(p.source.id));
    setPicks(next);
    if(!next.length)setOnlyPicked(false);
    setError("");
  }
  const issues=picks.map(p=>customerIssues({...p.customer,contactName:p.contact,email:p.email}));
  const problems=issues.map(fields=>Object.values(fields));
  const incomplete=picks.filter((p,i)=>problems[i].length || p.names.some(n=>!n.trim()));
  const invalid=incomplete.length>0;
  const scheduleValid=start>=current && (!end || end>=start);
  function issueDate(m:string){
    return m+"-"+String(Math.min(day,Number(monthBounds(m).to.slice(-2)))).padStart(2,"0");
  }
  const ready=!previousBusinessDay || !!calendar.data;
  const firstDate=!scheduleValid?null:previousBusinessDay?calendar.data?.[issueDate(start)]:issueDate(start);
  const editing=stage==="edit";
  const repeated=(p:Selection)=>byId.get(p.source.id)?.some(r=>r.id!==p.source.id && (chosen.has(r.id)||r.registered)) ||
    picks.some(q=>q!==p && q.customer.corpNum===p.customer.corpNum && q.source.total_amount===p.source.total_amount);
  const scheduleLabel="매월 "+(day===31?"말일":day+"일")+" "+issueTime;
  return <form className="repeat repeat-config" id="repeat-top" onSubmit={e=>{
    e.preventDefault();
    if(editing && !invalid && picks.length && ready && scheduleValid)move("preview");
  }}>
    <header className="rc-tools">
      <button type="button" disabled={busy} onClick={()=>{
        if(selecting)setPicks([]);
        move(selecting?"list":editing?"select":"edit");
      }}><ArrowLeft size={16}/>{selecting?"목록으로":editing?"선택 변경":"수정하기"}</button>
      <h2>{selecting?"1/3 발행 내역 선택":editing?"2/3 발행 설정":"3/3 등록 전 미리보기"}</h2>
      <div className="rc-total" aria-live="polite">{picks.length}건 선택 · 월 합계 <strong>{total}</strong></div>
      {selecting && <button key="configure" type="button" className="rc-next" disabled={!picks.length} onClick={()=>move("edit")}>발행 설정으로<ArrowRight size={16}/></button>}
      {editing && <button key="preview" disabled={invalid || !scheduleValid || !ready} type="submit" className="rc-next">등록 전 미리보기<ArrowRight size={16}/></button>}
    </header>
    {selecting ? <>
      <div className="accounting-filter-bar cash-plan-filter-card rc-filter">
        <label title={picks.length?"선택 해제 후 발행월을 변경할 수 있습니다.":undefined}>발행월<input type="month" value={month} max={current} disabled={!!picks.length} onChange={e=>{setMonth(e.target.value);setSearch("");}}/></label>
        <label>검색어<SearchField value={search} onValueChange={setSearch} placeholder="거래처, 사업자번호, 주소, 품목" /></label>
        <div className="repeat-actions">
          <button type="button" disabled={!picks.length} aria-pressed={onlyPicked} onClick={()=>{setSearch("");setOnlyPicked(!onlyPicked);}}>{onlyPicked?"전체 보기":"선택만 보기"}</button>
          <button type="button" disabled={!picks.length} onClick={()=>deselect(picks.map(p=>p.source))}>선택 해제</button>
        </div>
      </div>
      <div className="rc-source-list">
      <div className="rc-source-actions">
        <label className="repeat-all">
          <input type="checkbox" disabled={!available.length} checked={allSelected}
            ref={node=>{if(node)node.indeterminate=remaining.length>0 && remaining.length<available.length;}}
            onChange={()=>allSelected?deselect(available):select(remaining)}/>
          {query?"검색 결과 전체 선택":"전체 선택"} ({available.length}건)
        </label>
        {results.length>unregistered.length && <span>등록된 {results.length-unregistered.length}건 제외</span>}
        {manualCount>0 && <span>전체 선택에서 {manualCount}건 제외 · {firstVisible.size?"중복 의심은 비교 행을 펼쳐 선택하세요.":"개별 선택이 필요합니다."}</span>}
      </div>
      {alerts}
      {!month || sources.isLoading || sources.error || !results.length ?
        <div className="rc-source-empty">{!month?"발행월을 선택해주세요.":sources.isLoading?"불러오는 중…":sources.error?.message || "해당하는 발행 내역이 없습니다."}</div>:
        <div className="rc-source-rows">
          <div className="rc-source-head" aria-hidden="true">
            <span>선택</span><span>거래처</span><span>품목</span><span>발행일</span><span>구분</span><span>합계금액</span>
          </div>
          {results.map(source=>{
            const group=byId.get(source.id);
            if(group)return firstVisible.has(source.id)
              ? <SourceGroup key={"group-"+group[0].id} rows={group} chosen={chosen} manual={manual} toggle={toggle}/> : null;
            const d=source.document;
            return <label key={source.id} className="repeat-choice">
              <input type="checkbox" checked={chosen.has(source.id)} disabled={!!source.registered} onChange={()=>toggle(source)}/>
              <strong className="rc-source-name">{d.customer.corpName}
                {!source.registered && manual.has(source.id) && <span className="rc-manual">{manual.get(source.id)} · 개별 선택</span>}
              </strong>
              <span className="rc-source-item">{d.items.map(i=>i.name).join(", ")}</span>
              <span className="rc-source-date">{source.issuedDate}</span>
              <span className="rc-source-type">{source.registered?"등록됨":d.purposeType===2?"청구":"영수"}</span>
              <strong className="rc-source-amount">{invoiceMoney(source.total_amount)}</strong>
            </label>;
          })}
        </div>}
      </div>
    </> : <>
      <div className={editing?"rc-layout":"rc-preview"}>
      <section className="rc-schedule">
        <div className="rc-title">
          <CalendarDays size={18}/><h3>발행 일정</h3>
          {editing && <span>오전 9시 발행 (한국 시간)</span>}
          {preview && <strong className="rc-rule">{scheduleLabel} (한국 시간) · {end?end+"까지":"종료일 없음"}</strong>}
          {scheduleValid && <div className="repeat-timeline" aria-live="polite">
            {months.map((m,index)=><div key={m}>
              <b>{index?"다음 회차":"승인 후 첫 발행"}</b>
              <strong>{scheduledLabel(issueDate(m),previousBusinessDay,calendar.data)}</strong>
            </div>)}
          </div>}
        </div>
        {editing && <div className="rc-dates">
          <label>매월 발행일<select value={day} onChange={e=>setDay(Number(e.target.value))}>
            <option value={31}>매월 말일</option>
            {Array.from({length:30},(_,i)=><option key={i} value={i+1}>{i+1}일</option>)}
          </select></label>
          <label>첫 발행 월<input type="month" required min={current} value={start} onChange={e=>setStart(e.target.value)}/></label>
          <label>종료 월 (선택)<input type="month" min={start} value={end} onChange={e=>setEnd(e.target.value)}/></label>
        </div>}
        {editing && <label className="rc-business-day">
          <input type="checkbox" checked={previousBusinessDay} onChange={e=>setPreviousBusinessDay(e.target.checked)}/>
          주말·공휴일이면 직전 영업일에 발행
        </label>}
        {previousBusinessDay && <div className="rc-help">
          {preview && <strong>주말·공휴일이면 직전 영업일에 발행</strong>}
          <div>작성일·공급일도 함께 앞당깁니다. 직전 영업일이 지난달이거나 공휴일 자료가 없으면 해당 회차만 보류하고 직접 승인합니다.</div>
          {calendar.isError && <span role="alert">영업일을 불러오지 못했습니다. <button type="button" onClick={()=>void calendar.refetch()}>다시 시도</button></span>}
        </div>}
        {scheduleValid ? <>
          {firstDate && new Date(firstDate+"T"+issueTime+"+09:00").getTime()<=Date.now() &&
            <strong role="alert">첫 예정 시각이 지났습니다. 이번 달에 승인하면 곧바로 발급을 요청합니다.</strong>}
        </>:<span role="alert">첫 발행 월은 이번 달 이후로, 종료 월은 첫 발행 월과 같거나 이후로 선택하세요.</span>}
        <div className="rc-help">
          <div><b>바로빌 발급</b> 첫 달은 직접 승인한 뒤 예정 시각에 발급을 요청합니다.{(!end || end>start) && " 첫 발급이 성공하면 다음 달부터 보류된 회차를 제외하고 자동 발급합니다."}</div>
          <div><b>국세청 전송</b> 바로빌이 실제 발급일의 다음 영업일 14시부터 순차 전송할 예정입니다. 전송 결과는 매출 탭에서 확인하세요.</div>
          {preview && <div>작성일과 공급일은 발행 예정일과 같습니다.</div>}
          {day>=29 && day<31 && <div>해당 날짜가 없는 달은 말일에 발행합니다.</div>}
        </div>
      </section>
      <div className="rc-recipients">
      <div className="repeat-recipient-heading">
        <h3>거래처별 발행 내용</h3>
        {!!incomplete.length && <button type="button" onClick={()=>{
          const id=incomplete[0].source.id;
          setExpanded(old=>old.includes(id)?old:[...old,id]);
          requestAnimationFrame(()=>{
            const row=document.getElementById("recipient-"+id)?.closest<HTMLElement>(".rc-row");
            alignInTab(row??null,135);
            row?.querySelector<HTMLInputElement>("input:invalid,input[aria-invalid=true]")?.focus({preventScroll:true});
          });
        }}>입력 필요 {incomplete.length}건</button>}
      </div>
      {editing && <div className="rc-name-guide">품목명은 바로 수정할 수 있습니다. {"{M}월"}은 발행 월로 바뀝니다. (예: 12월 → 1월)</div>}
      {editing && <div className="rc-labels"><span>거래처 / 사업자번호</span><span>품목명 수정 / 발행 예시</span><span>월 발행액</span><span>상세</span></div>}
      {picks.map((p,index)=><article className={editing?"rc-row":"repeat-card repeat-recipient"} key={p.source.id}>
        {manual.has(p.source.id) && <strong className="rc-manual">{manual.get(p.source.id)} · 직접 선택한 내역입니다.</strong>}
        {problems[index].length>0 && <div className="invoice-required-info">거래처 확인 필요 · {problems[index].join(" · ")} · 아래 정보 수정에서 입력하세요.</div>}
        {preview?<>{summary({...p.source,document:{...p.source.document,customer:p.customer}})}<span>{p.customer.ceoName} · {p.customer.bizType} / {p.customer.bizClass} {p.customer.taxRegId}</span><span>{p.contact} · {p.email}</span></>:<>
          <div className="rc-edit-line">
            <div className="rc-customer"><strong>{p.customer.corpName}</strong>
              <small>{p.customer.corpNum.replace(/^(...)(..)(.....)$/,"$1-$2-$3")}</small>
              {byId.has(p.source.id) && <small>{p.customer.addr?.trim()||"주소 없음"}</small>}
              <small>원본 {p.source.issuedDate}</small></div>
            <div className="rc-items">{p.names.map((name,n)=><label key={n}>
              <span className="rc-name-input">
                <input required pattern=".*\S.*" maxLength={100} value={name} placeholder="품목명 입력"
                  aria-label={p.customer.corpName+" 품목명 "+(n+1)} aria-invalid={!name.trim()}
                  onChange={e=>update(p,{names:p.names.map((v,i)=>n===i?e.target.value:v)})}/>
                <Pencil size={15} aria-hidden/>
              </span>
              {name.trim()?start && <small>첫 발행　{months.map(m=>render(name,m)).join(" → ")}</small>:<b className="rc-alert">품목명을 입력하세요.</b>}
            </label>)}</div>
            <strong className="rc-price">{invoiceMoney(p.source.total_amount)}</strong>
            <button type="button" className="rc-expand" aria-controls={"recipient-"+p.source.id} aria-expanded={expanded.includes(p.source.id)}
              onClick={()=>setExpanded(old=>old.includes(p.source.id)?old.filter(id=>id!==p.source.id):[...old,p.source.id])}>
              {expanded.includes(p.source.id)?"접기":"정보 수정"}<ChevronDown size={14}/>
            </button>
            {repeated(p) && <b className="rc-alert">관련 내역이 여러 건 선택 또는 등록되어 있습니다. 중복 발행 여부를 확인하세요.</b>}
          </div>
          <div className="rc-body" id={"recipient-"+p.source.id} hidden={!expanded.includes(p.source.id)}>
          <span>공급가 {invoiceMoney(p.source.supply_amount)} · 세액 {invoiceMoney(p.source.tax_amount)} · {p.source.document.purposeType===2?"청구":"영수"}</span>
          <div className="repeat-fields">
            <label>받는 사람<input required pattern=".*\S.*" aria-invalid={!!issues[index].contactName} value={p.contact} onChange={e=>update(p,{contact:e.target.value})}/></label>
            <label>수신 이메일<input required type="email" aria-invalid={!!issues[index].email} value={p.email} onChange={e=>update(p,{email:e.target.value})}/></label>
          </div>
          <strong>거래처 정보 · 이번 정기발행에만 적용됩니다.</strong>
          <div className="repeat-fields">
            {([["corpName","상호"],["ceoName","대표자"],["corpNum","사업자번호"],["taxRegId","종사업장 번호 (선택)"],["bizType","업태"],["bizClass","종목"],["addr","주소"]] as const).map(([key,title])=>
              <label key={key}>{title}<input required={key!=="taxRegId"} readOnly={key==="corpNum" && validNumber(p.source.document.customer.corpNum)}
                aria-invalid={!!issues[index][key]} value={p.customer[key]??""}
                onChange={e=>update(p,{customer:{...p.customer,[key]:key==="corpNum"?e.target.value.replace(/\D/g,""):e.target.value}})}/></label>)}
          </div>
          <label>비고<input value={p.remark} maxLength={150} onChange={e=>update(p,{remark:e.target.value})}/></label>
          <details><summary>날짜 자동 변경 기호 더 보기</summary>{"{YYYY} 연도 · {MM} 두 자리 월 · {전월} 지난 연월 · {월초} 첫날 · {월말} 마지막 날"}</details>
          {itemDetails(p)}
          </div>
        </>}
        {preview && itemDetails(p)}
        {preview && months.map(m=><div key={m} className="repeat-summary">
          <strong>{scheduledLabel(issueDate(m),previousBusinessDay,calendar.data)}</strong>
          {p.names.map((name,i)=><span key={i}>{render(name,m)}</span>)}
          {p.remark && <span>비고 {render(p.remark,m)}</span>}
        </div>)}
      </article>)}
      </div></div>
      {alerts}
      {preview && <><strong>등록 후 첫 발행 월에 정기발행 목록에서 승인해주세요.</strong>
        <button type="button" className="tax-primary" disabled={busy} onClick={()=>void post(path,{start:start+"-01",end:end?end+"-01":null,day,time:issueTime,previousBusinessDay,selections:picks.map(({source,...p})=>({...p,sourceId:source.id}))})}>정기발행 등록 ({picks.length}건)</button></>}
    </>}
  </form>;
}
