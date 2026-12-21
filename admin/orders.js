import { initializeAuth, onSessionExpired } from "./auth.js";
import {config as environment,signedS3,signedComponent,uuid} from "./environment.js";
const BASE=environment.adminApi+"/admin/orders";
const money=cents=>Number.isSafeInteger(cents)?new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100):"—";
const date=value=>value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString():"—";
const state=order=>order.fulfillmentStatus==="SHIPPED"?"Shipped":"Awaiting shipment";
export function shippingAddress(order){
 const s=order.shippingDetails??{},a=s.address??{},city=[a.city,a.state,a.postal_code].filter(Boolean).join(" ");
 return [s.name||order.customer?.name,a.line1,a.line2,city,a.country].filter(Boolean).join("\n");
}
export function visibleOrders(orders,query,filter){
 const q=query.trim().toLowerCase();
 return orders.filter(o=>(filter==="all"||o.fulfillmentStatus===filter)&&[o.orderId,o.customer?.name,o.customer?.email,...(o.items??[]).map(i=>i.title)].join(" ").toLowerCase().includes(q));
}
export function shipmentPayload(order,carrier,tracking){
 const trackingNumber=tracking.trim();
 if(!["USPS","UPS","FedEx","Other"].includes(carrier)||!(/^[A-Za-z0-9 -]{1,100}$/.test(trackingNumber))||!/[A-Za-z0-9]/.test(trackingNumber))throw Error("Enter a valid carrier and tracking number.");
 return {carrier,trackingNumber,expectedUpdatedAt:order.updatedAt};
}
export function retryPayload(order,kind){
 if(!["confirmation","shipment"].includes(kind)||order[kind+"EmailStatus"]!=="FAILED")throw Error("Only confirmed failed emails can be retried.");
 const expectedRevision=kind==="confirmation"?order.createdAt:order.shipment?.updatedAt;
 if(!expectedRevision)throw Error("Refresh the order first.");
 return {expectedRevision};
}
export function customOrderPhotoSources(order,data){
 const id=order.orderId;
 if(order.orderType!=="CUSTOM_CASTING"||order.customRequestId!==id||!uuid.test(id)||data.requestId!==id||data.status!=="PAID"||data.quote?.status!=="PAID")throw Error("Order project mismatch");
 const images=[];
 for(const photo of data.projectProgress?.photos??[]){
  if(!uuid.test(photo.photoId??""))continue;
  const url=signedS3(photo.url,environment.fileBucket,["/"+environment.storagePrefix+"/progress/"+id+"/"+photo.photoId+".jpg"]);
  if(url)images.push({url,caption:photo.caption||"Casting progress"});
 }
 for(const file of data.files??[]){
  const url=signedComponent(file.thumbnailUrl,id,file.fileId,"thumbnail.webp",true);
  if(url)images.push({url,caption:file.fileName||"Model preview"});
 }
 return images;
}
async function request(path="",method="GET",body){
 const user=await initializeAuth();
 if(!user||user.expired||!user.access_token)throw Error("Session expired. Please sign in again.");
 const r=await fetch(BASE+path,{method,cache:"no-store",headers:{Authorization:"Bearer "+user.access_token,Accept:"application/json",...(body?{"Content-Type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const result=await r.json().catch(()=>null);
 if(!r.ok)throw Error(result?.error||"Order API: HTTP "+r.status);
 if(!result)throw Error("Invalid order response.");
 return result;
}
export function setupOrders(){
 const el=id=>document.getElementById(id),panel=el("orders-panel");
 let orders=[],selected=null,generation=0,busy=false;
 const msg=text=>el("orders-message").textContent=text;
 const active=v=>generation===v&&!panel.hidden&&!el("dashboard").hidden;
 const node=(tag,text,css)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(css)n.className=css;return n;};
 const button=(text,action)=>{const b=node("button",text,"secondary");b.type="button";b.onclick=action;return b;};
 function lock(value){
  busy=value;
  for(const id of ["orders-refresh","orders-close","orders-back","orders-search","orders-filter","orders-shipment-fields","orders-copy-address"])el(id).disabled=value;
  for(const b of panel.querySelectorAll("#orders-body button,#orders-emails button"))b.disabled=value;
 }
 function clearDetail(){
  selected=null;el("orders-detail").hidden=true;
  for(const id of ["orders-reference","orders-description","orders-items","orders-costs","orders-customer","orders-address","orders-shipment","orders-emails"])el(id).replaceChildren();
  el("orders-shipment-form").reset();
 }
 function clear(){
  if(el("photo-dialog").open)el("photo-dialog").close();el("photo-full").removeAttribute("src");
  generation++;panel.hidden=true;orders=[];clearDetail();el("orders-content").hidden=true;el("orders-body").replaceChildren();el("orders-search").value="";el("orders-filter").value="all";
  for(const id of ["orders-awaiting","orders-shipped","orders-total","orders-paid"])el(id).textContent="—";
  msg("");lock(false);
 }
 onSessionExpired(clear);
 el("logout-button").addEventListener("click",clear);
 function renderList(){
  el("orders-awaiting").textContent=orders.filter(o=>o.fulfillmentStatus==="UNFULFILLED").length;
  el("orders-shipped").textContent=orders.filter(o=>o.fulfillmentStatus==="SHIPPED").length;
  el("orders-total").textContent=orders.length;
  el("orders-paid").textContent=money(orders.reduce((sum,o)=>sum+(Number.isSafeInteger(o.totalCents)?o.totalCents:0),0));
  const tbody=el("orders-body");tbody.replaceChildren();
  const visible=visibleOrders(orders,el("orders-search").value,el("orders-filter").value);
  for(const o of visible){
   const tr=node("tr");
   const cells=[o.orderId+" • "+date(o.createdAt),o.customer?.name||o.customer?.email||"—",money(o.totalCents),state(o)];
   for(const value of cells)tr.append(node("td",value));
   const actions=node("td");actions.append(button("View",()=>openOrder(o.orderId)));tr.append(actions);tbody.append(tr);
  }
  if(!visible.length){const tr=node("tr"),td=node("td",orders.length?"No matching orders.":"No paid orders yet.");td.colSpan=5;tr.append(td);tbody.append(tr);}
 }
 function addPhoto(url,caption,container,id){
   const b=button("",()=>{if(selected?.orderId!==id||!container.isConnected)return;el("photo-full").src=url;el("photo-dialog").showModal();});
   b.className="photo-preview";const img=node("img");img.alt=caption;img.referrerPolicy="no-referrer";img.loading="lazy";img.src=url;b.append(img);container.append(b);
 }
 async function customOrderPhotos(order,container){
  const id=order.orderId;
  if(order.customRequestId!==id||!uuid.test(id)){container.textContent="Project photographs unavailable.";return;}
  try{
   const user=await initializeAuth();
   if(!user||user.expired||!user.access_token)return;
   const resp=await fetch(environment.adminApi+"/admin/custom-requests/"+encodeURIComponent(id),{headers:{Authorization:"Bearer "+user.access_token,Accept:"application/json"},cache:"no-store"});
   if(!resp.ok)throw Error("Project photographs unavailable");
   const data=await resp.json();
   if(selected?.orderId!==id||!container.isConnected)return;
   const images=customOrderPhotoSources(order,data);
   for(const image of images)addPhoto(image.url,image.caption,container,id);
   if(!images.length)container.textContent="No project photographs or model previews."; 
  }catch{if(selected?.orderId===id&&container.isConnected)container.textContent="Project photographs unavailable.";}
 }
 async function orderPhotos(item,container,id){
  if(typeof item.id!=="string"||!/^laf-[a-z0-9-]+$/i.test(item.id)){container.textContent="No saved product photographs.";return;}
  try{
   const user=await initializeAuth();
   if(!user||user.expired||!user.access_token)return;
   const resp=await fetch(environment.adminApi+"/admin/products/"+encodeURIComponent(item.id)+"/images",{headers:{Authorization:"Bearer "+user.access_token,Accept:"application/json"},cache:"no-store"});
   if(!resp.ok)throw Error("Photographs unavailable");
   const data=await resp.json();
   if(selected?.orderId!==id||!container.isConnected)return;
   let count=0;
   for(const photo of data.images??[]){
    let url=null;
    try{
     const u=new URL(photo.previewUrl);
     const path=u.pathname.startsWith("/"+environment.catalogBucket+"/")?u.pathname.slice(environment.catalogBucket.length+1):u.pathname;
     const prefix="/"+environment.storagePrefix+"/images/"+item.id+"/";
     const legacy=environment.testEmail&&/^\/independent\/images\/[^/]+\//.test(path)&&path.includes("/"+item.id+"/");
     if(path.startsWith(prefix)||legacy)url=signedS3(photo.previewUrl,environment.catalogBucket,[path]);
    }catch{}
    if(!url)continue;
    count++;const b=button("",()=>{if(selected?.orderId!==id)return;el("photo-full").src=url;el("photo-dialog").showModal();});
    b.className="photo-preview";const img=node("img");img.alt=item.title??"Purchased casting";img.referrerPolicy="no-referrer";img.loading="lazy";img.src=url;b.append(img);container.append(b);
   }
   if(!count)container.textContent="No saved photographs.";
  }catch{if(selected?.orderId===id&&container.isConnected)container.textContent="Photographs unavailable.";}
 }
 function renderDetail(o){
  if(!o.orderId||o.status!=="PAID")throw Error("Invalid order details.");
  selected=o;el("orders-list").hidden=true;el("orders-detail").hidden=false;
  el("orders-reference").textContent="Order #"+o.orderId.toUpperCase();
  el("orders-description").textContent="PAID · "+state(o)+" · "+date(o.createdAt);
  const items=el("orders-items");items.replaceChildren();
  for(const i of o.items??[]){
   const row=node("div",undefined,"orders-item"),custom=o.orderType==="CUSTOM_CASTING"&&o.customRequestId===o.orderId;
   const title=custom?"Custom bronze casting":i.title??"Casting";
   row.append(node("strong",title+" × "+(i.quantity??1)),node("small",custom?money(i.unitPriceCents??i.priceCents)+" each":money(i.priceCents)+" · "+(i.weightOz??"—")+" oz"));
   const photos=node("div",undefined,"order-photos");row.append(photos);items.append(row);
   if(custom)void customOrderPhotos(o,photos);else void orderPhotos(i,photos,o.orderId);
  }
  const totals=el("orders-costs");totals.replaceChildren();
  for(const [label,value] of [["Subtotal",o.subtotalCents],["Shipping",o.shippingCents],["Tax",o.taxCents],["Total paid",o.totalCents]])totals.append(node("dt",label),node("dd",money(value)));
  el("orders-customer").textContent=[o.customer?.name,o.customer?.email,o.customer?.phone].filter(Boolean).join(" · ")||"Customer details unavailable";
  const address=shippingAddress(o);el("orders-address").textContent=address||"Shipping address unavailable";
  el("orders-copy-address").hidden=!address;
  el("orders-shipment").textContent=o.shipment?o.shipment.carrier+" · "+o.shipment.trackingNumber+" · "+date(o.shipment.shippedAt):"Not yet shipped";
  el("orders-carrier").value=o.shipment?.carrier||"USPS";el("orders-tracking").value=o.shipment?.trackingNumber||"";
  el("orders-save-shipment").textContent=o.shipment?"Update tracking":"Mark shipped";
  const shipmentBlocked=["SENDING","UNCERTAIN"].includes(o.shipmentEmailStatus);
  el("orders-shipment-form").hidden=shipmentBlocked;
  const emails=el("orders-emails");emails.replaceChildren();
  for(const kind of ["confirmation","shipment"]){
   if(kind==="shipment"&&!o.shipment)continue;
   const status=o[kind+"EmailStatus"]??"PENDING",row=node("div");
   const labels={PENDING:"Queued",SENDING:"Sending",SENT:"Sent",FAILED:"Failed",UNCERTAIN:"Delivery uncertain — review before resending"};
   row.append(node("strong",(kind==="confirmation"?"Order confirmation":"Shipment confirmation")+" · "+(labels[status]??status)));
   if(o[kind+"EmailSentAt"])row.append(node("p",date(o[kind+"EmailSentAt"])));
   if(status==="FAILED")row.append(button("Retry email",()=>retry(kind)));
   if(status==="UNCERTAIN")row.append(node("p","Check SES delivery records or contact the customer before taking action."));
   emails.append(row);
  }
 }
 async function load(){
  if(busy)return;const v=++generation;lock(true);msg("Loading orders…");
  clearDetail();el("orders-list").hidden=false;el("orders-content").hidden=true;
  try{const result=await request();if(!active(v))return;if(!Array.isArray(result.orders))throw Error("Invalid order list.");orders=result.orders;renderList();el("orders-content").hidden=false;msg("");}
  catch(e){if(active(v))msg(e.message);}finally{if(active(v))lock(false);}
 }
 async function openOrder(id){
  if(busy)return;const v=++generation;lock(true);msg("Loading order…");
  try{const o=await request("/"+encodeURIComponent(id));if(!active(v))return;renderDetail(o);msg("");}
  catch(e){if(active(v))msg(e.message);}finally{if(active(v))lock(false);}
 }
 function updateList(o){orders=orders.map(item=>item.orderId===o.orderId?o:item);renderList();}
 el("orders-shipment-form").onsubmit=async event=>{
  event.preventDefault();if(busy||!selected)return;
  let body;try{body=shipmentPayload(selected,el("orders-carrier").value,el("orders-tracking").value);}catch(e){msg(e.message);return;}
  if(!confirm((selected.shipment?"Update tracking":"Mark this order shipped")+" and queue a shipment email?"))return;
  const id=selected.orderId,v=++generation;lock(true);msg("Saving shipment…");
  try{const o=await request("/"+encodeURIComponent(id)+"/shipment","PUT",body);if(!active(v))return;renderDetail(o);updateList(o);msg("Shipment saved. Email delivery status will update after recovery runs.");}
  catch(e){if(active(v))msg(e.message+" Refresh the order before retrying.");}finally{if(active(v))lock(false);}
 };
 async function retry(kind){
  if(busy||!selected)return;let body;try{body=retryPayload(selected,kind);}catch(e){msg(e.message);return;}
  if(!confirm("Queue another attempt to deliver the failed email?"))return;
  const id=selected.orderId,v=++generation;lock(true);
  try{const r=await request("/"+encodeURIComponent(id)+"/emails/"+kind+"/retry","POST",body);if(!active(v))return;renderDetail(r.order);updateList(r.order);msg("Email retry queued.");}
  catch(e){if(active(v))msg(e.message+" Refresh before retrying.");}finally{if(active(v))lock(false);}
 }
 el("orders-copy-address").onclick=async()=>{try{await navigator.clipboard.writeText(shippingAddress(selected));msg("Shipping address copied.");}catch{msg("Select and copy the shipping address manually.");}};
 el("orders-refresh").onclick=()=>selected?openOrder(selected.orderId):load();
 el("orders-back").onclick=()=>{if(!busy){clearDetail();el("orders-list").hidden=false;msg("");}};
 el("orders-search").oninput=renderList;el("orders-filter").onchange=renderList;
 el("orders-open").onclick=()=>{clear();panel.hidden=false;el("dashboard-cards").hidden=true;el("products-panel").hidden=true;load();};
 el("orders-close").onclick=()=>{if(!busy){clear();el("dashboard-cards").hidden=false;}};
}
