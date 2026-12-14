"use client";
import { FilePicker, photoPdf } from "@/components/file-picker";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { FileText, Pencil, Plus, UsersRound } from "lucide-react";
import { api, upload } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import type { WorkshopRepairRow } from "@/lib/workshop-repairs";
import { useOfficeTabActive } from "./office-tab-context";
import { OfficeDrawer } from "./office-drawer";
import { ResearchPhotos } from "./research-photos";
import { ResearchPrint } from "./research-print";
import "./research-notes.css";

type Member = {id:number;name:string;position?:string;role?:string};
type Me = Member & {role:string};
export type Note = {
  id:number;project:string;researchers:string;researchDate:string;location:string;
  purpose?:string;activity:string;result:string;nextStep?:string;
  repairId?:number;repairName?:string;repairDate?:string;
  author:string;authorId:number;createdAt:string;editedAt?:string;editedBy?:string;
  version:number;sample:boolean;editors:Member[];
  files:{id:number;name:string;mimeType:string}[];
};
const path="/research-notes";
const url=(id:number)=>path+"?note="+id;
const manages=(me:Me,n?:Note)=>!n||me.role==="ADMIN"||me.id===n.authorId;
const canEdit=(me:Me,n:Note)=>manages(me,n)||n.editors?.some(e=>e.id===me.id);
const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Seoul"}).format(new Date());
const fields=["project","researchDate","researchers","location","purpose","activity","result","nextStep"] as const;

const labels={project:"과제명",researchDate:"연구일",researchers:"참여 연구자",location:"장소",purpose:"목적",activity:"연구 내용",result:"결과",nextStep:"다음 계획"};
type Field=typeof fields[number];

function Attachments({note}:{note:Note}) {
  if(!note.files.length)return null;
  return <section><h3>사진과 자료</h3>
    <ResearchPhotos photos={note.files.filter(f=>f.mimeType?.startsWith("image/")).map(f=>({name:f.name,src:`/api/v1/files/${f.id}/content`}))}/>
    {note.files.filter(f=>!f.mimeType?.startsWith("image/")).map(f=><p key={f.id}><a href={`/api/v1/files/${f.id}/content?download=true`}>{f.name} 내려받기</a></p>)}
  </section>;
}

function RecordBody({note:n,history=false}:{note:Note;history?:boolean}) {
  return <>
    <p className="rn-meta">연구일 {n.researchDate} · {n.location}<br/>참여 연구자 {n.researchers}</p>
    <dl className="rn-content">
      {n.purpose && <><dt>연구 목적과 아이디어</dt><dd>{n.purpose}</dd></>}
      <dt>연구 내용과 실험 과정</dt><dd>{n.activity}</dd>
      <dt>연구 결과와 관찰</dt><dd>{n.result}</dd>
      {n.nextStep && <><dt>다음 연구 계획</dt><dd>{n.nextStep}</dd></>}
    </dl>
    {!!n.repairId && <p>연결한 수리 기록　{n.repairName
      ? <Link href={`/workshop-repairs/${n.repairId}`}>{n.repairDate} · {n.repairName} 보기</Link>
      : "삭제된 수리 기록"}</p>}
    <Attachments note={n}/>
    <div className="rn-meta">작성자 {n.author} · 작성일시 {n.createdAt}
      {n.editedAt && <div>수정자 {n.editedBy} · 수정일시 {n.editedAt}</div>}
      <div>공동 편집자　{n.editors?.map(u=>u.name).join(", ")||"없음"}</div>
      {!history && <div>사내 구성원은 이 노트를 볼 수 있습니다.</div>}
    </div>
  </>;
}

function History({id}:{id:number}){
  const query=useApiQuery<Note[]>(path+"/"+id+"/history");
  return <section><h3>이전 기록</h3>
    {query.isLoading && <p>불러오는 중…</p>}
    {query.isError && <p role="alert">{query.error.message}</p>}
    {query.data?.map(n=><details key={n.version}><summary>{n.version}판 · {n.editedBy||n.author} · {n.editedAt||n.createdAt}</summary>
      <h3>{n.project}</h3><RecordBody note={n} history/></details>)}
  </section>;
}

function NoteForm({me,initial,latest,projects,project,repairId,close,saved,refresh,focusEditors}:{
  me:Me;initial?:Note;latest?:Note;focusEditors:boolean;projects:string[];project:string;repairId:number;
  close:()=>void;saved:(id:number)=>void;refresh:()=>void;
}) {
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const [files,setFiles]=useState<File[]>([]);
  const [linked,setLinked]=useState(initial?.repairId||repairId);
  const [find,setFind]=useState("");
  const manager=manages(me,initial);
  const members=useApiQuery<Member[]>("/users",manager);
  const repairList=useApiQuery<WorkshopRepairRow[]>("/workshop-repairs");
  const candidates=members.data?.filter(u=>u.id!==me.id && u.id!==initial?.authorId && u.role!=="ADMIN");
  const editorSection=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!focusEditors || members.isLoading)return;
    const frame=requestAnimationFrame(()=>{
      editorSection.current?.focus({preventScroll:true});
      editorSection.current?.scrollIntoView({block:"start"});
    });
    return ()=>cancelAnimationFrame(frame);
  },[focusEditors,members.isLoading]);
  const [editors,setEditors]=useState<number[]>(()=>initial?.editors?.map(u=>u.id)??[]);
  const [base,setBase]=useState(initial);
  const version=base?.version;
  const [conflicts,setConflicts]=useState<Field[]>([]);
  const [localValues,setLocalValues]=useState<Partial<Record<Field,string>>>({});
  const changed=!!latest && latest.version!==version;
  const previews=useRef(new Map<File,string>());
  const pending=useRef(new Map<File,number>());
  const form=useRef<HTMLFormElement>(null);
  useEffect(()=>{
    const urls=previews.current;
    return ()=>{urls.forEach(u=>URL.revokeObjectURL(u));urls.clear()};
  },[]);
  function compare(remote:Note){
    if(!form.current || !base)return;
    const overlaps:Field[]=[];
    for(const key of fields){
      const input=form.current.elements.namedItem(key) as HTMLInputElement|HTMLTextAreaElement;
      const original=base[key]??"", incoming=remote[key]??"";
      if(input.value===original)input.value=incoming;
      else if(input.value!==incoming && (original!==incoming || conflicts.includes(key)))overlaps.push(key);
    }
    if(base.repairId!==remote.repairId)setLinked(remote.repairId||0);
    if(base.editors.map(u=>u.id).join()!==remote.editors.map(u=>u.id).join())setEditors(remote.editors.map(u=>u.id));
    const contents=new FormData(form.current);
    setLocalValues(Object.fromEntries(overlaps.map(key=>[key,contents.get(key)])));
    setConflicts(overlaps);setBase(remote);setError("");
  }
  function resolve(key:Field,useRemote:boolean){
    const input=form.current!.elements.namedItem(key) as HTMLInputElement|HTMLTextAreaElement;
    if(useRemote)input.value=base?.[key]??"";
    setConflicts(conflicts.filter(k=>k!==key));
    input.focus();
  }
  function add(next:File[]){
    if(next.some(file=>file.size>50*1024*1024)){setError("파일당 50MB까지 첨부할 수 있습니다.");return}
    if(next.length+files.length+(base?.files.length??0)>20){setError("자료는 총 20개까지 첨부할 수 있습니다.");return}
    for(const f of next) if(f.type.startsWith("image/"))previews.current.set(f,URL.createObjectURL(f));
    setFiles([...files,...next]);setError("");
  }
  function remove(file:File){
    const src=previews.current.get(file);
    if(src)URL.revokeObjectURL(src);
    previews.current.delete(file);pending.current.delete(file);setFiles(files.filter(f=>f!==file));
  }
  const repairs=repairList.data??[];
  const linkedRow=repairs.find(r=>r.id===linked);
  const eligible=repairs.filter(r=>[r.equipment_name,r.hospital_name,r.work_date].join(" ").includes(find.trim()));
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy||changed||conflicts.length)return;
    const data=new FormData(event.currentTarget);
    const values=Object.fromEntries(fields.map(k=>[k,String(data.get(k)??"").trim()]));
    setBusy(true);setError("");
    try{
      const fileIds:number[]=[];
      for(const f of files){
        if(!pending.current.has(f))pending.current.set(f,(await upload(f)).id);
        fileIds.push(pending.current.get(f)!);
      }
      const result=await api<{id:number}>(initial?path+"/"+initial.id:path,{
        method:initial?"PUT":"POST",
        body:JSON.stringify({...values,repairId:linked||null,version,editorIds:manager?editors:undefined,fileIds})
      });
      saved(result.id);
    }catch(reason){
      if((reason as {status?:number}).status===409)refresh();
      setError(reason instanceof Error?reason.message:"저장하지 못했습니다.");setBusy(false);
    }
  }
  return <form className="rn-form" ref={form} onSubmit={submit} aria-busy={busy}
    onInput={event=>{
      const field=event.target as HTMLInputElement;
      if(conflicts.includes(field.name as Field))setLocalValues({...localValues,[field.name]:field.value});
    }}>
    <fieldset disabled={busy}>
      <div className="rn-fields">
        <label className="rn-wide">연구과제명<input required name="project" list="research-project-names" defaultValue={initial?.project||project} placeholder="과제명을 선택하거나 입력하세요" maxLength={160}/></label>
        <datalist id="research-project-names">{projects.map(name=><option key={name} value={name}/>)}</datalist>
        <label>실제 연구일<input type="date" name="researchDate" defaultValue={initial?.researchDate} max={today()} required/></label>
        <label>연구 장소<input name="location" defaultValue={initial?.location} maxLength={255} required/></label>
        <label className="rn-wide">참여 연구자<input name="researchers" defaultValue={initial?.researchers??me.name} required maxLength={255}/>
          <small>실제로 참여한 분의 이름을 모두 적어 주세요.</small></label>
        <div className="rn-wide rn-link-box">
          <strong>관련 수리 기록 (선택)</strong>
          {linked ? <div className="rn-row"><span>{linkedRow?`${linkedRow.work_date.slice(0,10)} · ${linkedRow.equipment_name}`:repairList.isLoading?"불러오는 중…":initial?.repairName||"수리 기록을 확인해 주세요."}</span>
            <button type="button" onClick={()=>setLinked(0)}>연결 빼기</button></div>
          : <details><summary>수리 기록 찾기</summary>
            <label>검색<input type="search" value={find} placeholder="장비, 병원 또는 작업일" onChange={e=>setFind(e.target.value)} onKeyDown={e=>{if(e.key==="Enter")e.preventDefault()}}/></label>
            <div className="rn-pick">{eligible.map(r=><button type="button" key={r.id} onClick={()=>setLinked(r.id)}>{r.work_date.slice(0,10)} · {r.equipment_name} {r.hospital_name}</button>)}</div>
            {!eligible.length && !repairList.isLoading && <p>일치하는 수리 기록이 없습니다.</p>}
          </details>}
          {repairList.isError && <p role="alert">{repairList.error.message}</p>}
          <small>수리 내역은 참고용입니다. 실제로 연구한 내용만 아래에 적어 주세요.</small>
        </div>
        <label className="rn-wide">연구 목적과 아이디어<textarea name="purpose" defaultValue={initial?.purpose??""} rows={2} placeholder="어떤 문제를 해결하려 했나요?" maxLength={12000} required={!initial || !!initial.purpose}/></label>
        <label className="rn-wide">연구 내용과 실험 과정<textarea name="activity" defaultValue={initial?.activity} rows={4} placeholder="사용한 장비, 조건, 순서, 비교 방법을 적어 주세요." maxLength={12000} required/></label>
        <label className="rn-wide">연구 결과와 관찰<textarea name="result" defaultValue={initial?.result} rows={3} placeholder="어떤 결과가 나왔나요? 측정값과 실패한 내용도 남겨 주세요." maxLength={12000} required/></label>
        <label className="rn-wide">다음 연구 계획 (선택)<textarea name="nextStep" defaultValue={initial?.nextStep??""} rows={2} maxLength={12000}/></label>
        {base && <div className="rn-wide"><Attachments note={base}/></div>}
        <FilePicker className="rn-wide" title="사진·자료 추가" accept={photoPdf} names={files.map(file=>file.name)} multiple disabled={busy} onFiles={add}>
          이미지 또는 PDF · 파일당 50MB까지, 총 20개
        </FilePicker>
        {!!files.length && <div className="rn-wide">
          <ResearchPhotos photos={files.filter(f=>previews.current.has(f)).map(f=>({name:f.name,src:previews.current.get(f)!}))}/>
          {files.map((file,i)=><p key={i}>{file.name} <button type="button" onClick={()=>remove(file)}>첨부 취소</button></p>)}
        </div>}
        {manager && <div ref={editorSection} tabIndex={-1} className="rn-wide rn-link-box"><strong>함께 편집할 사람 (선택)</strong>
          <small>사내 구성원은 모두 볼 수 있습니다. 작성자와 관리자 외에 함께 수정할 동료를 선택하세요.</small>
          {members.isError && <p role="alert">구성원을 불러오지 못했습니다.</p>}
          {members.isLoading && <p role="status">구성원을 불러오는 중…</p>}
          {candidates?.length===0 && <p>추가로 지정할 동료가 없습니다.</p>}
          <div className="rn-people">{candidates?.map(u=>
            <label key={u.id}><input type="checkbox" checked={editors.includes(u.id)} onChange={e=>setEditors(e.target.checked?[...editors,u.id]:editors.filter(id=>id!==u.id))}/>{u.name} {u.position}</label>)}</div>
        </div>}
      </div>
      <p>{initial?`최초 작성 ${initial.author} · ${initial.createdAt} / 이번 수정 ${me.name}`:`작성자 ${me.name} · 작성일시는 저장할 때 기록됩니다.`}</p>
      {changed && <section role="alert" className="rn-conflict">
        <h3>다른 분이 먼저 저장했습니다.</h3>
        <p>내가 쓴 내용은 남아 있습니다. 같은 칸을 함께 고친 경우 어느 내용을 쓸지 고를 수 있습니다.</p>
        {canEdit(me,latest)?<button type="button" onClick={()=>compare(latest)}>수정 내용 비교하기</button>:<p>편집 권한이 변경되었습니다. 작성자에게 문의해 주세요.</p>}
        <p>동료가 수리 연결이나 편집 권한을 바꾼 경우 그 설정을 따릅니다.</p>
      </section>}
      {!changed && base && conflicts.map(key=><section key={key} className="rn-conflict">
        <h3>{labels[key]} 항목을 두 분이 수정했습니다.</h3>
        <p>먼저 저장된 내용</p><p>{base[key]||"빈칸"}</p>
        <p>내가 작성한 내용</p><p>{localValues[key]||"빈칸"}</p>
        <div className="rn-row">
          <button type="button" onClick={()=>resolve(key,true)}>먼저 저장된 내용 사용</button>
          <button type="button" onClick={()=>resolve(key,false)}>내가 쓴 내용 사용</button>
        </div>
      </section>)}
      {!changed && !conflicts.length && version!==initial?.version && <p role="status">변경 내용을 반영했습니다. 위 입력칸을 확인하고 저장하세요.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="rn-actions"><button type="button" onClick={close}>취소</button>
        <button className="internal-action" type="submit" disabled={changed||conflicts.length>0}>{busy?"저장 중…":initial?"수정 저장":"저장"}</button></div>
    </fieldset>
  </form>;
}

function NoteView({note:n,me,edit}:{note:Note;me:Me;edit:(sharing:boolean)=>void}){
  const [history,setHistory]=useState(false),[share,setShare]=useState("");
  async function copy(){
    const address=window.location.origin+url(n.id);
    try{await navigator.clipboard.writeText(address);setShare("사내 공유 링크를 복사했습니다.")}
    catch{setShare(address)}
  }
  return <div className="rn-view">
    <div className="rn-row">
      {canEdit(me,n) && <button className="internal-action" onClick={()=>edit(false)}><Pencil size={17}/>수정</button>}
      {manages(me,n) && <button onClick={()=>edit(true)}><UsersRound size={17}/>편집자 지정</button>}
      <button onClick={()=>void copy()}>공유 링크 복사</button>
      {!n.sample && <ResearchPrint notes={[n]}/>}
    </div>
    {share && <p role="status">{share}</p>}
    {!!n.sample && <p className="rn-info">예시 노트입니다. 제출용 출력에서 제외됩니다.</p>}
    <RecordBody note={n}/>
    {n.version>1 && <><button onClick={()=>setHistory(!history)} aria-expanded={history}>{history?"이전 기록 닫기":"수정 이력 보기"}</button>
      {history && <History id={n.id}/>}</>}
  </div>;
}

export default function ResearchNotes({me}:{me:Me}){
  const router=useRouter(),params=useSearchParams(),active=useOfficeTabActive();
  const id=Number(params.get("note")),writing=params.get("new")==="1",repairId=Number(params.get("repair"))||0;
  const [focusEditors,setFocusEditors]=useState(false);
  const [editing,setEditing]=useState<Note|null>(null);
  const [project,setProject]=useState(""),[month,setMonth]=useState(""),[mine,setMine]=useState(false);
  const [message,setMessage]=useState("");
  const query=useApiQuery<Note[]>(path,active);
  const {refetch}=query;
  useEffect(()=>{
    if(!active)return;
    const update=()=>{if(!document.hidden)void refetch({cancelRefetch:false})};
    update();
    const timer=setInterval(update,20000);
    return ()=>clearInterval(timer);
  },[active,refetch,id]);
  useEffect(()=>{setEditing(null)},[id,writing,active]);
  const notes=query.data??[],selected=notes.find(n=>n.id===id);
  const projects=[...new Set(notes.map(n=>n.project))].sort((a,b)=>a.localeCompare(b,"ko"));
  const filtered=notes.filter(n=>(!project||n.project===project)&&(!month||n.researchDate.startsWith(month))&&(!mine||canEdit(me,n)));
  const printable=filtered.filter(n=>!n.sample).reverse();
  function close(){setEditing(null);router.replace(path,{scroll:false})}
  const editor=editing?.id===id?editing:undefined;
  return <section className="research-notes">
    <div className="rn-tools">
      <Link href={path+"?new=1"} className="internal-action"><Plus size={18}/>연구노트 작성</Link>
      <button type="button" aria-pressed={mine} onClick={()=>setMine(!mine)}><UsersRound size={18}/>내가 편집할 수 있는 노트</button>
    </div>
    <div className="rn-tools rn-filter">
      <label>과제 선택<select value={project} onChange={e=>setProject(e.target.value)}><option value="">전체 과제</option>
        {projects.map(name=><option key={name}>{name}</option>)}</select></label>
      <label>연구한 달<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>
      {(month||project||mine) && <button onClick={()=>{setMonth("");setProject("");setMine(false)}}>전체 보기</button>}
      {project && printable.length>0 && <ResearchPrint notes={printable}/>}
    </div>
    <details className="rn-guide"><summary><FileText size={17}/> 제출용 연구노트 만드는 법</summary>
      <p>과제를 선택하고 필요하면 연구한 달을 고르세요. ‘인쇄 / PDF’에서 PDF로 저장할 수 있습니다. 전체 과제 화면에서는 노트를 열어 한 건씩 출력하세요.</p>
      <p>실험 조건과 실패 사례도 남기고, 원칙적으로 한 달에 한 번 이상 실제 연구 내용과 참여자를 기록하세요. 사진은 본문에 넣고 PDF 자료는 별첨으로 표시하므로 따로 준비하세요. 예시 노트와 수리 기록 원문은 출력하지 않습니다.</p>
      <p>세액공제용 증빙입니다. 연구개발계획서와 보고서는 별도로 준비하세요. <a href="https://d.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=7749&mi=2383" target="_blank" rel="noreferrer">국세청 안내</a></p>
    </details>
    {message && <p role="status">{message}</p>}
    {query.isLoading && <p role="status">연구노트를 불러오는 중…</p>}
    {query.isError && <p role="alert">{query.error.message} <button onClick={()=>void refetch()}>다시 시도</button></p>}
    {query.isSuccess && !filtered.length && <p>해당하는 연구노트가 없습니다.</p>}
    {projects.filter(name=>filtered.some(n=>n.project===name)).map(name=><section key={name} className="rn-project">
      <h2>{name}</h2>
      {filtered.filter(n=>n.project===name).map(n=><Link key={n.id} className="rn-list-item" href={url(n.id)} scroll={false}>
        <span><strong>{!!n.sample && "예시 · "}{n.researchDate}　{n.researchers}</strong><small>{n.location}{n.repairName && " · 수리 기록 연결됨"}{n.editedAt && " · "+n.editedBy+" 수정"}</small></span>
        <span>내용 보기 →</span></Link>)}
    </section>)}
    {active && (writing||editor) && <OfficeDrawer key={writing?"new":id} title={editor?"연구노트 수정":"연구노트 작성"} onClose={()=>editor?setEditing(null):close()}>
      <NoteForm me={me} focusEditors={!!editor && focusEditors} projects={projects} project={project} initial={editor} latest={selected} repairId={repairId}
        close={()=>editor?setEditing(null):close()} refresh={()=>void refetch()}
        saved={newId=>{setEditing(null);setMessage("연구노트를 저장했습니다.");setProject("");setMonth("");setMine(false);void refetch();router.replace(url(newId),{scroll:false})}}/>
    </OfficeDrawer>}
    {active && !!id && !writing && !editor && <OfficeDrawer title={selected?.project??"연구노트"} onClose={close}>
      {selected?<NoteView key={id} note={selected} me={me} edit={sharing=>{setFocusEditors(sharing);setEditing(selected)}}/>:<p>{query.isFetching?"불러오는 중…":"노트를 찾을 수 없습니다."}</p>}
    </OfficeDrawer>}
  </section>;
}
