"use client";
import { useAccountingStep } from "./use-accounting-step";
import { AccountingRecordTable } from "./accounting-record-table";
import {useState} from "react";
import Link from "next/link";
import {api} from "@/lib/api";
import {useApiQuery} from "@/lib/use-api-query";
import {cashMoney as money,seoulToday} from "@/lib/cash-planning";
import type {ForecastData} from "./finance-outlook";
import {CashDialog} from "./cash-dialog";
import { CashPlanDetail } from "./cash-plan-detail";
import {AccountingLoader} from "./loading-indicator";

type Entry={party_id?:number;doc_id?:number;due?:string;date:string;counterparty:string;kind:string;description:string;amount:number};
type Note={party:string;direction:string;memo:string};
type Balance={open:{entry:Entry;remaining:number}[];party:string;direction:string;amount:number;entries:Entry[];last:string;since:string};
const base="/accounting/counterparty-ledger/balances";
const labels:Record<string,string>={SALE:"매출",RECEIPT:"수금",PURCHASE:"매입",PAYMENT:"지급"};
const keyOf=(s:string)=>s.replace(/주식회사|\(주\)|㈜|\s/g,"").toLowerCase();
function summarize(rows:Entry[]) {
  const groups=new Map<string,Balance>();
  for(const row of rows) {
    const direction=["SALE","RECEIPT"].includes(row.kind)?"IN":"OUT";
    const key=direction+":"+keyOf(row.counterparty);
    const group:Balance=groups.get(key)??{party:row.counterparty,direction,amount:0,open:[],entries:[],last:"",since:""};
    const paid=["RECEIPT","PAYMENT"].includes(row.kind);
    group.entries.push(row);
    group.amount+=Number(row.amount)*(paid?-1:1);
    if(paid) group.last=row.date;
    groups.set(key,group);
  }
  for(const group of groups.values()){
    // Reserve explicitly allocated payments before spreading unassigned receipts FIFO.
    const debts=group.entries.filter(r=>["SALE","PURCHASE"].includes(r.kind)&&Number(r.amount)>0)
      .map(entry=>({entry,remaining:Number(entry.amount)}));
    let free=0;
    for(const r of group.entries){
      const charge=["SALE","PURCHASE"].includes(r.kind);
      if(charge&&Number(r.amount)>0)continue;
      let credit=Number(r.amount)*(charge?-1:1);
      const assigned=r.doc_id&&debts.find(d=>d.entry.doc_id===r.doc_id);
      if(assigned){const used=Math.min(assigned.remaining,credit);assigned.remaining-=used;credit-=used;}
      free+=credit;
    }
    for(const d of debts){
      const used=Math.min(d.remaining,free);d.remaining-=used;free-=used;
      if(d.remaining>0)group.open.push(d);
    }
    group.since=group.open[0]?.entry.date??"";
  }
  return [...groups.values()].filter(g=>g.amount!==0).sort((a,b)=>b.amount-a.amount);
}
export function PartyBalances(){
  const ledger=useApiQuery<{rows:Entry[];notes:Note[]}>(base);
  const forecast=useApiQuery<ForecastData>("/accounting/cash/forecast");
  const [mode,setMode]=useAccountingStep("IN","tab"),[search,setSearch]=useState("");
  const [selected,setSelected]=useAccountingStep<Balance|null>(null);
  const [memo,setMemo]=useState(""),[message,setMessage]=useState("");
  const [edit,setEdit]=useAccountingStep<number|"new"|null>(null);
  const [busy,setBusy]=useState(false);
  const [requestKey,setRequestKey]=useState("");
  if(ledger.isError||forecast.isError)return <p role="alert">{ledger.error?.message||forecast.error?.message}</p>;
  if(!ledger.data||!forecast.data)return <div className="section-loader"><AccountingLoader label="미수금·미지급금 불러오는 중"/></div>;
  const {plans,accounts}=forecast.data;
  const groups=summarize(ledger.data.rows).filter(g=>keyOf(g.party).includes(keyOf(search)));
  const related=(g:Balance)=>plans.filter(p=>p.direction===g.direction&&((p.party_id&&p.party_id===g.entries[0]?.party_id)||keyOf(p.counterparty_name)===keyOf(g.party)||keyOf(p.title).includes(keyOf(g.party))));
  const note=(g:Balance)=>ledger.data?.notes.find(n=>n.party===g.party&&n.direction===g.direction)?.memo??"";
  const plan=plans.find(p=>p.id===edit);
  const today=seoulToday();
  const rows=groups.filter(g=>mode==="credit" ? g.amount<0 : g.amount>0 && (mode==="all" || mode===g.direction));
  const mixed=mode==="all" || mode==="credit";
  function openParty(group:Balance) {
    setSelected(group);
    setMemo(note(group));
    setMessage("");
  }
  return <div className="cash-workspace accounting-office finance-review party-balances">
    <header className="cash-page-heading"><h1>미수금 · 미지급금</h1><Link className="accounting-back" href="/accounting/ledger">거래처 원장 보기 →</Link></header>
    <div className="party-totals">
      {["IN","OUT"].map(direction=>{
        const balances=groups.filter(g=>g.direction===direction && g.amount>0);
        return <button key={direction} data-flow={direction} aria-pressed={mode===direction} onClick={()=>setMode(direction)}>
          <span>{direction==="IN"?"받을 금액":"지급할 금액"} <small>{balances.length}곳</small></span>
          <strong>{money(balances.reduce((sum,g)=>sum+g.amount,0))}</strong>
        </button>;
      })}
    </div>
    <div className="party-tools">
      <div className="cash-segment">{[["IN","미수금"],["OUT","미지급금"],["all","전체"],["credit","초과 수금·지급"]].map(([id,label])=>
        <button key={id} aria-pressed={mode===id} className={mode===id?"selected":""} onClick={()=>setMode(id)}>{label}</button>)}</div>
      <input aria-label="거래처 검색" placeholder="거래처 검색" type="search" value={search} onChange={e=>setSearch(e.target.value)}/>
    </div>
    <div className="cash-table-scroll"><AccountingRecordTable primary={mixed ? [0,1,2] : [0,1]} className="cash-table party-list">
      <thead><tr><th>거래처</th>{mixed&&<th>구분</th>}<th className="number">{mode==="credit"?"초과 금액":"남은 금액"}</th>
        {mode!=="credit"&&<th>경과일</th>}<th>다음 계획</th><th>{mixed?"최근 수금·지급":mode==="IN"?"최근 수금":"최근 지급"}</th><th>관리 메모</th></tr></thead>
      <tbody>{rows.map(g=>{
        const next=related(g).find(p=>p.planned_date && p.planned_date>=today);
        const days=g.since ? Math.round((Date.parse(today)-Date.parse(g.since))/86400000) : null;
        const memoText=note(g);
        return <tr key={g.party+g.direction} onClick={()=>openParty(g)}>
          <td><button className="party-name" onClick={event=>{event.stopPropagation();openParty(g);}}>{g.party}</button></td>
          {mixed&&<td><span className="party-kind" data-flow={g.direction}>{g.direction==="IN"?"수금":"지급"}</span></td>}
          <td className="number"><strong>{money(Math.abs(g.amount))}</strong></td>
          {mode!=="credit"&&<td title={g.since || undefined}>{days===null?"—":days<0?"예정":days+"일"}</td>}
          <td>{next?.planned_date ?? <span className="cash-muted">미정</span>}</td>
          <td>{g.last||"—"}</td><td><span className="party-note" title={memoText}>{memoText||"—"}</span></td>
        </tr>;
      })}</tbody>
    </AccountingRecordTable></div>
    {!rows.length&&<p className="finance-empty">조건에 맞는 거래처가 없습니다.</p>}
    <p className="cash-muted">{today} 원장 기준 · 지정 정산 후 오래된 거래부터 차감하며 이월분은 이월일부터 계산합니다.</p>
    {selected&&<CashDialog title={selected.party} onClose={()=>setSelected(null)}>
      <div className="day-sheet"><h2>{selected.amount<0?"초과 ":""}{selected.direction==="IN"?"수금":"지급"} {selected.amount<0?"금액":"잔액"} {money(Math.abs(selected.amount))}</h2>
      {selected.open.length>0&&<><h3>미정산 내역</h3>
      <small>지정 정산을 먼저 반영하고 나머지는 오래된 순으로 배분한 잔액입니다.</small>
      {selected.open.map(({entry:r,remaining},i)=><p key={i}>
        {r.date} · {r.doc_id?<Link target="_blank" href={"/accounting/tax-invoices/"+(selected.direction==="IN"?"":"purchases/")+r.doc_id}>계산서 #{r.doc_id} ↗</Link>:r.description}
        {" · "}<strong>{money(remaining)}</strong> · {r.due?(r.due<today?"기한 경과 ":"예정 ")+r.due:"예정일 미정"}
      </p>)}</>}
      <h3>관련 입출금 계획</h3>
      {related(selected).map(p=><p key={p.id}><button onClick={()=>setEdit(p.id)}>{p.planned_date||"미정"} · {p.title} · {money(p.remaining)}</button></p>)}
      {selected.amount>0&&<button onClick={()=>{setRequestKey(crypto.randomUUID());setEdit("new");setMessage("");}}>잔액에서 계획 등록</button>}
      <h3>관리 메모</h3><textarea aria-label="관리 메모" maxLength={2000} value={memo} onChange={e=>setMemo(e.target.value)}/>
      <button disabled={busy} onClick={async()=>{setBusy(true);try{await api(base+"/note",{method:"PUT",body:JSON.stringify({party:selected.party,direction:selected.direction,memo})});setMessage("메모를 저장했습니다.");}catch(e){setMessage(String(e));}finally{setBusy(false);}}}>메모 저장</button>
      <p role="status">{message}</p><h3>원장 내역</h3>
      <div className="cash-table-scroll" role="region" aria-label="거래처 원장 내역" tabIndex={0}><AccountingRecordTable primary={[0,2,3]} className="cash-table"><thead><tr><th>일자</th><th>구분</th><th>적요</th><th className="number">금액</th></tr></thead><tbody>
      {[...selected.entries].reverse().map((r,i)=><tr key={i}><td>{r.date}</td><td>{labels[r.kind]}</td><td>{r.description}</td><td className="number">{money(r.amount)}</td></tr>)}</tbody></AccountingRecordTable></div></div>
    </CashDialog>}
    {plan&&<CashDialog title="입출금 상세" onClose={()=>setEdit(null)}><CashPlanDetail initialTab="info" plan={plan} accounts={accounts} onSaved={()=>setEdit(null)}/></CashDialog>}
    {selected&&edit==="new"&&<CashDialog title="원장 잔액 정산 계획" onClose={()=>setEdit(null)}>
      <form className="cash-form" onSubmit={async e=>{
        e.preventDefault();if(busy)return;
        const form=new FormData(e.currentTarget);
        setBusy(true);
        try{
          await api("/accounting/cash/plans",{method:"POST",body:JSON.stringify({
            title:selected.party+(selected.direction==="IN"?" 미수금 수금":" 미지급금 지급"),direction:selected.direction,
            amount:Number(form.get("amount")),plannedDate:form.get("date"),accountId:Number(form.get("account")),
            counterparty:selected.party,category:"원장 잔액 정산",certainty:"ESTIMATED",memo:"",months:1,requestKey
          })});
          setEdit(null);setMessage("계획에 등록했습니다.");
        }catch(e){window.alert(String(e));}finally{setBusy(false);}
      }}>
        <label>예정일<input name="date" type="date" required/></label>
        <label>금액(원)<input name="amount" type="number" min={1} max={selected.amount} defaultValue={selected.amount} required/></label>
        <label>계좌<select name="account" required defaultValue=""><option value="">선택</option>{accounts.map(a=><option key={a.id} value={a.id}>{a.bank_name}</option>)}</select></label>
        {related(selected).length>0&&<p>관련 계획이 있습니다. 중복되는 금액을 확인해주세요.</p>}
        <button disabled={busy}>계획 등록</button>
      </form>
    </CashDialog>}
  </div>;
}
