"use client";

import { useState, useEffect, useRef, type FormEvent } from "react";
import { api, upload } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import { OfficeDrawer } from "./office-drawer";
import { ResearchPhotos } from "./research-photos";
import "./research-notes.css";

type Attachment = { id: number; name: string; mimeType: string };
type Note = {
  id: number; project: string; researchers: string; researchDate: string; location: string;
  activity: string; result: string; author: string; createdAt: string; files: Attachment[];
};

function NoteForm({ author, projects, project, close, saved }: {
  author: string; projects: string[]; project: string; close: () => void; saved: (project: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const previews = useRef(new Map<File,string>());
  useEffect(() => {
    const urls = previews.current;
    return () => { urls.forEach(url => URL.revokeObjectURL(url)); urls.clear(); };
  }, []);
  function addFiles(selection: FileList | null) {
    const next = Array.from(selection ?? []);
    if (next.length + files.length > 20) { setError("첨부자료는 최대 20개까지 선택할 수 있습니다."); return; }
    for (const file of next) {
      if (file.type.startsWith("image/")) previews.current.set(file, URL.createObjectURL(file));
    }
    setError("");
    setFiles([...files,...next]);
  }
  function remove(file: File) {
    const url = previews.current.get(file);
    if (url) URL.revokeObjectURL(url);
    previews.current.delete(file);
    setFiles(files.filter(item => item !== file));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const fileIds: number[] = [];
      for (const file of files) fileIds.push((await upload(file)).id);
      const fields = Object.fromEntries(["project","researchers","researchDate","location","activity","result"]
        .map(key => [key, String(data.get(key) ?? "").trim()]));
      await api("/research-notes", { method: "POST", body: JSON.stringify({ ...fields, fileIds }) });
      saved(fields.project);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "연구노트를 저장하지 못했습니다.");
      setBusy(false);
    }
  }
  return <form onSubmit={submit} aria-busy={busy}><fieldset disabled={busy}>

    <div className="rn-fields">
      <label>과제명<input name="project" list="research-project-names" defaultValue={project} maxLength={160} required /></label>
      <datalist id="research-project-names">{projects.map(name => <option key={name} value={name} />)}</datalist>
      <label>실제 연구일<input type="date" name="researchDate" required /></label>
      <label>참여 연구자<input name="researchers" defaultValue={author} maxLength={255} required /></label>
      <label>연구 장소<input name="location" maxLength={255} required /></label>
      <label className="rn-wide">연구 내용<textarea name="activity" rows={4} maxLength={12000} required /></label>
      <label className="rn-wide">연구 결과<textarea name="result" rows={4} maxLength={12000} required /></label>
      <label className="rn-wide">사진·자료 추가<input type="file" onChange={e => { addFiles(e.target.files); e.target.value = ""; }} multiple accept="image/jpeg,image/png,image/gif,image/webp,application/pdf" /><small>이미지 또는 PDF · 파일당 50MB, 최대 20개</small></label>
      {files.length > 0 && <div className="rn-wide">
        <ResearchPhotos photos={files.filter(file => previews.current.has(file)).map(file => ({ name:file.name, src:previews.current.get(file)! }))} />
        <ul>{files.map((file,i) => <li key={i}>{file.name} <button type="button" aria-label={file.name + " 첨부 취소"} onClick={() => remove(file)}>첨부 취소</button></li>)}</ul>
      </div>}
    </div>
    <p>작성자 {author} · 작성일시는 저장할 때 자동으로 기록됩니다.</p>
    {error && <p role="alert">{error}</p>}
    <div className="rn-actions"><button type="button" onClick={close}>취소</button><button className="primary" type="submit">{busy ? "저장 중…" : "저장"}</button></div>
  </fieldset></form>;
}

export default function ResearchNotes({ author }: { author: string }) {
  const query = useApiQuery<Note[]>("/research-notes");
  const [project, setProject] = useState("");
  const [selected, setSelected] = useState<Note | null>(null);
  const [writing, setWriting] = useState(false);
  const [message, setMessage] = useState("");
  const notes = query.data ?? [];
  const projects = [...new Set(notes.map(note => note.project))].sort((a,b) => a.localeCompare(b,"ko"));
  return <section className="research-notes">
      <div className="rn-tools"><label>과제 선택<select value={project} onChange={e => setProject(e.target.value)}>
        <option value="">전체 과제</option>{projects.map(name => <option key={name}>{name}</option>)}
      </select></label><button className="primary" onClick={() => { setMessage(""); setWriting(true); }}>연구노트 작성</button></div>
      {message && <p role="status">{message}</p>}
      {query.isLoading && <p role="status">연구노트를 불러오는 중…</p>}
      {query.isError && <p role="alert">{query.error.message} <button onClick={() => void query.refetch()}>다시 시도</button></p>}
      {query.isSuccess && !notes.length && <p>등록된 연구노트가 없습니다.</p>}
      {projects.filter(name => !project || name === project).map(name => <section key={name}>
        <h2>{name}</h2>
        {notes.filter(note => note.project === name).map(note => <article key={note.id}>
          <h3><time dateTime={note.researchDate}>{note.researchDate}</time> 연구</h3>
          <p>{note.researchers} · {note.location}</p>
          <button type="button" onClick={() => setSelected(note)}>연구 내용·결과 보기</button>
        </article>)}
      </section>)}
    {selected && <OfficeDrawer title={selected.project} onClose={() => setSelected(null)}>
      <p>{selected.researchDate} · {selected.researchers} · {selected.location}</p>
      <dl><dt>연구 내용</dt><dd>{selected.activity}</dd><dt>연구 결과</dt><dd>{selected.result}</dd></dl>
      {selected.files.length > 0 && <div><strong>첨부자료</strong>
        <ResearchPhotos photos={selected.files.filter(file => file.mimeType?.startsWith("image/")).map(file => ({name:file.name, src:`/api/v1/files/${file.id}/content`}))} />
        <ul>{selected.files.filter(file => !file.mimeType?.startsWith("image/")).map(file => <li key={file.id}>
        <a href={`/api/v1/files/${file.id}/content?download=true`}>{file.name}</a>
      </li>)}</ul></div>}
      <p>작성자 {selected.author} · 작성일시 {selected.createdAt}</p>
    </OfficeDrawer>}
    {writing && <OfficeDrawer title="연구노트 작성" onClose={() => setWriting(false)}>
      <NoteForm author={author} projects={projects} project={project} close={() => setWriting(false)}
      saved={name => { setProject(name); setWriting(false); setMessage("연구노트를 저장했습니다."); }} />
    </OfficeDrawer>}
  </section>;
}
