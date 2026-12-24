"use client";
import { AccountingRecordTable } from "./accounting-record-table";
import { SearchField } from "./search-field";
import { CircleHelp } from "lucide-react";
import { useDebouncedValue } from "@/lib/use-debounced-value";
import { MatchRuleEditor } from "./match-rule-editor";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useApiQuery } from "@/lib/use-api-query";
import { cashMoney as money, withinCashTolerance, shiftDate, type CashPlan } from "@/lib/cash-planning";
import { connectionReason, minute } from "@/lib/accounting-format";
import { AccountingLoader } from "./loading-indicator";
type Candidate = { id: number; trans_at: string; description: string; counterparty_text: string; account_name: string; available: number; reversal: boolean; recommended: boolean; text_match: boolean; reason: string };
type MatchData = { effectiveKeywords: string[]; plan: CashPlan; candidates: Candidate[]; allocations: { id: number; allocated_amount: number; settled_at: string; description: string; account_name: string }[] };
const errorText = (e: unknown) => e instanceof Error ? e.message : "처리하지 못했습니다.";
const reviewReasons = [
  "보험료·세금 등 실제 청구액 변동",
  "예상금액과 차이가 있으나 정상 집행",
  "추가 비용·수수료 포함",
  "여러 회차·항목을 합산 지급",
  "일부 지급·분할 집행",
  "할인·정산·반환 금액 반영",
];
function ActionHelp({ label, children }: { label: string; children: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismissOutside(event: Event) {
      const help = ref.current;
      if (!help?.open || !(event.target instanceof Node) || help.contains(event.target)) return;
      // Clicking help text can focus the containing dialog; keep the text readable.
      if (event.type === "focusin" && event.target.contains(help)) return;
      help.open = false;
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !ref.current?.open) return;
      event.preventDefault();
      event.stopPropagation();
      ref.current.open = false;
      ref.current.querySelector("summary")?.focus();
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside, true);
    document.addEventListener("keydown", dismissOnEscape, true);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside, true);
      document.removeEventListener("focusin", dismissOutside, true);
      document.removeEventListener("keydown", dismissOnEscape, true);
    };
  }, []);
  return <details ref={ref} className="execution-action-help"><summary aria-label={label}><CircleHelp aria-hidden /></summary><p>{children}</p></details>;
}
export function ExecutionEditor({ plan, initialTransaction, onCompleted, focusInitialDate = true }: { plan: CashPlan; onCompleted: () => void; focusInitialDate?: boolean; initialTransaction?: { id: number; available: number; trans_at: string } }) {
  const [from, setFrom] = useState(focusInitialDate && initialTransaction ? initialTransaction.trans_at.slice(0, 10) : shiftDate(plan.planned_date, -(plan.match_days ?? 10)));
  const [to, setTo] = useState(focusInitialDate && initialTransaction ? initialTransaction.trans_at.slice(0, 10) : shiftDate(plan.planned_date, plan.match_days ?? 10));
  const [selection, setSelection] = useState<Record<number, number>>(initialTransaction && !plan.execution_confirmed && Number(initialTransaction.available) > 0 ? { [initialTransaction.id]: Number(initialTransaction.available) } : {});
  const [editingAmount, setEditingAmount] = useState<number | null>(null);
  const [reason, setReason] = useState(() => reviewReasons.includes(plan.review_note ?? "") ? plan.review_note! : plan.review_note ? "기타" : "");
  const [customReason, setCustomReason] = useState(() => reviewReasons.includes(plan.review_note ?? "") ? "" : plan.review_note ?? "");
  const note = reason === "기타" ? customReason.trim() : reason;
  const [showAll, setShowAll] = useState(false);

  const [searchInput, setSearch] = useState("");
  const search=useDebouncedValue(searchInput);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const valid = !!from && !!to && to >= from && (Date.parse(to) - Date.parse(from)) / 86400000 < 200;
  const path = `/accounting/cash/plans/${plan.id}`;
  const data = useApiQuery<MatchData>(`${path}/matches?from=${from}&to=${to}`, valid);
  const {data:ruleData} = useApiQuery<{effectiveKeywords: string[]}>(`${path}/match-rule`);
  const current = data.data?.plan ?? plan;
  const candidates = data.data?.candidates ?? [];
  const rule = JSON.stringify([plan.id,plan.planned_date,plan.match_days ?? 10,plan.match_keywords ?? ""]);
  const [previousRule,setPreviousRule] = useState(rule);
  if (rule !== previousRule) {
    setPreviousRule(rule);
    setFrom(shiftDate(plan.planned_date,-(plan.match_days ?? 10)));
    setTo(shiftDate(plan.planned_date,plan.match_days ?? 10));
    setSearch("");
    setSelection({});
    setEditingAmount(null);
  }
  const autoSelectionHandled = useRef(false);
  useEffect(() => {
    if (!valid || !data.data || data.isFetching || autoSelectionHandled.current) return;
    autoSelectionHandled.current = true;
    if (initialTransaction || data.data.plan.execution_confirmed) return;

    const recommended = data.data.candidates.filter(candidate =>
      candidate.recommended && !candidate.reversal && Number(candidate.available) > 0);
    if (recommended.length !== 1) return;

    const [candidate] = recommended;
    setSelection(previous => Object.keys(previous).length
      ? previous
      : { [candidate.id]: Number(candidate.available) });
  }, [data.data, data.isFetching, initialTransaction, valid]);
  const selected = Object.entries(selection);
  const remaining = Number(current.remaining);
  const matchesAmount = (candidate: Candidate) =>
    !candidate.reversal && remaining > 0 && Number(candidate.available) === remaining;
  const keyword = showAll ? search.trim().toLowerCase() : "";

  const shownCandidates = candidates
    .filter(c => showAll || c.recommended || selection[c.id] !== undefined)
    .filter(c => `${c.description} ${c.counterparty_text}`.toLowerCase().includes(keyword) || selection[c.id] !== undefined)
    .sort((a, b) => Number(matchesAmount(b)) - Number(matchesAmount(a)));
  const net = Number(current.settled) + selected.reduce((sum, [id, value]) => sum + (candidates.find(c => c.id === Number(id))?.reversal ? -value : value), 0);
  const within = withinCashTolerance(Number(current.amount), net);
  const needsReason = !current.variable_public_payment && !within && net > 0;
  const validSelection = selected.every(([id, value]) => Number.isInteger(value) && value > 0 && value <= Number(candidates.find(c => c.id === Number(id))?.available ?? 0));
  async function action(endpoint: string, body: unknown, message: string, method = "POST", onSuccess?: () => void) {
    setBusy(true); setError(""); setNotice("");
    try { await api(endpoint, { method, body: JSON.stringify(body) }); if (onSuccess) { onSuccess(); return true; } setSelection({}); await data.refetch(); setNotice(message); return true; }
    catch (e) { setError(errorText(e)); return false; } finally { setBusy(false); }
  }
  function confirm(complete: boolean) {
    void action(`${path}/review`, { version: current.version, complete, note, items: selected.map(([id, amount]) => ({ transactionId: Number(id), amount, requestKey: crypto.randomUUID() })) }, "연결 내역을 저장했습니다. 계획은 확인 대기로 남습니다.", "POST", complete ? onCompleted : undefined);
  }
  const transactionSelection = <>
    {!current.execution_confirmed && <div className="cash-actions">
      <button type="button" aria-pressed={!showAll} onClick={()=>{setShowAll(false);setSearch("");}}>추천 거래</button>
      <button type="button" aria-pressed={showAll} onClick={()=>setShowAll(true)}>전체 거래 찾기</button>
    </div>}
    {showAll && !current.execution_confirmed && <div className="cash-list-filters">
      <label>시작일<input type="date" value={from} onChange={e=>{setFrom(e.target.value);setSelection({});setSearch("");}}/></label>
      <label>종료일<input type="date" value={to} onChange={e=>{setTo(e.target.value);setSelection({});setSearch("");}}/></label>
      {valid && candidates.length > 0 && <label>거래 검색<SearchField aria-label="거래 검색" placeholder="적요 또는 입금자" value={searchInput} onValueChange={setSearch}/></label>}
    </div>}
    {!current.execution_confirmed && shownCandidates.length > 0 && <p className="review-selection-guide">{selected.length ? `${selected.length}건 선택됨 · 아래 거래가 맞으면 확인 완료를 눌러주세요.` : "한 건 이상 선택하세요. 여러 건을 선택하면 금액이 합산됩니다."}</p>}
    {!valid && <p role="alert">조회 기간은 200일 이내로 선택해주세요.</p>}{data.isLoading && <AccountingLoader label="은행거래 자동 탐색 중" />}{data.isError && <p role="alert" className="cash-error">{data.error.message}</p>}
    {!current.execution_confirmed && shownCandidates.length > 0 &&
      <div className="cash-table-scroll review-match-scroll" tabIndex={0} role="region" aria-label="연결 가능한 은행거래">
        <AccountingRecordTable primary={[0,2,3]} className="cash-table review-match-table">
          <thead><tr><th scope="col">선택</th><th scope="col">거래일시</th><th scope="col">적요 / 계좌</th><th scope="col" className="allocation-cell">연결 가능 금액</th><th scope="col">구분 / 근거</th></tr></thead>
          <tbody>{shownCandidates.map(c => {
            const selected = selection[c.id] !== undefined;
            const description = c.description || c.counterparty_text || "은행거래";
            return <tr key={c.id} className={selected ? "review-candidate-selected" : undefined}>
              <td><input type="checkbox" aria-label={`${description} ${minute(c.trans_at)} 선택`} disabled={busy} checked={selected} onChange={e => setSelection(previous => {
                const next = { ...previous };
                if (e.target.checked) next[c.id] = Number(c.available);
                else delete next[c.id];
                return next;
              })} /></td>
              <td>{minute(c.trans_at)}</td>
              <td><strong>{description}</strong><small>{c.account_name}</small></td>
              <td className="allocation-cell">
                <div className="available-amount">{money(c.available)}</div>
                {selected && (editingAmount === c.id ? <label className="allocation-edit">
                  반영 금액(원)
                  <input autoFocus aria-label={description+" 반영 금액"} type="text" inputMode="numeric"
                    value={selection[c.id] ? selection[c.id].toLocaleString("ko-KR") : ""}
                    onFocus={event=>event.currentTarget.select()}
                    onChange={event=>{
                      const digits=event.target.value.replaceAll(",", "");
                      if (/^\d{0,15}$/.test(digits)) setSelection(previous=>({...previous,[c.id]:Number(digits)}));
                    }}
                    onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();setEditingAmount(null);}}}
                    onBlur={()=>setEditingAmount(null)} disabled={busy}/>
                </label> : <button type="button" className="allocation-change" disabled={busy}
                  aria-label={description+" 반영 금액 수정"} onClick={()=>setEditingAmount(c.id)}>
                  {selection[c.id] === Number(c.available) ? "금액 조정" : "반영 "+money(selection[c.id])}
                </button>)}
              </td>
              <td>{c.reversal ? "반환·취소 방향" : matchesAmount(c) ? "금액 일치" : c.recommended ? "자동 추천 · 확인 대기" : "직접 확인"}<small>{connectionReason(c.reason)}</small></td>
            </tr>;
          })}</tbody>
        </AccountingRecordTable>
      </div>
    }
    {!current.execution_confirmed && valid && data.isSuccess && !data.isFetching && shownCandidates.length === 0 &&
      <div className="review-match-empty" role="status">
        <strong>{keyword ? "검색 조건에 맞는 거래가 없습니다." : showAll ? "연결할 거래가 없습니다." : "조건에 맞는 추천 거래가 없습니다."}</strong>
        {!keyword && <p>{showAll ? "조회 기간을 확인해주세요." : "전체 거래 찾기에서 기간을 지정해 거래를 선택하세요."}</p>}
      </div>}
  </>;
  const executionSubmit = <>
    <div className="cash-match-submit"><span>선택 후 연결 금액 <b>{money(net)}</b>{within && " · 정상 금액 범위"}</span>{current.execution_confirmed ? <div className="execution-action-group"><button type="button" disabled={busy || data.isFetching} onClick={() => confirm(false)}>완료 해제</button><ActionHelp label="완료 취소 도움말">연결된 거래와 반영 금액을 유지하고 완료 상태를 해제합니다. 추가 거래나 반환을 반영한 뒤 다시 완료할 수 있습니다.</ActionHelp></div> : <>{selected.length > 0 && <div className="execution-action-group"><button type="button" disabled={busy || data.isFetching || !data.data || !validSelection || !valid} onClick={() => confirm(false)}>선택 금액만 연결</button>
      <ActionHelp label="선택 금액만 연결 도움말">일부만 입금되거나 출금됐을 때 사용하세요. 선택한 금액을 연결하고 계획은 확인 대기로 둡니다. 나머지 거래까지 연결한 뒤 확인 완료를 누르세요.</ActionHelp>
    </div>}<button type="button" className="cash-create" disabled={busy || data.isFetching || !data.data || !valid || !validSelection || net <= 0 || (needsReason && !note.trim())} onClick={() => confirm(true)}>{current.direction==="IN"?"입금":"출금"} 확인 완료</button></>}</div>
  </>;
  return <form className="cash-match" aria-busy={busy} onSubmit={e => e.preventDefault()}>
    {transactionSelection}
    {!!data.data?.allocations.length && <section><h3>연결된 실제 거래</h3>{data.data.allocations.map(a => <div className="cash-allocation" key={a.id}><span>{Number(a.allocated_amount) < 0 ? "반환 · " : ""}{a.description || "은행거래"}<small>{a.account_name} · {minute(a.settled_at)}</small></span><strong>{money(a.allocated_amount)}</strong><div className="execution-action-group"><button type="button" className="execution-unlink" disabled={busy || data.isFetching} onClick={() => { if (window.confirm("이 거래의 연결과 반영 금액을 취소하고 계획을 다시 확인할까요?")) void action(`${path}/allocations/${a.id}/void`, {}, "연결을 해제했습니다. 다시 확인해주세요."); }}>이 거래 연결 취소</button><ActionHelp label="거래 연결 취소 도움말">이 은행거래와 계획의 연결을 끊고, 해당 반영 금액을 계획에서 제외합니다. 계획은 재확인 상태가 됩니다.</ActionHelp></div></div>)}</section>}
    {!current.execution_confirmed && needsReason && <fieldset className="execution-reasons" disabled={busy}>
      <legend>확인 사유</legend>
      <div className="execution-reason-options">
        {[...reviewReasons, "기타"].map(option => <label key={option}>
          <input type="radio" name="execution-reason" value={option} checked={reason === option} onChange={() => setReason(option)} />
          <span>{option}</span>
        </label>)}
      </div>
      {reason === "기타" && <label className="execution-note">기타 사유<textarea maxLength={1000} value={customReason} onChange={event => setCustomReason(event.target.value)} placeholder="확인 사유를 입력해주세요." /></label>}
    </fieldset>}
    {executionSubmit}
    <MatchRuleEditor key={plan.id} plan={plan} effectiveKeywords={ruleData?.effectiveKeywords ?? data.data?.effectiveKeywords ?? []} disabled={busy || data.isFetching || !data.data} onSave={(keywords,days)=>action(`${path}/match-rule`,{version:plan.version,keywords,days},"자동 추천 설정을 저장했습니다.","PUT")} />
    {current.execution_confirmed && <p>추가 거래나 반환을 연결하려면 먼저 완료를 해제하세요.</p>}{needsReason && <p className="cash-muted">정상 범위 밖이어도 사유를 남기고 완료할 수 있습니다.</p>}{!validSelection && <p className="cash-error">반영 금액은 각 거래의 미연결 금액 이내 정수로 입력해주세요.</p>}{error && <p role="alert" className="cash-error">{error}</p>}{notice && <p role="status" className="cash-notice">{notice}</p>}
  </form>;
}
