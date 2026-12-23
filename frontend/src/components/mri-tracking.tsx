"use client";
import {useState} from "react";
import {ChevronRight, Download, Pencil, Plus, Search} from "lucide-react";
import s from "./mri-tracking.module.css";

function Scanner(){
  return <svg aria-hidden="true" width="108" viewBox="0 0 105 80" fill="none" stroke="#4777a7" strokeWidth="1.7" strokeLinejoin="round"><path fill="#e6edf6" d="M13 65V21Q13 6 32 5H65Q82 5 82 22V65Z"/><rect x="6" y="9" width="65" height="59" rx="15" fill="white"/><circle cx="38" cy="37" r="23" fill="#eaf2fa"/><circle cx="38" cy="37" r="16" fill="#4777a7"/><circle cx="42" cy="39" r="12" fill="#d4e4f3" stroke="none"/><path d="M59 50H85V72H59Z" fill="white"/><path d="M53 72H91M68 56H77M10 26H15M60 26H65"/><rect x="30" y="43" width="68" height="9" rx="4" fill="white"/><path d="M36 40H58" strokeWidth="3"/></svg>;
}

type Device = {
  id:string; name:string; location:string; region:string; brand:string; model:string;
  field:string; date:string; serial:string; status:string; room:string; checked:string;
  manager:string; history:[string,string,string][];
};
const devices: Device[] = [];
const choices=(items:string[])=>Array.from(new Set(items)).map(item=><option key={item}>{item}</option>);
export default function MriTracking(){
  const [selected,select]=useState(devices[0]);
  const [tab,setTab]=useState("전체 장비");
  const [region,setRegion]=useState("");
  const [brand,setBrand]=useState("");
  const [search,setSearch]=useState("");
  const rows=devices.filter(d=>(!region||d.region===region)&&(!brand||d.brand===brand)&&
    [d.name,d.model,d.serial,d.id].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
  const filtered=rows.filter(d=>tab==="전체 장비"||tab===d.status);
  const current=filtered.includes(selected)?selected:filtered[0];
  const history = current?.history ?? [];
  return <div className={s.page}>
    <div className={s.head}><h1>국내 MRI 장비 추적</h1>
      <span>자동 수집 미연결</span><div className={s.tools}><button disabled><Download/>엑셀 다운로드</button><button disabled><Plus/>장비 등록</button></div>
    </div>
    <nav className={s.sources} aria-label="MRI 매각 공고 조사 사이트">
      <strong>공고 조사 사이트</strong>
      <a href="https://www.onbid.co.kr/" target="_blank" rel="noopener noreferrer">온비드<span aria-hidden="true"> ↗</span></a>
      <a href="https://www.g2b.go.kr/" target="_blank" rel="noopener noreferrer">나라장터<span aria-hidden="true"> ↗</span></a>
      <small>수동 조사 · 2026.12.23</small>
    </nav>
    <div className={s.bar}>
      {["전체 장비","확인 필요","철거"].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t} {rows.filter(d=>t==="전체 장비"||t===d.status).length}</button>)}
      <div className={s.tools}>
        <select aria-label="지역" value={region} onChange={e=>setRegion(e.target.value)}><option value="">전체 지역</option>{choices(devices.map(d=>d.region))}</select>
        <select aria-label="제조사" value={brand} onChange={e=>setBrand(e.target.value)}><option value="">제조사</option>{choices(devices.map(d=>d.brand))}</select>
        <label><Search/><input aria-label="장비 검색" type="search" placeholder="병원명, 모델명, 일련번호 검색" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      </div>
    </div>
    {!devices.length ? <div className={s.empty}>등록된 MRI 장비가 없습니다.</div> : !current?<div className={s.empty}>조건에 맞는 장비가 없습니다.<button onClick={()=>{setRegion("");setBrand("");setSearch("");setTab("전체 장비")}}>필터 초기화</button></div>:
    <div className={s.split}>
      <div className={s.list}>
        <div><b>의료기관별 장비</b><small>최근 확인순 ↓</small></div>
        {filtered.map(d=><button key={d.id} aria-pressed={d===current} onClick={()=>select(d)}>
          <span><b>{d.name}</b><small>{d.model} · {d.field}</small></span>
          <em data-status={d.status}>{d.status}</em><ChevronRight/>
        </button>)}
      </div>
      <div className={s.detail} aria-live="polite">
        <div className={s.line}><h2>{current.name}</h2><em data-status={current.status}>{current.status}</em><button disabled><Pencil/>정보 수정</button></div>
        <div className={s.hero}><Scanner/><div><small>{current.brand}</small><h2>{current.model}　{current.field}</h2><small>일련번호　{current.serial}</small></div></div>
        <dl>{[["소재지",current.location],["설치일",current.date],["설치 위치",current.room],["최근 확인일",current.checked],["담당자",current.manager],["관리번호",current.id]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <div className={s.line}><h3>장비 이력</h3><button disabled><Plus/>이력 추가</button></div>
        {history.map(([date,type,note])=><div className={s.event} key={date+type+note}><small>{date}</small><b>{type}</b><span>{note}</span></div>)}
      </div>
    </div>}
  </div>;
}
