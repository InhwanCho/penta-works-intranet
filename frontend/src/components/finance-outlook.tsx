"use client";
import { BalanceChart } from "./balance-chart";
import { useState } from "react";
import { cashMoney as money, monthBounds, seoulToday, shiftDate, shiftMonth, type CashAccount, type CashPlan, type UndatedPlan } from "@/lib/cash-planning";
import { useApiQuery } from "@/lib/use-api-query";
import { AccountingLoader } from "./loading-indicator";

export type ForecastData = { accounts: CashAccount[]; plans: (CashPlan | UndatedPlan)[] };
type Movement = { date:string; account:number; amount:number };
const uncertain = (p:CashPlan | UndatedPlan) => !p.planned_date || ((p.memo ?? "").includes("일회성") && /미정|확인 필요/.test(p.memo));

export function Forecast() {
  const today = seoulToday();
  const month = today.slice(0,7);
  const limit = shiftDate(shiftMonth(month,12)+"-01",-1);
  const [end,setEnd] = useState(monthBounds(month).to);
  const [bank,setBank] = useState("");
  const [include,setInclude] = useState(true);
  const query = useApiQuery<ForecastData>("/accounting/cash/forecast");
  if (!query.data) return query.isError ? <p role="alert">{query.error.message}</p> : <AccountingLoader />;
  const {accounts,plans}=query.data;
  const visible=accounts.filter(a=>!bank || String(a.id)===bank);
  const events:Movement[]=[];
  for(const plan of plans) {
    const date=plan.planned_date;
    if(!date || date<today || date>end || !plan.account_id || (!include && uncertain(plan))) continue;
    const incoming=plan.direction==="IN";
    events.push({date,account:plan.account_id,amount:Number(plan.remaining)*(incoming?1:-1)});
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
  const options=accounts.map(a=><option key={a.id} value={a.id}>{a.bank_name}</option>);
  return <div className="cash-workspace accounting-office finance-review forecast-page">
    <header className="cash-page-heading"><h1>자금예측</h1></header>
    <div className="accounting-filter-bar">
      <label>예측 기간<select value={ [1,3,6,12].find(n=>monthBounds(shiftMonth(month,n-1)).to===end)??0} onChange={e=>setEnd(+e.target.value?monthBounds(shiftMonth(month,+e.target.value-1)).to:today)}>
        {[1,3,6,12].map(n=><option key={n} value={n}>{n}개월</option>)}<option value={0}>직접 지정</option></select></label>
      <label>종료일<input type="date" min={today} max={limit} value={end} onChange={e=>setEnd(e.target.value>=today&&e.target.value<=limit?e.target.value:today)}/></label>
      <label>계좌<select value={bank} onChange={e=>setBank(e.target.value)}><option value="">전체</option>{options}</select></label>
    </div>
    <label><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/> 일정이 불확실한 일회성 계획도 예정일에 반영</label>
    {visible.filter(a=>a.balance==null).map(a=><p key={a.id}>{a.bank_name} 잔액 미확인</p>)}
    <BalanceChart key={bank+end} days={days} series={series}>
    <section className="forecast-summary">
      <h2>은행별 자금 전망</h2>
      <div className="cash-table-scroll"><table className="cash-table"><thead><tr>
        <th scope="col">계좌</th><th scope="col">첫 부족일</th><th scope="col">최대 부족액</th>
        <th scope="col">종료일 잔액</th>
      </tr></thead><tbody>{series.map(line=>{
        const lowest=Math.min(...line.values);
        const first=line.values.findIndex(value=>value<0);
        const closing=line.values[line.values.length-1];
        return <tr key={line.name} data-total={line.name==="전체"}>
          <td>{line.name}</td>
          <td>{first<0 ? "부족 없음" : days[first]}</td>
          <td className={first<0 ? "" : "forecast-negative"}>{first<0 ? "—" : money(-lowest)}</td>
          <td className={closing<0 ? "forecast-negative" : ""}>{money(closing)}</td>
        </tr>;
      })}</tbody></table></div>
    </section>
    </BalanceChart>
  </div>;
}
