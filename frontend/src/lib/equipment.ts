export type Doc={id:number;direction:string;day:string;party:string;item:string;amount:number;vat:number;tax_type:number;deductible:number;deduction_reviewed:number;equipment_id:number|null;category:string};
export function profit(rows:Doc[],quote:number|null,type:number){
 let cost=0,sales=0,pending=0,sold=false;
 for(const d of rows){
   if(d.direction==="IN"){sold=true;sales+=Number(d.amount)-Number(d.vat);}
   else{
     const credit=Number(d.tax_type)===1&&Number(d.deductible);
     cost+=Number(d.amount)-(credit?Number(d.vat):0);
     if(Number(d.vat)&&!credit&&!Number(d.deduction_reviewed))pending++;
   }
 }
 const tax=quote==null?null:type===1?Math.round(quote/11):0;
 return {cost,pending,sales,actual:sold?sales-cost:null,breakEven:cost+(type===1?Math.round(cost/10):0),tax,expected:quote==null?null:quote-Number(tax)-cost};
}
export function taxLabel(type:unknown){
 return ["유형 미확인","과세","영세율","면세 · 전자계산서"][Number(type)||0];
}
