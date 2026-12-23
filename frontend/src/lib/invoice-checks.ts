import type { Party, InvoiceDocument } from "./tax-invoices";

export function validNumber(value: string) {
  if (!/^\d{10}$/.test(value) || /^(\d)\1+$/.test(value)) return false;
  const sum = [1,3,7,1,3,7,1,3,5,1].reduce((n,w,i)=>n+w*Number(value[i]),0);
  return (sum + Math.floor(Number(value[8])*5/10)) % 10 === 0;
}

// Mirror TaxInvoiceDocument.validate(true) before a draft can be persisted.
export function customerIssues(c: Party, issuerNumber?: string) {
  const issues: Partial<Record<keyof Party,string>> = {};
  const number = c.corpNum?.trim();
  if (!number) issues.corpNum="사업자번호";
  else if (!validNumber(number)) issues.corpNum="사업자번호 오류";
  else if (number===issuerNumber) issues.corpNum="공급자와 동일한 사업자번호";
  if (c.taxRegId?.trim() && !/^\d{4}$/.test(c.taxRegId.trim())) issues.taxRegId="종사업장 번호 4자리";
  if (!c.corpName?.trim()) issues.corpName="상호";
  if (!c.ceoName?.trim()) issues.ceoName="대표자";
  if ((c.addr?.trim().length || 0)<10) issues.addr="상세 주소 10자 이상";
  if (!c.bizType?.trim()) issues.bizType="업태";
  if (!c.bizClass?.trim()) issues.bizClass="종목";
  if (!c.contactName?.trim()) issues.contactName="담당자";
  if (!c.email?.trim()) issues.email="이메일";
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) issues.email="이메일 형식";
  return issues;
}

type Candidate = {id:number;document:InvoiceDocument;total_amount:number};
export function duplicateGroups<T extends Candidate>(rows: T[]) {
  // Group before filtering or searching, including rows already registered.
  const groups = new Map<string,T[]>();
  const keys = (r:Candidate) => {
    const c=r.document.customer;
    return [c.corpNum?.replace(/\D/g,""), c.corpName?.replace(/\s/g,"").toLowerCase()]
      .map((v,i)=>v ? [i,v,r.total_amount].join(":") : "").filter(Boolean);
  };
  for(const row of rows) for(const k of keys(row)) {
    if(!groups.has(k)) groups.set(k,[]);
    groups.get(k)!.push(row);
  }
  // A name match and a number match can overlap. Each invoice belongs to one row.
  const visited=new Set<number>();
  const result:T[][]=[];
  for(const row of rows){
    if(visited.has(row.id)) continue;
    const group=[row];
    visited.add(row.id);
    for(const member of group) for(const key of keys(member)){
      for(const other of groups.get(key)??[]){
        if(visited.has(other.id)) continue;
        visited.add(other.id);
        group.push(other);
      }
      groups.delete(key);
    }
    if(group.length>1) result.push(group);
  }
  return result;
}

export function manualSelections(rows: Candidate[], groups: Candidate[][]=duplicateGroups(rows)) {
  const duplicates=new Set(groups.flat().map(r=>r.id));
  const manual = new Map<number,string>();
  const once = /일회성|일시불|단발|매각|판매|양도|처분|구입|설치비|수리비|공사비|납품|중고|출장비|부품비/;
  const periodic = /유지보수|매월|정기|월정액|월사용료|월이용료|월임대료|월세|렌탈료|구독료|관리비|월회비/;
  for(const row of rows) {
    const reasons:string[]=[];
    if(duplicates.has(row.id)) reasons.push("중복 의심");
    const {items,remark}=row.document;
    const names=items.map(i=>(i.name||"").replace(/\s/g,""));
    if(once.test([remark,...items.map(i=>i.note),...names].join(" ").replace(/\s/g,""))) reasons.push("일회성 의심");
    else if(!names.length || !names.every(name=>periodic.test(name))) reasons.push("정기 여부 확인");
    if(reasons.length) manual.set(row.id,reasons.join(" · "));
  }
  return manual;
}
