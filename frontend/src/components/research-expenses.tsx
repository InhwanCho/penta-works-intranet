import { useState, type FormEvent } from "react";
import { api } from "@/lib/api";
import { FilePicker } from "./file-picker";
import { OfficeDrawer } from "./office-drawer";
import {
  type Actor,
  type Workspace,
  type Project,
  type Expense,
  type Doc,
  base,
  today,
  money,
  accepts,
  filesBase,
  itemsOf,
  uploadResearch,
  missing,
  sum,
  exportLedger,
} from "./research-data";

export type Edit =
  { kind: "projects"; record?: Project } | { kind: "topics" } | { kind: "expenses"; record?: Expense };
type Props = { data: Workspace; me: Actor; projectId: number; topicId: number };
export function Documents({ docs }: { docs: Doc[] }) {
  return (
    <>
      {docs.map((f) => (
        <a className="rd-doc" key={f.id} href={filesBase + "/files/" + f.id + "/content?download=true"}>
          {f.kind}　{f.name} ↓
        </a>
      ))}
    </>
  );
}
export function EditDrawer({
  data,
  me,
  projectId,
  topicId,
  edit,
  close,
  saved,
}: Props & { edit: Edit; close: () => void; saved: (id: number) => void }) {
  const p = edit.kind === "projects" ? edit.record : undefined,
    e = edit.kind === "expenses" ? edit.record : undefined;
  const [pid, setPid] = useState(
    data.topics.find((t) => t.id === (e?.topicId || topicId))?.projectId || projectId || data.projects[0]?.id || 0,
  );
  const [items, setItems] = useState(e ? itemsOf(e) : [{ name: "", quantity: 1, amount: 0 }]);
  const [files, setFiles] = useState<{ file: File; kind: string }[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [abroad, setAbroad] = useState(!!e?.overseas);
  const finance = me.role === "ADMIN" || me.role === "ACCOUNTING";
  const readonly =
    !!(e && !finance && (e.status === "청구 완료" || e.deduction !== "검토 전")) ||
    !!(p && p.ownerId !== me.id && me.role !== "ADMIN");
  const kinds =
    edit.kind === "projects" ? ["계획서", "결과보고서", "기타"] : ["영수증", "거래명세서", "인보이스", "기타"];
  const existing = data.documents.filter((f) => (e ? f.expenseId === e.id : p ? f.projectId === p.id : false));
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || readonly) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const documents = [];
      for (const { file, kind } of files) documents.push({ id: (await uploadResearch(file)).id, kind });
      const body =
        edit.kind === "topics"
          ? { ...values, projectId: pid }
          : edit.kind === "projects"
            ? { ...p, ...values, starts: values.starts || null, ends: values.ends || null, documents }
            : {
                id: e?.id,
                version: e?.version,
                deduction: "검토 전",
                ...values,
                items,
                overseas: abroad,
                documents,
              };
      const result = await api<{ id: number }>(base + "/" + edit.kind, {
        method: "POST",
        body: JSON.stringify(body),
      });
      saved(result.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <OfficeDrawer
      title={{ projects: "연구 과제", topics: "새 연구 주제", expenses: "연구비 청구" }[edit.kind]}
      onClose={() => {
        if (!busy) close();
      }}
    >
      <form className="rd rd-edit" onSubmit={save}>
        <fieldset disabled={busy || readonly}>
          {edit.kind !== "projects" && (
            <label>
              과제
              <select required value={pid || ""} onChange={(ev) => setPid(+ev.target.value)}>
                <option value="">과제 선택</option>
                {data.projects.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {edit.kind === "expenses" ? (
            <>
              <label>
                연구 주제
                <select key={pid} required name="topicId" defaultValue={e?.topicId || topicId || ""}>
                  <option value="">주제 선택</option>
                  {data.topics
                    .filter((t) => t.projectId === pid)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                </select>
              </label>
              <div className="rd-pair">
                <label>
                  구매일
                  <input
                    type="date"
                    required
                    max={today()}
                    name="purchased"
                    defaultValue={e?.purchased || today()}
                  />
                </label>
                <label>
                  거래처
                  <input required maxLength={160} name="vendor" defaultValue={e?.vendor} />
                </label>
              </div>
              <label className="rd-check">
                <input type="checkbox" checked={abroad} onChange={(ev) => setAbroad(ev.target.checked)} />
                해외 구매 {abroad && "· 원화 결제액 입력 및 인보이스 첨부"}
              </label>
              {items.map((item, j) => (
                <div className="rd-items" key={j}>
                  {(["name", "quantity", "amount"] as const).map((k) => (
                    <label key={k}>
                      {{ name: "품목", quantity: "수량", amount: "품목 합계 (원)" }[k]}
                      <input
                        type={k === "name" ? "text" : "number"}
                        required
                        maxLength={160}
                        min={1}
                        max={k === "quantity" ? 1000000 : 999999999999}
                        value={item[k] || ""}
                        onChange={(ev) =>
                          setItems(
                            items.map((x, l) =>
                              l !== j ? x : { ...x, [k]: k === "name" ? ev.target.value : +ev.target.value },
                            ),
                          )
                        }
                      />
                    </label>
                  ))}
                  <button
                    type="button"
                    aria-label="품목 삭제"
                    disabled={items.length === 1}
                    onClick={() => setItems(items.filter((_, l) => l !== j))}
                  >
                    ×
                  </button>
                </div>
              ))}
              <div className="rd-row">
                <button
                  type="button"
                  disabled={items.length >= 50}
                  onClick={() => setItems([...items, { name: "", quantity: 1, amount: 0 }])}
                >
                  ＋ 품목 추가
                </button>
                <b className="rd-end">결제 합계　{money(items.reduce((s, x) => s + x.amount, 0))}원</b>
              </div>
              <label>
                사용 목적
                <textarea name="purpose" required maxLength={4000} defaultValue={e?.purpose} />
              </label>
              <div className="rd-pair">
                <label>
                  청구 상태
                  <select name="status" defaultValue={e?.status || "청구 대기"}>
                    <option>작성 중</option>
                    <option>청구 대기</option>
                    {(finance || readonly) && <option>청구 완료</option>}
                  </select>
                </label>
                <label>
                  공제 여부
                  <select name="deduction" disabled={!finance} defaultValue={e?.deduction || "검토 전"}>
                    <option>검토 전</option>
                    <option>대상</option>
                    <option>제외</option>
                  </select>
                </label>
              </div>
              {e && (
                <small>
                  등록 {e.author} · 최종 수정 {e.editedBy} {e.editedAt}
                </small>
              )}
            </>
          ) : (
            <>
              <label>
                {edit.kind === "projects" ? "과제명" : "연구 주제"}
                <input name="name" required maxLength={160} readOnly={!!p} defaultValue={p?.name} />
              </label>
              <label>
                연구 목표
                <textarea name="goal" maxLength={4000} defaultValue={p?.goal} />
              </label>
              {edit.kind === "projects" && (
                <>
                  <label>
                    참여자
                    <input name="members" maxLength={255} defaultValue={p?.members ?? me.name} />
                  </label>
                  <div className="rd-pair">
                    <label>
                      시작일
                      <input type="date" name="starts" defaultValue={p?.starts} />
                    </label>
                    <label>
                      종료일
                      <input type="date" name="ends" defaultValue={p?.ends} />
                    </label>
                  </div>
                  <label>
                    진행 상태
                    <select name="status" defaultValue={p?.status || "진행 중"}>
                      {["준비", "진행 중", "완료", "보류"].map((x) => (
                        <option key={x}>{x}</option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </>
          )}
          {edit.kind !== "topics" && (
            <>
              <b>{edit.kind === "projects" ? "계획서 및 결과보고서" : "증빙 자료"}</b>
              <Documents docs={existing} />
              {!readonly && (
                <>
                  <FilePicker
                    title="파일 선택"
                    accept={accepts}
                    multiple
                    onFiles={(list) => setFiles([...files, ...list.map((file) => ({ file, kind: kinds[0] }))])}
                  >
                    사진 · PDF · XLSX · CSV
                  </FilePicker>
                  {files.map(({ file, kind }, j) => (
                    <div className="rd-row" key={j}>
                      <select
                        aria-label="자료 종류"
                        value={kind}
                        onChange={(ev) =>
                          setFiles(files.map((x, l) => (l === j ? { ...x, kind: ev.target.value } : x)))
                        }
                      >
                        {kinds.map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                      {file.name}
                      <button type="button" onClick={() => setFiles(files.filter((_, l) => l !== j))}>
                        ×
                      </button>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="rd-row">
          <button type="button" disabled={busy} onClick={close}>
            닫기
          </button>
          {!readonly && (
            <button className="rd-primary rd-end" disabled={busy}>
              {busy ? "저장 중…" : "저장"}
            </button>
          )}
        </div>
      </form>
    </OfficeDrawer>
  );
}
export function Costs({
  data,
  me,
  projectId,
  topicId,
  open,
  select,
  change,
}: Props & { open: (edit: Edit) => void; select: (id: number) => void; change: (id: number) => void }) {
  const [month, setMonth] = useState(topicId ? "" : today().slice(0, 7)),
    [q, setQ] = useState(""),
    [only, setOnly] = useState(false),
    [status, setStatus] = useState(""),
    [tax, setTax] = useState("");
  const topics = data.topics.filter((t) => !projectId || t.projectId === projectId);
  const selection = data.expenses.filter(
    (e) =>
      (!month || e.purchased.startsWith(month)) &&
      topics.some((t) => t.id === e.topicId) &&
      (!topicId || e.topicId === topicId),
  );
  const rows = selection.filter(
    (e) =>
      (!only || missing(e, data.documents).length) &&
      (!tax || tax === e.deduction) &&
      (!status || status === e.status) &&
      [e.vendor, ...itemsOf(e).map((i) => i.name)].join(" ").toLowerCase().includes(q.trim().toLowerCase()),
  );
  const params = new URLSearchParams();
  if (topicId) params.set("topicId", String(topicId));
  if (projectId) params.set("projectId", String(projectId));
  if (month) params.set("month", month);
  if (rows.length !== selection.length) params.set("ids", rows.map((e) => e.id).join(","));
  const hasFiles = data.documents.some((f) => rows.some((e) => f.expenseId === e.id));
  return (
    <>
      <div className="rd-row rd-filter">
        <input aria-label="구매월" type="month" value={month} onChange={(ev) => setMonth(ev.target.value)} />
        <button onClick={() => setMonth("")}>전체 기간</button>
        <select aria-label="과제" value={projectId} onChange={(ev) => change(+ev.target.value)}>
          <option value={0}>전체 과제</option>
          {data.projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select aria-label="주제" value={topicId} onChange={(ev) => select(+ev.target.value)}>
          <option value={0}>주제 전체</option>
          {topics.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <div className="rd-end rd-row">
          {hasFiles && (
            <a className="rd-btn" href={filesBase + base + "/evidence.zip?" + params}>
              조회 증빙 ZIP ↓
            </a>
          )}
        </div>
      </div>
      <div className="rd-stats">
        {["연구비 합계", "청구 대기", "청구 완료", "증빙 누락"].map((s, j) => {
          const subset = selection.filter(
            (e) => j === 0 || (j === 3 ? missing(e, data.documents).length : e.status === s),
          );
          return (
            <div key={s}>
              {s}
              <strong>{j === 3 ? subset.length + "건" : money(sum(subset)) + "원"}</strong>
            </div>
          );
        })}
      </div>
      <div className="rd-row">
        <b>연구비 내역　{rows.length}건</b>
        {me.role === "USER" && <small>내가 등록한 내역</small>}
        <input
          className="rd-end"
          type="search"
          placeholder="거래처, 품목 검색"
          value={q}
          onChange={(ev) => setQ(ev.target.value)}
        />
        <label className="rd-check">
          <input type="checkbox" checked={only} onChange={(ev) => setOnly(ev.target.checked)} />
          증빙 누락만
        </label>
        <select aria-label="청구 상태" value={status} onChange={(ev) => setStatus(ev.target.value)}>
          <option value="">청구 상태 전체</option>
          <option>작성 중</option>
          <option>청구 대기</option>
          <option>청구 완료</option>
        </select>
        <select aria-label="공제 여부" value={tax} onChange={(ev) => setTax(ev.target.value)}>
          <option value="">공제 여부 전체</option>
          <option>검토 전</option>
          <option>대상</option>
          <option>제외</option>
        </select>
        <button disabled={!rows.length} onClick={() => exportLedger(data, rows)}>
          지출 명세서 CSV ↓
        </button>
      </div>
      <div className="rd-scroll">
        <table>
          <thead>
            <tr>
              {["구매일", "거래처", "품목", "결제 금액 (원)", "연구 주제", "증빙", "공제 여부", "청구 상태"].map(
                (h) => (
                  <th key={h}>{h}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => {
              const items = itemsOf(e),
                lack = missing(e, data.documents);
              return (
                <tr key={e.id} onClick={() => open({ kind: "expenses", record: e })}>
                  <td>{e.purchased}</td>
                  <td>{e.vendor}</td>
                  <td>
                    <button className="rd-link">
                      {items[0].name}
                      {items.length > 1 && " 외 " + (items.length - 1) + "건"}
                    </button>
                  </td>
                  <td style={{ textAlign: "right" }}>
                    <b>{money(e.amount)}</b>
                  </td>
                  <td>{topics.find((t) => t.id === e.topicId)?.name}</td>
                  <td>
                    {lack.length ? (
                      <span className="rd-alert">{lack.join(", ")} 누락</span>
                    ) : (
                      data.documents.filter((f) => f.expenseId === e.id).length + "개"
                    )}
                  </td>
                  <td>{e.deduction}</td>
                  <td>
                    <span className="rd-badge">{e.status}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="rd-row rd-filter">
        {rows.length ? "조회 합계" : "해당하는 지출이 없습니다."}
        <b className="rd-end">{money(sum(rows))}원</b>
      </div>
    </>
  );
}
