import { emptyParty, type Invoice, type Party } from "./tax-invoices";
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

// Imported purchases currently contain a supplier name and aggregate item amounts.
// Leave unrecorded party/item fields blank rather than inventing original invoice details.
export function purchaseDocument(row: PurchaseInvoice, recipient?: Party): Invoice {
  const supply = Number(row.amount) - Number(row.vat);
  return {
    id: row.id, mgt_key: "", issuer: {...emptyParty(), corpName: row.counterparty},
    document: {writeDate: row.date, taxType: 1, purposeType: 0,
      customer: {...emptyParty(), corpName: recipient?.corpName || "펜타웍스"}, remark: "",
      items: [{date: "", name: purchaseDescription(row), specification: "", quantity: "", unitPrice: "", note: ""}]},
    historicalAmounts: [{supply, tax: Number(row.vat)}],
    status: "ISSUED", version: row.version, environment: "hometax", remote_state: null,
    nts_state: null, nts_key: row.purchase_approval || null, error_message: null,
    supply_amount: supply, tax_amount: Number(row.vat), total_amount: Number(row.amount),
    customer_name: recipient?.corpName || "펜타웍스", customer_business_no: "", write_date: row.date,
  };
}
export const purchasePaymentStatus = (row: Pick<PurchaseInvoice, "purchase_bank_id" | "bank_date" | "bank_amount">) =>
  row.purchase_bank_id && row.bank_date && row.bank_amount != null ? "출금 확인" : "출금 미확인";
