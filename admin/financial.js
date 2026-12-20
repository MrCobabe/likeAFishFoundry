import { initializeAuth, onSessionExpired } from "./auth.js";

import {config as environment} from "./environment.js";
const BASE=environment.adminApi+"/admin/financial";
const KEY="foundry-"+environment.name+"-pending-external-sale";
const money=cents=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);
const channels={website:"Website",ebay:"eBay",inPerson:"In person",other:"Other"};
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Boise",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const cents=value=>{
 if(!/^\d+(?:\.\d{1,2})?$/.test(value))throw Error("Enter valid dollar amounts (up to two decimal places).");
 const [whole,fraction=""]=value.split(".");
 const n=Number(whole)*100+Number(fraction.padEnd(2,"0"));
 if(!Number.isSafeInteger(n)||n>100000000)throw Error("Amount is too large.");
 return n;
};
export {cents};
async function request(path,method="GET",body){
 const user=await initializeAuth();
 if(!user||user.expired||!user.access_token)throw Error("Session expired. Sign in again.");
 const response=await fetch(BASE+path,{method,cache:"no-store",headers:{Authorization:"Bearer "+user.access_token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const result=await response.json().catch(()=>null);
 if(!response.ok)throw Error(result?.error||"Financial API: HTTP "+response.status);
 if(!result)throw Error("Unexpected financial response.");
 return result;
}
function pending(){try{return JSON.parse(sessionStorage.getItem(KEY)||"null");}catch{return null;}}
function storePending(value){if(value)sessionStorage.setItem(KEY,JSON.stringify(value));else sessionStorage.removeItem(KEY);}
async function fingerprint(data){
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(data)));
 return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
}
export function setupFinancials(){
 const el=id=>document.getElementById(id);
 const panel=el("financial-panel"), form=el("financial-sale-form");
 let generation=0,busy=false,editing=null,loaded=false,sales=[];
 const message=text=>el("financial-message").textContent=text;
 const formMessage=text=>el("financial-form-message").textContent=text;
 const active=v=>v===generation&&!panel.hidden&&!el("dashboard").hidden;
 function lock(value){
  busy=value;
  for(const id of ["financial-close","financial-refresh","financial-year","financial-new-sale","financial-sale-fields","financial-cancel-sale","financial-clear-pending"])el(id).disabled=value;
  for(const b of el("financial-sales-body").querySelectorAll("button"))b.disabled=value;
 }
 function clear(){
  generation++;panel.hidden=true;loaded=false;sales=[];editing=null;busy=false;
  el("financial-content").hidden=true;el("financial-sales-body").replaceChildren();el("financial-chart").replaceChildren();
  form.hidden=true;form.reset();message("");formMessage("");lock(false);
 }
 onSessionExpired(clear);
 function resetForm(){
  editing=null;form.reset();form.hidden=true;formMessage("");
 }
 function openForm(sale=null){
  if(busy||!loaded)return;
  editing=sale;form.reset();form.hidden=false;
  el("financial-form-title").textContent=sale?"Edit external sale":"Record external sale";
  el("financial-sale-date").max=today();
  const year=el("financial-year").value;
  el("financial-sale-date").value=sale?.saleDate||(year===today().slice(0,4)?today():year+"-01-01");
  el("financial-sale-channel").value=sale?.channel||"ebay";
  for(const [id,key] of [["product","productRevenueCents"],["shipping","shippingRevenueCents"],["tax","taxCollectedCents"]])el("financial-sale-"+id).value=sale?(sale[key]/100).toFixed(2):id==="product"?"":"0.00";
  el("financial-sale-description").value=sale?.description||"";
  el("financial-sale-reference").value=sale?.reference||"";
  formMessage(!sale&&pending()?"An earlier submission may still be unresolved. Retry the same details, or check the recorded sales before clearing the pending submission.":"");
  el("financial-sale-date").focus();
 }
 function render(summary,result,year){
  if(summary.year!==year||result.year!==year||!Array.isArray(result.sales)||!Array.isArray(summary.months)||summary.months.length!==12||!Number.isSafeInteger(summary.annual?.grossRevenueCents))throw Error("Invalid financial overview.");
  const thresholds=summary.warningThresholds.map(t=>t.thresholdCents).sort((a,b)=>a-b),max=thresholds.at(-1);
  if(!Number.isSafeInteger(max)||max<=0)throw Error("Invalid warning thresholds.");
  const total=summary.annual.grossRevenueCents,remaining=Math.max(0,max-total),pct=total/max*100;
  el("financial-total").textContent=money(total);
  el("financial-remaining").textContent=money(remaining);
  el("financial-limit-label").textContent="Remaining until "+money(max);
  el("financial-count").textContent=summary.annual.saleCount;
  el("financial-tax").textContent=money(summary.annual.taxCollectedCents);
  el("financial-percent").textContent=pct.toFixed(1)+"% reached";
  el("financial-threshold").textContent=money(max);
  el("financial-progress").setAttribute("aria-valuemax",String(max/100));
  el("financial-progress").setAttribute("aria-valuenow",String(Math.min(total,max)/100));
  el("financial-progress").setAttribute("aria-valuetext",money(total)+" of "+money(max));
  const fill=el("financial-progress-fill");fill.style.width=Math.min(100,pct)+"%";
  fill.className=total>=max?"limit-reached":thresholds.length>1&&total>=thresholds.at(-2)?"near-limit":total>=thresholds[0]?"warning":"";
  el("financial-warning-text").textContent="SES revenue warnings: "+thresholds.map(money).join(", ")+". Revenue includes shipping and excludes collected sales tax. Thresholds are monitoring reminders, not a tax determination.";
  const chart=el("financial-chart");chart.replaceChildren();
  const monthly=summary.months.slice().sort((a,b)=>a.month-b.month);
  if(monthly.some((m,i)=>m.month!==i+1||!Number.isSafeInteger(m.grossRevenueCents)||m.grossRevenueCents<0)||monthly.reduce((s,m)=>s+m.grossRevenueCents,0)!==total)throw Error("Invalid monthly totals.");
  const scale=Math.max(1,...monthly.map(m=>m.grossRevenueCents));
  monthly.forEach(m=>{
   const button=document.createElement("button"),area=document.createElement("span"),bar=document.createElement("span"),label=document.createElement("span");
   button.type="button";button.className="financial-month";area.className="financial-bar-area";bar.className="financial-bar";
   label.textContent=new Date(Date.UTC(2000,m.month-1,1)).toLocaleString("en-US",{month:"short",timeZone:"UTC"});
   const detail=label.textContent+" "+year+": "+money(m.grossRevenueCents);
   button.title=detail;button.setAttribute("aria-label",detail);
   button.onclick=button.onfocus=()=>el("financial-month-detail").textContent=detail;
   bar.style.height=m.grossRevenueCents/scale*100+"%";area.append(bar);button.append(area,label);chart.append(button);
  });
  el("financial-month-detail").textContent="Select a month to view its revenue.";
  const split=el("financial-channels");split.replaceChildren();
  for(const [key,label] of Object.entries(channels)){
   const div=document.createElement("div"),strong=document.createElement("strong");
   strong.textContent=money(summary.channels[key].grossRevenueCents);div.append(label,strong);split.append(div);
  }
  sales=result.sales;const rows=el("financial-sales-body");rows.replaceChildren();
  if(!sales.length){const row=rows.insertRow();const cell=row.insertCell();cell.colSpan=6;cell.textContent="No external sales recorded for this year.";}
  for(const s of sales){
   const row=rows.insertRow();
   for(const v of [s.saleDate,channels[s.channel]||s.channel,s.description||s.reference||"—",money(s.productRevenueCents+s.shippingRevenueCents),s.status])row.insertCell().textContent=v;
   const actions=row.insertCell();
   if(s.status==="RECORDED"){
    for(const [label,fn] of [["Edit",()=>openForm(s)],["Void",()=>voidSale(s)]]){
     const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent=label;b.onclick=fn;actions.append(b);
    }
   }
  }
  const p=pending();
  if(p&&sales.some(s=>s.saleId===p.id)){storePending(null);}
  el("financial-clear-pending").hidden=!pending();
  el("financial-content").hidden=false;loaded=true;
 }
 async function load(){
  if(busy)return;
  const v=++generation,year=Number(el("financial-year").value);
  loaded=false;el("financial-content").hidden=true;message("Loading financial overview…");lock(true);
  try{
   const [summary,result]=await Promise.all([request("/summary?year="+year),request("/sales?year="+year)]);
   if(!active(v))return;render(summary,result,year);message(pending()?"A previous sale submission is unresolved. Review the sales list before submitting again.":"");
  }catch(e){if(active(v))message(e.message);}
  finally{if(active(v))lock(false);}
 }
 async function voidSale(s){
  if(busy||!confirm("Void this external sale? It will remain in your records but no longer count toward revenue."))return;
  const v=generation;lock(true);
  try{await request("/sales/"+encodeURIComponent(s.saleId)+"/void","POST",{revision:s.revision});if(active(v)){resetForm();lock(false);await load();}}
  catch(e){if(active(v))message(e.message+" — refresh before retrying.");}
  finally{if(active(v))lock(false);}
 }
 form.onsubmit=async event=>{
  event.preventDefault();if(busy||!loaded)return;
  const v=generation;lock(true);
  try{
   const data={saleDate:el("financial-sale-date").value,channel:el("financial-sale-channel").value,productRevenueCents:cents(el("financial-sale-product").value),shippingRevenueCents:cents(el("financial-sale-shipping").value),taxCollectedCents:cents(el("financial-sale-tax").value),description:el("financial-sale-description").value,reference:el("financial-sale-reference").value};
   if(data.productRevenueCents+data.shippingRevenueCents<=0)throw Error("Revenue must be greater than zero.");
   if(editing){await request("/sales/"+encodeURIComponent(editing.saleId),"PUT",{...data,revision:editing.revision});}
   else{
    const hash=await fingerprint(data);if(!active(v))return;
    let p=pending();if(p&&p.hash!==hash)throw Error("A different sale is awaiting confirmation. Review the sales list and clear the pending submission before creating another.");
    if(!p){p={id:crypto.randomUUID(),hash};storePending(p);}
    await request("/sales","POST",{...data,creationId:p.id});
    storePending(null);
   }
   if(active(v)){resetForm();el("financial-year").value=data.saleDate.slice(0,4);lock(false);await load();}
  }catch(e){if(active(v)){formMessage(e.message);el("financial-clear-pending").hidden=!pending();}}
  finally{if(active(v))lock(false);}
 };
 el("financial-open").onclick=()=>{
  clear();panel.hidden=false;el("dashboard-cards").hidden=true;
  const select=el("financial-year");select.replaceChildren();
  const current=Number(today().slice(0,4));
  for(let y=current;y>=2026;y--){const opt=document.createElement("option");opt.value=String(y);opt.textContent=String(y);select.append(opt);}
  select.value=String(current);load();
 };
 el("financial-close").onclick=()=>{if(!busy&& (form.hidden||confirm("Close the sale editor? Unsaved changes will be discarded."))){clear();el("dashboard-cards").hidden=false;}};
 el("financial-new-sale").onclick=()=>openForm();
 el("financial-cancel-sale").onclick=()=>{if(!busy)resetForm();};
 el("financial-refresh").onclick=()=>{if(form.hidden||confirm("Discard unsaved changes and refresh?")){resetForm();load();}};
 el("financial-year").onchange=()=>{resetForm();load();};
 el("financial-clear-pending").onclick=()=>{if(!busy&&confirm("Only clear this after checking recorded sales for the original submission. Clearing allows a new submission and could duplicate a sale if the original succeeded. Continue?")){storePending(null);el("financial-clear-pending").hidden=true;message("Pending submission cleared.");formMessage("");}};
}
