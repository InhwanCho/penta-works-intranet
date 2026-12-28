import "./research-expenses.css";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CardPicker, type CardPayment } from "./research-card-picker";
import { useApiQuery } from "@/lib/use-api-query";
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
  shiftMonth,
  money,
  accepts,
  filesBase,
  itemsOf,
  uploadResearch,
  missing,
  proofKinds,
  sum,
  exportLedger,
} from "./research-data";

export type Edit =
  | { kind: "projects"; record?: Project }
  | { kind: "topics" }
  | { kind: "expenses"; record?: Expense; evidence?: boolean; cardId?: number };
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
function canChangeExpense(me: Actor, e: Expense) {
  return (
    me.role === "ADMIN" ||
    me.role === "ACCOUNTING" ||
    (e.authorId === me.id && e.status !== "청구 완료" && e.deduction === "검토 전")
  );
}

function WonInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      placeholder="금액 미정"
      inputMode="numeric"
      className="rd-cost-won"
      value={value ? money(value) : ""}
      onChange={(event) => {
        const field = event.currentTarget;
        const raw = field.value.replaceAll(",", "");
        if (!/^\d{0,12}$/.test(raw)) return;
        const right = field.value
          .slice(field.selectionStart ?? field.value.length)
          .replaceAll(",", "").length;
        onChange(Number(raw));
        requestAnimationFrame(() => {
          const digits = field.value.replaceAll(",", "").length - right;
          let pos = 0,
            count = 0;
          while (pos < field.value.length && count < digits) if (field.value[pos++] !== ",") count++;
          field.setSelectionRange(pos, pos);
        });
      }}
    />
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
    data.topics.find((t) => t.id === (e?.topicId || topicId))?.projectId ||
      projectId ||
      data.projects[0]?.id ||
      0,
  );
  const startId = edit.kind === "expenses" ? e?.cardTransactionId || edit.cardId : undefined;
  const [cardId, setCardId] = useState(startId);
  const [picker, setPicker] = useState(false);
  const [picked, setPicked] = useState<CardPayment>();
  const [vendor, setVendor] = useState(e?.vendor || "");
  const [date, setDate] = useState(e?.purchased || today());
  const [dateChanged, setDateChanged] = useState(false);
  const [vendorChanged, setVendorChanged] = useState(false);
  const [editedItems, setItems] = useState<ReturnType<typeof itemsOf> | undefined>(
    e ? itemsOf(e) : undefined,
  );
  const cardInfo = useApiQuery<CardPayment[]>(base + "/cards?id=" + cardId, !!cardId && !picked);
  const card = picked || (cardId ? cardInfo.data?.[0] : undefined);
  const items = editedItems || [{ name: "", quantity: 1, amount: card?.amount || 0 }];
  const total = items.reduce((s, x) => s + x.amount, 0);
  const pendingAmount = items.some(x => !x.amount);
  const [status, setStatus] = useState(e?.status || "청구 대기");
  const [deduction, setDeduction] = useState(e?.deduction || "검토 전");
  const newFromCard = !!(cardId && !e && !picked);
  const cardProblem = cardId
    ? !card
      ? cardInfo.error?.message ||
        (cardInfo.isPending ? "카드내역 조회 중…" : "연결할 수 없는 카드내역입니다.")
      : card.expenseId && card.expenseId !== e?.id
        ? "이미 다른 연구비와 연결된 결제입니다."
        : pendingAmount || total !== Number(card.amount)
          ? "품목 합계를 카드 결제 금액과 맞춰 주세요."
          : ""
    : "";
  function chooseCard(payment: CardPayment) {
    if (
      !e &&
      (vendor || total) &&
      !window.confirm("구매일과 거래처를 카드내역으로 바꿀까요? 입력한 품목은 유지됩니다.")
    )
      return;
    setPicker(false);
    setCardId(payment.id);
    setPicked(payment);
    if (!e) {
      setVendor(payment.vendor.slice(0, 160));
      setDate(payment.purchased);
    }
    if (items.filter(x => !x.amount).length === 1 && payment.amount > total)
      setItems(items.map(x => x.amount ? x : {...x, amount: Number(payment.amount) - total}));
    else if (items.length === 1 && (total === Number(card?.amount)))
      setItems([{ ...items[0], amount: payment.amount }]);
  }
  function unlink() {
    if (card && newFromCard) {
      if (!vendorChanged) setVendor(card.vendor.slice(0, 160));
      if (!dateChanged) setDate(card.purchased);
      setItems(items);
    }
    setCardId(undefined);
    setPicked(undefined);
    setPicker(false);
  }
  const [files, setFiles] = useState<{ file: File; kind: string }[]>([]);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [abroad, setAbroad] = useState(!!e?.overseas);
  const finance = me.role === "ADMIN" || me.role === "ACCOUNTING";
  const readonly = !!(e && !canChangeExpense(me, e)) || !!(p && p.ownerId !== me.id && me.role !== "ADMIN");
  const kinds =
    edit.kind === "projects"
      ? ["계획서", "결과보고서", "기타"]
      : ["영수증", "거래명세서", "인보이스", "주문내역서", "기타"];
  const existing = data.documents.filter((f) =>
    e ? f.expenseId === e.id : p ? f.projectId === p.id : false,
  );
  const expense = edit.kind === "expenses";
  const requiredKinds = proofKinds(abroad, [...existing, ...files].map((f) => f.kind));
  const absent = requiredKinds.filter((kind) => ![...existing, ...files].some((f) => f.kind === kind));
  const proofRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (edit.kind !== "expenses" || !edit.evidence) return;
    const frame = requestAnimationFrame(() => {
      proofRef.current?.scrollIntoView({ block: "center" });
      proofRef.current?.parentElement
        ?.querySelector<HTMLInputElement>("[data-missing=true] input")
        ?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [edit]);
  function addFiles(list: File[], kind: string) {
    if (files.length + list.length > 20) return setError("한 번에 파일 20개까지 추가할 수 있습니다.");
    setError("");
    setFiles((prev) => [...prev, ...list.map((file) => ({ file, kind }))]);
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || readonly || cardProblem) return;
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
                cardTransactionId: cardId,
                unlinkCard: !!e?.cardTransactionId && !cardId,
                deduction: "검토 전",
                ...values,
                ...(pendingAmount ? {status:"작성 중", deduction:"검토 전"} : {}),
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
      <form className={expense ? "rd rd-edit rd-cost-form" : "rd rd-edit"} aria-busy={busy} onSubmit={save}>
        <fieldset disabled={busy || readonly}>
          {expense && (
            <>
              <div className="rd-row">
                <strong>구매 정보</strong>
                {finance && !picker && (
                  <button type="button" className="rd-end" onClick={() => setPicker(true)}>
                    {cardId ? "카드 변경" : "카드내역에서 연결"}
                  </button>
                )}
              </div>
              {finance && picker && (
                <CardPicker
                  initialMonth={(card?.purchased || date).slice(0, 7)}
                  expenseId={e?.id}
                  choose={chooseCard}
                  cancel={() => setPicker(false)}
                />
              )}
              {!!cardId && (
                <div className="rd-card-linked">
                  <div className="rd-row">
                    <strong>카드 연결　#{cardId}</strong>
                    <button type="button" className="rd-end" onClick={unlink}>
                      연결 해제
                    </button>
                  </div>
                  {card && (
                    <>
                      <b>
                        {card.vendor}　{money(card.amount)}원
                      </b>
                      <small>
                        {card.purchased} · {card.dateBasis} · {card.cardName} {card.masked}
                      </small>
                      {e && (card.vendor !== vendor || card.purchased !== date) && (
                        <small>기존 구매일과 거래처를 유지했습니다. 카드내역과 비교해 주세요.</small>
                      )}
                    </>
                  )}
                  {cardProblem && <span role="alert">{cardProblem}</span>}
                </div>
              )}
            </>
          )}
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
                    value={newFromCard && !dateChanged ? card?.purchased || date : date}
                    onChange={(ev) => {
                      setDateChanged(true);
                      setDate(ev.target.value);
                    }}
                  />
                </label>
                <label>
                  거래처
                  <input
                    required
                    maxLength={160}
                    name="vendor"
                    value={newFromCard && !vendorChanged ? card?.vendor.slice(0, 160) || "" : vendor}
                    onChange={(ev) => {
                      setVendorChanged(true);
                      setVendor(ev.target.value);
                    }}
                  />
                </label>
              </div>
              <div className="rd-row rd-cost-section">
                <strong>구매 품목</strong>
                <button
                  className="rd-link rd-end"
                  type="button"
                  disabled={items.length >= 50}
                  onClick={() => setItems([...items, { name: "", quantity: 1, amount: 0 }])}
                >
                  ＋ 품목 추가
                </button>
              </div>
              {items.map((item, j) => (
                <div className="rd-items" key={j}>
                  {(["name", "quantity", "amount"] as const).map((k) => (
                    <label key={k}>
                      {{ name: "품목", quantity: "수량", amount: "품목 합계 (원)" }[k]}
                      {k === "amount" ? (
                        <WonInput
                          value={item.amount}
                          onChange={(amount) =>
                            setItems(items.map((x, l) => (l === j ? { ...x, amount } : x)))
                          }
                        />
                      ) : (
                        <input
                          type={k === "name" ? "text" : "number"}
                          required
                          maxLength={160}
                          min={1}
                          max={k === "quantity" ? 1000000 : undefined}
                          value={item[k] || ""}
                          onChange={(ev) =>
                            setItems(
                              items.map((x, l) =>
                                l !== j
                                  ? x
                                  : { ...x, [k]: k === "name" ? ev.target.value : +ev.target.value },
                              ),
                            )
                          }
                        />
                      )}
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
                <small>{pendingAmount ? "금액을 비워 두면 작성 중으로 저장됩니다. 미정 품목이 하나면 카드 연결 시 잔액을 자동 입력합니다." : "수량을 포함한 품목별 총액을 입력하세요."}</small>
                <b className="rd-end">{pendingAmount ? "금액 미정" : "결제 합계　"+money(total)+"원"}</b>
              </div>
              <label>
                사용 목적
                <textarea name="purpose" required maxLength={4000} defaultValue={e?.purpose} />
              </label>
              <div className="rd-row rd-cost-section" ref={proofRef}>
                <strong>
                  증빙 자료　{requiredKinds.length - absent.length} / {requiredKinds.length}
                </strong>
                <label className="rd-check rd-end">
                  <input type="checkbox" checked={abroad} onChange={(ev) => setAbroad(ev.target.checked)} />
                  해외 구매
                </label>
              </div>
              {requiredKinds.map((kind) => (
                <div className="rd-cost-proof" key={kind} data-missing={absent.includes(kind)}>
                  <div className="rd-row">
                    <span className={absent.includes(kind) ? "rd-cost-lack" : "rd-cost-done"}>
                      {absent.includes(kind) ? "누락" : "첨부 완료"}
                    </span>
                    <b>{kind}{kind === "주문내역서" && " (인보이스 대체)"}</b>
                    {!readonly && (
                      <FilePicker
                        className="rd-cost-picker rd-end"
                        title={kind + " 첨부"}
                        buttonText={"＋ " + kind + " 첨부"}
                        accept={accepts}
                        multiple
                        onFiles={(list) => addFiles(list, kind)}
                      />
                    )}
                  </div>
                  {kind === "인보이스" && !readonly && absent.includes(kind) && (
                    <div className="rd-row">
                      <small>인보이스 발급이 어려우면 주문내역서로 대체할 수 있습니다.</small>
                      <FilePicker
                        className="rd-cost-picker rd-end"
                        title="주문내역서 첨부"
                        buttonText="＋ 주문내역서 첨부"
                        accept={accepts}
                        multiple
                        onFiles={(list) => addFiles(list, "주문내역서")}
                      />
                    </div>
                  )}
                  <Documents docs={existing.filter((d) => d.kind === kind)} />
                </div>
              ))}
              <Documents docs={existing.filter((d) => !requiredKinds.includes(d.kind))} />
              {!readonly && (
                <>
                  <div className="rd-row">
                    <small>{abroad && "해외 구매는 원화 결제액을 입력하세요. "}사진 · PDF · XLSX · CSV</small>
                    <FilePicker
                      className="rd-cost-picker rd-end"
                      title="기타 자료 첨부"
                      buttonText="＋ 기타 자료"
                      accept={accepts}
                      multiple
                      onFiles={(list) => addFiles(list, "기타")}
                    />
                  </div>
                  {files.map(({ file, kind }, j) => (
                    <div className="rd-cost-pending" key={j}>
                      <select
                        aria-label="자료 종류"
                        value={kind}
                        onChange={(ev) =>
                          setFiles(files.map((f, i) => (i === j ? { ...f, kind: ev.target.value } : f)))
                        }
                      >
                        {kinds.map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                      <span>{file.name}</span>
                      <button
                        type="button"
                        aria-label={file.name + " 제거"}
                        onClick={() => setFiles(files.filter((_, i) => i !== j))}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </>
              )}
              <div className="rd-pair">
                <label>
                  청구 상태
                  <select name="status" disabled={pendingAmount} value={pendingAmount ? "작성 중" : status} onChange={ev=>setStatus(ev.target.value)}>
                    <option>작성 중</option>
                    <option>청구 대기</option>
                    {(finance || readonly) && <option>청구 완료</option>}
                  </select>
                </label>
                <label>
                  공제 여부
                  <select name="deduction" disabled={!finance || pendingAmount} value={pendingAmount ? "검토 전" : deduction} onChange={ev=>setDeduction(ev.target.value)}>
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
          {edit.kind === "projects" && (
            <>
              <b>계획서 및 결과보고서</b>
              <Documents docs={existing} />
              {!readonly && (
                <>
                  <FilePicker
                    title="파일 선택"
                    accept={accepts}
                    multiple
                    onFiles={(list) =>
                      setFiles([...files, ...list.map((file) => ({ file, kind: kinds[0] }))])
                    }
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
        <div className={expense ? "rd-row rd-cost-save" : "rd-row"}>
          {error && <p role="alert">{error}</p>}
          {expense && (
            <small aria-live="polite" className={absent.length ? "rd-alert" : ""}>
              {absent.length ? absent.join(" · ") + " 미첨부" : "증빙 첨부 완료"}
            </small>
          )}
          <button type="button" disabled={busy} onClick={close}>
            닫기
          </button>
          {!readonly && (
            <button className="rd-primary rd-end" disabled={busy || !!cardProblem}>
              {busy ? "저장 중…" : e ? "변경사항 저장" : "저장"}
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
  const current = today().slice(0, 7);
  const [month, setMonth] = useState(topicId ? "" : current);
  const [q, setQ] = useState(""),
    [only, setOnly] = useState(false),
    [status, setStatus] = useState(""),
    [tax, setTax] = useState("");
  const [filters, setFilters] = useState(false),
    [exportsOpen, setExportsOpen] = useState(false);
  const topics = data.topics.filter((t) => !projectId || t.projectId === projectId);
  const names = new Map(topics.map((t) => [t.id, t.name]));
  const selected = data.expenses.filter(
    (e) =>
      (!month || e.purchased.startsWith(month)) &&
      names.has(e.topicId) &&
      (!topicId || e.topicId === topicId),
  );
  const entries = selected.map((e) => ({ e, items: itemsOf(e), lack: missing(e, data.documents) }));
  const visible = entries.filter(
    ({ e, items, lack }) =>
      (!only || lack.length) &&
      (!tax || e.deduction === tax) &&
      (!status || e.status === status) &&
      [e.vendor, ...items.map((i) => i.name)].join(" ").toLowerCase().includes(q.trim().toLowerCase()),
  );
  const rows = visible.map((v) => v.e);
  const params = new URLSearchParams();
  if (topicId) params.set("topicId", String(topicId));
  if (projectId) params.set("projectId", String(projectId));
  if (month) params.set("month", month);
  if (rows.length !== selected.length) params.set("ids", rows.map((e) => e.id).join(","));
  const hasFiles = data.documents.some((f) => rows.some((e) => f.expenseId === e.id));
  const statuses = ["작성 중", "청구 대기", "청구 완료"];
  const lackCount = entries.filter((x) => x.lack.length).length;
  const narrowed = !!(q || only || status || tax);
  function clearRows() {
    setOnly(false);
    setStatus("");
    setTax("");
    setQ("");
  }
  function reset() {
    clearRows();
    setMonth(current);
    change(0);
  }
  function pick(value: string) {
    const active = value === "증빙 누락" ? only : status === value;
    if (value === "증빙 누락") setOnly(!active);
    else setStatus(active ? "" : value);
  }
  function move(offset: number) {
    const target = shiftMonth(month || current, offset);
    if (target.length === 7 && !target.startsWith("0000")) setMonth(target);
  }
  const first = !data.expenses.length;
  const openNew = () =>
    open({ kind: !data.projects.length ? "projects" : !topics.length ? "topics" : "expenses" });
  const emptyLabel = !data.projects.length
    ? "과제 등록"
    : !topics.length
      ? "연구 주제 등록"
      : first
        ? "첫 연구비 등록"
        : "연구비 청구";
  const search = (
    <input
      aria-label="거래처, 품목 검색"
      type="search"
      placeholder="거래처, 품목 검색"
      value={q}
      onChange={(ev) => setQ(ev.target.value)}
    />
  );
  const fieldFilters = (
    <>
      <select aria-label="청구 상태" value={status} onChange={(ev) => setStatus(ev.target.value)}>
        <option value="">청구 상태 전체</option>
        {statuses.map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <select aria-label="공제 여부" value={tax} onChange={(ev) => setTax(ev.target.value)}>
        <option value="">공제 여부 전체</option>
        <option>검토 전</option>
        <option>대상</option>
        <option>제외</option>
      </select>
    </>
  );
  const exports = (
    <>
      <button disabled={!rows.length} onClick={() => exportLedger(data, rows)}>
        지출 명세서 CSV ↓
      </button>
      {hasFiles && (
        <a className="rd-btn" href={filesBase + base + "/evidence.zip?" + params}>
          증빙 ZIP ↓
        </a>
      )}
    </>
  );
  return (
    <div className="rd-cost-ledger">
      <div className="rd-cost-bar">
        <div className="rd-row rd-cost-month">
          <button aria-label="이전 달" onClick={() => move(-1)}>
            ‹
          </button>
          <input
            aria-label="구매월"
            type="month"
            min="0001-01"
            max="9999-12"
            value={month}
            onChange={(ev) => setMonth(ev.target.value)}
          />
          <button aria-label="다음 달" onClick={() => move(1)}>
            ›
          </button>
          <button
            className="rd-cost-mobile"
            aria-expanded={filters}
            onClick={() => {
              setFilters(!filters);
              setExportsOpen(false);
            }}
          >
            필터{projectId || topicId || tax || status || !month ? " •" : ""} {filters ? "⌃" : "⌄"}
          </button>
          {!first && (
            <button
              className="rd-cost-mobile"
              aria-expanded={exportsOpen}
              onClick={() => {
                setExportsOpen(!exportsOpen);
                setFilters(false);
              }}
            >
              내보내기
            </button>
          )}
        </div>
        <div className="rd-cost-filters" data-open={filters}>
          <button aria-pressed={!month} onClick={() => setMonth(month ? "" : current)}>
            {month ? "전체 기간" : "이번 달"}
          </button>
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
          {!first && <div className="rd-cost-mobile">{fieldFilters}</div>}
          <button onClick={reset}>초기화</button>
        </div>
        {!first && exportsOpen && <div className="rd-cost-mobile">{exports}</div>}
      </div>
      {!month && (
        <button className="rd-link" onClick={() => setMonth(current)}>
          전체 기간　×
        </button>
      )}
      {!selected.length ? (
        <div className="rd-cost-empty">
          <h3>
            {projectId || topicId
              ? "선택한 조건에 해당하는 연구비가 없습니다"
              : month
                ? Number(month.slice(-2)) + "월에 등록된 연구비가 없습니다"
                : "등록된 연구비가 없습니다"}
          </h3>
          <p>
            {!topics.length
              ? "연구비를 청구할 과제와 연구 주제를 먼저 등록해 주세요."
              : "국내 구매는 영수증을, 해외 구매는 영수증과 인보이스를 준비해 주세요. 인보이스 발급이 어려우면 주문내역서로 대체할 수 있습니다."}
          </p>
          <div className="rd-row">
            {month && (
              <button
                onClick={() => {
                  clearRows();
                  setMonth("");
                }}
              >
                전체 기간 보기
              </button>
            )}
            <button className="rd-primary" onClick={openNew}>
              ＋ {emptyLabel}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="rd-cost-totals">
            <button onClick={clearRows}>
              전체 {selected.length}건<strong>{money(sum(selected))}원</strong>
            </button>
            {statuses.map((s) => {
              const part = selected.filter((e) => e.status === s);
              return (
                <button key={s} aria-pressed={status === s} onClick={() => pick(s)}>
                  {s} {part.length}건<strong>{money(sum(part))}원</strong>
                </button>
              );
            })}
            <button className="rd-cost-missing" aria-pressed={only} onClick={() => pick("증빙 누락")}>
              증빙 누락
              <strong>
                {lackCount}건 {only ? "해제 ×" : "보기 →"}
              </strong>
            </button>
          </div>
          <div className="rd-row rd-cost-tools">
            <strong>연구비 내역　{rows.length}건</strong>
            {me.role === "USER" && <small>내가 등록한 내역</small>}
            {search}
            <div className="rd-cost-desktop">
              {fieldFilters}
              {exports}
            </div>
          </div>
          {narrowed && (
            <div className="rd-row rd-cost-applied">
              {only && <span className="rd-cost-lack">증빙 누락만</span>}
              {status && <span>{status}</span>}
              {tax && <span>공제 {tax}</span>}
              <button className="rd-link" onClick={clearRows}>
                내역 필터 해제 ×
              </button>
            </div>
          )}
          {rows.length > 0 ? (
            <div className="rd-cost-table">
              <table>
                <thead>
                  <tr>
                    {[
                      "구매일",
                      "품목 · 거래처",
                      "연구 주제",
                      "결제 금액",
                      "청구 상태",
                      "공제 여부",
                      "증빙 자료",
                      "",
                    ].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map(({ e, items, lack }) => {
                    const attach = lack.length > 0 && canChangeExpense(me, e);
                    const docs = data.documents.filter((f) => f.expenseId === e.id);
                    const detail = () => open({ kind: "expenses", record: e });
                    return (
                      <tr key={e.id} onClick={detail}>
                        <td className="rd-cost-date">{e.purchased}</td>
                        <td className="rd-cost-title">
                          <button
                            className="rd-link"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              detail();
                            }}
                          >
                            {items[0].name}
                            {items.length > 1 && " 외 " + (items.length - 1) + "건"}
                          </button>
                          <small>
                            {e.vendor}
                            {e.cardTransactionId ? " · 카드 연결 #" + e.cardTransactionId : ""}
                          </small>
                        </td>
                        <td className="rd-cost-topic">{names.get(e.topicId)}</td>
                        <td className="rd-cost-amount">
                          <b>{e.amount ? money(e.amount)+"원" : "금액 미정"}</b>
                        </td>
                        <td className="rd-cost-state">
                          <span
                            className={
                              e.status === "청구 완료"
                                ? "rd-cost-done"
                                : e.status === "청구 대기"
                                  ? "rd-cost-wait"
                                  : "rd-cost-draft"
                            }
                          >
                            {e.status}
                          </span>
                        </td>
                        <td className="rd-cost-tax">{e.deduction}</td>
                        <td className="rd-cost-docs">
                          {lack.length ? (
                            <span className="rd-cost-lack">{lack.join(" · ")} 누락</span>
                          ) : docs.length === 1 ? (
                            docs[0].kind + " 1개"
                          ) : (
                            "증빙 " + docs.length + "개"
                          )}
                        </td>
                        <td className="rd-cost-action">
                          <button
                            className={attach ? "rd-cost-add" : "rd-link"}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              open({ kind: "expenses", record: e, evidence: attach });
                            }}
                          >
                            {attach ? "증빙 추가" : "상세 보기"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p>검색 조건에 맞는 지출이 없습니다.</p>
          )}
          <div className="rd-row rd-filter">
            조회 결과 {rows.length}건<b className="rd-end">조회 합계　{money(sum(rows))}원</b>
          </div>
        </>
      )}
    </div>
  );
}
