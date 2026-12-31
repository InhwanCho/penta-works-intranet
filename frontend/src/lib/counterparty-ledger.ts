export type InvoiceRecommendation = { id: number; name: string; address: string | null; amount: number };
export type LedgerRow = { tax_type?:number|string; original_purchase_id?:number; purchase_id?:number; deduction_reviewed?:boolean|number; source_account?:string; id: number; purchase_approval?:string; purchase_bank_id?:number|null; invoice_id?:number|null; invoice_status?:string; nts_state?:string|null; invoice_deleted?:number|boolean; invoice_link_saved?: number | boolean; date: string; counterparty: string; kind: string; description: string; amount: number; vat: number; deductible: boolean | number; version: number };
export function vatTotals(rows: LedgerRow[]) {
  const sales = rows.filter(r => r.kind === "SALE").reduce((s,r) => s + Number(r.vat),0);
  const purchases = rows.filter(r => r.kind === "PURCHASE" && !!Number(r.deductible) && ![2,3].includes(Number(r.tax_type))).reduce((s,r) => s + Number(r.vat),0);
  return { sales, purchases, net: sales - purchases };
}
export function ledgerAmounts(row: LedgerRow, mode: string) {
  return { debit: row.kind === (mode === "sales" ? "SALE" : "PAYMENT") ? Number(row.amount) : 0, credit: row.kind === (mode === "sales" ? "RECEIPT" : "PURCHASE") ? Number(row.amount) : 0 };
}

export function vatBreakdown(rows:LedgerRow[]){
 const result={taxable:0,exempt:0,zero:0,pending:0,blocked:0,unknown:0};
 for(const r of rows){
  if(r.kind!=="PURCHASE")continue;
  const supply=Number(r.amount)-Number(r.vat);
  if(Number(r.tax_type)===3)result.exempt+=supply;
  else if(Number(r.tax_type)===2)result.zero+=supply;
  else if(Number(r.tax_type)===1||Number(r.vat)){
   result.taxable+=supply;
   if(!Number(r.deductible)){
    if(r.purchase_approval&&!Number(r.deduction_reviewed))result.pending+=Number(r.vat);
    else result.blocked+=Number(r.vat);
   }
  }else result.unknown+=supply;
 }
 return result;
}
