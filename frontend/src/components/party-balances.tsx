"use client";
import {useState} from "react";
import Link from "next/link";
import {api} from "@/lib/api";
import {useApiQuery} from "@/lib/use-api-query";
import {cashMoney as money,seoulToday} from "@/lib/cash-planning";
import type {ForecastData} from "./finance-outlook";
import {CashDialog} from "./cash-dialog";
import {PlanEditor} from "./cash-workspace";
import {AccountingLoader} from "./loading-indicator";

type Entry={date:string;counterparty:string;kind:string;description:string;amount:number};
type Note={party:string;direction:string;memo:string};
type Balance={party:string;direction:string;amount:number;entries:Entry[];last:string;since:string};
const base="/accounting/counterparty-ledger/balances";
const labels:Record<string,string>={SALE:"매출",RECEIPT:"수금",PURCHASE:"매입",PAYMENT:"지급"};
const keyOf=(s:string)=>s.replace(/주식회사|\(주\)|㈜|\s/g,"").toLowerCase();
function summarize(rows:Entry[]) {
  const groups=new Map<string,Balance>();
  for(const row of rows) {
    const direction=["SALE","RECEIPT"].includes(row.kind)?"IN":"OUT";
    const key=direction+":"+keyOf(row.counterparty);
    const group:Balance=groups.get(key)??{party:row.counterparty,direction,amount:0,entries:[],last:"",since:""};
    const paid=["RECEIPT","PAYMENT"].includes(row.kind);
    group.entries.push(row);
    group.amount+=Number(row.amount)*(paid?-1:1);
    if(paid) group.last=row.date;
    groups.set(key,group);
  }
  for(const group of groups.values()){
    let outstanding=group.amount;
    for(const row of [...group.entries].reverse()){
      if(outstanding<=0)break;
      if(["SALE","PURCHASE"].includes(row.kind)&&Number(row.amount)>0){
        outstanding-=Number(row.amount);
        group.since=row.date;
      }
    }
  }
  return [...groups.values()].filter(g=>g.amount!==0).sort((a,b)=>b.amount-a.amount);
}
export function PartyBalances(){
  const ledger=useApiQuery<{rows:Entry[];notes:Note[]}>(base);
  const forecast=useApiQuery<ForecastData>("/accounting/cash/forecast");
  const [mode,setMode]=useState("IN"),[search,setSearch]=useState("");
  const [selected,setSelected]=useState<Balance|null>(null);
  const [memo,setMemo]=useState(""),[message,setMessage]=useState("");
  const [edit,setEdit]=useState<number|"new"|null>(null);
  const [busy,setBusy]=useState(false);
  const [requestKey,setRequestKey]=useState("");
  if(ledger.isError||forecast.isError)return <p role="alert">{ledger.error?.message||forecast.error?.message}</p>;
  if(!ledger.data||!forecast.data)return <AccountingLoader/>;
  const {plans,accounts}=forecast.data;
  const groups=summarize(ledger.data.rows).filter(g=>keyOf(g.party).includes(keyOf(search)));
  const related=(g:Balance)=>plans.filter(p=>p.direction===g.direction&&(keyOf(p.counterparty_name)===keyOf(g.party)||keyOf(p.title).includes(keyOf(g.party))));
  const note=(g:Balance)=>ledger.data?.notes.find(n=>n.party===g.party&&n.direction===g.direction)?.memo??"";
  const plan=plans.find(p=>p.id===edit);
  const today=seoulToday();
  return <div className="cash-workspace accounting-office finance-review">
    <header className="cash-page-heading"><h1>미수금 · 미지급금</h1><Link href="/accounting/ledger">거래처 원장 보기 →</Link></header>
    <div className="accounting-filter-bar">
      <div className="cash-segment">{[["IN","미수금"],["OUT","미지급금"],["all","전체"],["credit","초과 수금·지급"]].map(([id,label])=>
        <button key={id} className={mode===id?"selected":""} onClick={()=>setMode(id)}>{label}</button>)}</div>
      <label>거래처 검색<input type="search" value={search} onChange={e=>setSearch(e.target.value)}/></label>
    </div>
    <div className="cash-outlook-grid">{["IN","OUT"].map(dir=><article key={dir}><h3>{dir==="IN"?"받을 금액":"지급할 금액"} · {money(groups.filter(g=>g.direction===dir&&g.amount>0).reduce((n,g)=>n+g.amount,0))}</h3></article>)}</div>
    <p className="cash-muted">{today} 원장 기준 · 경과일은 오래된 거래부터 정산한 것으로 추정합니다. 이월분은 이월일부터 계산합니다.</p>
    <div className="cash-table-scroll"><table className="cash-table"><thead><tr><th>구분</th><th>거래처</th><th className="number">잔액</th><th>경과일</th><th>최근 수금·지급</th><th>다음 계획</th><th>메모</th></tr></thead>
    <tbody>{groups.filter(g=>mode==="credit"?g.amount<0:g.amount>0&&(mode==="all"||mode===g.direction)).map(g=>
      <tr key={g.party+g.direction}><td>{g.direction==="IN"?"수금":"지급"}</td><td><button onClick={()=>{setSelected(g);setMemo(note(g));setMessage("");}}>{g.party}</button></td>
      <td className="number">{money(g.amount)}</td><td>{g.since?Math.round((Date.parse(today)-Date.parse(g.since))/86400000)+"일":"—"}</td><td>{g.last||"—"}</td>
      <td>{related(g).find(p=>p.planned_date&&p.planned_date>=today)?.planned_date||"미정"}</td><td>{note(g)}</td></tr>)}</tbody></table></div>
    {selected&&<CashDialog title={selected.party} onClose={()=>setSelected(null)}>
      <div className="day-sheet"><h2>{selected.direction==="IN"?"수금":"지급"} 잔액 {money(selected.amount)}</h2>
      <h3>관련 입출금 계획</h3>
      {related(selected).map(p=><p key={p.id}><button onClick={()=>setEdit(p.id)}>{p.planned_date||"미정"} · {p.title} · {money(p.remaining)}</button></p>)}
      {selected.amount>0&&<button onClick={()=>{setRequestKey(crypto.randomUUID());setEdit("new");setMessage("");}}>잔액에서 계획 등록</button>}
      <h3>관리 메모</h3><textarea aria-label="관리 메모" maxLength={2000} value={memo} onChange={e=>setMemo(e.target.value)}/>
      <button disabled={busy} onClick={async()=>{setBusy(true);try{await api(base+"/note",{method:"PUT",body:JSON.stringify({party:selected.party,direction:selected.direction,memo})});setMessage("메모를 저장했습니다.");}catch(e){setMessage(String(e));}finally{setBusy(false);}}}>메모 저장</button>
      <p role="status">{message}</p><h3>원장 내역</h3>
      <table className="cash-table"><thead><tr><th>일자</th><th>구분</th><th>적요</th><th className="number">금액</th></tr></thead><tbody>
      {[...selected.entries].reverse().map((r,i)=><tr key={i}><td>{r.date}</td><td>{labels[r.kind]}</td><td>{r.description}</td><td className="number">{money(r.amount)}</td></tr>)}</tbody></table></div>
    </CashDialog>}
    {plan&&<CashDialog title="계획 수정" onClose={()=>setEdit(null)}><PlanEditor plan={plan} bill={!!plan.card_issuer} accounts={accounts} date={today} onSaved={()=>setEdit(null)}/></CashDialog>}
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
