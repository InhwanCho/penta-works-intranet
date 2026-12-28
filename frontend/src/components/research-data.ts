import { api, upload } from "@/lib/api";
import { photoPdf } from "./file-picker";
export const base = "/research-notes";
export const filesBase = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1").replace(/\/$/, "");
export type Actor = { id: number; name: string; role: string };
export type Project = {
  id: number;
  version: number;
  name: string;
  goal: string;
  members: string;
  starts?: string;
  ends?: string;
  status: string;
  ownerId: number;
};
export type Topic = { id: number; projectId: number; name: string; goal: string; owner: string };
export type Doc = { id: number; projectId?: number; expenseId?: number; name: string; kind: string };
export type Item = { name: string; quantity: number; amount: number };
export type Expense = {
  cardTransactionId?: number | null;
  id: number;
  topicId: number;
  purchased: string;
  vendor: string;
  purpose: string;
  overseas: boolean;
  items: string;
  amount: number;
  deduction: string;
  status: string;
  author: string;
  authorId: number;
  version: number;
  editedAt: string;
  editedBy: string;
};
export type Workspace = { projects: Project[]; topics: Topic[]; expenses: Expense[]; documents: Doc[] };
export const today = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());
export const money = (n: number) => n.toLocaleString("ko-KR");
export const itemsOf = (e: Expense): Item[] => JSON.parse(e.items);
export const sum = (rows: Expense[]) => rows.reduce((s, e) => s + e.amount, 0);
export const accepts = photoPdf + ",.xlsx,.csv";
export async function uploadResearch(f: File) {
  if (!/\.(csv|xlsx)$/i.test(f.name)) return upload(f);
  const body = new FormData();
  body.append(
    "file",
    f.slice(
      0,
      f.size,
      /\.csv$/i.test(f.name) ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
    f.name,
  );
  return api<{ id: number }>("/files", { method: "POST", body });
}
export function proofKinds(overseas: boolean, kinds: string[]) {
  if (!overseas) return ["영수증"];
  const substitute = kinds.includes("주문내역서") && !kinds.includes("인보이스");
  return ["영수증", substitute ? "주문내역서" : "인보이스"];
}
export function missing(e: Expense, docs: Doc[]) {
  const kinds = docs.filter((f) => f.expenseId === e.id).map((f) => f.kind);
  return proofKinds(!!e.overseas, kinds).filter((k) => !kinds.includes(k));
}
export function exportLedger(data: Workspace, rows: Expense[]) {
  const table: (string | number)[][] = [
    [
      "구매일",
      "과제",
      "연구 주제",
      "거래처",
      "품목",
      "수량",
      "금액(원)",
      "사용 목적",
      "구분",
      "공제 여부",
      "청구 상태",
      "신청자",
      "증빙",
      "누락",
      "지출번호",
    ],
  ];
  for (const e of rows) {
    const t = data.topics.find((t) => t.id === e.topicId)!;
    const project = data.projects.find((p) => p.id === t.projectId)!;
    for (const item of itemsOf(e))
      table.push([
        e.purchased,
        project.name,
        t.name,
        e.vendor,
        item.name,
        item.quantity,
        item.amount || "미정",
        e.purpose,
        e.overseas ? "해외" : "국내",
        e.deduction,
        e.status,
        e.author,
        data.documents
          .filter((f) => f.expenseId === e.id)
          .map((f) => f.name)
          .join(" / "),
        missing(e, data.documents).join(", "),
        e.id,
      ]);
  }
  table.push(["합계", "", "", "", "", "", sum(rows)]);
  const csv = table
    .map((row) =>
      row
        .map((x) =>
          typeof x === "number"
            ? x
            : '"' +
              String(x)
                .replace(/^(?=\s*[=+@-])/, "'")
                .replaceAll('"', '""') +
              '"',
        )
        .join(","),
    )
    .join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
  a.download = "연구비_지출명세서_" + today() + ".csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export function shiftMonth(month: string, offset: number) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}
