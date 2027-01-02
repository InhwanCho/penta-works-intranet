"use client";
import {useLayoutEffect,useRef,useState} from "react";
import {useOfficeTabActive} from "./office-tab-context";
import Link from "next/link";
import {useQueryClient} from "@tanstack/react-query";
import {api} from "@/lib/api";
import {useApiQuery} from "@/lib/use-api-query";
import {cashMoney as won} from "@/lib/cash-planning";
import {CashDialog} from "./cash-dialog";
import "./financing.css";

const base="/accounting/financing";
type Row={id:number;day:string;description:string;account:string;incoming:number;outgoing:number;user_memo:string;rev:number;plan?:string;kind:string;lender:string;note:string;principal:number;interest:number};
type Group={lender:string;kind:string;amount?:number;borrowed:number;paid:number;interest:number};
type Data={rows:Row[];opening:Group[];accounts:{id:number;alias:string}[];plans:{id:number;title:string;account:string;day:string;amount:number;category_name:string}[]};
const typeName=(s:string)=>s==="ADVANCE"?"가수금":s==="LOAN"?"차입금":"제외";
function suggest(r:Row){
 const name=r.description||"";
 if(name.startsWith("이자-32-00031"))return "기업은행 대출";
 if(name.startsWith("이자-32-00033"))return "기업은행(2억4천) 대출";
 if(name.startsWith("우리금융캐피탈"))return "우리금융캐피탈";
 if(name==="오케이저축은행")return "OK저축은행";
 return name.match(/^(조재영|신명준|정영빈)/)?.[0]??"";
}
type View={
 tab:string;search:string;term:string;top:number;left:number;
 party?:string;category?:string;modal?:string;bankId?:number;groupKey?:string;key?:string;
};
const overview="거래처별 현황";
const listView=(tab=overview):View=>({tab,search:"",term:"",top:0,left:0});
const groupId=(g:Group)=>g.kind+g.lender;
export function Financing(){
 const active=useOfficeTabActive();
 const [view,setView]=useState<View>(()=>listView());
 const {tab,search,term,modal,key}=view;
 const [error,fail]=useState("");
 const [busy,wait]=useState(false);
 const scroll=useRef<HTMLDivElement>(null);
 const restore=useRef(true);
 const client=useQueryClient();
 const query=useApiQuery<Data>(base+"?search="+encodeURIComponent(tab==="확인 필요"?term:""));
 const data=query.data;

 // Office tabs stay mounted. Only restore history belonging to this route.
 useLayoutEffect(()=>{
   function read(){
     if(location.pathname!==base)return;
     const saved=history.state?.financeView as View|undefined;
     if(!saved)return;
     restore.current=true;fail("");setView(saved);
   }
   read();
   window.addEventListener("popstate",read);
   return ()=>window.removeEventListener("popstate",read);
 },[active]);
 useLayoutEffect(()=>{
   if(!active||!data||!restore.current||!scroll.current)return;
   scroll.current.scrollTo(view.left,view.top);
   restore.current=false;
 },[active,data,view]);
 function snapshot(){
   return {...view,top:scroll.current?.scrollTop??0,left:scroll.current?.scrollLeft??0};
 }
 function navigate(next:View,replace=false){
   if(!active)return;
   if(replace)history.replaceState({...history.state,financeView:next},"");
   else{
     history.replaceState({...history.state,financeView:snapshot()},"");
     history.pushState({financeView:next},"",location.href);
   }
   restore.current=true;fail("");setView(next);
 }
 function back(){
   if(history.state?.financeView?.modal||history.state?.financeView?.party)history.back();
   else navigate(listView(),true);
 }
 if(!data)return <p>{query.error?.message??"은행 내역을 조회하고 있습니다."}</p>;
 const groups:Group[]=data.opening.map(o=>({...o,borrowed:0,paid:0,interest:0}));
 const saved=data.rows.filter(r=>r.kind&&r.kind!=="IGNORE");
 for(const r of saved){
   let g=groups.find(v=>v.lender===r.lender&&v.kind===r.kind);
   if(!g){g={kind:r.kind,lender:r.lender,borrowed:0,paid:0,interest:0};groups.push(g);}
   if(r.incoming)g.borrowed+=r.principal;else g.paid+=r.principal;
   g.interest+=r.interest;
 }
 const pending=data.rows.filter(r=>!r.kind);
 const rows=tab==="확인 필요"?pending:tab==="제외 내역"?data.rows.filter(r=>r.kind==="IGNORE"):saved;
 const match=(s:string)=>s.toLowerCase().includes(term.toLowerCase());
 const row=data.rows.find(r=>r.id===view.bankId);
 const group=groups.find(g=>groupId(g)===view.groupKey);
 function show(title:string,r?:Row,g?:Group){
   navigate({...snapshot(),modal:title,bankId:r?.id,groupKey:g&&groupId(g),key:crypto.randomUUID()});
 }
 function switchTab(t:string){
   if(view.party&&t===overview){back();return;}
   if(t!==tab||view.party)navigate(listView(t));
 }
 function filter(text:string){
   navigate({...view,search:text,term:text.trim(),left:0,top:0},true);
 }
 async function save(body:object,url=base){
   wait(true);fail("");
   try{await api(url,{method:"POST",body:JSON.stringify(body)});await client.invalidateQueries();if(key&&history.state?.financeView?.key===key)back();}
   catch(e){fail(String(e));}finally{wait(false);}
 }
 const lender=row?suggest(row):group?.lender;
 const amount=row?row.incoming+row.outgoing:0;
 const plan=modal==="출금계획 등록";
 const initial=modal==="기초잔액 설정";
 return <div className="cash-workspace accounting-office finance">
 <header className="cash-page-heading"><h1>차입금 · 가수금</h1><button className="cash-create" onClick={()=>show("출금계획 등록")}>출금계획 등록</button></header>
 <section className="finance-summary">{[["확정 입금",saved.reduce((n,r)=>n+r.incoming,0)],["원금 상환",saved.reduce((n,r)=>n+(r.outgoing?r.principal:0),0)],["이자 지급",saved.reduce((n,r)=>n+r.interest,0)]].map(([title,value])=><div key={title}>{title}<strong>{won(+value)}</strong></div>)}</section>
 <p>2026년 1월부터 등록한 거래 기준입니다. 확인 대기 금액은 합계에서 제외됩니다.</p>
 <div className="cash-segment">{["거래처별 현황","등록 내역","확인 필요","출금계획","제외 내역"].map(t=><button key={t} aria-pressed={tab===t} className={tab===t?"selected":""} onClick={()=>switchTab(t)}>{t}{t==="확인 필요"&&!term?" "+pending.length:""}</button>)}</div>
 {view.party&&<div className="finance-return"><button onClick={back}>← 거래처 목록</button><strong>{view.party} · {typeName(view.category??"")} 등록 내역</strong></div>}
 <form className="finance-find" onSubmit={e=>{e.preventDefault();filter(search);}}>
 <input aria-label="검색어" value={search} onChange={e=>setView({...view,search:e.target.value})} placeholder={tab==="확인 필요"?"은행 적요·메모로 추가 검색":"거래처 또는 항목 검색"}/><button>검색</button>
 {term&&<button type="button" onClick={()=>filter("")}>초기화</button>}
 {tab==="거래처별 현황"&&<button type="button" onClick={()=>show("기초잔액 설정")}>기초잔액 설정</button>}
 {tab==="출금계획"&&<Link href="/accounting/plans">입출금계획에서 집행 확인 →</Link>}</form>
 {tab==="확인 필요"&&<p>추천은 은행 적요와 기존 계획을 기준으로 합니다. 예정된 거래는 입출금계획에서 먼저 집행을 확인하세요. 제외하면 이 목록에서만 빠집니다.</p>}
 <div className="finance-scroll" ref={scroll}><table>
 {tab==="거래처별 현황"?<>
 <thead><tr>{["거래처","구분","기초잔액","입금","원금 상환","지급 이자","등록 기준 잔액",""].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{groups.filter(g=>match(g.lender+typeName(g.kind))).map(g=><tr key={g.kind+g.lender}>
 <td><button onClick={()=>navigate({...listView("등록 내역"),party:g.lender,category:g.kind})}>{g.lender}</button></td><td>{typeName(g.kind)}</td>
 <td><button onClick={()=>show("기초잔액 설정",undefined,g)}>{g.amount==null?"미입력":won(g.amount)}</button></td>
 <td>{won(g.borrowed)}</td><td>{won(g.paid)}</td><td>{won(g.interest)}</td><td><b>{g.amount==null?"기초 확인 필요":won(g.amount+g.borrowed-g.paid)}</b></td>
 <td><button onClick={()=>show("출금계획 등록",undefined,g)}>계획 추가</button></td></tr>)}</tbody></>:tab==="출금계획"?<>
 <thead><tr>{["예정일","항목","분류","계좌","예정 금액"].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{data.plans.filter(p=>match(p.title)).map(p=><tr key={p.id}><td>{p.day}</td><td>{p.title}</td><td>{p.category_name}</td><td>{p.account}</td><td>{won(p.amount)}</td></tr>)}</tbody></>:<>
 <thead><tr>{["거래일","은행 적요 · 계좌","거래처 / 추천","거래 금액","원금","이자","연결 계획",""].map(h=><th key={h}>{h}</th>)}</tr></thead>
 <tbody>{rows.filter(r=>(!view.party||r.lender===view.party&&r.kind===view.category)&&match([r.lender,r.description,r.user_memo,r.plan,r.account,r.note,suggest(r)].join(" "))).map(r=><tr key={r.id}>
 <td>{r.day}</td><td>{r.description}<small>{r.account} · #{r.id}</small></td><td>{r.lender||suggest(r)||"—"}<small>{r.kind?typeName(r.kind):"미확정"}</small></td>
 <td>{r.incoming?"입금":"출금"} {won(r.incoming||r.outgoing)}</td><td>{r.lender?won(r.principal):"—"}</td><td>{r.lender?won(r.interest):"—"}</td>
 <td>{r.plan||"—"}</td><td><button onClick={()=>show(r.kind?"연결 상세":"거래 확인",r)}>{r.kind?"상세":"확인"}</button></td></tr>)}</tbody></>}
 </table></div>
 {modal&&active&&<CashDialog title={modal} onClose={back} closeDisabled={busy}>
 <button className="finance-list-back" type="button" onClick={back} disabled={busy}>← 목록으로</button>
 {view.bankId!=null&&!row?<p>현재 목록에 없는 거래입니다.</p>:<>
 {row&&<p>{row.day} · {row.account} · {row.description} · {row.incoming?"입금":"출금"} {won(amount)}<br/>{row.user_memo} {row.note}</p>}
 {row?.kind?<div className="finance-find"><span>{row.lender} {typeName(row.kind)} · 원금 {won(row.principal)} · 이자 {won(row.interest)}</span><button disabled={busy} onClick={()=>{if(confirm("관리 내역에서 연결을 해제할까요? 기존 입출금계획은 유지됩니다."))void save({id:row.id,rev:row.rev,kind:"UNDO"});}}>연결 해제</button></div>:
 <form className="finance-edit" onSubmit={e=>{
   e.preventDefault();const v=Object.fromEntries(new FormData(e.currentTarget));const name=String(v.lender).trim();
   if(!name){fail("거래처를 입력해주세요.");return;}
   if(plan)void save({title:name+" "+v.action,category:v.action==="이자"?"이자":typeName(String(v.kind)),counterparty:name,direction:"OUT",plannedDate:v.day,accountId:+v.account,months:+v.months,amount:+v.amount,certainty:"ESTIMATED",requestKey:key,memo:"차입금·가수금 관리"},"/accounting/cash/plans");
   else if(initial)void save({lender:name,kind:v.kind,amount:+v.amount,previous:group?.amount??null},base+"/opening");
   else if(row)void save({id:row.id,rev:row.rev,lender:name,kind:v.kind,amount,interest:+(v.interest||0),principal:amount-Number(v.interest||0),note:v.note});
 }}>
 <label>거래처<input name="lender" list="finance-names" required readOnly={initial&&!!group} defaultValue={lender} maxLength={100}/></label>
 <datalist id="finance-names">{Array.from(new Set(groups.map(g=>g.lender))).map(n=><option key={n}>{n}</option>)}</datalist>
 <label>구분<select name="kind" defaultValue={group?.kind??(row&&/은행|캐피탈|대출/.test(row.description)?"LOAN":"ADVANCE")}>
 {(!initial||!group||group.kind==="ADVANCE")&&<option value="ADVANCE">가수금</option>}{(!initial||!group||group.kind==="LOAN")&&<option value="LOAN">차입금</option>}</select></label>
 {row?<>{!!row.outgoing&&<label>이자 지급액 (나머지는 원금 상환)<input name="interest" type="number" required min={0} max={amount} placeholder="원금만 상환하면 0 입력"/></label>}
 <label>메모<input name="note" maxLength={500}/></label><button type="button" disabled={busy} onClick={()=>void save({id:row.id,rev:row.rev,kind:"IGNORE",amount,note:"목록 제외"})}>추천에서 제외</button></>:<>
 <label>{initial?"2026년 1월 1일 기초잔액":"회당 출금액"}<input required type="number" name="amount" defaultValue={group&&initial?group.amount:undefined} min={initial?0:1}/></label>
 {plan&&<><label>지급 항목<select name="action"><option>원금 상환</option><option>이자</option><option>원리금</option></select></label>
 <label>출금 계좌<select name="account" required>{data.accounts.map(a=><option key={a.id} value={a.id}>{a.alias}</option>)}</select></label>
 <label>첫 지급일<input required name="day" type="date"/></label><label>매월 지급 횟수 (일회성은 1)<input name="months" type="number" min={1} max={200} defaultValue={1} required/></label></>}</>}
 <button disabled={busy}>{busy?"저장 중…":"저장"}</button></form>}
 {error&&<p role="alert">{error}</p>}</>}</CashDialog>}
 </div>;
}
