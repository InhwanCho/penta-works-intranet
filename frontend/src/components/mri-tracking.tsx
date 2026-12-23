"use client";
import {api} from "../lib/api";
import {useEffect,useState} from "react";
import {ChevronRight, Download, Search} from "lucide-react";
import s from "./mri-tracking.module.css";

function Scanner(){
  return <svg aria-hidden="true" width="108" viewBox="0 0 105 80" fill="none" stroke="#4777a7" strokeWidth="1.7" strokeLinejoin="round"><path fill="#e6edf6" d="M13 65V21Q13 6 32 5H65Q82 5 82 22V65Z"/><rect x="6" y="9" width="65" height="59" rx="15" fill="white"/><circle cx="38" cy="37" r="23" fill="#eaf2fa"/><circle cx="38" cy="37" r="16" fill="#4777a7"/><circle cx="42" cy="39" r="12" fill="#d4e4f3" stroke="none"/><path d="M59 50H85V72H59Z" fill="white"/><path d="M53 72H91M68 56H77M10 26H15M60 26H65"/><rect x="30" y="43" width="68" height="9" rx="4" fill="white"/><path d="M36 40H58" strokeWidth="3"/></svg>;
}

type Notice = {date:string;status:string;note:string;no?:string;url?:string};
type Device = {
  id:string;name:string;region:string;brand:string;model:string;vintage:string;
  deadline:string;result:string|null;amount:number;priceLabel:string;history:string;
};
type Data = {items:Device[];files:{notice:string;seq:number;filename:string;source:string;archived:number}[]};
const base=(process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080/api/v1").replace(/\/$/,"");
const status=(d:Device,now:number)=>d.result || (Date.parse(d.deadline)>now?"입찰 중":"마감");
const choices=(items:string[])=>Array.from(new Set(items)).map(item=><option key={item}>{item}</option>);
export default function MriTracking(){
  const [data,setData]=useState<Data>();
  const [error,setError]=useState(false);
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    api<Data>("/mri-auctions").then(setData).catch(()=>setError(true));
    const refresh=()=>setNow(Date.now());
    const timer=setInterval(refresh,15000);
    window.addEventListener("focus",refresh);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",refresh)};
  },[]);
  const devices=data?.items ?? [];
  const [selected,select]=useState("");
  const [tab,setTab]=useState("진행 중");
  const [region,setRegion]=useState("");
  const [brand,setBrand]=useState("");
  const [search,setSearch]=useState("");
  const rows=devices.filter(d=>(!region||d.region===region)&&(!brand||d.brand===brand)&&
    [d.name,d.model,d.brand,d.id,d.history].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const forTab=(t:string)=>rows.filter(d=>(t==="진행 중")===(status(d,now)==="입찰 중"));
  const filtered=forTab(tab);
  const current=filtered.find(d=>d.id===selected)??filtered[0];
  const history:Notice[]=current?JSON.parse(current.history):[];
  return <div className={s.page}>
    <div className={s.head}><h1>국내 MRI 장비 추적</h1>
      <span>자동 수집 미연결</span>
    </div>
    <nav className={s.sources} aria-label="MRI 매각 공고 조사 사이트">
      <strong>공고 조사 사이트</strong>
      <a href="https://www.onbid.co.kr/" target="_blank" rel="noopener noreferrer">온비드<span aria-hidden="true"> ↗</span></a>
      <a href="https://www.g2b.go.kr/" target="_blank" rel="noopener noreferrer">나라장터<span aria-hidden="true"> ↗</span></a>
      <small>수동 조사 · 2026.12.23</small>
    </nav>
    <div className={s.bar}>
      {["진행 중","종료"].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t} {forTab(t).length}</button>)}
      <div className={s.tools}>
        <select aria-label="지역" value={region} onChange={e=>setRegion(e.target.value)}><option value="">전체 지역</option>{choices(devices.map(d=>d.region))}</select>
        <select aria-label="제조사" value={brand} onChange={e=>setBrand(e.target.value)}><option value="">제조사</option>{choices(devices.map(d=>d.brand))}</select>
        <label><Search/><input aria-label="장비 검색" type="search" placeholder="병원명, 모델명, 공고번호" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      </div>
    </div>
    {!data ? <div className={s.empty}>{error?"공고를 불러오지 못했습니다.":"공고를 불러오는 중입니다."}</div> : !current?<div className={s.empty}>{region||brand||search?"조건에 맞는 장비가 없습니다.":tab+" 공고가 없습니다."}{(region||brand||search)&&<button onClick={()=>{setRegion("");setBrand("");setSearch("")}}>필터 초기화</button>}</div>:
    <div className={s.split}>
      <div className={s.list}>
        <div><b>의료기관별 장비</b><small>마감일 내림차순</small></div>
        {filtered.map(d=><button key={d.id} aria-pressed={d===current} onClick={()=>select(d.id)}>
          <span><b>{d.name}</b><small>{d.model}</small></span>
          <em data-status={status(d,now)}>{status(d,now)}</em><ChevronRight/>
        </button>)}
      </div>
      <div className={s.detail} aria-live="polite">
        <div className={s.line}><h2>{current.name}</h2><em>{status(current,now)}</em></div>
        <div className={s.hero}><Scanner/><div><small>{current.brand} · {current.vintage}</small><h2>{current.model}</h2>
          <strong>{current.priceLabel} {current.amount.toLocaleString("ko-KR")}원</strong></div></div>
        <dl>{[["입찰 마감",current.deadline.slice(0,16).replace("T"," ")],["물건번호",current.id],["지역",current.region],["출처","온비드"]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <h3>매각 이력</h3>
        {history.map((event,index)=>{
          const files=data.files.filter(file=>file.notice===event.no);
          return <div className={s.event} key={event.date+event.status}>
            <small>{event.date}</small><b>{event.status}</b><span>{event.note}</span>
            {event.url&&<div className={s.documents}>
              <a href={event.url} target="_blank" rel="noopener noreferrer">공고 원문 {event.no} ↗</a>
              <details open={index===history.findIndex(e=>e.no!==undefined)}>
                <summary>첨부파일 {files.length}개</summary>
                {files.map(file=><a key={file.seq} href={file.archived?base+"/mri-auctions/"+file.notice+"/"+file.seq:file.source}>
                  <Download size={16}/>{file.filename}
                </a>)}
              </details>
            </div>}
          </div>
        })}
      </div>
    </div>}
  </div>;
}
