const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
export function renderRequestManagement(r,save,done,reload,active,dirty){
 const section=node('section',null,'custom-quote');
 section.append(node('h3','Manage request'));
 const msg=node('p','');msg.setAttribute('role','status');
 const actions=node('div',null,'customer-page-preview-action');
 const buttons=[];
 function button(text,action,warning,confirmation=false){
  const b=node('button',text,'secondary');b.type='button';buttons.push(b);
  b.onclick=async()=>{
   if(!active())return;
   if(dirty()){msg.textContent='Publish or discard unsaved progress first.';return;}
   if(!confirm(warning))return;
   for(const item of buttons)item.disabled=true;
   msg.textContent='Saving…';
   try{const result=await save({action,expectedRevision:r.revision,...(confirmation?{confirmation:r.requestId}:{})});if(active())done(result);}
   catch(e){if(active()){msg.textContent=(e.status===409?e.message+' ':'Could not confirm change. ')+'Reload the request before trying again.';}}
  };
  actions.append(b);return b;
 }
 const refresh=node('button','Reload request','secondary');refresh.type='button';refresh.onclick=reload;
 if(r.status==='DELETING'){
  section.append(node('p','Deletion started. Customer access is revoked. The files and request details will be removed after a two-minute safety window.'));
  const ready=Number.isSafeInteger(r.cleanupAfter)&&Date.now()>=r.cleanupAfter;
  if(!ready)section.append(node('p','Reload after '+(Number.isSafeInteger(r.cleanupAfter)?new Date(r.cleanupAfter).toLocaleTimeString():'the safety window')+'.'));
  button('Finish permanent deletion','FINISH_DELETE','Permanently remove this request’s stored model and progress files?').disabled=!ready;
 }else{
  const paid=r.quote?.status==='PAID'||r.payment?.status==='PAID'||['PAID','COMPLETED','SHIPPED'].includes(r.status);
  const eligible=['NEW','CANCELLED'].includes(r.status)&&!paid&&(r.payment==null||r.payment.status==='CHECKOUT_EXPIRED')&&r.quoteEmail?.status!=='SENDING'&&r.paymentRelease?.notification?.status!=='SENDING'&&r.ownerNotificationStatus!=='SENDING';
  if(r.archivedAt)button('Restore to active list','RESTORE','Restore this archived project to the active dashboard?');
  else if(paid||r.status==='CANCELLED')button('Archive project','ARCHIVE','Hide this project from the active dashboard? Payment and order history will be retained.');
  if(eligible&&r.status==='NEW')button('Cancel project','CANCEL','Cancel this project and revoke its private customer link? Files will be retained.');
  if(eligible)button('Delete unpaid request','DELETE','Permanently delete this unpaid request and its stored model and progress files? This cannot be undone.',true);
  if(paid)section.append(node('p','Paid orders cannot be deleted. Archiving retains the transaction and project history.'));
  else if(!eligible)section.append(node('p','Cancellation and deletion are unavailable while a payment or email is unresolved.'));
 }
 section.append(actions,refresh,msg);
 return section;
}
