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
async function request(path=""){
 const user=await initializeAuth();
 if(!user||user.expired||!user.access_token)throw Error("Session expired. Please sign in again.");
 const r=await fetch(BASE+path,{method:"GET",cache:"no-store",headers:{Authorization:"Bearer "+user.access_token,Accept:"application/json"}});
 const result=await r.json().catch(()=>null);
 if(!r.ok)throw Error(result?.error||"Custom request API: HTTP "+r.status);
 if(!result)throw Error("Invalid API response.");
 return result;
}
export function setupProductionCustomRead(){
 const el=id=>document.getElementById(id),panel=el("custom-panel");
 const node=(tag,text,css)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(css)n.className=css;return n;};
 const button=(text,action)=>{const b=node("button",text,"secondary");b.type="button";b.onclick=action;return b;};
 let requests=[],selected=null,generation=0,busy=false;
 const active=v=>generation===v&&!panel.hidden&&!el("dashboard").hidden;
 const msg=t=>el("custom-message").textContent=t;
 function lock(value){busy=value;for(const id of ["custom-refresh","custom-close","custom-back","custom-search"])el(id).disabled=value;for(const b of panel.querySelectorAll("#custom-body button,#custom-files button"))b.disabled=value;}
 function clearDetail(){selected=null;el("custom-detail").hidden=true;for(const id of ["custom-reference","custom-status","custom-files","custom-customer","custom-quantity","custom-instructions","custom-notification"])el(id).replaceChildren();}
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
  if(busy)return;const v=++generation;lock(true);msg("Loading request…");
  try{const r=await request("/"+encodeURIComponent(id));if(!active(v))return;if(r.requestId!==id)throw Error("Unexpected request.");renderDetail(r);msg("");}
  catch(e){if(active(v))msg(e.message);}finally{if(active(v))lock(false);}
 }
 el("custom-open").onclick=()=>{clear();panel.hidden=false;el("dashboard-cards").hidden=true;el("products-panel").hidden=true;return load();};
 el("custom-close").onclick=()=>{if(!busy){clear();el("dashboard-cards").hidden=false;}};
 el("custom-refresh").onclick=()=>selected?openRequest(selected.requestId):load();
 el("custom-back").onclick=()=>{if(!busy){clearDetail();el("custom-list-view").hidden=false;msg("");}};
 el("custom-search").oninput=renderList;
}
