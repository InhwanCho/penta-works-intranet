"use client";
import { FilePicker } from "@/components/file-picker";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Pencil, UsersRound, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { api } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import type { WorkshopRepairRow } from "@/lib/workshop-repairs";
import { useOfficeTabActive } from "./office-tab-context";
import { Costs, EditDrawer, Documents, type Edit } from "./research-expenses";
import {
  type Workspace,
  type Topic,
  base,
  accepts,
  filesBase,
  uploadResearch,
  missing,
  money,
  sum,
} from "./research-data";
import { blocks } from "./research-blocks";
import { ResearchPhotos } from "./research-photos";
import { ResearchPrint } from "./research-print";
import "./research-notes.css";

type Member = { id: number; name: string; position?: string; role?: string };
type Me = Member & { role: string };
export type Note = {
  id: number;
  topicId: number;
  title: string;
  project: string;
  researchers: string;
  researchDate: string;
  location: string;
  purpose?: string;
  activity: string;
  result: string;
  nextStep?: string;
  repairId?: number;
  repairName?: string;
  repairDate?: string;
  author: string;
  authorId: number;
  createdAt: string;
  editedAt?: string;
  editedBy?: string;
  version: number;
  sample: boolean;
  editors: Member[];
  files: { id: number; name: string; mimeType: string; previewUrl?: string }[];
};
const path = base;
const url = (id: number) => path + "?note=" + id;
const manages = (me: Me, n?: Note) => !n || me.role === "ADMIN" || me.id === n.authorId;
const canEdit = (me: Me, n: Note) => manages(me, n) || n.editors?.some((e) => e.id === me.id);
const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
const fields = [
  "title",
  "project",
  "researchDate",
  "researchers",
  "location",
  "purpose",
  "activity",
  "result",
  "nextStep",
] as const;

const labels = {
  title: "기록 제목",
  project: "과제명",
  researchDate: "연구일",
  researchers: "참여 연구자",
  location: "장소",
  purpose: "목적",
  activity: "연구 내용",
  result: "결과",
  nextStep: "다음 계획",
};
type Field = (typeof fields)[number];

function ResultTable({ rows }: { rows: string[][] }) {
  const [header, ...records] = rows;
  const col = header.findIndex((_, i) => records.length > 0 &&
    records.every(row => row[i] === "가능" || row[i] === "불가"));
  if (col < 0) return (
    <div className="rd-scroll">
      <table><tbody>{rows.map((row, j) => (
        <tr key={j}>{row.map((cell, k) => <td key={k}>{cell}</td>)}</tr>
      ))}</tbody></table>
    </div>
  );
  const yes = records.filter(row => row[col] === "가능").length;
  const unit = header.includes("관리번호") ? "대" : "건";
  const prefix = header[col].endsWith("진입") ? "진입 " : "";
  return (
    <div className="rd-results">
      <div className="rd-row">
        <strong>전체 {records.length}{unit}</strong>
        <strong className="rd-yes">{prefix}가능 {yes}{unit}</strong>
        <strong className="rd-no">{prefix}불가 {records.length - yes}{unit}</strong>
      </div>
      <table>
        <thead><tr>{header.map((cell, i) => <th scope="col" key={i}>{cell}</th>)}</tr></thead>
        <tbody>{records.map((row, j) => (
          <tr key={j}>{row.map((cell, k) => (
            <td key={k}>{k === col
              ? <span className={cell === "가능" ? "rd-yes" : "rd-no"}>{cell}</span>
              : cell}</td>
          ))}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function TextBlocks({ value }: { value: string }) {
  return (
    <>
      {blocks(value).map((b, i) =>
        b.kind === "table" ? (
          <ResultTable key={i} rows={b.rows} />
        ) : b.kind === "graph" ? (
          <div key={i} className="rd-graph">
            {b.rows.map(([label, v], j) => (
              <div key={j}>
                <span>{label}</span>
                <div>
                  <div style={{ width: (+v / b.max) * 100 + "%" }} />
                </div>
                {v}
              </div>
            ))}
          </div>
        ) : (
          <span key={i}>
            {b.runs.map((r, j) => (
              <span
                key={j}
                style={{
                  fontWeight: r.bold ? 700 : undefined,
                  textDecoration: r.under ? "underline" : undefined,
                  fontStyle: r.italics ? "italic" : undefined,
                }}
              >
                {r.text}
              </span>
            ))}
          </span>
        ),
      )}
    </>
  );
}
function Attachments({ note }: { note: Note }) {
  if (!note.files.length) return null;
  return (
    <section>
      <ResearchPhotos
        photos={note.files
          .filter((f) => f.mimeType?.startsWith("image/"))
          .map((f) => ({ name: f.name, src: `${filesBase}/files/${f.id}/content` }))}
      />
      {note.files
        .filter((f) => !f.mimeType?.startsWith("image/"))
        .map((f) => (
          <p key={f.id}>
            <a href={`${filesBase}/files/${f.id}/content?download=true`}>{f.name} 내려받기</a>
          </p>
        ))}
    </section>
  );
}

function RecordBody({ note: n }: { note: Note }) {
  return (
    <>
      <div className="rn-meta">
        {n.researchDate}　·　{n.location}　·　{n.researchers}
      </div>
      <dl className="rn-content">
        {n.purpose && (
          <>
            <dt>연구 목적과 아이디어</dt>
            <dd>
              <TextBlocks value={n.purpose} />
            </dd>
          </>
        )}
        <dt>연구 내용과 실험 과정</dt>
        <dd>
          <TextBlocks value={n.activity} />
        </dd>
        <dt>연구 결과와 관찰</dt>
        <dd>
          <TextBlocks value={n.result} />
        </dd>
        {n.nextStep && (
          <>
            <dt className="rd-next">다음 실험</dt>
            <dd>
              <TextBlocks value={n.nextStep} />
            </dd>
          </>
        )}
      </dl>
      {!!n.repairId && (
        <p>
          연결한 수리 기록　
          {n.repairName ? (
            <Link href={`/workshop-repairs/${n.repairId}`}>
              {n.repairDate} · {n.repairName} 보기
            </Link>
          ) : (
            "삭제된 수리 기록"
          )}
        </p>
      )}
      <Attachments note={n} />
      <div className="rn-meta">
        작성자 {n.author} · 작성일시 {n.createdAt}
        {n.editedAt && (
          <div>
            수정자 {n.editedBy} · 수정일시 {n.editedAt}
          </div>
        )}
        <div>{!!n.editors?.length && <div>공동 편집자　{n.editors.map((u) => u.name).join(", ")}</div>}</div>
      </div>
    </>
  );
}

function History({ id }: { id: number }) {
  const query = useApiQuery<Note[]>(path + "/" + id + "/history");
  return (
    <section>
      <h3>이전 기록</h3>
      {query.isLoading && <p>불러오는 중…</p>}
      {query.isError && <p role="alert">{query.error.message}</p>}
      {query.data?.map((n) => (
        <details key={n.version}>
          <summary>
            {n.version}판 · {n.editedBy || n.author} · {n.editedAt || n.createdAt}
          </summary>
          <h3>{n.title || n.project}</h3>
          <RecordBody note={n} />
        </details>
      ))}
    </section>
  );
}

function NoteForm({
  me,
  initial,
  latest,
  topic,
  previous,
  project,
  repairId,
  close,
  saved,
  refresh,
  focusEditors,
}: {
  me: Me;
  initial?: Note;
  latest?: Note;
  focusEditors: boolean;
  topic: Topic;
  previous: Note[];
  project: string;
  repairId: number;
  close: () => void;
  saved: (id: number) => void;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [linked, setLinked] = useState(initial?.repairId || repairId);
  const [find, setFind] = useState("");
  const manager = manages(me, initial);
  const members = useApiQuery<Member[]>("/users", manager);
  const repairList = useApiQuery<WorkshopRepairRow[]>("/workshop-repairs");
  const candidates = members.data?.filter(
    (u) => u.id !== me.id && u.id !== initial?.authorId && u.role !== "ADMIN",
  );
  const editorSection = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!focusEditors || members.isLoading) return;
    const frame = requestAnimationFrame(() => {
      editorSection.current?.focus({ preventScroll: true });
      editorSection.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusEditors, members.isLoading]);
  const [editors, setEditors] = useState<number[]>(() => initial?.editors?.map((u) => u.id) ?? []);
  const [base, setBase] = useState(initial);
  const version = base?.version;
  const [conflicts, setConflicts] = useState<Field[]>([]);
  const [localValues, setLocalValues] = useState<Partial<Record<Field, string>>>({});
  const changed = !!latest && latest.version !== version;
  const previews = useRef(new Map<File, string>());
  const pending = useRef(new Map<File, number>());
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    const urls = previews.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
      urls.clear();
    };
  }, []);
  const draftKey =
    "rd:" + me.id + ":" + topic.id + ":" + (initial?.id || "new") + ":" + (initial?.version || 0) + ":" + repairId;
  const [notice, setNotice] = useState("");
  const [proof, setProof] = useState<Note>();
  const current = useRef<HTMLTextAreaElement | null>(null);
  function values() {
    const data = new FormData(form.current!);
    return Object.fromEntries(fields.map((k) => [k, String(data.get(k) ?? "")])) as Record<Field, string>;
  }
  function autosave() {
    if (!form.current || busy) return;
    const record = values();
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(record));
      setNotice("이 탭에 본문 임시 저장됨 · 새 첨부 제외");
    } catch {
      setNotice("임시 저장 실패");
    }
    setProof({
      ...record,
      id: initial?.id || Number.MAX_SAFE_INTEGER,
      topicId: topic.id,
      author: initial?.author || me.name,
      authorId: me.id,
      version: initial?.version || 1,
      editors: [],
      createdAt: initial?.createdAt || "미등록 초안",
      sample: false,
      files: initial?.files || [],
    });
  }
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(draftKey);
      if (raw && form.current) {
        const saved = JSON.parse(raw);
        for (const k of fields)
          if (k !== "project" && typeof saved[k] === "string")
            (form.current.elements.namedItem(k) as HTMLInputElement).value = saved[k];
        setNotice("임시 저장한 본문을 불러왔습니다. 새 파일은 다시 첨부해 주세요.");
      }
    } catch {}
  }, [draftKey]);
  function insert(mark: string, end = mark) {
    const el = current.current || (form.current!.elements.namedItem("activity") as HTMLTextAreaElement);
    const selected = el.value.slice(el.selectionStart, el.selectionEnd);
    const text = end ? mark + (selected || "내용") + end : mark;
    el.setRangeText(text, el.selectionStart, el.selectionEnd, "end");
    el.focus();
    autosave();
  }
  function compare(remote: Note) {
    if (!form.current || !base) return;
    const overlaps: Field[] = [];
    for (const key of fields) {
      const input = form.current.elements.namedItem(key) as HTMLInputElement | HTMLTextAreaElement;
      const original = base[key] ?? "",
        incoming = remote[key] ?? "";
      if (input.value === original) input.value = incoming;
      else if (input.value !== incoming && (original !== incoming || conflicts.includes(key))) overlaps.push(key);
    }
    if (base.repairId !== remote.repairId) setLinked(remote.repairId || 0);
    if (base.editors.map((u) => u.id).join() !== remote.editors.map((u) => u.id).join())
      setEditors(remote.editors.map((u) => u.id));
    const contents = new FormData(form.current);
    setLocalValues(Object.fromEntries(overlaps.map((key) => [key, contents.get(key)])));
    setConflicts(overlaps);
    setBase(remote);
    setError("");
  }
  function resolve(key: Field, useRemote: boolean) {
    const input = form.current!.elements.namedItem(key) as HTMLInputElement | HTMLTextAreaElement;
    if (useRemote) input.value = base?.[key] ?? "";
    setConflicts(conflicts.filter((k) => k !== key));
    input.focus();
  }
  function add(next: File[]) {
    if (next.some((file) => file.size > 50 * 1024 * 1024)) {
      setError("파일당 50MB까지 첨부할 수 있습니다.");
      return;
    }
    if (next.length + files.length + (base?.files.length ?? 0) > 20) {
      setError("자료는 총 20개까지 첨부할 수 있습니다.");
      return;
    }
    for (const f of next) if (f.type.startsWith("image/")) previews.current.set(f, URL.createObjectURL(f));
    setFiles([...files, ...next]);
    setError("");
  }
  function remove(file: File) {
    const src = previews.current.get(file);
    if (src) URL.revokeObjectURL(src);
    previews.current.delete(file);
    pending.current.delete(file);
    setFiles(files.filter((f) => f !== file));
  }
  const repairs = repairList.data ?? [];
  const linkedRow = repairs.find((r) => r.id === linked);
  const eligible = repairs.filter((r) =>
    [r.equipment_name, r.hospital_name, r.work_date].join(" ").includes(find.trim()),
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || changed || conflicts.length) return;
    const data = new FormData(event.currentTarget);
    const values = Object.fromEntries(fields.map((k) => [k, String(data.get(k) ?? "").trim()]));
    setBusy(true);
    setError("");
    try {
      const fileIds: number[] = [];
      for (const f of files) {
        if (!pending.current.has(f)) pending.current.set(f, (await uploadResearch(f)).id);
        fileIds.push(pending.current.get(f)!);
      }
      const result = await api<{ id: number }>(initial ? path + "/" + initial.id : path, {
        method: initial ? "PUT" : "POST",
        body: JSON.stringify({
          ...values,
          topicId: topic.id,
          repairId: linked || null,
          version,
          editorIds: manager ? editors : undefined,
          fileIds,
        }),
      });
      try {
        sessionStorage.removeItem(draftKey);
      } catch {}
      saved(result.id);
    } catch (reason) {
      if ((reason as { status?: number }).status === 409) refresh();
      setError(reason instanceof Error ? reason.message : "저장하지 못했습니다.");
      setBusy(false);
    }
  }
  return (
    <form
      className="rn-form"
      ref={form}
      onSubmit={submit}
      aria-busy={busy}
      onInput={(event) => {
        const field = event.target as HTMLInputElement;
        if (fields.includes(field.name as Field)) autosave();
        if (conflicts.includes(field.name as Field)) setLocalValues({ ...localValues, [field.name]: field.value });
      }}
    >
      <fieldset disabled={busy}>
        <div className="rd-row">
          <button type="button" onClick={close}>
            ← 연구일지
          </button>
          <small className="rd-end">{notice}</small>
          {proof && (
            <ResearchPrint
              preview
              notes={[
                {
                  ...proof,
                  files: [
                    ...proof.files,
                    ...files.map((f, j) => ({
                      id: -1 - j,
                      name: f.name,
                      mimeType: f.type,
                      previewUrl: previews.current.get(f),
                    })),
                  ],
                },
                ...previous.filter((n) => n.id !== proof.id),
              ]}
              topic={topic}
            />
          )}
          <button type="button" onClick={autosave}>
            임시 저장
          </button>
          <button className="rd-primary" disabled={changed || !!conflicts.length}>
            기록 등록
          </button>
        </div>
        <h2>
          연구노트 {initial ? "수정" : "작성"}　
          <small>
            {project} 〉 {topic.name}
          </small>
        </h2>
        <input name="project" type="hidden" defaultValue={project} />
        <div className="rd-layout">
          <div
            className="rd-writing"
            onFocus={(ev) => {
              if (ev.target instanceof HTMLTextAreaElement) current.current = ev.target;
            }}
          >
            <input
              name="title"
              required
              maxLength={160}
              defaultValue={initial?.title}
              placeholder="실험 제목"
              aria-label="실험 제목"
            />
            {!initial && previous[0]?.nextStep && (
              <div className="rd-plan">
                <b>지난 실험 계획　</b>
                {previous[0].nextStep}　
                <Link href={url(previous[0].id)} target="_blank">
                  이전 기록 보기
                </Link>
              </div>
            )}
            <div className="rd-row rd-filter">
              {["**", "*", "__"].map((m, j) => (
                <button type="button" key={m} onClick={() => insert(m)}>
                  {["굵게", "기울임", "밑줄"][j]}
                </button>
              ))}
              <button type="button" onClick={() => insert("\n[표]\n항목 | 측정값\nA | 1\nB | 2\n[끝]\n", "")}>
                표
              </button>
              <button type="button" onClick={() => insert("\n[그래프]\n교체 전 | 4.2\n교체 후 | 1.3\n[끝]\n", "")}>
                그래프
              </button>
              <button
                type="button"
                onClick={() => form.current?.querySelector<HTMLInputElement>("input[type=file]")?.click()}
              >
                사진·자료
              </button>
            </div>
            <label className="rn-wide">
              연구 목적과 아이디어
              <textarea
                name="purpose"
                defaultValue={initial?.purpose ?? ""}
                rows={2}
                placeholder="어떤 문제를 해결하려 했나요?"
                maxLength={12000}
                required={!initial || !!initial.purpose}
              />
            </label>
            <label className="rn-wide">
              연구 내용과 실험 과정
              <textarea
                name="activity"
                defaultValue={initial?.activity}
                rows={4}
                placeholder="사용한 장비, 조건, 순서, 비교 방법을 적어 주세요."
                maxLength={12000}
                required
              />
            </label>
            <label className="rn-wide">
              연구 결과와 관찰
              <textarea
                name="result"
                defaultValue={initial?.result}
                rows={3}
                placeholder="어떤 결과가 나왔나요? 측정값과 실패한 내용도 남겨 주세요."
                maxLength={12000}
                required
              />
            </label>
            <label className="rn-wide">
              다음 연구 계획 (선택)
              <textarea name="nextStep" defaultValue={initial?.nextStep ?? ""} rows={2} maxLength={12000} />
            </label>
          </div>
          <div className="rd-options">
            <h3>기록 정보</h3>작성자　{initial?.author || me.name}
            <label>
              실제 연구일
              <input
                type="date"
                name="researchDate"
                defaultValue={initial?.researchDate || today()}
                max={today()}
                required
              />
            </label>
            <label>
              연구 장소
              <input
                name="location"
                defaultValue={initial?.location || previous[0]?.location}
                maxLength={255}
                required
              />
            </label>
            <label className="rn-wide">
              참여 연구자
              <input name="researchers" defaultValue={initial?.researchers ?? me.name} required maxLength={255} />
              <small>실제로 참여한 분의 이름을 모두 적어 주세요.</small>
            </label>
            <div className="rn-wide rn-link-box">
              <strong>관련 수리 기록 (선택)</strong>
              {linked ? (
                <div className="rn-row">
                  <span>
                    {linkedRow
                      ? `${linkedRow.work_date.slice(0, 10)} · ${linkedRow.equipment_name}`
                      : repairList.isLoading
                        ? "불러오는 중…"
                        : initial?.repairName || "수리 기록을 확인해 주세요."}
                  </span>
                  <button type="button" onClick={() => setLinked(0)}>
                    연결 빼기
                  </button>
                </div>
              ) : (
                <details>
                  <summary>수리 기록 찾기</summary>
                  <label>
                    검색
                    <input
                      type="search"
                      value={find}
                      placeholder="장비, 병원 또는 작업일"
                      onChange={(e) => setFind(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.preventDefault();
                      }}
                    />
                  </label>
                  <div className="rn-pick">
                    {eligible.map((r) => (
                      <button type="button" key={r.id} onClick={() => setLinked(r.id)}>
                        {r.work_date.slice(0, 10)} · {r.equipment_name} {r.hospital_name}
                      </button>
                    ))}
                  </div>
                  {!eligible.length && !repairList.isLoading && <p>일치하는 수리 기록이 없습니다.</p>}
                </details>
              )}
              {repairList.isError && <p role="alert">{repairList.error.message}</p>}
              <small>수리 내역은 참고용입니다. 실제로 연구한 내용만 아래에 적어 주세요.</small>
            </div>
            {base && (
              <div className="rn-wide">
                <Attachments note={base} />
              </div>
            )}
            <FilePicker
              className="rn-wide"
              title="사진·자료 추가"
              accept={accepts}
              names={files.map((file) => file.name)}
              multiple
              disabled={busy}
              onFiles={add}
            >
              이미지 · PDF · CSV · XLSX · 파일당 50MB까지, 총 20개
            </FilePicker>
            {!!files.length && (
              <div className="rn-wide">
                <ResearchPhotos
                  photos={files
                    .filter((f) => previews.current.has(f))
                    .map((f) => ({ name: f.name, src: previews.current.get(f)! }))}
                />
                {files.map((file, i) => (
                  <p key={i}>
                    {file.name}{" "}
                    <button type="button" onClick={() => remove(file)}>
                      첨부 취소
                    </button>
                  </p>
                ))}
              </div>
            )}
            {manager && (
              <div ref={editorSection} tabIndex={-1} className="rn-wide rn-link-box">
                <strong>함께 편집할 사람 (선택)</strong>
                <small>
                  사내 구성원은 모두 볼 수 있습니다. 작성자와 관리자 외에 함께 수정할 동료를 선택하세요.
                </small>
                {members.isError && <p role="alert">구성원을 불러오지 못했습니다.</p>}
                {members.isLoading && <p role="status">구성원을 불러오는 중…</p>}
                {candidates?.length === 0 && <p>추가로 지정할 동료가 없습니다.</p>}
                <div className="rn-people">
                  {candidates?.map((u) => (
                    <label key={u.id}>
                      <input
                        type="checkbox"
                        checked={editors.includes(u.id)}
                        onChange={(e) =>
                          setEditors(e.target.checked ? [...editors, u.id] : editors.filter((id) => id !== u.id))
                        }
                      />
                      {u.name} {u.position}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        <p>
          {initial
            ? `최초 작성 ${initial.author} · ${initial.createdAt} / 이번 수정 ${me.name}`
            : `작성자 ${me.name} · 작성일시는 저장할 때 기록됩니다.`}
        </p>
        {changed && (
          <section role="alert" className="rn-conflict">
            <h3>다른 분이 먼저 저장했습니다.</h3>
            <p>내가 쓴 내용은 남아 있습니다. 같은 칸을 함께 고친 경우 어느 내용을 쓸지 고를 수 있습니다.</p>
            {canEdit(me, latest) ? (
              <button type="button" onClick={() => compare(latest)}>
                수정 내용 비교하기
              </button>
            ) : (
              <p>편집 권한이 변경되었습니다. 작성자에게 문의해 주세요.</p>
            )}
            <p>동료가 수리 연결이나 편집 권한을 바꾼 경우 그 설정을 따릅니다.</p>
          </section>
        )}
        {!changed &&
          base &&
          conflicts.map((key) => (
            <section key={key} className="rn-conflict">
              <h3>{labels[key]} 항목을 두 분이 수정했습니다.</h3>
              <p>먼저 저장된 내용</p>
              <p>{base[key] || "빈칸"}</p>
              <p>내가 작성한 내용</p>
              <p>{localValues[key] || "빈칸"}</p>
              <div className="rn-row">
                <button type="button" onClick={() => resolve(key, true)}>
                  먼저 저장된 내용 사용
                </button>
                <button type="button" onClick={() => resolve(key, false)}>
                  내가 쓴 내용 사용
                </button>
              </div>
            </section>
          ))}
        {!changed && !conflicts.length && version !== initial?.version && (
          <p role="status">변경 내용을 반영했습니다. 위 입력칸을 확인하고 저장하세요.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="rn-actions">
          <button type="button" onClick={close}>
            취소
          </button>
          <button className="internal-action" type="submit" disabled={changed || conflicts.length > 0}>
            {busy ? "저장 중…" : initial ? "수정 저장" : "저장"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

function NoteView({ note: n, me, edit }: { note: Note; me: Me; edit: (sharing: boolean) => void }) {
  const [history, setHistory] = useState(false),
    [share, setShare] = useState("");
  async function copy() {
    const address = window.location.origin + url(n.id);
    try {
      await navigator.clipboard.writeText(address);
      setShare("사내 공유 링크를 복사했습니다.");
    } catch {
      setShare(address);
    }
  }
  return (
    <div className="rn-view">
      <RecordBody note={n} />
      <div className="rn-row">
        {canEdit(me, n) && (
          <button className="internal-action" onClick={() => edit(false)}>
            <Pencil size={17} />
            수정
          </button>
        )}
        {manages(me, n) && (
          <button onClick={() => edit(true)}>
            <UsersRound size={17} />
            편집자 지정
          </button>
        )}
        <button onClick={() => void copy()}>공유 링크 복사</button>
      </div>
      {share && <p role="status">{share}</p>}
      {!!n.sample && <p className="rn-info">예시 노트입니다. 제출용 출력에서 제외됩니다.</p>}
      {n.version > 1 && (
        <>
          <button onClick={() => setHistory(!history)} aria-expanded={history}>
            {history ? "이전 기록 닫기" : "수정 이력 보기"}
          </button>
          {history && <History id={n.id} />}
        </>
      )}
    </div>
  );
}

function shiftMonth(month: string, offset: number) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

// Weeks start on Monday. Keep partial weeks inside the selected calendar month.
function monthWeeks(month: string) {
  const [year, number] = month.split("-").map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const weekday = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
  const date = (day: number) => month + "-" + String(day).padStart(2, "0");
  const weeks = [];
  for (let start = 1; start <= last;) {
    const end = start === 1 ? 7 - ((weekday + 6) % 7) : Math.min(start + 6, last);
    weeks.push({
      start: date(start),
      end: date(end),
      range: start === end ? start + "일" : start + "–" + end + "일",
    });
    start = end + 1;
  }
  return weeks;
}
const short = (s: string) => s.slice(5).replace("-", ".");
function participants(n: Note) {
  return n.researchers.split(/[,，、·;\n]/).map(name => name.trim()).filter(Boolean);
}

function Overview({
  month,
  setMonth,
  topics,
  notes,
  show,
  write,
}: {
  month: string;
  setMonth: (month: string) => void;
  topics: Topic[];
  notes: Note[];
  show: (id: number) => void;
  write: (id: number) => void;
}) {
  const [q, setQ] = useState(""),
    [owner, setOwner] = useState("");
  const now = today();
  const weeks = monthWeeks(month);
  const topicRows = topics.map(t => {
    const list = notes.filter(n => n.topicId === t.id && !n.sample);
    const people = [...new Set(list.flatMap(participants))];
    const names = [...new Set([...people, t.owner, ...list.map(n => n.author)])].filter(Boolean);
    const label = people.length > 1 ? people[0] + " 외 " + (people.length - 1) + "명" : people[0] || t.owner;
    return { t, list, names, label };
  });
  const rows = topicRows.filter(({ t, list, names }) =>
    (!owner || names.includes(owner)) &&
    [t.name, t.goal, ...names, ...list.flatMap(n => [n.title, n.activity, n.result])]
      .join(" ").toLowerCase().includes(q.toLowerCase().trim())
  )
    .sort((a, b) => (b.list[0]?.researchDate || "").localeCompare(a.list[0]?.researchDate || ""));
  return (
    <>
      <div className="rd-row rd-period">
        <b>주제별 연구 기록　{rows.length}</b>
        <select value={owner} aria-label="연구자" onChange={(ev) => setOwner(ev.target.value)}>
          <option value="">연구자 전체</option>
          {[...new Set(topicRows.flatMap(row => row.names))]
            .filter(Boolean)
            .map((s) => (
              <option key={s}>{s}</option>
            ))}
        </select>
        <input
          type="search"
          placeholder="주제, 기록, 연구자 검색" aria-label="주제, 기록, 연구자 검색"
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
        />
        <div className="rd-row rd-end" role="group" aria-label="연구 기록 조회 월">
          <button aria-label="이전 달" onClick={() => setMonth(shiftMonth(month, -1))}>
            <ChevronLeft size={16} />
          </button>
          <b aria-live="polite">
            {month.slice(0, 4)}년 {Number(month.slice(5))}월
          </b>
          <button aria-label="다음 달" onClick={() => setMonth(shiftMonth(month, 1))}>
            <ChevronRight size={16} />
          </button>
          <button onClick={() => setMonth(now.slice(0, 7))}>이번 달</button>
        </div>
      </div>
      <div className="rd-mobile-list">
        {rows.map(({ t, list }) => (
          <div key={t.id}>
            <div className="rd-row">
              <button className="rd-link" onClick={() => show(t.id)}>{t.name}</button>
              <small className="rd-end">누적 {list.length}건</small>
            </div>
            {list.map((n, j) => n.researchDate.startsWith(month) && (
              <Link key={n.id} href={url(n.id)} className={"rd-mark rd-c" + (t.id % 4)}>
                <small>{short(n.researchDate)}　{list.length - j}차</small>
                {n.title}
              </Link>
            ))}
          </div>
        ))}
      </div>
      <div className="rd-scroll rd-calendar">
        <table className="rd-grid">
          <thead>
            <tr>
              <th>연구 주제</th>
              {weeks.map((w, index) => (
                <th key={w.start} scope="col" title={w.range}>
                  {index + 1}주차
                  {w.start <= now && w.end >= now ? " · 이번 주" : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ t, list, label }) => (
              <tr key={t.id}>
                <td>
                  <button className="rd-link" onClick={() => show(t.id)}>
                    {t.name}
                  </button>
                  <small>
                    {label} · 누적 {list.length}건
                  </small>
                </td>
                {weeks.map((w) => (
                  <td key={w.start}>
                    {list.map(
                      (n, j) =>
                        n.researchDate >= w.start &&
                        n.researchDate <= w.end && (
                          <Link key={n.id} href={url(n.id)} className={"rd-mark rd-c" + (t.id % 4)}>
                            <small>{list.length - j}차</small>
                            {n.title}
                          </Link>
                        ),
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="rd-plans" aria-label="주제별 다음 실험">
        <h3>주제별 다음 실험</h3>
        <div className="rd-plan-cards">
          {rows.map(({ t, list }) => {
            const latest = list[0];
            const plan = latest?.nextStep?.trim();
            return (
              <div className={"rd-plan-row rd-c" + (t.id % 4)} key={t.id}>
                <button className="rd-link" onClick={() => show(t.id)}>
                  {t.name}
                </button>
                {plan ? (
                  <div className="rd-plan-text"><TextBlocks value={plan} /></div>
                ) : (
                  <small>{latest ? "등록된 다음 실험 계획이 없습니다." : "아직 실험 기록이 없습니다."}</small>
                )}
                <div className="rd-plan-actions">
                  {latest ? (
                    <Link href={url(latest.id)}>최근 기록　{latest.researchDate} →</Link>
                  ) : <small>첫 실험</small>}
                  <button aria-label={t.name + " 기록 추가"} onClick={() => write(t.id)}>
                    <Plus size={15} /> {latest ? "기록 추가" : "첫 기록 작성"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        {!rows.length && <p>표시할 주제가 없습니다.</p>}
      </section>
    </>
  );
}
export default function ResearchNotes({ me }: { me: Me }) {
  const router = useRouter(),
    params = useSearchParams(),
    active = useOfficeTabActive();
  const query = useApiQuery<Note[]>(path, active),
    ws = useApiQuery<Workspace>(path + "/workspace", active);
  const { refetch } = query;
  const [edit, setEdit] = useState<Edit>(),
    [editing, setEditing] = useState<Note>(),
    [focus, setFocus] = useState(false);
  const [pid, setPid] = useState(0),
    [costTopic, setCostTopic] = useState(0);
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [oldest, setOldest] = useState(false);
  const id = Number(params.get("note")),
    writing = params.get("new") === "1",
    repairId = Number(params.get("repair")) || 0;
  const tab = params.get("tab") || "notes";
  const data = ws.data,
    all = query.data || [],
    chosen = all.find((n) => n.id === id);
  const topic = data?.topics.find((t) => t.id === (Number(params.get("topic")) || chosen?.topicId));
  const parent = data?.projects.find((p) => p.id === topic?.projectId);
  const list = all.filter((n) => topic && n.topicId === topic.id && !n.sample);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (!document.hidden) void refetch({ cancelRefetch: false });
    }, 20000);
    return () => clearInterval(timer);
  }, [active, refetch]);
  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(() => {
      if (id && !editing) document.getElementById("rd-note-" + id)?.scrollIntoView({ block: "start" });
      else document.getElementById("rd-top")?.closest(".office-tab-panel")?.scrollTo(0, 0);
    });
    return () => cancelAnimationFrame(raf);
  }, [id, topic?.id, active, editing, writing, tab]);
  function go(search = "") {
    setEditing(undefined);
    router.push(path + search, { scroll: false });
  }
  function show(t: number) {
    go("?topic=" + t);
  }
  function write(t: number) {
    go("?new=1&topic=" + t + (repairId ? "&repair=" + repairId : ""));
  }
  function project(v: number) {
    setPid(v);
    setCostTopic(0);
  }
  if (!data || !query.data)
    return <p>{ws.error?.message || query.error?.message || "연구 자료를 불러오는 중…"}</p>;
  const topics = data.topics.filter((t) => !pid || t.projectId === pid);
  const costs = data.expenses.filter((e) => e.topicId === topic?.id);
  const projectFilter = (
    <select aria-label="과제 선택" value={pid} onChange={(ev) => project(+ev.target.value)}>
      <option value={0}>전체 과제</option>
      {data.projects.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
  const addTopic = () => setEdit({ kind: data.projects.length ? "topics" : "projects" });
  const current = editing && editing.id === id ? editing : undefined;
  const samples = all.filter((n) => !n.topicId);
  return (
    <section className="research-notes rd" id="rd-top">
      {(query.error || ws.error) && <p role="alert">최신 데이터를 불러오지 못했습니다. 다시 시도해 주세요.</p>}
      {active && edit && (
        <EditDrawer
          data={data}
          me={me}
          edit={edit}
          projectId={parent?.id || pid}
          topicId={topic?.id || costTopic}
          close={() => setEdit(undefined)}
          saved={async (newId) => {
            setEdit(undefined);
            await ws.refetch();
            if (edit.kind === "projects") {
              project(newId);
              if (!edit.record && !writing) go();
            }
            if (edit.kind === "topics") {
              project(0);
              if (writing) write(newId);
              else show(newId);
            }
          }}
        />
      )}
      {chosen && !chosen.topicId ? (
        <>
          <button onClick={() => go()}>← 목록</button>
          <h2>{chosen.project}</h2>
          <RecordBody note={chosen} />
        </>
      ) : topic && parent ? (
        writing || current ? (
          <NoteForm
            key={current?.id || topic.id + "-" + repairId}
            initial={current}
            latest={current ? chosen : undefined}
            topic={topic}
            project={parent.name}
            previous={list}
            me={me}
            focusEditors={focus}
            repairId={repairId}
            close={() => show(topic.id)}
            refresh={() => void refetch()}
            saved={async (n) => {
              await refetch();
              go("?note=" + n);
            }}
          />
        ) : (
          <>
            <div className="rd-row rd-back">
              <button className="rd-link" onClick={() => go()}>
                ← 주제별 연구 현황
              </button>{" "}
              〉 {parent.name}
              <div className="rd-end rd-row">
                <ResearchPrint notes={list} topic={topic} />
                <button className="rd-primary" onClick={() => write(topic.id)}>
                  ＋ 새 기록 작성
                </button>
              </div>
            </div>
            <div className="rd-layout">
              <div>
                <div className="rd-row">
                  연구일지 · 기록 {list.length}건
                  <button className="rd-end" onClick={() => setOldest(!oldest)}>
                    {oldest ? "오래된순" : "최신순"} ↕
                  </button>
                </div>
                <h1>{topic.name}</h1>
                <p>{topic.goal}</p>
                {(oldest ? [...list].reverse() : list).map((n, j) => (
                  <article key={n.id} id={"rd-note-" + n.id} className="rd-post">
                    <div>
                      <b>{short(n.researchDate)}</b>
                      <small>{n.researchDate.slice(0, 4)}</small>
                    </div>
                    <div>
                      <h3>
                        <span className="rd-badge">{oldest ? j + 1 : list.length - j}차</span>　{n.title}
                      </h3>
                      <NoteView
                        note={n}
                        me={me}
                        edit={(sharing) => {
                          setFocus(sharing);
                          setEditing(n);
                          router.replace(url(n.id), { scroll: false });
                        }}
                      />
                    </div>
                  </article>
                ))}
                {!list.length && <p>첫 연구 기록을 작성해 주세요.</p>}
              </div>
              <div className="rd-side">
                <h3>참여 연구자</h3>
                {[...new Set(list.flatMap((n) => n.researchers.split(",").map((s) => s.trim())))].join(", ") ||
                  topic.owner}
                <hr />
                <div className="rd-row">
                  <b>주제 연구비</b>
                  <button className="rd-end rd-primary" onClick={() => setEdit({ kind: "expenses" })}>
                    ＋ 연구비 등록
                  </button>
                </div>
                <h2>
                  {money(sum(costs))}원{" "}
                  <small>
                    {me.role === "USER" ? "내 지출" : "누적"} {costs.length}건
                  </small>
                </h2>
                {costs.map((e) => (
                  <div className="rd-buy" key={e.id}>
                    <button className="rd-link" onClick={() => setEdit({ kind: "expenses", record: e })}>
                      {short(e.purchased)}　{e.vendor}　{money(e.amount)}원
                    </button>
                    {missing(e, data.documents).length > 0 && (
                      <small className="rd-alert">{missing(e, data.documents).join(", ")} 누락</small>
                    )}
                  </div>
                ))}
                <button
                  onClick={() => {
                    setPid(parent.id);
                    setCostTopic(topic.id);
                    go("?tab=costs");
                  }}
                >
                  연구비 내역 및 내보내기 →
                </button>
                <hr />
                <h3>첨부 자료 {list.flatMap((n) => n.files).length}개</h3>
                {list.flatMap((n) =>
                  n.files.map((f) => (
                    <a
                      className="rd-doc"
                      key={f.id}
                      href={filesBase + "/files/" + f.id + "/content?download=true"}
                    >
                      {short(n.researchDate)}　{f.name} ↓
                    </a>
                  )),
                )}
              </div>
            </div>
          </>
        )
      ) : writing ? (
        <>
          <button onClick={() => go()}>← 목록</button>
          <h2>연구노트를 작성할 주제 선택</h2>
          <div className="rd-row">
            {projectFilter}
            <button onClick={addTopic}>{data.projects.length ? "새 주제" : "과제 등록"}</button>
          </div>
          {topics.map((t) => (
            <div key={t.id} className="rd-line">
              <button onClick={() => write(t.id)}>{t.name}　기록 작성 →</button>
            </div>
          ))}
        </>
      ) : (
        <>
          <div className="rd-row office-page-heading">
            <h1>연구개발 관리</h1>
            <button
              className="rd-primary rd-end"
              onClick={() =>
                tab === "projects"
                  ? setEdit({ kind: "projects" })
                  : tab === "costs" && topics.length
                    ? setEdit({ kind: "expenses" })
                    : addTopic()
              }
            >
              <Plus size={16} />
              {tab === "projects" || !data.projects.length
                ? "과제 등록"
                : tab === "costs" && topics.length
                  ? "연구비 청구"
                  : "새 주제"}
            </button>
          </div>
          <div className="rd-tabs">
            {[
              ["projects", "과제"],
              ["notes", "연구노트"],
              ["costs", "연구비"],
            ].map(([k, v]) => (
              <button key={k} aria-pressed={tab === k} onClick={() => go("?tab=" + k)}>
                {v}
              </button>
            ))}
          </div>
          {tab === "projects" ? (
            <>
              <div className="rd-projects">
                {data.projects.map(p => {
                  const subjects = data.topics.filter(t => t.projectId === p.id);
                  const records = all.filter(n => !n.sample && subjects.some(t => t.id === n.topicId));
                  const latest = records[0];
                  return (
                    <article className="rd-project-card" key={p.id}>
                      <div className="rd-project-info">
                        <div className="rd-row">
                          <span className="rd-badge">{p.status}</span>
                          <small>{p.starts || "시작일 미정"} ~ {p.ends || "종료일 미정"}</small>
                          <button className="rd-end" onClick={() => setEdit({ kind: "projects", record: p })}>
                            상세 및 수정
                          </button>
                        </div>
                        <h2>{p.name}</h2>
                        <p>{p.goal}</p>
                        <div className="rd-members"><small>참여 연구자</small>{p.members || "미등록"}</div>
                        <Documents docs={data.documents.filter(f => f.projectId === p.id)} />
                      </div>
                      <div className="rd-project-notes">
                        <div className="rd-row">
                          <strong>연구 주제 {subjects.length}개</strong>
                          <strong>연구노트 {records.length}건</strong>
                          <button className="rd-end rd-link" onClick={() => { project(p.id); go(); }}>
                            연구노트 보기 →
                          </button>
                        </div>
                        {subjects.map(t => {
                          const count = records.filter(n => n.topicId === t.id).length;
                          return (
                            <button key={t.id} className="rd-subject" onClick={() => show(t.id)}>
                              {t.name}<small>{count ? count + "건" : "기록 없음"}</small>
                            </button>
                          );
                        })}
                        {latest && <Link className="rd-latest" href={url(latest.id)}>
                          <small>최근 기록　{latest.researchDate}</small>{latest.title}
                        </Link>}
                      </div>
                    </article>
                  );
                })}
              </div>
              {!data.projects.length && <p>연구 과제를 먼저 등록해 주세요.</p>}
            </>
          ) : tab === "costs" ? (
            <Costs
              data={data}
              me={me}
              projectId={pid}
              topicId={costTopic}
              open={setEdit}
              select={setCostTopic}
              change={project}
            />
          ) : (
            <>
              <div className="rd-filter rd-row">
                과제 {projectFilter}
                {!data.projects.length && "과제를 등록한 후 주제를 추가하세요."}
              </div>
              <Overview key={pid} month={month} setMonth={setMonth} topics={topics} notes={all} show={show} write={write} />
              {!!samples.length && (
                <details>
                  <summary>기존 미분류 및 예시 노트</summary>
                  {samples.map((n) => (
                    <p key={n.id}>
                      <Link href={url(n.id)}>{n.project}</Link>
                    </p>
                  ))}
                </details>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
