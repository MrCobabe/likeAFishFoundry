import {config as environment,signedComponent,privateLink} from "./environment.js";
import { renderRequestManagement } from './custom-request-management.js';
import { renderPaymentRelease } from './custom-payment-release.js';
import { openCustomerPreview, closeCustomerPreview } from './customer-preview.js';
import { renderProgressEditor } from './custom-progress.js';
import { renderQuoteEditor } from './custom-quote.js';
import { initializeAuth } from './auth.js';
const el = id => document.getElementById(id);
const endpoint = environment.adminApi+'/admin/custom-requests';
let requests = [], version = 0;
const node = (tag, text, cls) => { const n = document.createElement(tag); if(text != null) n.textContent = text; if(cls) n.className = cls; return n; };
const date = value => value ? new Date(value).toLocaleString() : '—';
const size = value => value >= 1048576 ? `${(value/1048576).toFixed(1)} MiB` : `${Math.round(value/1024*10)/10} KiB`;
const approvalLabels={AWAITING_APPROVAL:'Awaiting approval',ACCEPTED:'Quote accepted',DECLINED:'Quote declined',LEGACY_RELEASED:'Ready for purchase'};
const requestLabel=r=>['PAID','IN_PRODUCTION','COMPLETED','SHIPPED','CANCELLED','DELETING'].includes(r.status)?state(r.status):approvalLabels[r.approval?.status]||state(r.status);
const state = value => String(value || 'UNKNOWN').replaceAll('_',' ').toLowerCase().replace(/^./, c => c.toUpperCase());
async function api(path='', options={}) {
 const user = await initializeAuth();
 if (!user || user.expired || !user.access_token) throw Error('Please sign in again.');
 const r = await fetch(endpoint+path,{...options,cache:'no-store',headers:{...options.headers,Authorization:`Bearer ${user.access_token}`,Accept:'application/json'}});
 const result=await r.json().catch(()=>null);
 if (!r.ok) throw Object.assign(Error(result?.error||`Request failed (HTTP ${r.status}).`), {status:r.status});
 if(!result)throw Error('Invalid request response.');
 return result;
}
const dirty=()=>!!el('custom-detail').querySelector('.custom-progress[data-dirty="true"],.quote-editor[data-dirty="true"]');
const discard=()=>!dirty()||confirm('Discard unsaved quote or progress changes?');
function accessControls(r,versionActive,reload,justGenerated){
 const section=node('section',null,'custom-quote');
 section.append(node('h3','Private project access'),node('p',r.projectAccessStatus||'NONE'));
 const message=node('p','');message.setAttribute('role','status');
 const actions=node('div',null,'quote-actions'),buttons=[];
 const allowed=r.status==='NEW'&&!r.archivedAt&&r.payment==null&&r.paymentRelease==null&&r.quoteEmail?.status!=='SENDING';
 if(justGenerated&&justGenerated.revision===r.revision&&r.projectAccessStatus==='ACTIVE'){
   const url=privateLink(justGenerated.url);
   const input=node('input');input.type='text';input.readOnly=true;input.value=url;input.setAttribute('aria-label','New private project link');
   const link=node('a','Open private project');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.referrerPolicy='no-referrer';
   section.append(node('p','Copy this new link now. It will not be displayed again after refresh. No email was sent.'),input,link);
 }
 function add(action,label,warning){
  const b=node('button',label,'secondary');b.type='button';buttons.push(b);actions.append(b);
  b.onclick=async()=>{
   if(!versionActive())return;if(dirty()){message.textContent='Save or discard unsaved quote or progress changes first.';return;}if(!confirm(warning))return;
   buttons.forEach(b=>b.disabled=true);
   message.textContent='Updating project access…';
   try{
    const result=await api('/'+encodeURIComponent(r.requestId)+'/project-access',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,expectedRevision:r.revision})});
    if(!versionActive())return;
    if(result.requestId!==r.requestId||!result.revision)throw Error('Unexpected access response.');
    await reload(action==='GENERATE'?{url:privateLink(result.projectUrl),revision:result.revision}:null);
   }catch{if(versionActive())message.textContent='Unable to confirm access change. Refresh and review before trying again.';}
  };
 }
 if(allowed&&r.quote?.status==='OFFERED'&&r.quoteEmail?.status==='SENT')add('GENERATE',r.projectAccessStatus==='ACTIVE'?'Replace private link':'Generate private link','Generate a new link? Previous links stop working. No email will be sent.');
 if(allowed&&r.projectAccessStatus==='ACTIVE')add('REVOKE','Revoke private link','Revoke the customer’s private link?');
 section.append(actions,message);return section;
}
const active = v => v === version && !el('custom-panel').hidden && !el('dashboard').hidden;
export function clearCustomRequests(){
 closeCustomerPreview();
 version++; requests=[]; el('custom-list').replaceChildren(); el('custom-detail').replaceChildren(); el('custom-detail').hidden=true; el('custom-list-view').hidden=false; el('custom-message').textContent=''; el('custom-search').value=''; el('custom-filter').value='all'; el('custom-refresh').disabled=false;
 for(const id of ['custom-new','custom-awaiting','custom-production','custom-completed']) el(id).textContent='—';
 el('custom-preview').close(); el('custom-preview-image').removeAttribute('src');
}
function render(){
 const q=el('custom-search').value.trim().toLowerCase(), filter=el('custom-filter').value;
 const list=el('custom-list'); list.replaceChildren();
 const live=requests.filter(r=>!r.archivedAt);
 el('custom-new').textContent=live.filter(r=>r.status==='NEW'&&(!r.approval||r.approval.status==='NOT_OFFERED')).length;
 el('custom-awaiting').textContent=live.filter(r=>r.status==='NEW'&&r.approval?.status==='AWAITING_APPROVAL').length;
 el('custom-production').textContent=live.filter(r=>['PAID','IN_PRODUCTION'].includes(r.status)||(r.status==='NEW'&&['ACCEPTED','LEGACY_RELEASED'].includes(r.approval?.status))).length;
 el('custom-completed').textContent=live.filter(r=>['COMPLETED','SHIPPED'].includes(r.status)).length;
 const visible=requests.filter(r=>(filter==='archived'?!!r.archivedAt:!r.archivedAt&&(filter==='all'||(filter==='NEW'?r.status==='NEW'&&(!r.approval||r.approval.status==='NOT_OFFERED'):r.status===filter||r.status==='NEW'&&r.approval?.status===filter)))&&[r.requestId,r.customer?.name,r.customer?.email,r.message,...(r.fileNames||[])].join(' ').toLowerCase().includes(q));
 for(const r of visible){const b=node('button',null,'secondary order-row custom-row'); b.type='button'; const info=node('div',null,'order-row-info'); info.append(node('strong',r.customer?.name||'Unnamed customer'),node('small',`${r.fileCount} component(s) · Quantity ${r.quantity} · ${date(r.createdAt)}`),node('small',(r.fileNames||[]).join(', '))); b.append(info,node('span',r.archivedAt?'Archived · '+requestLabel(r):requestLabel(r),'custom-state approval-'+(r.approval?.status||'none').toLowerCase())); b.onclick=()=>detail(r.requestId); list.append(b);}
 el('custom-message').textContent=`${visible.length} of ${requests.length} requests shown.`;
}
async function load(){clearCustomRequests(); const v=version; el('custom-refresh').disabled=true; el('custom-message').textContent='Loading requests…'; try{const data=await api(); if(!active(v))return; if(!Array.isArray(data.requests))throw Error('Unexpected request response.'); requests=data.requests; render();}catch(e){if(active(v))el('custom-message').textContent=e.message;}finally{if(active(v))el('custom-refresh').disabled=false;}}
async function detail(id,justGenerated=null){closeCustomerPreview();const v=++version; const d=el('custom-detail'); d.replaceChildren(); d.hidden=false; el('custom-list-view').hidden=true; el('custom-message').textContent='Loading request…'; const back=node('button','← Back to requests','secondary'); back.onclick=()=>{if(!discard())return;version++;d.replaceChildren();d.hidden=true;el('custom-list-view').hidden=false;render();}; d.append(back); try{const r=await api('/'+encodeURIComponent(id));if(!active(v))return;if(r.requestId!==id)throw Error('Unexpected request reference.'); d.append(renderRequestManagement(r, payload=>api('/'+encodeURIComponent(id)+'/management',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}), result=>result.status==='DELETING'?detail(id):load(), ()=>detail(id), ()=>active(v),dirty)); if(r.status==='DELETING'){el('custom-message').textContent='';return;} d.append(node('h3',r.customer?.name||'Customer'),node('p',`${r.customer?.email||'—'} · ${requestLabel(r)} · ${date(r.createdAt)}`),node('p',`Reference: ${r.requestId} · Quantity: ${r.quantity}`),node('h3','Customer request'),node('div',r.message||'No message','custom-message-text'),node('h3','STL components')); const grid=node('div',null,'custom-components');d.append(grid);for(const f of r.files||[]){const card=node('article',null,'custom-component');const thumb=signedComponent(f.thumbnailUrl,id,f.fileId,'thumbnail.webp',r.schemaVersion!==2);if(thumb){const b=node('button',null,'custom-thumb');const img=node('img');img.src=thumb;img.alt=`Bronze preview of ${f.fileName}`;img.referrerPolicy='no-referrer';img.onerror=()=>{b.replaceChildren(node('span','Preview unavailable'));b.disabled=true;};b.append(img);b.onclick=()=>{el('custom-preview-image').src=thumb;el('custom-preview-image').alt=img.alt;el('custom-preview-title').textContent=f.fileName;el('custom-preview').showModal();};card.append(b);}else card.append(node('div','No preview available','custom-thumb-placeholder'));card.append(node('strong',f.fileName),node('small',`${size(f.modelSize)} · ${state(f.modelStatus)}`));const b=node('button','Download STL','secondary');b.disabled=f.modelStatus!=='AVAILABLE';const msg=node('small','');b.onclick=async()=>{b.disabled=true;msg.textContent='Preparing download…';try{const result=await api(`/${encodeURIComponent(id)}/files/${encodeURIComponent(f.fileId)}/download`);if(!active(v))return;if(result.requestId!==id||result.fileId!==f.fileId)throw Error('Unexpected file reference.');const url=signedComponent(result.downloadUrl,id,f.fileId,'model.stl',r.schemaVersion!==2);if(!url)throw Error('Unexpected download address.');const a=node('a');a.href=url;a.rel='noreferrer';a.download=f.fileName;document.body.append(a);a.click();a.remove();msg.textContent='Download requested.';}catch(e){if(active(v))msg.textContent=e.message;}finally{if(active(v))b.disabled=false;}};card.append(b,msg);grid.append(card);} if(r.status==='CANCELLED'){el('custom-message').textContent='';return;} d.append(renderQuoteEditor(r, payload => api('/'+encodeURIComponent(id)+'/quote', {method:'PUT', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)}), payload => api('/'+encodeURIComponent(id)+'/quote/delivery', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)}), () => detail(id), () => active(v))); d.append(accessControls(r,()=>active(v),link=>detail(id,link),justGenerated)); if(['OFFERED','PAID'].includes(r.quote?.status)){
  const actions=node('div',null,'customer-page-preview-action');
  const button=node('button','Preview Customer Page','secondary');
  button.type='button';
  button.disabled=r.projectAccessStatus!=='ACTIVE';
  button.onclick=()=>openCustomerPreview(id,()=>api('/'+encodeURIComponent(id)),()=>active(v));
  actions.append(button,node('small',button.disabled?'Private project access is not active.':'View saved customer-visible content without replacing the link.'));
  d.append(actions);
  d.append(renderPaymentRelease(r,
   payload => api('/'+encodeURIComponent(id)+'/payment-release',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),
   () => detail(id), () => active(v),
   dirty));
 } d.append(renderProgressEditor(r,
 payload => api('/'+encodeURIComponent(id)+'/progress/photo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),
 payload => api('/'+encodeURIComponent(id)+'/progress',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)}),
 () => detail(id), () => active(v), (url, title)=>{el('custom-preview-image').src=url;el('custom-preview-image').alt=title;el('custom-preview-title').textContent=title;el('custom-preview').showModal();}
 )); el('custom-message').textContent='';}catch(e){if(active(v))el('custom-message').textContent=e.message;}}
export function setupCustomRequests(){el('logout-button').addEventListener('click',clearCustomRequests);el('custom-open').onclick=()=>{el('products-panel').hidden=true;el('dashboard-cards').hidden=true;el('custom-panel').hidden=false;load();};el('custom-close').onclick=()=>{if(!discard())return;clearCustomRequests();el('custom-panel').hidden=true;el('dashboard-cards').hidden=false;};el('custom-refresh').onclick=()=>{if(discard())load();};el('custom-search').oninput=render;el('custom-filter').onchange=render;el('custom-preview-close').onclick=()=>el('custom-preview').close();el('custom-preview').addEventListener('close',()=>el('custom-preview-image').removeAttribute('src'));}
