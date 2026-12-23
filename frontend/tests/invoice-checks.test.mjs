import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source=readFileSync(new URL('../src/lib/invoice-checks.ts', import.meta.url),'utf8');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2020}}).outputText;
const {customerIssues,manualSelections,duplicateGroups}=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const customer={corpNum:'1234567891',corpName:'예시 병원',ceoName:'대표',addr:'인천광역시 남동구 예시로 100',bizType:'서비스',bizClass:'의료',contactName:'담당',email:'test@example.invalid'};
test('issue requires every recipient field, including a nonblank contact',()=>{
  assert.deepEqual(customerIssues(customer),{});
  for(const key of Object.keys(customer)) assert.ok(customerIssues({...customer,[key]:'  '})[key]);
  for(const [key,value] of Object.entries({corpNum:'1234567890',taxRegId:'123',addr:'주소',email:'ab@c'}))
    assert.ok(customerIssues({...customer,[key]:value})[key]);
  assert.ok(customerIssues(customer,customer.corpNum).corpNum);
});
const row=(id,changes={},amount=100,name='MR 유지보수료 외 11월')=>({id,total_amount:amount,document:{customer:{...customer,...changes},items:[{name}]}});
test('all duplicates require explicit selection even when another row is registered',()=>{
  const flagged=manualSelections([row(1),row(2,{corpNum:'9876543210',corpName:'예시병원'}),{...row(3,{corpName:'다른 명칭'}),registered:true},row(4,{},200)]);
  assert.deepEqual([...flagged.keys()],[1,2,3]);
});
test('one-off, mixed and unknown purchases stay out of bulk selection',()=>{
  const mixed=row(3,{},300);
  mixed.document.items.push({name:'장비 매각'});
  const flagged=manualSelections([row(1),row(2,{},200,'업무차량 판매 외'),mixed,row(4,{},400,'기타')]);
  assert.deepEqual([...flagged.keys()],[2,3,4]);
});

test('overlapping name and number matches render once, separately for each amount',()=>{
  const rows=[row(1,{corpName:'다른 상호'}),row(2),row(3,{corpName:'예시병원',corpNum:'9876543210'}),
    row(4,{},200),row(5,{},200),row(6,{},300)];
  assert.deepEqual(duplicateGroups(rows).map(group=>group.map(r=>r.id)),[[1,2,3],[4,5]]);
  assert.deepEqual([...manualSelections(rows).keys()],[1,2,3,4,5]);
});
test('empty identities never group by amount alone',()=>{
  const empty={corpNum:'',corpName:' '};
  assert.deepEqual(duplicateGroups([row(1,empty),row(2,empty)]),[]);
});
