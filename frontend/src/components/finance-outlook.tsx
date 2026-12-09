"use client";
import { useState } from "react";
import { cashMoney as money, monthBounds, seoulToday, shiftDate, shiftMonth, type CashAccount, type CashPlan, type UndatedPlan } from "@/lib/cash-planning";
import { useApiQuery } from "@/lib/use-api-query";
import { AccountingLoader } from "./loading-indicator";
import { CashDialog } from "./cash-dialog";
import { PlanEditor } from "./cash-workspace";

export type ForecastData = { accounts: CashAccount[]; plans: (CashPlan | UndatedPlan)[] };
type Movement = { date:string; account:number; amount:number; title:string };
const uncertain = (p:CashPlan | UndatedPlan) => !p.planned_date || ((p.memo ?? "").includes("일회성") && /미정|확인 필요/.test(p.memo));

export function Forecast() {
  const today = seoulToday();
  const month = today.slice(0,7);
  const limit = shiftDate(shiftMonth(month,12)+"-01",-1);
  const [end,setEnd] = useState(monthBounds(month).to);
  const [bank,setBank] = useState("");
  const [income,setIncome] = useState("all");
  const [delay,setDelay] = useState(0);
  const [minimum,setMinimum] = useState(0);
  const [include,setInclude] = useState(true);
  const [dates,setDates] = useState<Record<number,string>>({});
  const [extra,setExtra] = useState<Movement[][]>([]);
  const [editor,setEditor] = useState<CashPlan|UndatedPlan|null>(null);
  const query = useApiQuery<ForecastData>("/accounting/cash/forecast");
  if (!query.data) return query.isError ? <p role="alert">{query.error.message}</p> : <AccountingLoader />;
  const {accounts,plans}=query.data;
  const visible=accounts.filter(a=>!bank || String(a.id)===bank);
  const events:Movement[]=extra.flat();
  const adjustable=plans.filter(p=>uncertain(p)||!p.planned_date||p.planned_date<today||p.planned_date<=end);
  for(const plan of adjustable) {
    if(plan.direction==="IN" && (income==="none" || (income==="confirmed" && plan.certainty!=="CONFIRMED"))) continue;
    const date=dates[plan.id] ?? (uncertain(plan)&&!include ? "" : plan.planned_date);
    if(!date || date<today || !plan.account_id) continue;
    const incoming=plan.direction==="IN";
    events.push({date:incoming?shiftDate(date,delay):date,account:plan.account_id,amount:Number(plan.remaining)*(incoming?1:-1),title:plan.title});
  }
  const days=Array.from({length:Math.max(1,Math.min(366,1+(Date.parse(end||today)-Date.parse(today))/86400000))},(_,i)=>shiftDate(today,i));
  const series=visible.filter(a=>a.balance!=null).map((a,index)=>{
    let balance=Number(a.balance);
    const changes=new Map<string,number>();
    for(const e of events) if(e.account===a.id) changes.set(e.date,(changes.get(e.date)??0)+e.amount);
    const values=days.map(date=>balance+=changes.get(date)??0);
    return {name:a.bank_name,values,color:index?"#568bdb":"#1a9c88",floor:minimum};
  });
  if(series.length>1) series.push({name:"전체",color:"#a578c5",floor:minimum*series.length,values:days.map((_,i)=>series.reduce((n,s)=>n+s.values[i],0))});
  const values=series.flatMap(s=>s.values);
  const low=Math.min(0,...values), high=Math.max(1,minimum,...values);
  const y=(v:number)=>16+174*(high-v)/(high-low);
  const x=(i:number)=>10+980*i/Math.max(1,days.length-1);
  const options=accounts.map(a=><option key={a.id} value={a.id}>{a.bank_name}</option>);
  return <div className="cash-workspace accounting-office finance-review">
    <header className="cash-page-heading"><h1>자금예측</h1><button onClick={()=>{setExtra([]);setDates({});setDelay(0);setInclude(true);setIncome("all");setMinimum(0);}}>가정 초기화</button></header>
    <div className="accounting-filter-bar">
      <label>오늘부터 월말까지<select value={ [1,3,6,12].find(n=>monthBounds(shiftMonth(month,n-1)).to===end)??0} onChange={e=>setEnd(+e.target.value?monthBounds(shiftMonth(month,+e.target.value-1)).to:today)}>
        {[1,3,6,12].map(n=><option key={n} value={n}>{n}개월</option>)}<option value={0}>직접 지정</option></select></label>
      <label>종료일<input type="date" min={today} max={limit} value={end} onChange={e=>setEnd(e.target.value>=today&&e.target.value<=limit?e.target.value:today)}/></label>
      <label>계좌<select value={bank} onChange={e=>setBank(e.target.value)}><option value="">전체</option>{options}</select></label>
      <label>입금 반영<select value={income} onChange={e=>setIncome(e.target.value)}><option value="all">전체 예정</option><option value="confirmed">확정만</option><option value="none">제외</option></select></label>
      <label>입금 지연(일)<input type="number" min="0" max="365" value={delay} onChange={e=>setDelay(Math.min(365,Math.max(0,Math.floor(+e.target.value))))}/></label>
      <label>계좌별 최소 잔액(원)<input type="number" min="0" value={minimum} onChange={e=>setMinimum(Math.max(0,+e.target.value))}/></label>
    </div>
    <label><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/> 일정이 불확실한 일회성 계획도 예정일에 반영</label>
    <p className="cash-muted">오늘부터 일별 마감 잔액 기준 · 지난 계획과 날짜 미정 건은 아래에서 가상 날짜를 지정하면 반영됩니다.</p>
    {visible.filter(a=>a.balance==null).map(a=><p key={a.id}>{a.bank_name} 잔액 미확인</p>)}
    <div className="cash-outlook-grid">{series.map(s=>{
      const min=Math.min(...s.values), first=s.values.findIndex(v=>v<s.floor);
      return <article key={s.name} data-shortage={first>=0} style={{borderLeftColor:s.color}}>
        <h3>{s.name} · 기말 {money(s.values.at(-1))}</h3>
        <p>최저 {days[s.values.indexOf(min)]} · {money(min)}</p>
        {first>=0?<strong>{days[first]}부터 기준 미달 · 최대 {money(s.floor-min)} 필요</strong>:"최소 잔액 충족"}
      </article>;
    })}</div>
    <svg viewBox="0 0 1000 220" role="img" aria-label="은행별 일별 예상 잔액 추이">
      <rect x="10" width="980" y={y(0)} height={190-y(0)} fill="#d66060" opacity=".09"/>
      <path d={`M10 ${y(0)} H990`} stroke="currentColor" opacity=".5"/>
      {minimum>0&&<path d={`M10 ${y(minimum)} H990`} stroke="currentColor" strokeDasharray="5 5"/>}
      {series.map(s=><polyline key={s.name} fill="none" stroke={s.color} strokeWidth="2.5" points={s.values.map((v,i)=>[x(i),y(v)].join(",")).join(" ")}/>)}
      {days.map((day,i)=><rect key={day} x={x(i)-490/days.length} width={990/days.length} height="195" fill="transparent"><title>{day+"\n"+series.map(s=>s.name+" "+money(s.values[i])).join("\n")}</title></rect>)}
      <text x="10" y="212" fill="currentColor">{today}</text><text x="990" y="212" textAnchor="end" fill="currentColor">{end}</text>
    </svg>
    <h2>가상 입출금 · 계좌 이체</h2>
    <form className="accounting-filter-bar" onSubmit={e=>{
      e.preventDefault();
      const form=new FormData(e.currentTarget), date=String(form.get("date")), account=Number(form.get("account")), amount=Number(form.get("amount")), kind=form.get("kind");
      const target=accounts.find(a=>a.id!==account);
      if(kind==="transfer"&&!target)return;
      const title=String(form.get("title")||kind);
      const batch=[{date,account,amount:kind==="입금"?amount:-amount,title}];
      if(kind==="transfer"&&target)batch.push({date,account:target.id,amount,title});
      setExtra([...extra,batch]);
    }}>
      <label>날짜<input name="date" type="date" min={today} max={end} defaultValue={today} required/></label>
      <label>계좌<select name="account">{options}</select></label>
      <label>구분<select name="kind"><option>입금</option><option>출금</option>{accounts.length===2&&<option value="transfer">다른 은행으로 이체</option>}</select></label>
      <label>항목<input name="title"/></label><label>금액(원)<input name="amount" type="number" min="1" required/></label><button>예측에 추가</button>
    </form>
    {extra.map((batch,i)=><p key={i}>{batch[0].date} · {batch[0].title} · {batch.map(e=>accounts.find(a=>a.id===e.account)?.bank_name+" "+money(e.amount)).join(" → ")} <button onClick={()=>setExtra(extra.filter((_,j)=>i!==j))}>제외</button></p>)}
    <details><summary>계획별 가상 날짜 조정 · 미수금 포함</summary>
      <table className="cash-table"><thead><tr><th>등록일</th><th>항목</th><th>남은 금액</th><th>가상 날짜</th><th>실제 계획</th></tr></thead><tbody>
      {adjustable.filter(p=>!bank||String(p.account_id)===bank).map(p=><tr key={p.id}><td>{p.planned_date||"미정"}</td><td>{p.title} · {p.account_name||"계좌 지정 필요"}</td><td>{p.direction==="IN"?"입금":"출금"} {money(p.remaining)}</td><td><input aria-label={p.title+" 가상 날짜"} type="date" min={today} max={end} value={dates[p.id]??""} onChange={e=>setDates({...dates,[p.id]:e.target.value})}/></td><td><button onClick={()=>setEditor(p)}>수정</button></td></tr>)}
      </tbody></table>
    </details>
    <details><summary>일별 예상 잔액</summary><table className="cash-table"><thead><tr><th>날짜</th>{series.map(s=><th key={s.name}>{s.name}</th>)}</tr></thead><tbody>{days.map((date,i)=><tr key={date}><td>{date}</td>{series.map(s=><td key={s.name} style={{color:s.values[i]<s.floor?"var(--danger)":undefined}}>{money(s.values[i])}</td>)}</tr>)}</tbody></table></details>
    {editor&&<CashDialog title="실제 계획 수정" onClose={()=>setEditor(null)}><PlanEditor plan={editor} bill={!!editor.card_issuer} date={today} accounts={accounts} onSaved={()=>setEditor(null)}/></CashDialog>}
  </div>;
}
