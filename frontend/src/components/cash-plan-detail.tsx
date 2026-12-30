"use client";
import { useState, type ReactNode } from "react";
import { cashMoney, planStatus, seoulToday, shiftDate, type CashAccount, type CashPlan, type UndatedPlan } from "@/lib/cash-planning";
import { useApiQuery } from "@/lib/use-api-query";
import Link from "next/link";
import {documentPath} from "./accounting-links";
import { ExecutionEditor } from "./execution-editor";
import { PlanEditor } from "./cash-workspace";

type Props = {
  plan: CashPlan | UndatedPlan;
  accounts?: CashAccount[];
  initialTab?: "confirm" | "info";
  transaction?: { id: number; available: number; trans_at: string };
  focusTransactionDate?: boolean;
  onBack?: () => void;
  backLabel?: string;
  onSaved: (message: string) => void;
  children?: ReactNode;
};

export function CashPlanDetail({ plan, accounts, initialTab, transaction, focusTransactionDate = false,
  onBack, backLabel, onSaved, children }: Props) {
  const today = seoulToday();
  const date = plan.planned_date ?? today;
  const [tab, setTab] = useState(initialTab ?? (plan.execution_confirmed || date <= shiftDate(today, plan.match_days ?? 10) ? "confirm" : "info"));
  const info = useApiQuery<{plan: CashPlan | UndatedPlan}>(`/accounting/cash/plans/${plan.id}/match-rule`);
  const current = info.data?.plan ?? plan;
  const canConfirm = current.planned_date !== null && current.status !== "VOID";
  const viewingInfo = tab === "info" || !canConfirm;
  const accountData = useApiQuery<{accounts: CashAccount[]}>(`/accounting/cash?from=${date}&to=${date}&view=overview&includeEarlier=false`, !accounts && viewingInfo);
  const flow = current.direction === "IN" ? "입금" : "출금";
  const settled = Number(current.settled);
  function isSaving(button: HTMLButtonElement) {
    return !!button.closest("dialog")?.querySelector('form[aria-busy="true"]');
  }
  const difference = settled - Number(current.amount);
  return <div className="plan-detail-sheet">
    {onBack && <button type="button" onClick={e=>{if (!isSaving(e.currentTarget)) onBack();}}>← {backLabel}</button>}
    <h3>{current.title}</h3>
    {(current.invoice_id||current.purchase_id)&&<p><Link target="_blank" href={documentPath(current.direction,(current.invoice_id||current.purchase_id)!)}>세금계산서 #{current.invoice_id||current.purchase_id} ↗</Link> · {current.remaining>0?settled>0?"부분 정산":"정산 대기":"정산 완료"}</p>}
    <p>{current.planned_date ?? "날짜 미정"} · {current.account_name || "계좌 미지정"} · {current.status === "VOID" ? "취소" : current.planned_date ? planStatus(current as CashPlan) : "예정"}</p>
    <dl><div><dt>예정 금액</dt><dd>{Number(current.amount) ? cashMoney(current.amount) : "미정"}</dd></div>
      <div><dt>연결된 {flow}액</dt><dd>{cashMoney(settled)}</dd></div>
      <div><dt>예정 대비 차액</dt><dd>{settled && Number(current.amount) ? cashMoney(difference) : "—"}</dd></div></dl>
    <div className="plan-detail-tabs" aria-label="입출금 상세 보기">
      <button type="button" aria-pressed={!viewingInfo} disabled={!canConfirm} onClick={e=>{if (!isSaving(e.currentTarget)) setTab("confirm");}}>{flow} 확인</button>
      <button type="button" aria-pressed={viewingInfo} onClick={e=>{if (!isSaving(e.currentTarget)) setTab("info");}}>계획 정보</button>
    </div>
    {canConfirm && current.planned_date && <div hidden={viewingInfo}>
      <ExecutionEditor plan={current as CashPlan} initialTransaction={transaction} focusInitialDate={focusTransactionDate}
        onCompleted={()=>onSaved(flow+" 확인을 완료했습니다.")}/>{children}
    </div>}
    <div hidden={!viewingInfo}>{accounts || accountData.data ? <PlanEditor key={JSON.stringify([current.id,current.title,current.planned_date,current.amount,current.account_id,current.direction,current.counterparty_name,current.category_name,current.memo,current.certainty,current.contract_end_date,current.status])} plan={current}
      accounts={accounts ?? accountData.data!.accounts} bill={!!current.card_issuer} date={date} onSaved={onSaved}/>
      : <p role="status">{accountData.isError ? accountData.error.message : "계좌를 불러오는 중…"}</p>}</div>
  </div>;
}
