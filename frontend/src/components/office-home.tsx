"use client";

import Link from "next/link";
import { ArrowRight, BookOpenText, ChevronRight, ClipboardList, FlaskConical, Megaphone, Plus, Wrench } from "lucide-react";
import { useApiQuery } from "@/lib/use-api-query";
import { workshopStatusLabel } from "@/lib/workshop-repairs";
import { useOfficeTabActive } from "./office-tab-context";

type Recent = {id:number;title:string;workDate:string;status?:string;researchers?:string;sample?:boolean};
type Summary = {repairs:Recent[];notes:Recent[];notices:Recent[]};
const logs = [
  {key:"repairs", title:"수리 기록", href:"/workshop-repairs", create:"/workshop-repairs/new", icon:Wrench},
  {key:"notes", title:"연구노트", href:"/research-notes", create:"/research-notes?new=1", icon:FlaskConical},
] as const;
const shortcuts = [
  {name:"공지사항", key:"notices", icon:Megaphone},
  {name:"주간 회의록", key:"meetings", icon:ClipboardList},
  {name:"업무 매뉴얼", key:"manuals", icon:BookOpenText},
] as const;

export function OfficeHome({counts,loading}:{counts:Record<string,unknown>;loading:boolean}) {
  const recent = useApiQuery<Summary>("/dashboard/recent",useOfficeTabActive());
  return <div className="office-home">
    <div className="home-logs">
      {logs.map(({key,title,href,create,icon:Icon})=><section key={key} className="home-log">
        <header><h2><Icon aria-hidden size={22}/>{title}</h2>
          <Link className="internal-action" href={create} aria-label={title+" 작성"}><Plus aria-hidden size={18}/>작성</Link>
        </header>
        {recent.isLoading && <p role="status">불러오는 중…</p>}
        {recent.data?.[key]?.length===0 && <p>아직 작성한 내용이 없습니다.</p>}
        {recent.data?.[key]?.map(row=><Link key={row.id} className="home-entry" href={key==="notes"?href+"?note="+row.id:href+"/"+row.id}>
          <span><strong>{!!row.sample && !row.title.startsWith("예시") && "예시 · "}{row.title}</strong><small>{row.workDate?.slice(0,10)}{row.researchers && " · "+row.researchers}</small></span>
          {row.status && <span className={`workshop-status status-${row.status}`}>{workshopStatusLabel(row.status)}</span>}
          <ChevronRight aria-hidden size={18}/>
        </Link>)}
        <Link className="home-more" href={href}>{title} 전체 보기 <ArrowRight size={16} aria-hidden/></Link>
      </section>)}
    </div>
    {recent.isError && <p role="alert">최근 기록을 불러오지 못했습니다. <button onClick={()=>void recent.refetch()}>다시 보기</button></p>}
    <nav className="home-shortcuts" aria-label="업무 바로가기">
      {shortcuts.map(({name,key,icon:Icon})=><Link key={key} href={"/"+key}>
        <Icon size={20} aria-hidden/><strong>{name}</strong><span>{loading||counts[key]==null?"":counts[key]+"건"}</span><ChevronRight aria-hidden size={17}/>
      </Link>)}
    </nav>
    {!!recent.data?.notices?.length && <section className="home-log home-news">
      <h2>최근 공지</h2>
      {recent.data.notices.map(row=><Link key={row.id} className="home-entry" href={"/notices/"+row.id}>
        <strong>{!!row.sample && !row.title.startsWith("예시") && "예시 · "}{row.title}</strong><small>{row.workDate?.slice(0,10)}</small><ChevronRight size={18} aria-hidden/></Link>)}
    </section>}
  </div>;
}
