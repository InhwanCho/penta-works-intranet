"use client";
import {api} from "../lib/api";
import {useEffect,useState,useRef} from "react";
import {ChevronRight, Download, Search, SlidersHorizontal, X} from "lucide-react";
import s from "./mri-tracking.module.css";

function Scanner(){
  return <svg aria-hidden="true" width="108" viewBox="0 0 105 80" fill="none" stroke="#4777a7" strokeWidth="1.7" strokeLinejoin="round"><path fill="#e6edf6" d="M13 65V21Q13 6 32 5H65Q82 5 82 22V65Z"/><rect x="6" y="9" width="65" height="59" rx="15" fill="white"/><circle cx="38" cy="37" r="23" fill="#eaf2fa"/><circle cx="38" cy="37" r="16" fill="#4777a7"/><circle cx="42" cy="39" r="12" fill="#d4e4f3" stroke="none"/><path d="M59 50H85V72H59Z" fill="white"/><path d="M53 72H91M68 56H77M10 26H15M60 26H65"/><rect x="30" y="43" width="68" height="9" rx="4" fill="white"/><path d="M36 40H58" strokeWidth="3"/></svg>;
}

type Notice = {date:string;status:string;note:string;no?:string;url?:string};
type Device = {
  id:string;name:string;region:string;brand:string;model:string;vintage:string;
  deadline:string;result?:string|null;amount?:number|null;modality:string;sourceName:string;awardedOn?:string|null;finalFloor?:number|null;bundled:number;priceLabel:string;history:string;
};
type Data = {items:Device[];files:{notice:string;seq:number;filename:string;source:string;archived:number}[]};
const base=(process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080/api/v1").replace(/\/$/,"");
const status=(d:Device,now:number)=>d.result || (Date.parse(d.deadline)>now?"입찰 중":"마감");
const brands=["GE","Philips","Siemens","Canon (Toshiba)"];
const modalities=["MRI","CT","PET-CT"];
const won=(value:number)=>value.toLocaleString("ko-KR")+"원";
const price=(d:Device)=>d.amount==null?"낙찰가 미확인":d.priceLabel+" "+won(d.amount);
const choices=(items:string[])=>Array.from(new Set(items)).map(item=><option key={item}>{item}</option>);
type ScanSummary={
  started?:string; failed?:boolean; scope?:string; period?:string[];
  sites?:Record<string,{count:number;errors:string[];warnings:string[]}>;
  gaps?:number;details?:number;additions?:number;updates?:number;files?:number;
  changes?:{facility:string;model:string;kind:string}[];
};

function ScanStatus({now}:{now:number}){
  const [scan,setScan]=useState<ScanSummary>();
  const [offline,setOffline]=useState(false);
  useEffect(()=>{
    let active=true;
    const refresh=()=>api<ScanSummary>("/mri-auctions/status")
      .then(result=>{if(active){setScan(result);setOffline(false)}})
      .catch(()=>{if(active)setOffline(true)});
    void refresh();
    const timer=setInterval(refresh,120000);
    return ()=>{active=false;clearInterval(timer)};
  },[]);
  const entries=Object.entries(scan?.sites??{}).sort((a,b)=>
    Number(b[1].errors.length>0)-Number(a[1].errors.length>0));
  const failed=entries.filter(([,row])=>row.errors.length).length;
  const warnings=entries.filter(([,row])=>row.warnings.length).length;
  const local=new Date(now+9*3600000);
  const next=new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),
    local.getUTCDate()+(local.getUTCHours()>=8?1:0),8));
  const stale=scan?.started && now-Date.parse(scan.started+"+09:00")>26*3600000;
  const label=offline?"조사 상태 조회 실패":!scan?"조사 상태 확인 중":!scan.started?"첫 조사 대기":
    scan.failed?"자동 조사 실패":stale?"조사 지연":failed?"일부 조사 실패":warnings?"조사 완료 · 경고 있음":"자동 조사 정상";
  const tone=offline||scan?.failed||stale||failed?"error":warnings||!scan?.started?"notice":"ok";
  return <details className={s.scan}>
    <summary data-tone={tone}>
      <strong>{label}</strong>
      {scan?.started&&<span>마지막 조사 {scan.started.slice(5,16).replace("T"," ").replace("-",".")}</span>}
      {entries.length>0&&<span>{entries.length}곳 중 {failed}곳 실패{warnings?" · 경고 "+warnings+"곳":""}</span>}
      <span>다음 예정 {next.toISOString().slice(5,10).replace("-",".")} 08:00</span>
      <b>상세보기 <ChevronRight size={14}/></b>
    </summary>
    <div className={s.scanBody}>
      {scan?.period?<p>{scan.scope} 조사 · {scan.period.join(" ~ ")} · 신규 {scan.additions}대 · 갱신 {scan.updates}대 · 첨부 추가 {scan.files}건</p>:
        <p>매일 오전 8시 한국 시간에 조사합니다. 실행 기록은 Jenkins에서 확인할 수 있습니다.</p>}
      {!!(scan?.gaps||scan?.details)&&<p>온비드 재시도 예정 · 검색 {scan?.gaps}구간 · 상세 {scan?.details}건</p>}
      {scan?.changes?.map((c,i)=><p key={i}>{c.kind} · {c.facility} {c.model}</p>)}
      {entries.map(([site,row])=><div key={site}>
        <strong>{site}</strong><span>{row.count}건</span>
        <span>{[...row.errors,...row.warnings].join(" / ")||"조사 완료"}</span>
      </div>)}
    </div>
  </details>;
}

export default function MriTracking(){
  const [busy,setBusy]=useState("");
  const [failed,setFailed]=useState("");
  async function archive(file: Data["files"][number]){
    const id=file.notice+"/"+file.seq;
    setBusy(id);
    setFailed("");
    try {
      await api("/mri-auctions/"+id+"/archive",{method:"POST"});
      setData(prev=>prev && {...prev,files:prev.files.map(f=>
        f.notice===file.notice && f.seq===file.seq ? {...f,archived:1} : f)});
    } catch {
      setFailed(id);
    } finally {
      setBusy("");
    }
  }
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
  const detail=useRef<HTMLDivElement>(null);
  const list=useRef<HTMLDivElement>(null);
  function showDevice(id:string){
    select(id);
    requestAnimationFrame(()=>{
      if(detail.current && list.current && detail.current.offsetTop>list.current.offsetTop+20){
        detail.current.focus({preventScroll:true});
        detail.current.scrollIntoView({block:"start"});
      }
    });
  }
  const [sourcesOpen,setSourcesOpen]=useState(false);
  const [selected,select]=useState("");
  const [tab,setTab]=useState("진행 중");
  const [region,setRegion]=useState("");
  const [kind,setKind]=useState("MRI");
  const [brand,setBrand]=useState("GE");
  const [search,setSearch]=useState("");
  const dialog=useRef<HTMLDialogElement>(null);
  const [draft,setDraft]=useState({kind:"",brand:"",region:""});
  const text=search.trim().toLowerCase();
  const matches=devices.filter(d=>[d.name,d.model,d.brand,d.modality,d.id,d.history].join(" ").toLowerCase().includes(text));
  function filterBy(filters:typeof draft){
    return matches.filter(d=>(!filters.kind||d.modality===filters.kind)&&
      (!filters.region||d.region===filters.region)&&(!filters.brand||d.brand===filters.brand));
  }
  const applied={kind,brand,region};
  const rows=filterBy(applied);
  const forTab=(t:string,items=rows)=>t==="낙찰가"
    ?items.filter(d=>d.result==="낙찰"&&d.amount!=null).sort((a,b)=>(b.awardedOn??"").localeCompare(a.awardedOn??""))
    :items.filter(d=>(t==="진행 중")===(status(d,now)==="입찰 중"));
  const tabs=<div className={s.bar} role="group" aria-label="공고 상태">
    {["진행 중","종료","낙찰가"].map(t=><button key={t} aria-pressed={tab===t} onClick={()=>setTab(t)}>{t} {forTab(t).length}</button>)}
  </div>;
  const searchBox=<label className={s.search}><Search/><input aria-label="장비 검색" type="search" placeholder="병원명, 모델명, 공고번호" value={search} onChange={e=>setSearch(e.target.value)}/></label>;
  function controls(mobile:boolean){
    const values=mobile?draft:applied;
    function update(field:keyof typeof draft,value:string){
      if(mobile) setDraft(prev=>({...prev,[field]:value}));
      else ({kind:setKind,brand:setBrand,region:setRegion})[field](value);
    }
    return <>
      {(["kind","brand"] as const).map(field=>{
        const label=field==="kind"?"장비":"제조사";
        return <div key={field} role="group" aria-label={label} className={s.options}>
          {mobile&&<strong>{label}</strong>}
          {["",...(field==="kind"?modalities:brands)].map(value=>
            <button type="button" key={value} aria-pressed={values[field]===value}
              onClick={()=>update(field,value)}>{value||"전체 "+label}</button>)}
        </div>;
      })}
      <select aria-label="지역" value={values.region} onChange={e=>update("region",e.target.value)}>
        <option value="">전체 지역</option>{choices(devices.map(d=>d.region))}
      </select>
    </>;
  }
  const activeFilters=[kind,brand,region].filter(Boolean);
  const mobileBar=<div className={s.mobileBar}>
    {tabs}
    <button className={s.trigger} aria-label="필터" aria-haspopup="dialog" onClick={()=>{setDraft(applied);dialog.current?.showModal()}}>
      <SlidersHorizontal/><span>필터</span>{activeFilters.length||""}
    </button>
    {activeFilters.length>0&&<small>{activeFilters.join(" · ")}</small>}
  </div>;
  const filtered=forTab(tab);
  const current=filtered.find(d=>d.id===selected)??filtered[0];
  const history:Notice[]=current?JSON.parse(current.history):[];
  return <div className={s.page}>
    <div className={`${s.head} office-page-heading`}><h1>국내 영상장비 추적</h1>
      {tabs}
      {searchBox}
      <button className={s.scope} aria-expanded={sourcesOpen} aria-controls="auction-sources" onClick={()=>setSourcesOpen(open=>!open)}>
        <span>공고 조사 범위<span className={s.scopeHint}> · 온비드, 나라장터, 대학병원</span></span>
        <ChevronRight aria-hidden="true"/>
      </button>
    </div>
    <div className={s.sources} id="auction-sources" hidden={!sourcesOpen}>
      <p className={s.mobileScope}>온비드 · 나라장터 · 대학병원</p>
      <p><strong>추적 제조사</strong> GE · Philips · Siemens · Canon (Toshiba)</p>
      <p><strong>자동 조사</strong> 온비드 · 나라장터 · 연세의료원(세브란스)</p>
      <p><strong>입찰 게시판 확인</strong> 서울대병원 · 분당서울대병원 · 서울아산병원 · 고려대의료원 · 전북대병원</p>
      <p><strong>추가 조사 대상</strong> 삼성서울병원 · 부산대병원 · 충남대병원 · 제주대병원 등</p>
      <small>사이트별 조회 결과와 접근 제한은 조사 상태의 상세보기에서 확인할 수 있습니다.</small>
    </div>
    <ScanStatus now={now}/>
    <div className={s.filters}>{controls(false)}{searchBox}</div>
    <dialog ref={dialog} className={s.dialog} aria-label="상세 필터" onClick={event=>{
      if(event.target===event.currentTarget) dialog.current?.close();
    }}>
      <div className={s.sheet}>
        <header><h3>상세 필터</h3><button aria-label="닫기" onClick={()=>dialog.current?.close()}><X/></button></header>
        <div className={s.fields}>{controls(true)}</div>
        <footer>
          <button onClick={()=>setDraft({kind:"",brand:"",region:""})}>초기화</button>
          <button onClick={()=>{
            setKind(draft.kind);setBrand(draft.brand);setRegion(draft.region);dialog.current?.close();
          }}>{forTab(tab,filterBy(draft)).length}건 보기</button>
        </footer>
      </div>
    </dialog>
    {!current&&mobileBar}
    {!data ? <div className={s.empty}>{error?"공고를 불러오지 못했습니다.":"공고를 불러오는 중입니다."}</div> : !current?<div className={s.empty}>{region||brand||kind||search?"조건에 맞는 장비가 없습니다.":tab==="낙찰가"?"확인된 낙찰가가 없습니다.":tab+" 공고가 없습니다."}{(region||brand||kind||search)&&<button onClick={()=>{setRegion("");setKind("");setBrand("");setSearch("")}}>필터 초기화</button>}</div>:
    <div className={s.split}>
      <div ref={list} className={s.list}>
        {mobileBar}
        <div className={s.caption}><b>{tab==="낙찰가"?"낙찰가 비교":"의료기관별 장비"}</b><small>{tab==="낙찰가"?"최근 낙찰순":"최근 마감순"}</small></div>
        {filtered.map(d=><button key={d.id} aria-pressed={d===current} onClick={()=>showDevice(d.id)}>
          <span><b>{d.name}</b><small>{d.modality} · {d.brand} · {d.model}</small>
            <strong className={s.price}>{price(d)}</strong>
            {d.awardedOn&&<small>{d.awardedOn} 낙찰{d.bundled?" · 여러 장비 합산":""}</small>}</span>
          <em data-status={status(d,now)}>{status(d,now)}</em><ChevronRight/>
        </button>)}
      </div>
      <div ref={detail} key={current.id} className={s.detail} tabIndex={-1} aria-label={current.name+" 상세"}>
        <button className={s.back} onClick={()=>{list.current?.scrollIntoView({block:"start"});list.current?.querySelector<HTMLButtonElement>(':scope > button[aria-pressed=true]')?.focus({preventScroll:true})}}>↑ 장비 목록</button>
        <div className={s.line}><h2>{current.name}</h2><em>{status(current,now)}</em></div>
        <div className={s.hero}><Scanner/><div><small>{current.modality} · {current.brand} · {current.vintage}</small><h2>{current.model}</h2>
          <strong>{price(current)}</strong>
          {current.bundled===1&&<p>다른 장비를 포함한 일괄 금액입니다.</p>}
          </div></div>
        {current.result==="낙찰"&&current.finalFloor!=null&&current.amount!=null&&
          <div className={s.compare}>
            <div>최종 최저입찰가 <b>{won(current.finalFloor)}</b></div>
            <div>낙찰가 차이 <b>{current.amount>=current.finalFloor?"+":""}{won(current.amount-current.finalFloor)}</b></div>
          </div>}
        <dl>{[["입찰 마감",current.deadline.slice(0,16).replace("T"," ")],[current.sourceName==="온비드"?"물건번호":"입찰번호",current.id],["공고 지역",current.region],["출처",current.sourceName]].map(([k,v])=><div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        <h3>매각 이력</h3>
        {history.map((event,index)=>{
          const files=data.files.filter(file=>file.notice===event.no);
          return <div className={s.event} key={event.date+event.status}>
            <small>{event.date}</small><b>{event.status}</b><span>{event.note}</span>
            {event.url&&<div className={s.documents}>
              <a href={event.url} target="_blank" rel="noopener noreferrer"><span>공고 원문 ↗</span><small>{event.no}</small></a>
              {files.length>0&&<details open={index===history.findIndex(e=>e.no!==undefined)}>
                <summary>첨부파일 {files.length}개</summary>
                <small>파일명을 누르면 공고 사이트에서 다운로드합니다. 필요한 파일만 사내 서버에 보관하세요.</small>
                {files.map(file=>{
                  const id=file.notice+"/"+file.seq;
                  return <div className={s.file} key={id}>
                    <a href={file.source} target="_blank" rel="noopener noreferrer" title={current.sourceName+" 원본 다운로드"}>
                      <Download size={16}/><span>{file.filename}</span>
                    </a>
                    {file.archived ?
                      <a download={file.filename} href={base+"/mri-auctions/"+id} aria-label={file.filename+" 보관본 다운로드"}>보관본 다운로드</a> :
                      <button type="button" disabled={!!busy} onClick={()=>archive(file)} aria-label={file.filename+" 자료 보관"}>
                        {busy===id?"보관 중…":"자료 보관"}
                      </button>}
                    {failed===id&&<span role="alert">보관하지 못했습니다. 원본을 확인한 후 다시 시도해 주세요.</span>}
                  </div>
                })}
              </details>}
            </div>}
          </div>
        })}
      </div>
    </div>}
  </div>;
}
