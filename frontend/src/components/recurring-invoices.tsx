"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import { monthBounds, shiftMonth } from "@/lib/cash-planning";
import { koreaToday, invoiceMoney, type InvoiceDocument, type Party } from "@/lib/tax-invoices";

const path="/accounting/tax-invoices/recurring";
type Bill={id:number;document:InvoiceDocument;total_amount:number;supply_amount:number;tax_amount:number};
type Source=Bill & {issuedDate:string;registered:boolean};
type Selection={source:Source;contact:string;email:string;names:string[];remark:string};
const states={REVIEW:"확인 대기",APPROVED:"승인 완료",ACTIVE:"자동발행 중",PROCESSING:"발행 중",PAUSED:"일시정지",HOLD:"확인 필요",ENDED:"종료"};
type Series=Bill & {state:keyof typeof states;version:number;next_date:string;issue_time:string;issue_day:number;end_month?:string;message?:string;issuer:Party;last_status?:string};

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
function summary(b:Bill){
  const d=b.document;
  return <div className="repeat-summary">
    <strong>{d.customer.corpName} · {invoiceMoney(b.total_amount)}</strong>
    <span>{d.customer.corpNum} · {d.purposeType===2?"청구":"영수"} · {["","과세","영세율","면세"][d.taxType]}</span>
    <span>공급가 {invoiceMoney(b.supply_amount)} · 세액 {invoiceMoney(b.tax_amount)}</span>
  </div>;
}

export function RecurringInvoices(){
  const current=koreaToday().slice(0,7);
  const [stage,setStage]=useState<"list"|"edit"|"preview">("list");
  const [month,setMonth]=useState(shiftMonth(current,-1));
  const [start,setStart]=useState(current),[end,setEnd]=useState("");
  const [time,setTime]=useState("09:00"),[day,setDay]=useState(31);
  const [picks,setPicks]=useState<Selection[]>([]);
  const [busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const list=useApiQuery<Series[]>(path,stage==="list");
  const sources=useApiQuery<Source[]>(path+"/sources?month="+month,stage==="edit" && Boolean(month));
  function update(p:Selection,change:Partial<Selection>){
    setPicks(old=>old.map(item=>item===p?{...item,...change}:item));
  }
  function move(to:typeof stage){
    setStage(to);setError("");setNotice("");
    requestAnimationFrame(()=>document.getElementById("repeat-top")?.scrollIntoView({block:"nearest"}));
  }
  async function post(url:string,body:object){
    setBusy(true);setError("");setNotice("");
    try{
      await api(url,{method:"POST",body:JSON.stringify(body)});
      setPicks([]);move("list");
      setNotice(url===path?"등록했습니다. 발행월에 첫 달 내역을 확인하고 승인해주세요.":"변경했습니다.");
      await list.refetch();
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  function action(row:Series,key:string,title:string,description=""){
    return <button type="button" className={key==="approve"?"tax-primary":""} disabled={busy} onClick={()=>{
      if(window.confirm([row.document.customer.corpName,invoiceMoney(row.total_amount),row.next_date+" "+row.issue_time,description,title+"하시겠습니까?"].filter(Boolean).join("\n")))
        void post(path+"/"+row.id,{version:row.version,action:key});
    }}>{title}</button>;
  }
  const alerts=<>{error && <strong role="alert">{error}</strong>}{notice && <span role="status">{notice}</span>}</>;
  if(stage==="list")return <section className="repeat" id="repeat-top">
    <div className="repeat-actions"><button className="tax-primary" disabled={busy} onClick={()=>{setMonth(shiftMonth(current,-1));setStart(current);setDay(31);setTime("09:00");setEnd("");move("edit");}}>지난달 발행 내역 불러오기</button>
      <button onClick={()=>void list.refetch()} disabled={list.isFetching}>새로고침</button></div>
    <p>첫 달은 확인 후 발행합니다. 첫 발행이 성공하면 다음 달부터 같은 금액으로 자동발행합니다.</p>
    {alerts}{list.error?.message}
    {list.isLoading?"불러오는 중…":list.data?.length===0 && <div className="repeat-card">등록한 정기발행이 없습니다.</div>}
    {list.data?.map(row=>{
      const d=row.document,review=row.state==="REVIEW",paused=["PAUSED","HOLD"].includes(row.state);
      return <article className="repeat-card" key={row.id}>
        <strong>{states[row.state]}{row.state!=="ENDED" && " · "+row.next_date+" "+row.issue_time}</strong>
        {summary(row)}
        <span>매월 {row.issue_day===31?"말일":row.issue_day+"일"} · {row.end_month?row.end_month.slice(0,7)+"까지":"종료월 없음"}</span>
        {row.message && <strong role="alert">{row.message}</strong>}
        {row.state!=="ENDED" && <>
          <span>{d.customer.contactName} · {d.customer.email}</span>
          {d.items.map((i,n)=><span key={n}>{i.name} · 수량 {i.quantity} {i.specification} {i.note}</span>)}
          {d.remark && <span>비고 {d.remark}</span>}
          {review && <span>공급자 {row.issuer.corpName} · 작성일과 공급일 {row.next_date}</span>}
          {review && current!==row.next_date.slice(0,7) && <span>{current>row.next_date.slice(0,7)?"지난 회차를 건너뛰어 주세요.":"발행월에 승인할 수 있습니다."}</span>}
          {row.state!=="PROCESSING" && <div className="repeat-actions">
            {review && current===row.next_date.slice(0,7) && action(row,"approve","확인 후 발행","예정 시각이 지났으면 곧바로 발행됩니다. 성공하면 다음 달부터 자동발행합니다.")}
            {paused?action(row,"resume","확인 대기로 변경","다시 승인해야 발행됩니다."):action(row,"pause","일시정지")}
            {action(row,"skip","한 달 건너뛰기","종료월이면 정기발행이 종료됩니다.")}
            {action(row,"end","정기발행 종료")}
          </div>}
        </>}
      </article>;
    })}
  </section>;

  const preview=stage==="preview";
  const months=start && (!end || end>start)?[start,shiftMonth(start,1)]:start?[start]:[];
  return <form className="repeat" id="repeat-top" onSubmit={e=>{e.preventDefault();if(!preview && picks.length)move("preview");}}>
    <div className="repeat-actions">
      <button type="button" disabled={busy} onClick={()=>{if(!preview)setPicks([]);move(preview?"edit":"list");}}>{preview?"수정하기":"목록으로"}</button>
      <strong>{preview?"등록 전 미리보기":"발행 내역 선택"} · {picks.length}건</strong>
    </div>
    {!preview && <>
      <label>원본 발행월<input type="month" value={month} required max={current} disabled={!!picks.length} onChange={e=>setMonth(e.target.value)}/></label>
      <span>수정·취소 건은 제외합니다. 발행월 변경은 선택을 모두 해제하면 가능합니다.</span>
      {sources.error?.message}{sources.isLoading?"불러오는 중…":sources.data?.length===0 && "선택할 내역이 없습니다."}
      <div className="repeat-grid">{sources.data?.map(source=>{
        const d=source.document,selected=picks.some(p=>p.source.id===source.id);
        return <label key={source.id} className="repeat-card repeat-choice">
          <input type="checkbox" checked={selected} disabled={!!source.registered} onChange={()=>{
            setPicks(old=>selected?old.filter(p=>p.source.id!==source.id):[...old,{source,
              contact:d.customer.contactName||"",email:d.customer.email||"",
              names:d.items.map(i=>suggest(i.name,d.writeDate)),remark:suggest(d.remark,d.writeDate)}]);
          }}/>
          <span>{source.issuedDate} {source.registered?"· 등록됨":""}</span>
          {summary(source)}<span>{d.items.map(i=>i.name).join(", ")}</span>
          {selected && <button type="button" onClick={e=>{e.preventDefault();document.getElementById("repeat-options")?.scrollIntoView();}}>선택한 {picks.length}건 설정으로 이동</button>}
        </label>;
      })}</div>
    </>}
    {!!picks.length && <>
      {preview?<strong>{start}부터 {end?end+"까지":"매월"} · {day===31?"말일":day+"일"} {time} (한국 시간)</strong>:
        <div id="repeat-options" className="repeat-fields">
          <label>시작월<input type="month" required min={current} value={start} onChange={e=>setStart(e.target.value)}/></label>
          <label>종료월 (선택)<input type="month" min={start} value={end} onChange={e=>setEnd(e.target.value)}/></label>
          <label>매월 발행일<select value={day} onChange={e=>setDay(Number(e.target.value))}>{Array.from({length:31},(_,i)=><option key={i} value={i+1}>{i===30?"말일":i+1+"일"}</option>)}</select></label>
          <label>발행 시각 (한국)<input required type="time" value={time} onChange={e=>setTime(e.target.value)}/></label>
        </div>}
      <span>작성일과 모든 품목의 공급일은 예정일과 같습니다. 해당 일이 없는 달은 말일로 맞춥니다.</span>
      {!preview && <span>{"품목명과 비고에서 원본 작성월을 자동 치환했습니다. {YYYY}년 {M}월, {MM}월, {전월}, {월초}, {월말}을 사용할 수 있습니다. 고정 날짜가 남았는지 확인해주세요."}</span>}
      {picks.map(p=><article className="repeat-card" key={p.source.id}>
        {summary(p.source)}
        {preview?<span>{p.contact} · {p.email}</span>:<>
          <div className="repeat-fields">
            <label>담당자<input required value={p.contact} onChange={e=>update(p,{contact:e.target.value})}/></label>
            <label>이메일<input required type="email" value={p.email} onChange={e=>update(p,{email:e.target.value})}/></label>
          </div>
          {p.names.map((name,n)=><label key={n}>품목명 {n+1}<input required maxLength={100} value={name} onChange={e=>update(p,{names:p.names.map((v,i)=>n===i?e.target.value:v)})}/></label>)}
          <label>비고<input value={p.remark} maxLength={150} onChange={e=>update(p,{remark:e.target.value})}/></label>
        </>}
        {p.source.document.items.map((i,n)=><span key={n}>{i.quantity==null || (i.unitPrice==null && i.grossUnitPrice==null) ?
          p.names.length===1?"수량·단가 누락으로 수량 1, 단가 "+invoiceMoney(p.source.supply_amount)+" 적용":"수량·단가 누락으로 개별 발급 필요":
          "수량 "+i.quantity+" × "+(i.grossUnitPrice??i.unitPrice)+"원"+(i.grossUnitPrice!=null?" (세금 포함)":"")} {i.specification} {i.note}</span>)}
        {months.map(m=><div key={m} className="repeat-summary">
          <strong>{m+"-"+String(Math.min(day,Number(monthBounds(m).to.slice(-2)))).padStart(2,"0")} 예정</strong>
          {p.names.map((name,i)=><span key={i}>{render(name,m)}</span>)}
          {p.remark && <span>비고 {render(p.remark,m)}</span>}
        </div>)}
      </article>)}
      {alerts}
      {preview?<><strong>등록 후 첫 달 승인 전까지 발행되지 않습니다. 승인 후 첫 발행이 성공하면 매월 자동발행됩니다.</strong>
        <button type="button" className="tax-primary" disabled={busy} onClick={()=>void post(path,{start:start+"-01",end:end?end+"-01":null,day,time,selections:picks.map(({source,...p})=>({...p,sourceId:source.id}))})}>정기발행 등록 ({picks.length}건)</button></>:
        <button className="tax-primary" type="submit">등록 전 미리보기</button>}
    </>}
  </form>;
}
