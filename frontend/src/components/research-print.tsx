"use client";

import { useRef, useState } from "react";
import { Printer } from "lucide-react";
import type { Note } from "./research-notes";

const printStyles = `
  @page {size:A4; margin:18mm}
  body {margin:0; font:11pt/1.65 "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color:#111; overflow-wrap:anywhere}
  article + article {break-before:page}
  h1 {font-size:20pt; text-align:center; letter-spacing:.4em; margin:0 0 1em}
  h2 {font-size:13pt; border-bottom:1pt solid; padding-bottom:.2em}
  h2,h3 {break-after:avoid; margin:.9em 0 .3em}
  h3 {font-size:11pt}
  p {margin:.3em 0; white-space:pre-wrap; orphans:2; widows:2}
  header,footer,figure {break-inside:avoid}
  header,footer {border:1px solid #777; padding:2mm 4mm; margin-top:4mm}
  figure {margin:6mm 0}
  img {display:block; max-width:100%; max-height:110mm; object-fit:contain}
  figcaption {font-size:10pt}
`;

// Only the selected records go into the print document, including when a drawer is open.
function renderNotes(doc:Document, notes:Note[]) {
  doc.documentElement.lang="ko";
  doc.title="연구노트 "+notes[0].project;
  function add(parent:HTMLElement,tag:string,text=""){
    const el=doc.createElement(tag);
    el.textContent=text;
    parent.appendChild(el);
    return el;
  }
  add(doc.head,"style",printStyles);
  for(const n of notes){
    const page=add(doc.body,"article");
    add(page,"h1","연구노트");
    add(page,"h2","1. 연구과제명");
    add(page,"p",n.project);
    add(page,"h2","2. 연구 내용");
    const meta=add(page,"header");
    add(meta,"p",`실제 연구일　${n.researchDate}　　 연구 장소　${n.location}`);
    add(meta,"p","참여 연구자　"+n.researchers);
    const sections=[["연구 목적과 아이디어",n.purpose],["연구 내용과 실험 과정",n.activity],
      ["연구 결과와 관찰",n.result],["다음 연구 계획",n.nextStep]];
    for(const [label,value] of sections)if(value){
      add(page,"h3",label);add(page,"p",value);
    }
    const footer=add(page,"footer");
    add(footer,"p",`작성자　${n.author}　　 작성일시　${n.createdAt}`);
    if(n.editedAt)add(footer,"p",`수정자　${n.editedBy}　　 수정일시　${n.editedAt}　(제${n.version}판)`);
    if(n.files.length)add(page,"h3","첨부 자료");
    for(const f of n.files){
      if(!f.mimeType?.startsWith("image/")){
        add(page,"p",f.name+" (별첨)");
        continue;
      }
      const figure=add(page,"figure");
      const photo=doc.createElement("img");
      photo.src="/api/v1/files/"+f.id+"/content";
      figure.appendChild(photo);
      add(figure,"figcaption",f.name);
    }
  }
}

export function ResearchPrint({notes}:{notes:Note[]}){
  const frame=useRef<HTMLIFrameElement>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  const records=notes.filter(n=>!n.sample);
  async function print(){
    const win=frame.current?.contentWindow;
    if(!win || busy || !records.length)return;
    setBusy(true);setError("");
    try{
      const doc=win.document;
      doc.head.replaceChildren();doc.body.replaceChildren();
      renderNotes(doc,records);
      await Promise.all(Array.from(doc.images,img=>img.decode()));
      await doc.fonts.ready;
      win.print();
    }catch{
      setError("사진과 자료를 불러오지 못해 인쇄를 중지했습니다. 잠시 후 다시 시도해 주세요.");
    }finally{setBusy(false)}
  }
  if(!records.length)return null;
  return <>
    <button type="button" disabled={busy} onClick={()=>void print()}><Printer size={17}/>{busy?"준비 중…":"인쇄 / PDF"}</button>
    <iframe ref={frame} className="rn-output" tabIndex={-1} aria-hidden title="연구노트 인쇄용 문서"/>
    {error && <p role="alert">{error}</p>}
  </>;
}
