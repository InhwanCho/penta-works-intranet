"use client";
import {useEffect,useRef,useState} from "react";
import {cashMoney as money} from "@/lib/cash-planning";

type Line={name:string;color:string;values:number[]};
const short=(day:string)=>day.slice(5).replace("-","/");
export function BalanceChart({days,series}:{days:string[];series:Line[]}) {
  const box=useRef<HTMLDivElement>(null);
  const [width,setWidth]=useState(900);
  const [cursor,setCursor]=useState<number|null>(null);
  const [hidden,setHidden]=useState<string[]>([]);
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setWidth(Math.max(280,entry.contentRect.width)));
    if(box.current)observer.observe(box.current);
    return ()=>observer.disconnect();
  },[]);
  const active=series.filter(s=>!hidden.includes(s.name));
  const lines=active.length?active:series;
  const last=days.length-1, index=Math.min(cursor??last,last);
  const left=width<500?72:95,right=width-36,top=22,bottom=280;
  const x=(i:number)=>last?left+(right-left)*i/last:(left+right)/2;
  const values=lines.flatMap(s=>s.values);
  const max=Math.max(0,...values),min=Math.min(0,...values);
  const raw=Math.max(1,(max-min)/5),base=10**Math.floor(Math.log10(raw));
  const step=([1,2,2.5,5,10].find(n=>n*base>=raw)??10)*base;
  const hi=Math.ceil(max/step)||(min<0?0:1),lo=Math.floor(min/step);
  const y=(v:number)=>top+(bottom-top)*(hi-v/step)/(hi-lo);
  function balancePath(balances: number[]) {
    const points = balances.map(y);
    const slopes = points.slice(1).map((point, i) => point - points[i]);
    // Monotone interpolation keeps each segment within its two daily balances.
    const tangents = points.map((_, i) => {
      const before = slopes[i - 1] ?? slopes[i] ?? 0;
      const after = slopes[i] ?? before;
      return before * after > 0 ? 2 * before * after / (before + after) : 0;
    });
    const path = [`M${x(0)} ${points[0]}`];
    for (let i = 1; i < points.length; i++) {
      const start = x(i - 1);
      const end = x(i);
      const third = (end - start) / 3;
      path.push(
        `C${start + third} ${points[i - 1] + tangents[i - 1] / 3} ` +
        `${end - third} ${points[i] - tangents[i] / 3} ${end} ${points[i]}`
      );
    }
    return path.join(" ");
  }
  const unit=step>=1e8?1e8:step>=10000?10000:1;
  const ticks=Math.min(last,Math.max(1,Math.floor((right-left)/85)));
  if(!series.length)return <p>잔액이 확인된 계좌가 없습니다.</p>;
  return <section className="balance-chart">
    <h2>일별 예상 잔액 <small>단위 {unit===1e8?"억원":unit===10000?"만원":"원"}</small></h2>
    <div ref={box}>
      <svg width="100%" height="320" viewBox={`0 0 ${width} 320`} role="slider" tabIndex={0} aria-label="날짜별 예상 잔액" aria-valuemin={0} aria-valuemax={last} aria-valuenow={index}
        aria-valuetext={days[index]+" "+lines.map(s=>s.name+" "+money(s.values[index])).join(", ")}
        onKeyDown={e=>{if(["ArrowLeft","ArrowRight","Home","End"].includes(e.key)){e.preventDefault();setCursor(e.key==="Home"?0:e.key==="End"?last:Math.max(0,Math.min(last,index+(e.key==="ArrowLeft"?-1:1))));}}}
        onPointerMove={e=>setCursor(Math.max(0,Math.min(last,Math.round((e.clientX-e.currentTarget.getBoundingClientRect().left-left)*last/(right-left)))))}
        onPointerDown={e=>setCursor(Math.max(0,Math.min(last,Math.round((e.clientX-e.currentTarget.getBoundingClientRect().left-left)*last/(right-left)))))}>
        <rect x={left} y={y(0)} width={right-left} height={Math.max(0,bottom-y(0))} fill="#e45656" opacity=".08"/>
        {Array.from({length:hi-lo+1},(_,i)=>hi-i).map(n=><g key={n}>
          <path d={`M${left} ${y(n*step)}H${right}`} stroke="currentColor" opacity={n ? 0.13 : 0.55}/>
          <text x={left-10} y={y(n*step)+4} textAnchor="end" fill="currentColor">{(n*step/unit).toLocaleString("ko-KR")}</text>
        </g>)}
        {Array.from({length:ticks+1},(_,i)=>Math.round(i*last/(ticks||1))).map(i=><g key={i}>
          <path d={`M${x(i)} ${top}V${bottom}`} stroke="currentColor" opacity=".08"/>
          <text x={x(i)} y="304" textAnchor="middle" fill="currentColor">{short(days[i])}</text></g>)}
        {lines.map(s => (
          <path key={s.name} d={balancePath(s.values)} stroke={s.color}
            strokeDasharray={s.name==="전체"?"7 4":undefined} strokeWidth="2.5" fill="none" strokeLinejoin="round" strokeLinecap="round" />
        ))}
        <path d={`M${x(index)} ${top}V${bottom}`} stroke="currentColor" strokeDasharray="3 3" opacity=".55"/>
        {lines.map(s=><circle key={s.name} cx={x(index)} cy={y(s.values[index])} r="5" fill={s.color} stroke="white" strokeWidth="1.5"/>)}
      </svg>
    </div>
    <div className="balance-readout">
      <strong><small>선택일</small>{days[index]}</strong>
      {series.map(s=><button key={s.name} aria-pressed={lines.includes(s)} disabled={lines.length===1&&lines.includes(s)}
        onClick={()=>setHidden(lines.includes(s)?[...hidden,s.name]:hidden.filter(n=>n!==s.name))}>
        <span><i style={{background:s.color}}/>{s.name}</span><b>{money(s.values[index])}</b></button>)}
    </div>
    <p className="cash-muted">날짜를 선택해 잔액을 확인하세요. {series.length>1 && "전체 합계는 점선으로 표시됩니다."}</p>
  </section>;
}
