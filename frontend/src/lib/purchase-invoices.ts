import type { Invoice, InvoiceSource } from "./tax-invoices";
import type { LedgerRow } from "./counterparty-ledger";

export type PurchaseInvoice = LedgerRow & {
  plan_paid?:number;
  card_transaction_id: number | null;
  card_date: string | null;
  card_merchant: string | null;
  card_amount: number | null;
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

export function purchaseDocument(row: PurchaseInvoice, source: InvoiceSource): Invoice {
  return {
    ...source, id: row.id, mgt_key: "", status: "ISSUED", version: row.version,
    environment: "hometax", remote_state: null, nts_state: null,
    nts_key: row.purchase_approval || null, error_message: null,
    customer_name: source.document.customer.corpName,
    customer_business_no: source.document.customer.corpNum, write_date: source.document.writeDate,
  };
}
export const purchasePaymentStatus = (row: Pick<PurchaseInvoice, "plan_paid" | "card_transaction_id" | "purchase_bank_id" | "bank_date" | "bank_amount">) =>
  row.card_transaction_id ? "카드 결제" : row.purchase_bank_id && row.bank_date && row.bank_amount != null ? "출금 확인" : Number(row.plan_paid)>0 ? "계획 지급" : "출금 미확인";
