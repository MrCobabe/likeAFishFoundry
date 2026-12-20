import { initializeAuth, onSessionExpired } from "./production-auth.js";
const BASE="https://x50biutc3m.execute-api.us-east-2.amazonaws.com/admin/custom-requests";
const bucketHosts=new Set(["like-a-fish-foundry-prod-files-891377401503.s3.us-east-2.amazonaws.com","like-a-fish-foundry-prod-files-891377401503.s3.amazonaws.com"]);
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function fileUrl(value,requestId,fileId,kind){
 if(!uuid.test(requestId)||!uuid.test(fileId)||!["model.stl","thumbnail.webp"].includes(kind))throw Error("Invalid file reference.");
 const u=new URL(value);
 if(u.protocol!=="https:"||!bucketHosts.has(u.hostname)||u.port||u.username||u.password||u.hash||u.pathname!=="/production/models/"+requestId+"/"+fileId+"/"+kind||!u.searchParams.has("X-Amz-Signature"))throw Error("Invalid file URL.");
 return u.href;
}
export function visibleRequests(requests,query){
 const q=query.trim().toLowerCase();
 return requests.filter(r=>[r.requestId,r.customer?.name,r.customer?.email,...(r.fileNames??[])].join(" ").toLowerCase().includes(q));
}
const date=v=>v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString():"—";
const size=v=>Number.isSafeInteger(v)&&v>=0?(v/1024/1024).toFixed(1)+" MB":"—";
export function draftPayload(values,expectedRevision){
 const cents=(value,min)=>{const v=String(value).trim();if(!/^\d{1,6}(?:\.\d{1,2})?$/.test(v))throw Error("Use valid dollar amounts with at most two decimal places.");const [whole,decimal=""]=v.split(".");const n=Number(whole)*100+Number(decimal.padEnd(2,"0"));if(n<min||n>10000000)throw Error("Invalid price or shipping amount.");return n;};
 const dim=key=>{const v=Number(values[key]);if(!Number.isFinite(v)||v<=0||v>1000)throw Error("Enter positive dimensions in inches.");return v;};
 const quantity=Number(values.quantity),unitPriceCents=cents(values.price,1),shippingCents=cents(values.shipping,0);
 if(!Number.isSafeInteger(quantity)||quantity<1||quantity>1000||unitPriceCents*quantity+shippingCents>99999999)throw Error("Invalid quantity or quote total.");
 const turnaround=String(values.turnaround).trim(),notes=String(values.notes).trim();
 if(!turnaround||turnaround.length>250||notes.length>5000||!expectedRevision)throw Error("Complete the quote details and refresh if needed.");
 return {expectedRevision,unitPriceCents,shippingCents,quantity,width:dim("width"),height:dim("height"),depth:dim("depth"),turnaround,notes};
}
async function request(path="",method="GET",body){
 const user=await initializeAuth();
 if(!user||user.expired||!user.access_token)throw Error("Session expired. Please sign in again.");
 const r=await fetch(BASE+path,{method,cache:"no-store",headers:{Authorization:"Bearer "+user.access_token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const result=await r.json().catch(()=>null);
 if(!r.ok)throw Error(result?.error||"Custom request API: HTTP "+r.status);
 if(!result)throw Error("Invalid API response.");
 return result;
}
export function quoteActions(r){
 const q=r?.quote,e=r?.quoteEmail;
 if(r?.status!=="NEW"||r.archivedAt||!r.revision||!q)return [];
 const actions=[];
 if(q.status==="DRAFT"&&!e&&!q.sentAt)actions.push("SEND");
 if(q.status==="OFFERED"&&e?.status==="FAILED"&&e.quoteRevision===q.revision&&!q.sentAt)actions.push("RETRY");
 if(e?.status==="SENDING")actions.push("CHECK");
 if(q.status==="OFFERED"&&["SENT","FAILED"].includes(e?.status))actions.push("REVISE");
 if(q.status==="OFFERED"&&e?.status==="SENT")actions.push("GENERATE");
 if(r.projectAccessStatus==="ACTIVE"&&e?.status!=="SENDING")actions.push("REVOKE");
 return actions;
}
export function validatePrivateLink(value){
 if(typeof value!=="string"||!/^https:\/\/likeafishfoundry\.com\/project\/#[a-f0-9]{64}$/.test(value))throw Error("Unexpected private link.");
 return value;
}
export function setupProductionCustomRead(){
 const el=id=>document.getElementById(id),panel=el("custom-panel");
 const node=(tag,text,css)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(css)n.className=css;return n;};
 const button=(text,action)=>{const b=node("button",text,"secondary");b.type="button";b.onclick=action;return b;};
 let requests=[],selected=null,generation=0,busy=false,quoteDirty=false,revising=false,stale=false;
 const quoteFields=["price","quantity","shipping","width","height","depth","turnaround","notes"];
 const qe=k=>el("custom-quote-"+k);
 const form=el("custom-quote-form");
 const canEdit=r=>!stale&&r?.status==="NEW"&&!r.archivedAt&&(!r.quote||r.quote.status==="DRAFT"||(revising&&quoteActions(r).includes("REVISE")));
 function resetQuote(){quoteDirty=false;revising=false;el("custom-quote-actions").replaceChildren();el("custom-quote-meta").replaceChildren();el("custom-private-link").replaceChildren();form.hidden=true;el("custom-quote-status").textContent="";el("custom-quote-total").textContent="";for(const k of quoteFields)qe(k).value="";}
 function renderQuote(r,editOffered=false){
 resetQuote();revising=editOffered;
 const q=r.quote??{},e=r.quoteEmail,d=r.quoteDecision;
 el("custom-quote-status").textContent=r.quote?"Quote: "+q.status:"No quote created.";
 const meta=el("custom-quote-meta"),actions=el("custom-quote-actions");
 if(r.quote){
  if(Number.isSafeInteger(q.totalCents))meta.append(node("p","Saved quote total: "+new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(q.totalCents/100)));
  const decision=d?.quoteRevision===q.revision?d:null;
  meta.append(node("p","Customer approval: "+(decision?.status??(q.status==="DRAFT"?"Not requested":"Awaiting decision"))));
  if(decision?.reason)meta.append(node("p","Customer reason: "+decision.reason));
  meta.append(node("p","Quote email: "+(e?.status??"Not sent")+(e?.sentAt?" · "+date(e.sentAt):"")));
  meta.append(node("p","Private link: "+(r.projectAccessStatus??"NONE")));
  if(e?.status==="SENT")meta.append(node("p","Accepted by the email service; this does not guarantee inbox delivery.","custom-quote-note"));
  if(e?.status==="UNCERTAIN")meta.append(node("p","Delivery could not be confirmed. Do not resend automatically; review before proceeding.","custom-quote-note"));
  if(e?.status==="SENDING")meta.append(node("p","Delivery is processing. Check status; do not resend.","custom-quote-note"));
 }
 if(!stale&&!revising){
  const labels={SEND:"Send quote email",RETRY:"Retry failed email",CHECK:"Check delivery status",REVISE:"Revise quote",GENERATE:r.projectAccessStatus==="ACTIVE"?"Replace private link":"Generate private link",REVOKE:"Revoke private link"};
  for(const action of quoteActions(r))actions.append(button(labels[action],()=>act(action)));
 }
 if(!canEdit(r))return;form.hidden=false;
 for(const [k,v] of Object.entries({price:Number.isSafeInteger(q.unitPriceCents)?(q.unitPriceCents/100).toFixed(2):"",quantity:q.quantity??r.quantity??1,shipping:Number.isSafeInteger(q.shippingCents)?(q.shippingCents/100).toFixed(2):"0.00",width:q.dimensions?.width??"",height:q.dimensions?.height??"",depth:q.dimensions?.depth??"",turnaround:q.turnaround??"",notes:q.notes??""}))qe(k).value=v;
 if(revising){quoteDirty=true;meta.append(node("p","Saving a revised quote invalidates the previous approval. You must send the revised quote for a new decision.","custom-quote-note"));actions.append(button("Cancel revision",()=>{if(!busy&&discard())renderQuote(r);}));}
 previewTotal();
 }
 function payload(){return {...draftPayload(Object.fromEntries(quoteFields.map(k=>[k,qe(k).value])),selected?.revision),...(revising?{replaceOffered:true}:{})};}
 function showLink(link){
  const container=el("custom-private-link");container.replaceChildren();
  const a=node("a","Open new private project link");a.href=validatePrivateLink(link);a.target="_blank";a.rel="noopener noreferrer";a.referrerPolicy="no-referrer";
  const input=node("input");input.type="text";input.readOnly=true;input.value=link;input.setAttribute("aria-label","New private project link");
  container.append(node("p","New private link (copy now; it is not shown again after refresh). The old link no longer works. This action does not send an email."),input,a);
 }
 async function act(action){
  if(busy||stale||!quoteActions(selected).includes(action))return;
  if(!discard())return;
  if(action==="REVISE"){renderQuote(selected,true);return;}
  const id=selected.requestId,revision=selected.revision;
  const confirmation={SEND:"Send this saved quote to "+selected.customer?.email+"? No payment will be collected.",RETRY:"Retry the definitively failed quote email to "+selected.customer?.email+"?",GENERATE:"Generate a new private link? Any previous link will stop working. This does not send an email.",REVOKE:"Revoke access to the customer's private project link?"};
  if(confirmation[action]&&!confirm(confirmation[action]))return;
  const v=++generation;lock(true);el("custom-private-link").replaceChildren();msg("Updating quote…");
  const access=["GENERATE","REVOKE"].includes(action);
  try{
   const result=await request("/"+encodeURIComponent(id)+(access?"/project-access":"/quote/delivery"),access?"PUT":"POST",{action,expectedRevision:revision});
   if(!active(v))return;
   if(result.requestId!==id||typeof result.revision!=="string"||!result.revision)throw Error("Unexpected update response.");
   const link=action==="GENERATE"?validatePrivateLink(result.projectUrl):null;
   const current=await request("/"+encodeURIComponent(id));
   if(!active(v))return;
   if(current.requestId!==id)throw Error("Unexpected request.");
   renderDetail(current);
   if(link&&current.revision===result.revision&&current.projectAccessStatus==="ACTIVE")showLink(link);
   msg(action==="GENERATE"?(current.revision===result.revision&&current.projectAccessStatus==="ACTIVE"?"New link generated.":"Project changed again. Review its current status."):action==="REVOKE"?"Project access updated.":"Delivery status: "+(current.quoteEmail?.status??"Not sent"));
  }catch(e){if(active(v)){stale=true;renderQuote(selected);msg("Update could not be confirmed. Refresh and review status before taking further action.");}}
  finally{if(active(v))lock(false);}
 }
 function previewTotal(){try{const p=payload();el("custom-quote-total").textContent=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format((p.unitPriceCents*p.quantity+p.shippingCents)/100);}catch{el("custom-quote-total").textContent="—";}}
 function discard(){return !quoteDirty||confirm("Discard unsaved quote changes?");}
 form.oninput=()=>{quoteDirty=true;previewTotal();};
 form.onsubmit=async e=>{e.preventDefault();if(busy||!canEdit(selected))return;if(revising&&!confirm("Save a revised quote and invalidate the previous approval?"))return;let p;try{p=payload();}catch(e){msg(e.message);return;}
 const id=selected.requestId,v=++generation;lock(true);msg("Saving draft quote…");
 try{const r=await request("/"+encodeURIComponent(id)+"/quote","PUT",p);if(!active(v))return;if(r.requestId!==id||r.quote?.status!=="DRAFT"||!r.revision)throw Error("Unexpected quote response.");selected={...selected,quote:r.quote,revision:r.revision,quoteDecision:null,quoteEmail:null};renderQuote(selected);msg("Draft saved. No email has been sent.");}
 catch(e){if(active(v)){stale=true;renderQuote(selected);msg(e.message+" Refresh before retrying if the save could not be confirmed.");}}finally{if(active(v))lock(false);}
 };
 const active=v=>generation===v&&!panel.hidden&&!el("dashboard").hidden;
 const msg=t=>el("custom-message").textContent=t;
 function lock(value){busy=value;el("custom-quote-fields").disabled=value;for(const id of ["custom-refresh","custom-close","custom-back","custom-search"])el(id).disabled=value;for(const b of panel.querySelectorAll("#custom-body button,#custom-files button,#custom-quote-actions button"))b.disabled=value;}
 function clearDetail(){stale=false;resetQuote();selected=null;el("custom-detail").hidden=true;for(const id of ["custom-reference","custom-status","custom-files","custom-customer","custom-quantity","custom-instructions","custom-notification"])el(id).replaceChildren();}
 function clear(){generation++;panel.hidden=true;requests=[];clearDetail();el("custom-content").hidden=true;el("custom-body").replaceChildren();el("custom-search").value="";el("custom-count").textContent=0;el("custom-new").textContent=0;msg("");lock(false);}
 onSessionExpired(clear);el("logout-button").addEventListener("click",clear);
 function renderList(){
  el("custom-count").textContent=requests.length;el("custom-new").textContent=requests.filter(r=>r.status==="NEW").length;
  const body=el("custom-body");body.replaceChildren();
  for(const r of visibleRequests(requests,el("custom-search").value)){
   const tr=node("tr");for(const value of [date(r.createdAt),[r.customer?.name,r.customer?.email].filter(Boolean).join(" · "),r.fileCount??"—",r.quantity??"—",r.status??"—"])tr.append(node("td",value));
   const cell=node("td");cell.append(button("View request",()=>openRequest(r.requestId)));tr.append(cell);body.append(tr);
  }
  if(!body.children.length){const tr=node("tr"),td=node("td",requests.length?"No matching requests.":"No custom casting requests yet.");td.colSpan=6;tr.append(td);body.append(tr);}
 }
 function renderDetail(r){
  if(!uuid.test(r.requestId)||!Array.isArray(r.files))throw Error("Invalid request details.");
  clearDetail();selected=r;el("custom-list-view").hidden=true;el("custom-detail").hidden=false;
  el("custom-reference").textContent="Request #"+r.requestId.toUpperCase();
  el("custom-status").textContent=(r.status??"—")+" · "+date(r.createdAt);el("custom-customer").textContent=[r.customer?.name,r.customer?.email].filter(Boolean).join(" · ");
  el("custom-quantity").textContent="Quantity: "+(r.quantity??"—");
  el("custom-instructions").textContent=r.message||"No additional instructions.";
  el("custom-notification").textContent="Owner notification: "+(r.ownerNotificationStatus??"Unknown");
  renderQuote(r);
  const container=el("custom-files");
  for(const f of r.files){
   const item=node("div",undefined,"custom-file");
   if(f.thumbnailUrl){try{const img=node("img");img.alt="Model preview: "+f.fileName;img.referrerPolicy="no-referrer";img.src=fileUrl(f.thumbnailUrl,r.requestId,f.fileId,"thumbnail.webp");img.onerror=()=>img.replaceWith(node("div","Preview unavailable","custom-placeholder"));item.append(img);}catch{item.append(node("div","Preview unavailable","custom-placeholder"));}}else item.append(node("div","Preview unavailable","custom-placeholder"));
   item.append(node("strong",f.fileName??"Model"),node("small",size(f.modelSize)));
   if(f.modelStatus==="AVAILABLE")item.append(button("Prepare STL download",()=>download(r.requestId,f.fileId,item)));
   container.append(item);
  }
 }
 async function download(id,fid,item){
  if(busy||selected?.requestId!==id)return;const v=++generation;lock(true);msg("Preparing secure download…");
  try{const r=await request("/"+encodeURIComponent(id)+"/files/"+encodeURIComponent(fid)+"/download");if(!active(v)||selected?.requestId!==id)return;if(r.requestId!==id||r.fileId!==fid)throw Error("Unexpected download reference.");
   const a=node("a","Download STL (15-minute link)");a.href=fileUrl(r.downloadUrl,id,fid,"model.stl");a.rel="noopener noreferrer";a.referrerPolicy="no-referrer";a.target="_blank";item.querySelector("a")?.remove();item.append(a);msg("");
  }catch(e){if(active(v))msg(e.message);}finally{if(active(v))lock(false);}
 }
 async function load(){
  if(busy)return;const v=++generation;lock(true);msg("Loading custom requests…");clearDetail();el("custom-list-view").hidden=false;el("custom-content").hidden=true;
  try{const r=await request();if(!active(v))return;if(!Array.isArray(r.requests))throw Error("Invalid request list.");requests=r.requests;renderList();el("custom-content").hidden=false;msg("");}
  catch(e){if(active(v))msg(e.message);}finally{if(active(v))lock(false);}
 }
 async function openRequest(id){
  if(busy)return;const v=++generation;lock(true);el("custom-private-link").replaceChildren();msg("Loading request…");
  try{const r=await request("/"+encodeURIComponent(id));if(!active(v))return;if(r.requestId!==id)throw Error("Unexpected request.");renderDetail(r);msg("");}
  catch(e){if(active(v)){if(selected){stale=true;renderQuote(selected);}msg(e.message);}}finally{if(active(v))lock(false);}
 }
 el("custom-open").onclick=()=>{clear();panel.hidden=false;el("dashboard-cards").hidden=true;el("products-panel").hidden=true;return load();};
 el("custom-close").onclick=()=>{if(!busy&&discard()){clear();el("dashboard-cards").hidden=false;}};
 el("custom-refresh").onclick=()=>{if(discard())return selected?openRequest(selected.requestId):load();};
 el("custom-back").onclick=()=>{if(!busy&&discard()){clearDetail();el("custom-list-view").hidden=false;msg("");}};
 el("custom-search").oninput=renderList;
}
