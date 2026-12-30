"use client";
import { useAccountingStep } from "./use-accounting-step";
import {useState} from "react";
import {createPortal} from "react-dom";
import Link from "next/link";
import {api} from "@/lib/api";
import {useApiQuery} from "@/lib/use-api-query";
import {cashMoney as money} from "@/lib/cash-planning";
import {CashDialog} from "./cash-dialog";
import "./accounting-links.css";

const base="/accounting/links";
type Issue={direction:string;document:number;party:string;amount:number;item:string;reason:string;candidates:string;partyId:number;hint:string};
type Event={id:number;document_id:number;direction:string;action:string;plan_id:number;title:string;amount:number;created_at:string;reversed_at?:string;bank_transaction_id?:number;old_amount?:number;allocated_amount?:number};
type Data={review:{issues:Issue[];changes:unknown[]};history:Event[]};
type Party={id:number;name:string;business_no?:string;transactions:number;months:number};
const activity=(p:Party)=>p.months>=3?"반복":p.transactions===1?"1회":p.transactions?"단기":"이력 없음";
type Dir={parties:Party[];aliases:{label:string;role:string;party_id:number}[];
 terms:{party_id:number;direction:string;account_id:number;due_day:number;month_offset:number;adjust_amount:boolean}[];
 accounts:{id:number;alias:string}[]};
const number=(n:number)=>"CP-"+String(n).padStart(4,"0");
export const documentPath=(dir:string,id:number)=>"/accounting/tax-invoices/"+(dir==="OUT"?"purchases/":"")+id;
const labels:Record<string,string>={PAY:"은행 정산",CREATE:"계획 생성",LINK:"계산서 연결",ADJUST:"추정액 조정"};

export function AccountingLinks({directoryOnly=false,partyId}:{directoryOnly?:boolean;partyId?:number}){
 const [tab,open]=useAccountingStep("");
 const [party,choose]=useState(partyId??0);
 const [group,setGroup]=useState("");
 const [confirmed,confirmName]=useState("");
 const [search,query]=useState("");
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const status=useApiQuery<Data>(base,!directoryOnly||!!tab);
 const directory=useApiQuery<Dir>(base+"/parties",tab==="거래처 관리");
 const data=directory.data;
 const chosen=data?.parties.find(p=>p.id===party);
 const shared=data?.aliases.filter(a=>a.party_id===party)??[];
 const aliases=(role:string)=>shared.filter(a=>a.role===role&&a.label!==chosen?.name).map(a=>a.label).join(", ");
 const issues=status.data?.review.issues;
 function select(id:number){confirmName("");choose(id);setMessage("");}
 async function save(path:string,body:object){
   if(busy)return;
   setBusy(true);setMessage("");
   try {
     const result=await api<number|{changes:unknown[]}>(base+path,{method:"POST",body:JSON.stringify(body)});
     if(path==="/parties"&&typeof result==="number"){choose(result);confirmName("");}
     await Promise.all([status.refetch(),...(tab==="거래처 관리"?[directory.refetch()]:[])]);
     setMessage(path==="/run"&&typeof result==="object"?result.changes.length+"건 반영했습니다.":"저장했습니다.");
   } catch(e){setMessage(String(e));}finally{setBusy(false);}
 }
 return <>
   <button type="button" className="ac-links-trigger" onClick={()=>{setMessage("");open(directoryOnly?"거래처 관리":"연결 확인");}}>
    {directoryOnly?(partyId?number(partyId)+" · 별칭 관리":"거래처 관리"):issues?.length?"연결 확인 "+issues.length+"건":"회계 연결"}
   </button>
   {tab&&createPortal(<CashDialog wide title="회계 연결" closeDisabled={busy} onClose={()=>open("")}>
    <div className="ac-links">
      <div className="cash-segment">{["연결 확인","거래처 관리","자동 연결 이력"].map(t=><button type="button" disabled={busy} aria-pressed={t===tab} key={t} onClick={()=>{setMessage("");open(t);}}>{t}</button>)}</div>
      {message&&<p role="status">{message}</p>}
      {busy&&<p role="status">저장하고 있습니다…</p>}
      {status.error&&<p role="alert">{status.error.message}</p>}
      {tab==="연결 확인"&&<>
       <div className="ac-links-head"><span>5분마다 조건이 일치하는 건만 연결합니다.</span>
       <button type="button" disabled={busy||status.isFetching} onClick={()=>void save("/run",{})}>지금 대조</button></div>
       {issues?.map(i=><article key={i.direction+i.document}>
          <div><Link href={documentPath(i.direction,i.document)} target="_blank">{i.party} ↗</Link> · {i.item}
          <small>{i.reason}{i.candidates&&" · "+i.candidates}</small></div>
          {i.hint&&<button type="button" disabled={busy} onClick={()=>{select(i.partyId);confirmName(i.hint);open("거래처 관리")}}>{i.hint} 입금자 확인</button>}
          <strong>{i.direction==="IN"?"매출":"매입"} {money(i.amount)}</strong>
       </article>)}
       {!issues&&<p>연결 내역 조회 중…</p>}
       {issues?.length===0&&<p>확인할 계산서가 없습니다.</p>}
       <div className="ac-links-head"><Link href="/accounting/ledger" target="_blank">원장 대조 ↗</Link><Link href="/accounting/plans" target="_blank">입출금 확인 ↗</Link></div>
      </>}
      {tab==="자동 연결 이력"&&<>
        <p>최근 150건 · 같은 계획은 마지막 작업부터 되돌릴 수 있습니다. 해제한 계산서는 자동으로 다시 연결하지 않습니다.</p>
        {status.data?.history.map(h=><article key={h.id}>
          <div><Link href={documentPath(h.direction,h.document_id)} target="_blank">{h.title} ↗</Link>
          <small>{String(h.created_at).slice(0,16).replace("T"," ")} · 계획 #{h.plan_id} · {labels[h.action]} {h.action==="ADJUST"&&money(h.old_amount??0)+" → "}{money(h.allocated_amount??h.amount)}{h.bank_transaction_id&&" · 은행 #"+h.bank_transaction_id}</small></div>
          {h.reversed_at?"취소됨":<button type="button" disabled={busy} onClick={()=>{if(confirm(h.title+"의 "+labels[h.action]+"을 취소할까요?"))void save("/undo/"+h.id,{});}}>연결 취소</button>}
        </article>)}
      </>}
      {tab==="거래처 관리"&&(!data?<p>{directory.error?.message??"거래처 조회 중…"}</p>:<>
        <div className="ac-links-head"><input aria-label="거래처 검색" placeholder="관리번호 · 상호 · 별칭" value={search} onChange={e=>query(e.target.value)}/>
        <select aria-label="거래 이력" value={group} onChange={e=>{setGroup(e.target.value);select(0)}}>
         <option value="">전체 거래</option>{["반복","단기","1회","이력 없음"].map(g=><option key={g} value={g}>{g} ({data.parties.filter(p=>activity(p)===g).length})</option>)}
        </select>
        <select aria-label="거래처 선택" disabled={busy} value={party} onChange={e=>select(+e.target.value)}>
         <option value={0}>신규 거래처</option>
         {data.parties.filter(p=>p.id===party||(!group||activity(p)===group)&&[number(p.id),p.name,p.business_no,...data.aliases.filter(a=>a.party_id===p.id).map(a=>a.label)].join(" ").toLowerCase().includes(search.toLowerCase().trim())).map(p=><option key={p.id} value={p.id}>{number(p.id)}　{p.name} · {activity(p)} ({p.transactions}건 / {p.months}개월)</option>)}
        </select></div>
        <small>매입·매출이 발생한 달이 3개월 이상이면 반복으로 표시합니다. 반복 계획은 결제 조건을 설정한 경우에만 생성합니다.</small>
        <form key={party+JSON.stringify(shared)+confirmed} onSubmit={e=>{
          e.preventDefault();e.stopPropagation();const values=Object.fromEntries(new FormData(e.currentTarget));
          void save("/parties",{...values,id:party,revision:(chosen?.business_no??"")+shared.map(a=>"|"+a.role+":"+a.label).join("")});
        }}>
        <label>기준 상호<input name="name" required readOnly={!!party} defaultValue={chosen?.name} maxLength={200}/></label>
        <label>사업자등록번호<input name="business" defaultValue={chosen?.business_no??""} placeholder="숫자 10자리"/></label>
        <label>동일 거래처 별칭<input name="aliases" defaultValue={aliases("NAME")} placeholder="원장과 계획을 통합할 상호"/></label>
        <label>은행 적요 일치 시 자동 연결 허용<input name="bank" defaultValue={aliases("BANK")} placeholder="법인명 또는 은행에 표시되는 약칭"/></label>
        <label>확인한 입금자명 · 입금만 자동 연결<input name="depositors" defaultValue={[aliases("DEPOSITOR"),confirmed].filter(Boolean).join(", ")} placeholder="확인한 개인 이름"/></label>
        <label>추천 전용 검색어<input name="hints" defaultValue={shared.filter(a=>a.role==="HINT"&&a.label!==confirmed).map(a=>a.label).join(", ")} placeholder="개인 입금자명, 약칭 등"/></label>
        <small>쉼표로 구분하세요. 별칭과 검색어는 이 거래처의 모든 계획에 공유됩니다. 확인한 입금자명은 저장 후 다음 대조부터 적용됩니다. 동명이인이나 불확실한 이름은 추천 전용으로 두세요.</small>
        <button disabled={busy} type="submit">거래처 저장</button>
        </form>
        {party>0&&<>
          <h3>계산서 기준 계획 자동 생성</h3>
          <small>계좌를 지정한 방향만 적용합니다. 31일은 말일입니다. 조건을 저장하면 기존 미연결 건도 다음 대조에 포함됩니다.</small>
          {["IN","OUT"].map(direction=>{
           const t=data.terms.find(t=>t.party_id===party&&t.direction===direction);
           return <form key={party+direction+JSON.stringify(t)} onSubmit={e=>{
             e.preventDefault();e.stopPropagation();const v=new FormData(e.currentTarget);
             void save("/terms",{id:party,direction,account:Number(v.get("account")),offset:Number(v.get("offset")),day:Number(v.get("day")),adjust:v.has("adjust")});
           }}>
            <label>{direction==="IN"?"입금":"출금"} 계좌<select name="account" defaultValue={t?.account_id??0}><option value={0}>자동 생성 안 함</option>{data.accounts.map(a=><option key={a.id} value={a.id}>{a.alias}</option>)}</select></label>
            <label>결제월<select name="offset" defaultValue={t?.month_offset??0}>{["당월","익월","2개월 후","3개월 후"].map((m,i)=><option key={m} value={i}>{m}</option>)}</select></label>
            <label>결제일<input required type="number" min={1} max={31} name="day" defaultValue={t?.due_day??31}/></label>
            <label><input type="checkbox" name="adjust" defaultChecked={!!t?.adjust_amount}/> 미집행 추정액 자동 조정</label>
            <button type="submit" disabled={busy}>조건 저장</button>
           </form>;
          })}
        </>}
      </>)}
    </div>
   </CashDialog>,document.body)}
 </>;
}
