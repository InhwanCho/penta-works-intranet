"use client";

import { useAccountingStep } from "./use-accounting-step";
import { AccountingRecordTable } from "./accounting-record-table";
import { useState } from "react";
import { api } from "@/lib/api";
import { minute } from "@/lib/accounting-format";
import { cashMoney as money, seoulToday, shiftMonth } from "@/lib/cash-planning";
import { useApiQuery } from "@/lib/use-api-query";
import { AccountingMonthNavigation } from "./accounting-month-navigation";
import { BankExecutionReview } from "./bank-execution-review";
import { TableColumnFilter, emptyColumnFilter, type ColumnFilterValue } from "./table-column-filter";
import { CashDialog } from "./cash-dialog";
import { AccountingLoader } from "./loading-indicator";

type Rule = { id: number; vendorName: string; memoPrefix: string; active: boolean; version: number };
type Entry = {
  id: number; vendorName: string; description: string; paidAt: string; account: string;
  amount: number; workDate?: string; suggested: boolean; status: "pending" | "reviewed" | "linked"; note?: string;
};
const rulePath = "/accounting/vendor-work/rules";
const labels = { pending: "확인 대기", reviewed: "확인 완료", linked: "계획 연결" };

export function VendorWorkTracking({ active = true }: {active?: boolean}) {
  const [vendor, setVendor] = useState(emptyColumnFilter);
  const [workDate, setWorkDate] = useState(emptyColumnFilter);
  const [paidDate, setPaidDate] = useState(emptyColumnFilter);
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState(emptyColumnFilter);
  const [page, setPage] = useState(1);
  const [manage, setManage] = useAccountingStep(false);
  const [review, setReview] = useAccountingStep<Entry | null>(null);
  const rules = useApiQuery<Rule[]>(rulePath, active);
  const query = new URLSearchParams({ month, page: String(page) });
  if (vendor.selected !== null) query.set("ruleIds", vendor.selected.join(",") || "0");
  if (status.selected !== null) query.set("states", status.selected.join(",") || "NONE");
  if (workDate.from) query.set("workFrom", workDate.from);
  if (workDate.to) query.set("workTo", workDate.to);
  if (paidDate.from) query.set("paidFrom", paidDate.from);
  if (paidDate.to) query.set("paidTo", paidDate.to);
  if (workDate.sort) query.set("order", workDate.sort === "asc" ? "workAsc" : "workDesc");
  if (paidDate.sort) query.set("order", paidDate.sort === "asc" ? "paidAsc" : "paidDesc");

  function changeMonth(next: string) {
    setMonth(next);
    if (next) setWorkDate(previous => ({ ...previous, from: "", to: "" }));
    setPage(1);
  }

  function moveMonth(offset: -1 | 1) {
    const anchor = month || (workDate.to || workDate.from || seoulToday()).slice(0, 7);
    changeMonth(shiftMonth(anchor, offset));
  }

  function changeWorkDate(next: ColumnFilterValue) {
    setWorkDate(next);
    if (next.from || next.to) setMonth("");
    if (next.sort) setPaidDate(previous => ({ ...previous, sort: "" }));
    setPage(1);
  }

  function changePaidDate(next: ColumnFilterValue) {
    setPaidDate(next);
    if (next.sort) setWorkDate(previous => ({ ...previous, sort: "" }));
    setPage(1);
  }

  const vendorOptions = rules.data?.map(rule => ({ value: String(rule.id), label: rule.vendorName + (rule.active ? "" : " (사용 중지)") })) ?? [];
  const activeVendors = rules.data?.filter(rule => rule.active).map(rule => String(rule.id)) ?? [];
  const stateOptions = Object.entries(labels).map(([value, label]) => ({ value, label }));
  const data = useApiQuery<{ rows: Entry[]; total: number }>(`/accounting/vendor-work?${query}`, active);
  const entries = data.data?.rows ?? [];

  return <>
    <div className="accounting-filter-bar accounting-filter-spaced">
      <AccountingMonthNavigation label="작업월 이동" onMove={moveMonth}>
        <label>작업월<input type="month" value={month} onChange={event => changeMonth(event.target.value)} /></label>
      </AccountingMonthNavigation>
      {month && <button type="button" onClick={() => changeMonth("")}>전체 작업월</button>}
      <button type="button" className="cash-create" onClick={() => setManage(true)}>추적 업체 관리</button>
    </div>
    {rules.isError && <p className="cash-error" role="alert">{rules.error.message}</p>}
    {data.isError && <p className="cash-error" role="alert">{data.error.message}</p>}
    <>
      <div className="cash-table-scroll" role="region" aria-label="업체별 작업·배송비 목록" tabIndex={0}>
        <AccountingRecordTable primary={[0,1,4,5]} className="cash-table">
          <thead><tr>
            <th scope="col"><TableColumnFilter label="업체" value={vendor} options={vendorOptions} defaultSelected={activeVendors}
              onChange={next => { setVendor(next); setPage(1); }} /></th>
            <th scope="col"><TableColumnFilter label="작업·배송일" value={workDate} dates options={[]} onChange={changeWorkDate} /></th>
            <th scope="col"><TableColumnFilter label="실제 출금일" value={paidDate} dates options={[]} onChange={changePaidDate} /></th>
            <th scope="col">적요 / 계좌</th><th scope="col" className="number">출금액</th><th scope="col"><TableColumnFilter label="확인 상태" value={status} options={stateOptions}
              onChange={next => { setStatus(next); setPage(1); }} /></th><th scope="col">거래</th>
          </tr></thead>
          <tbody>{entries.map(entry => <tr key={entry.id}>
            <td><strong>{entry.vendorName}</strong></td>
            <td>{entry.workDate ?? (entry.status === "pending" ? "미입력" : "—")}{entry.suggested && <small>적요 기준</small>}</td>
            <td>{minute(entry.paidAt)}</td>
            <td>{entry.description}<small>{entry.account}</small>{entry.note && <small className="cash-memo">{entry.note}</small>}</td>
            <td className="number">{money(entry.amount)}</td><td>{labels[entry.status]}</td>
            <td><button type="button" onClick={() => setReview(entry)}>{entry.status === "pending" ? (entry.workDate ? "거래 확인" : "작업일 입력") : "거래 보기"}</button></td>
          </tr>)}
          {data.isPending && <tr><td colSpan={7}><AccountingLoader /></td></tr>}
          {data.isSuccess && !entries.length && <tr><td colSpan={7}><p className="cash-empty">조건에 맞는 업체 거래가 없습니다.</p></td></tr>}</tbody>
        </AccountingRecordTable>
      </div>
      {data.data && (data.data.total > 50 || page > 1) && <div className="cash-actions list-pagination">
        <button type="button" disabled={page === 1 || data.isFetching} onClick={() => setPage(value => value - 1)}>이전</button>
        <span>{page} / {Math.ceil(data.data.total / 50)}</span>
        <button type="button" disabled={page * 50 >= data.data.total || data.isFetching} onClick={() => setPage(value => value + 1)}>다음</button>
      </div>}
    </>
    {manage && <CashDialog title="추적 업체 관리" wide onClose={() => setManage(false)}>
      {rules.isPending ? <AccountingLoader /> : rules.isError ? <p role="alert" className="cash-error">{rules.error.message}</p>
        : <VendorRuleManagement rules={rules.data ?? []} />}
    </CashDialog>}
    {review && <CashDialog title="은행거래 연결·확인" wide onClose={() => setReview(null)}>
      <BankExecutionReview enterWorkDate={!review.workDate && review.status === "pending"} key={review.id} id={review.id} date={review.paidAt.slice(0, 10)} onCompleted={() => setReview(null)} />
    </CashDialog>}
  </>;
}

function VendorRuleManagement({ rules }: { rules: Rule[] }) {
  const [editing, setEditing] = useState<Rule | null>(null);
  const [name, setName] = useState("");
  const [prefix, setPrefix] = useState("");
  const [active, setActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function select(rule: Rule | null) {
    setEditing(rule);
    setName(rule?.vendorName ?? "");
    setPrefix(rule?.memoPrefix ?? "");
    setActive(rule?.active ?? true);
    setError("");
    setNotice("");
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api(editing ? `${rulePath}/${editing.id}` : rulePath, {
        method: editing ? "PUT" : "POST",
        body: JSON.stringify({ vendorName: name, memoPrefix: prefix, active, version: editing?.version ?? 0 }),
      });
      select(null);
      setNotice("추적 업체 설정을 저장했습니다.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "추적 업체 설정을 저장하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="vendor-work-management">
    <p className="cash-muted">은행 적요에서 날짜 앞에 찍히는 이름을 등록하세요. 예를 들어 무한로지스11/22이면 무한로지스를 입력합니다. 연도가 없는 날짜는 출금일을 기준으로 당일 또는 그 이전의 가장 가까운 날짜를 제안합니다. 건승으로 시작하는 적요는 모두 건승라이프로 분류합니다. 사용 중지한 업체의 거래는 업체 필터에서 개별 조회할 수 있습니다.</p>
    <div className="cash-table-scroll" role="region" aria-label="추적 업체 목록" tabIndex={0}>
      <AccountingRecordTable primary={[0,2,3]} className="cash-table">
        <thead><tr><th scope="col">업체</th><th scope="col">은행 적요 이름</th><th scope="col">추적 상태</th><th scope="col">관리</th></tr></thead>
        <tbody>{rules.map(rule => <tr key={rule.id}>
          <td>{rule.vendorName}</td><td>{rule.memoPrefix}</td><td>{rule.active ? "사용" : "사용 중지"}</td>
          <td><button type="button" disabled={busy} onClick={() => select(rule)}>수정</button></td>
        </tr>)}</tbody>
      </AccountingRecordTable>
    </div>
    <form className="cash-match" aria-busy={busy} onSubmit={event => { event.preventDefault(); if (!busy) void save(); }}>
      <h3>{editing ? "업체 수정" : "업체 추가"}</h3>
      <div className="cash-form-grid">
        <label>업체명<input value={name} onChange={event => setName(event.target.value)} maxLength={100} required disabled={busy} /></label>
        <label>은행 적요 이름<input value={prefix} onChange={event => setPrefix(event.target.value)} maxLength={100} required disabled={busy} /></label>
        <label>추적 및 자동 입력<select value={active ? "enabled" : "disabled"} onChange={event => setActive(event.target.value === "enabled")} disabled={busy}>
          <option value="enabled">사용</option><option value="disabled">사용 중지</option>
        </select></label>
      </div>
      {error && <p className="cash-error" role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      <div className="cash-actions">{editing && <button type="button" onClick={() => select(null)} disabled={busy}>새 업체 입력</button>}
        <button type="submit" className="cash-create" disabled={busy || !name.trim() || !prefix.trim()}>{busy ? "저장 중…" : "저장"}</button>
      </div>
    </form>
  </div>;
}
