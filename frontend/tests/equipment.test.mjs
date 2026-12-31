import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = readFileSync(new URL('../src/lib/equipment.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2017 } }).outputText;
const { profit } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
test("exempt purchase and VAT inclusive quote",()=>{
 const base={direction:"OUT",amount:70000000,vat:0,tax_type:3};
 assert.equal(profit([base],70000000,1).expected,-6363636);
 assert.equal(profit([base],77000000,1).expected,0);
 assert.equal(profit([base],null,1).breakEven,77000000);
 assert.equal(profit([base],null,1).actual,null);
 assert.equal(profit([base],70000000,3).expected,0);
 const cost={direction:"OUT",amount:1100000,vat:100000,tax_type:1};
 assert.equal(profit([base,cost],null,1).cost,71100000);
 assert.equal(profit([base,{...cost,deductible:1},{direction:"IN",amount:79200000,vat:7200000}],null,1).actual,1000000);
});
test("quarter separates exempt supply and unreviewed VAT",async()=>{
 const src=readFileSync(new URL('../src/lib/counterparty-ledger.ts', import.meta.url),'utf8');
 const js=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.ESNext}}).outputText;
 const {vatTotals,vatBreakdown}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
 const cost={kind:"PURCHASE",amount:110,vat:10,tax_type:1,purchase_approval:"abc"};
 const rows=[cost,{...cost,deductible:true},{...cost,deduction_reviewed:1},{...cost,amount:70000000,vat:0,tax_type:3},{kind:"SALE",vat:100}];
 assert.deepEqual(vatTotals(rows),{sales:100,purchases:10,net:90});
 assert.deepEqual(vatBreakdown(rows),{taxable:300,zero:0,exempt:70000000,blocked:10,pending:10,unknown:0});
});
