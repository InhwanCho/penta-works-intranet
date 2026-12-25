import { useState } from "react";
import { useApiQuery } from "@/lib/use-api-query";
import { base, money, shiftMonth, today } from "./research-data";

export type CardPayment = {
  id: number;
  purchased: string;
  vendor: string;
  cardName: string;
  masked: string;
  amount: number;
  dateBasis: string;
  expenseId?: number;
};

export function CardPicker({
  initialMonth,
  choose,
  cancel,
  expenseId,
}: {
  initialMonth: string;
  choose: (payment: CardPayment) => void;
  cancel: () => void;
  expenseId?: number;
}) {
  const [month, setMonth] = useState(initialMonth || today().slice(0, 7));
  const [query, setQuery] = useState("");
  const cards = useApiQuery<CardPayment[]>(base + "/cards?month=" + month, !!month);
  const results = cards.data?.filter((c) =>
    [c.vendor, c.cardName, c.masked, c.purchased, c.amount]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase().replaceAll(",", "")),
  );
  return (
    <div className="rd-card-picker">
      <div className="rd-row">
        <button type="button" aria-label="카드 이전 달" onClick={() => setMonth(shiftMonth(month, -1))}>
          ‹
        </button>
        <input
          type="month"
          aria-label="카드 사용월"
          value={month}
          onChange={(ev) => {
            if (ev.target.value) setMonth(ev.target.value);
          }}
        />
        <button type="button" aria-label="카드 다음 달" onClick={() => setMonth(shiftMonth(month, 1))}>
          ›
        </button>
        <button type="button" className="rd-end" onClick={cancel}>
          닫기
        </button>
      </div>
      <input
        aria-label="카드내역 검색"
        type="search"
        placeholder="가맹점, 카드명, 금액 검색"
        value={query}
        onChange={(ev) => setQuery(ev.target.value)}
      />
      <div className="rd-card-options">
        {cards.error ? (
          <p role="alert">{cards.error.message}</p>
        ) : !results ? (
          <p>카드내역 조회 중…</p>
        ) : !results.length ? (
          <p>조회된 카드 결제가 없습니다.</p>
        ) : (
          results.map((c) => {
            const used = !!c.expenseId && c.expenseId !== expenseId;
            return (
              <button type="button" key={c.id} disabled={used} onClick={() => choose(c)}>
                <span>
                  {c.vendor}
                  <small>
                    {c.purchased} · {c.dateBasis} · {c.cardName} {c.masked} · #{c.id}
                  </small>
                </span>
                <b>
                  {money(c.amount)}원{used && <small>이미 연결됨</small>}
                </b>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
