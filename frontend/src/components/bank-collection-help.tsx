import { minute } from "@/lib/accounting-format";

export type BankCollectionAccount = {
  id?: number;
  alias: string;
  last_sync_at?: string | null;
  last_sync_error?: string | null;
};

export function BankCollectionHelp({ accounts }: { accounts?: BankCollectionAccount[] }) {
  return <details className="cash-panel review-help">
    <summary>은행 수집 상태와 확인 기준</summary>
    <p>거래가 보이지 않으면 조회 기간과 계좌의 마지막 수집 시각을 확인하세요. 추천이 없어도 직접 연결할 수 있으며, 정상 금액 범위를 넘으면 사유를 남겨 완료할 수 있습니다.</p>
    {accounts?.map((account, index) => <p key={account.id ?? index}>
      {account.alias} · 마지막 수집 {account.last_sync_at ? minute(account.last_sync_at) : "기록 없음"}
      {account.last_sync_error && ` · 오류: ${account.last_sync_error}`}
    </p>)}
  </details>;
}
