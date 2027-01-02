"use client";
import {useState} from "react";
import Link from "next/link";
import {useQueryClient} from "@tanstack/react-query";
import {api} from "@/lib/api";
import {useApiQuery} from "@/lib/use-api-query";
import {profit,taxLabel,type Doc} from "@/lib/equipment";
import "./equipment.css";

type Item={id:number;title:string;quote:number|null;sale_type:number;version:number};
const base="/accounting/equipment";
const blank={id:0,title:"",quote:null,sale_type:1,version:0};
const money=(n:number|null)=>n===null?"—":Number(n).toLocaleString("ko-KR")+"원";
const clean=(s:string)=>s.replaceAll(/\s/g,"").replaceAll("샌텀","센텀").toLowerCase();
export function Equipment(){
 const q=useApiQuery<{items:Item[];documents:Doc[]}>(base);
 const [selected,pick]=useState<number>();
 if(!q.data)return <p>{q.error?.message||"장비를 불러오는 중…"}</p>;
 const {items,documents}=q.data;
 const item=items.find(i=>i.id===selected)??(selected===0?blank:items[0]??blank);
 return <section className="eqdesk accounting-office cash-workspace">
 <header className="cash-page-heading"><h1>장비별 손익</h1>
 <button className="cash-create" onClick={()=>pick(0)}>＋ 장비 추가</button></header>
 <div className="accounting-filter-bar"><label>장비 선택
 <select aria-label="장비 선택" value={item.id} onChange={e=>pick(+e.target.value)}>
 {items.map(i=><option key={i.id} value={i.id}>{i.title}</option>)}<option value={0}>새 장비 등록</option></select>
 </label></div>
 <Editor key={item.id+"-"+item.version} item={item} docs={documents} pick={pick}/></section>;
}
function Editor({item,docs,pick}:{item:Item;docs:Doc[];pick:(id:number)=>void}){
 const [title,name]=useState(item.title),[price,change]=useState(String(item.quote??"")),[type,setType]=useState(Number(item.sale_type));
 const [search,find]=useState(""),[category,set]=useState("장비 매입"),[busy,wait]=useState(false),[error,report]=useState("");
 const client=useQueryClient();
 const rows=docs.filter(d=>d.equipment_id===item.id);
 const quote=price?Number(price):null;
 const m=profit(rows,quote,type);
 const dirty=title!==item.title||price!==String(item.quote??"")||type!==Number(item.sale_type);
 async function submit(action:string,d?:Doc){
   wait(true);report("");
   try{
    const res=await api<{id:number}>(base,{method:"POST",body:JSON.stringify({id:item.id,version:item.version,title,quote,saleType:type,action,direction:d?.direction,doc:d?.id,category:action==="link"?category:d?.category})});
    await client.invalidateQueries();pick(res.id);
   }catch(e){report((e as Error).message);}finally{wait(false);}
 }
 const match=(d:Doc)=>clean(d.party+" "+d.item).includes(clean(search));
 const suggest=(d:Doc)=>clean(title).includes("수원센텀")&&clean(d.item||"").includes("센텀병원");
 const options=docs.filter(d=>!d.equipment_id&&d.direction===(category==="매출"?"IN":"OUT")&&match(d)).sort((a,b)=>Number(suggest(b))-Number(suggest(a)));
 function table(list:Doc[],linked:boolean){
 return <div className="eqscroll"><table className="cash-table"><thead><tr>{["작성일","구분","거래처 · 품목","세무 구분","합계","작업"].map(h=><th key={h}>{h}</th>)}</tr></thead><tbody>
 {list.map(d=><tr key={d.direction+d.id}><td>{d.day}</td><td>{linked?d.category:suggest(d)?"추천 후보":d.direction==="IN"?"매출":"매입"}</td>
 <td><Link href={"/accounting/tax-invoices/"+(d.direction==="OUT"?"purchases/":"")+d.id}>{d.party}</Link><small>{d.item?.split(" · 20")[0]}</small></td>
 <td>{taxLabel(d.tax_type)}{d.direction==="OUT"&&!!Number(d.vat)&&<small>{Number(d.deductible)?"공제":Number(d.deduction_reviewed)?"불공제":"공제 미확인"}</small>}</td>
 <td className="number">{money(d.amount)}</td><td><button disabled={busy||dirty} onClick={()=>submit(linked?"unlink":"link",d)}>{linked?"연결 해제":"연결"}</button></td></tr>)}
 </tbody></table>{!list.length&&<p>{linked?"연결된 증빙이 없습니다.":"일치하는 미연결 증빙이 없습니다."}</p>}</div>;
 }
 return <><form onSubmit={e=>{e.preventDefault();void submit("save");}}>
 <label>장비명<input required maxLength={160} value={title} onChange={e=>name(e.target.value)}/></label>
 <label>예상 판매가 (부가세 포함 · 원)<input inputMode="numeric" placeholder="미정" value={price?Number(price).toLocaleString("ko-KR"):""} onChange={e=>change(e.target.value.replace(/\D/g,"").slice(0,15))}/></label>
 <label>예상 매출 구분<select value={type} onChange={e=>setType(+e.target.value)}><option value={1}>과세 10%</option><option value={2}>영세율</option><option value={3}>면세</option></select></label>
 <button className="primary" disabled={busy||!dirty||!title.trim()}>저장</button></form>
 {error&&<p role="alert">{error}</p>}
 {!!item.id&&<><div className="eqmetrics">{Object.entries({"총원가":m.cost,"손익분기 판매가 (세금 포함)":m.breakEven,"예상 매출세액":m.tax,"예상 손익":m.expected,"실제 매출 공급가액":m.actual===null?null:m.sales,"실제 손익":m.actual}).map(([k,v])=><div key={k}>{k}<strong style={{color:v!==null&&v<0?"#b42318":undefined}}>{money(v)}</strong></div>)}</div>
 <p>연결한 증빙 기준입니다. 매출에서 부가세를 제외하고, 원가에서는 공제가 확인된 매입세액만 차감합니다. {m.pending>0&&"공제 미확인 "+m.pending+"건은 세액 포함."} {dirty&&"증빙을 연결하기 전에 변경사항을 저장하세요."}</p>
 <h3>연결된 매입 · 매출</h3>{table(rows,true)}
 <header><h3>증빙 추가</h3><select aria-label="비용 또는 매출 구분" value={category} onChange={e=>set(e.target.value)}>{["장비 매입","철거비","운송비","수리비","설치비","기타","매출"].map(c=><option key={c}>{c}</option>)}</select>
 <input placeholder="거래처 · 품목 검색" value={search} onChange={e=>find(e.target.value)}/></header>{table(options,false)}</>}
 </>;
}
