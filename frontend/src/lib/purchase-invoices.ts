import type { LedgerRow } from "./counterparty-ledger";

export type PurchaseInvoice = LedgerRow & {
  bank_date: string | null;
  bank_description: string | null;
  bank_amount: number | null;
  bank_account_name: string | null;
  bank_account_masked: string | null;
};

export function purchaseDescription(row: Pick<LedgerRow, "description" | "purchase_approval">) {
  const description = row.description?.trim() ?? "";
  const suffix = row.purchase_approval ? ` · ${row.purchase_approval}` : "";
  return (suffix && description.endsWith(suffix) ? description.slice(0, -suffix.length) : description) || "—";
}
