"use client";

import { AccountingRecordTable } from "./accounting-record-table";
import { useState } from "react";
import { api } from "@/lib/api";
import { minute } from "@/lib/accounting-format";
import { cashMoney, monthBounds, seoulToday, shiftMonth } from "@/lib/cash-planning";
import { useApiQuery } from "@/lib/use-api-query";
import { AccountingMonthNavigation } from "./accounting-month-navigation";
import { AccountingLoader } from "./loading-indicator";

type Transfer = {
  withdrawal_id: number;
  deposit_id: number;
  withdrawal_at: string;
  deposit_at: string;
  withdrawal_account: string;
  deposit_account: string;
  withdrawal_memo: string;
  deposit_memo: string;
  withdrawal_amount: number;
  deposit_amount: number;
  fee: number;
  confirmed: boolean | 0 | 1;
};

const path = "/accounting/cash/transfers";

export function BankTransfers({ active }: { active: boolean }) {
  const [month, setMonth] = useState(() => seoulToday().slice(0, 7));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { from, to } = monthBounds(month);
  const data = useApiQuery<Transfer[]>(`${path}?from=${from}&to=${to}`, active);

  async function confirm(row: Transfer) {
    setBusy(true);
    setError("");
    try {
      await api(path, {
        method: "POST",
        body: JSON.stringify({ withdrawalId: row.withdrawal_id, depositId: row.deposit_id, fee: row.fee }),
      });
      await data.refetch();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "내부이체로 분류하지 못했습니다.");
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label="내부이체 내역">
    <div className="accounting-filter-bar accounting-filter-spaced">
      <AccountingMonthNavigation label="이체월 이동" onMove={offset => setMonth(value => shiftMonth(value, offset))}>
        <label>출금 기준월<input type="month" value={month} onChange={event => {
          if (/^\d{4}-(0[1-9]|1[0-2])$/.test(event.target.value)) setMonth(event.target.value);
        }} /></label>
      </AccountingMonthNavigation>
    </div>
    <p className="cash-muted">하나은행과 기업은행 간 적요가 일치하고 2분 이내에 입출금이 한 쌍으로 확인되면 자동 분류합니다. 입금 적요가 회사명인 경우 500원 수수료 차이도 인식합니다. 내부이체로 분류된 거래는 계획 외 거래에서 제외됩니다.</p>
    {error && <p role="alert" className="cash-error">{error}</p>}
    {data.isError && <p role="alert" className="cash-error">{data.error.message}</p>}
    {data.isLoading && <AccountingLoader />}
    {data.data && <div className="cash-table-scroll" role="region" aria-label="내부이체 목록" tabIndex={0}>
      <AccountingRecordTable primary={[0,1,2,5]} className="cash-table">
        <thead><tr><th scope="col">출금 계좌 / 적요</th><th scope="col">입금 계좌 / 적요</th><th scope="col" className="number">출금액</th><th scope="col" className="number">입금액</th><th scope="col" className="number">수수료</th><th scope="col">상태</th></tr></thead>
        <tbody>
          {data.data.map(row => <tr key={row.withdrawal_id}>
            <td><strong>{row.withdrawal_account}</strong><small>{minute(row.withdrawal_at)} · {row.withdrawal_memo || "—"}</small></td>
            <td><strong>{row.deposit_account}</strong><small>{minute(row.deposit_at)} · {row.deposit_memo || "—"}</small></td>
            <td className="number">{cashMoney(row.withdrawal_amount)}</td>
            <td className="number">{cashMoney(row.deposit_amount)}</td>
            <td className="number">{cashMoney(row.fee)}</td>
            <td>{row.confirmed ? "분류 완료" : <button type="button" disabled={busy || data.isFetching} onClick={() => void confirm(row)}>내부이체로 분류</button>}</td>
          </tr>)}
          {!data.data.length && <tr><td colSpan={6}><p className="cash-empty">이달에 분류된 내부이체나 확인할 후보가 없습니다.</p></td></tr>}
        </tbody>
      </AccountingRecordTable>
    </div>}
  </section>;
}
