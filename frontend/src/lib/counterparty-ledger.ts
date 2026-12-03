export type InvoiceRecommendation = { id: number; name: string; address: string | null; amount: number };
export type LedgerRow = { source_account?:string; id: number; purchase_approval?:string; purchase_bank_id?:number|null; invoice_id?:number|null; invoice_status?:string; nts_state?:string|null; invoice_deleted?:number|boolean; invoice_link_saved?: number | boolean; date: string; counterparty: string; kind: string; description: string; amount: number; vat: number; deductible: boolean | number; version: number };
export function vatTotals(rows: LedgerRow[]) {
  const sales = rows.filter(r => r.kind === "SALE").reduce((s,r) => s + Number(r.vat),0);
  const purchases = rows.filter(r => r.kind === "PURCHASE" && Boolean(r.deductible)).reduce((s,r) => s + Number(r.vat),0);
  return { sales, purchases, net: sales - purchases };
}
export function ledgerAmounts(row: LedgerRow, mode: string) {
  return { debit: row.kind === (mode === "sales" ? "SALE" : "PAYMENT") ? Number(row.amount) : 0, credit: row.kind === (mode === "sales" ? "RECEIPT" : "PURCHASE") ? Number(row.amount) : 0 };
}
