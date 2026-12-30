"use client";
import { useAccountingStep } from "./use-accounting-step";
import { AccountingRecordTable } from "./accounting-record-table";
import { CashDialog } from "./cash-dialog";
import { BalanceChart } from "./balance-chart";
import { useState } from "react";
import { cashMoney as money, monthBounds, seoulToday, shiftDate, shiftMonth, type CashAccount, type CashPlan, type UndatedPlan } from "@/lib/cash-planning";
import { useApiQuery } from "@/lib/use-api-query";
import { AccountingLoader } from "./loading-indicator";

export type ForecastData = { accounts: CashAccount[]; plans: (CashPlan | UndatedPlan)[] };
type Movement = { date:string; account:number; amount:number; title:string; id:number; direction:string };
export function Forecast() {
  const today = seoulToday();
  const month = today.slice(0,7);
  const limit = shiftDate(shiftMonth(month,12)+"-01",-1);
  const [end,setEnd] = useState(monthBounds(month).to);
  const [bank,setBank] = useState("");
  const [overrides,setOverrides] = useState<Record<number,boolean>>({});
  const [detail,setDetail] = useAccountingStep<string|null>(null);
  const query = useApiQuery<ForecastData>("/accounting/cash/forecast");
  if (!query.data) return query.isError ? <p role="alert">{query.error.message}</p> : <AccountingLoader centered />;
  const {accounts,plans}=query.data;
  const visible=accounts.filter(a=>!bank || String(a.id)===bank);
  const bankNames=new Map(visible.filter(a=>a.balance!=null).map(a=>[a.id,a.bank_name]));
  const oneOffPlans=plans.filter(plan=>
    (!bank || String(plan.account_id)===bank)
    && (!plan.planned_date || (plan.planned_date>=today && plan.planned_date<=end))
    && (!plan.planned_date || plan.memo?.includes("일회성"))
  );
  function unavailable(plan: CashPlan | UndatedPlan) {
    if (!plan.account_id) return "계좌 미지정";
    if (!bankNames.has(plan.account_id)) return "잔액 미확인";
    if (!Number(plan.amount)) return "금액 미정";
    return "";
  }
  const eligible=oneOffPlans.filter(plan=>!unavailable(plan));
  const included=(plan:CashPlan | UndatedPlan)=>overrides[plan.id] ?? Boolean(plan.planned_date);
  const chosen=eligible.filter(included);
  const impact=chosen.reduce((sum,p)=>sum+Number(p.remaining)*(p.direction==="IN"?1:-1),0);
  function toggle(ids:number[],checked:boolean) {
    setOverrides(previous=>({...previous,...Object.fromEntries(ids.map(id=>[id,checked]))}));
  }
  const eligibleIds=new Set(eligible.map(p=>p.id));
  const events:Movement[]=[];
  for(const plan of plans) {
    const selectable=eligibleIds.has(plan.id);
    if(selectable && !included(plan)) continue;
    const date=plan.planned_date ?? (selectable ? end : null);
    if(!date || date<today || date>end || !plan.account_id) continue;
    const incoming=plan.direction==="IN";
    events.push({id:plan.id,title:plan.title,direction:plan.direction,date,account:plan.account_id,amount:Number(plan.remaining)*(incoming?1:-1)});
  }
  const days=Array.from({length:Math.max(1,Math.min(366,1+(Date.parse(end||today)-Date.parse(today))/86400000))},(_,i)=>shiftDate(today,i));
  const series=visible.filter(a=>a.balance!=null).map(a=>{
    let balance=Number(a.balance);
    const changes=new Map<string,number>();
    for(const e of events) if(e.account===a.id) changes.set(e.date,(changes.get(e.date)??0)+e.amount);
    const values=days.map(date=>balance+=changes.get(date)??0);
    return {name:a.bank_name,values,color:accounts.indexOf(a)?"#568bdb":"#1a9c88"};
  });
  if(series.length>1) series.push({name:"전체",color:"#a578c5",values:days.map((_,i)=>series.reduce((n,s)=>n+s.values[i],0))});
  const selected=series.find(line=>line.name===detail);
  const shortageIndex=selected?.values.findIndex(value=>value<0) ?? -1;
  const shortageDate=days[shortageIndex];
  const dailyEvents=selected ? events.filter(e=>e.date===shortageDate && bankNames.has(e.account)
    && (detail==="전체" || bankNames.get(e.account)===detail)).sort((a,b)=>Math.abs(b.amount)-Math.abs(a.amount)) : [];
  const options=accounts.map(a=><option key={a.id} value={a.id}>{a.bank_name}</option>);
  return <div className="cash-workspace accounting-office finance-review forecast-page">
    <header className="cash-page-heading"><h1>자금예측</h1></header>
    <div className="accounting-filter-bar">
      <label>예측 기간<select value={ [1,3,6,12].find(n=>monthBounds(shiftMonth(month,n-1)).to===end)??0} onChange={e=>setEnd(+e.target.value?monthBounds(shiftMonth(month,+e.target.value-1)).to:today)}>
        {[1,3,6,12].map(n=><option key={n} value={n}>{n}개월</option>)}<option value={0}>직접 지정</option></select></label>
      <label>종료일<input type="date" min={today} max={limit} value={end} onChange={e=>setEnd(e.target.value>=today&&e.target.value<=limit?e.target.value:today)}/></label>
      <label>계좌<select value={bank} onChange={e=>setBank(e.target.value)}><option value="">전체</option>{options}</select></label>
    </div>
    {visible.filter(a=>a.balance==null).map(a=><p key={a.id}>{a.bank_name} 잔액 미확인</p>)}
    <BalanceChart key={bank+end} days={days} series={series}>
    <section className="forecast-summary">
      <h2>은행별 자금 전망</h2>
      <div className="cash-table-scroll"><AccountingRecordTable primary={[0,1,3]} className="cash-table"><thead><tr>
        <th scope="col">계좌</th><th scope="col">첫 부족일</th><th scope="col">최대 부족액</th>
        <th scope="col">종료일 잔액</th>
      </tr></thead><tbody>{series.map(line=>{
        const lowest=Math.min(...line.values);
        const first=line.values.findIndex(value=>value<0);
        const closing=line.values[line.values.length-1];
        return <tr key={line.name} data-total={line.name==="전체"}>
          <td>{line.name}</td>
          <td>{first<0 ? "부족 없음" : <button type="button" className="forecast-date-link" aria-label={line.name+" "+days[first]+" 예정 입출금 보기"} onClick={()=>setDetail(line.name)}>{days[first]}</button>}</td>
          <td className={first<0 ? "" : "forecast-negative"}>{first<0 ? "—" : money(-lowest)}</td>
          <td className={closing<0 ? "forecast-negative" : ""}>{money(closing)}</td>
        </tr>;
      })}</tbody></AccountingRecordTable></div>
    </section>
    </BalanceChart>
    <section className="forecast-summary">
      <h2>일회성 계획 <small>({oneOffPlans.length}건)</small></h2>
      {oneOffPlans.length>0 && <div className="oneoff-controls">
        <label><input type="checkbox" checked={eligible.length>0 && chosen.length===eligible.length}
          ref={input=>{if(input) input.indeterminate=chosen.length>0 && chosen.length<eligible.length;}}
          disabled={!eligible.length} onChange={e=>toggle(eligible.map(p=>p.id),e.target.checked)}/> 일회성 계획 포함</label>
        <span aria-live="polite">{chosen.length}건 선택 · 종료일 잔액 변화 <strong>{impact>0 ? "+" : ""}{money(impact)}</strong></span>
      </div>}
      {oneOffPlans.some(p=>!p.planned_date) && <p className="cash-muted">날짜 미정 계획은 선택하면 예측 종료일에 반영합니다.</p>}
      {oneOffPlans.length ? <div className="cash-table-scroll"><AccountingRecordTable primary={[1,2,5]} className="cash-table">
        <thead><tr><th>선택</th><th>예정일</th><th>항목</th><th>은행</th><th>구분</th><th>남은 금액</th><th>예측 반영</th></tr></thead>
        <tbody>{oneOffPlans.map(plan=><tr key={plan.id}>
          <td><input type="checkbox" aria-label={plan.title+" 예측에 포함"} disabled={!!unavailable(plan)} checked={!unavailable(plan) && included(plan)} onChange={e=>toggle([plan.id],e.target.checked)}/></td>
          <td>{plan.planned_date ?? "미정"}</td><td>{plan.title}</td>
          <td>{accounts.find(a=>a.id===plan.account_id)?.bank_name ?? "미지정"}</td>
          <td>{plan.direction==="IN" ? "입금" : "출금"}</td>
          <td>{Number(plan.amount) ? money(plan.remaining) : "미정"}</td><td>{unavailable(plan) || (included(plan) ? "반영" : "제외")}</td>
        </tr>)}</tbody>
      </AccountingRecordTable></div> : <p>조회 조건에 해당하는 일회성 계획이 없습니다.</p>}
    </section>
    {selected && shortageDate && <CashDialog title={detail+" · 첫 부족일 예정 입출금"} onClose={()=>setDetail(null)}>
      <p>{shortageDate} 예상 마감 잔액 <strong>{money(selected.values[shortageIndex])}</strong></p>
      {dailyEvents.length ? <div className="cash-table-scroll"><AccountingRecordTable primary={[1,2,3]} className="cash-table">
        <thead><tr><th>은행</th><th>구분</th><th>항목</th><th>반영 금액</th></tr></thead>
        <tbody>{dailyEvents.map(e=><tr key={e.id}><td>{bankNames.get(e.account)}</td><td>{e.direction==="IN"?"입금":"출금"}</td><td>{e.title}</td><td>{money(Math.abs(e.amount))}</td></tr>)}</tbody>
      </AccountingRecordTable></div> : <p>이 날짜에 반영된 입출금 계획이 없습니다.</p>}
    </CashDialog>}
  </div>;
}
