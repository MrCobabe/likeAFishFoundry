import {config as environment} from "./environment.js";
const node=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};

export function renderPaymentRelease(request,save,reload,active,dirty){
 const section=node('section',null,'custom-quote');
 section.append(node('h3','Pour completion & payment'));
 const paid=request.quote?.status==='PAID';
 if(!paid&&(!environment.paymentRelease||(environment.name==='production'?request.paymentReleaseAvailable!==true:request.paymentReleaseAvailable===false))){section.append(node('p','Online purchasing is paused. Payment release is unavailable.'));return section;}
 const release=request.paymentRelease;
 const enabled=release?.quoteRevision===request.quote?.revision&&!!release?.enabledAt&&!!release?.pourCompletedAt;
 if(paid){section.append(node('p','Paid — payment received.'));return section;}
 if(enabled&&['ACCEPTED','LEGACY_RELEASED'].includes(request.approval?.status)){
   section.append(node('p','Ready for purchase — payment enabled.'));
   section.append(node('small','Pour completed '+new Date(release.pourCompletedAt).toLocaleString()));
   const status=release.notification?.status;
   const messages={SENT:'Readiness email accepted by the email service'+(environment.testEmail?' (TEST — owner inbox only).':' (customer address).'),FAILED:'Readiness email failed. Payment remains enabled; contact the customer manually.',UNCERTAIN:'Email delivery is uncertain. Payment remains enabled; review before contacting the customer.',SENDING:'Email sending or awaiting confirmation. Refresh to review.'};
   section.append(node('p',messages[status]||'Email status unavailable.'));
   return section;
 }
 if(request.approval?.status!=='ACCEPTED'){
   section.append(node('p','Customer approval is required before payment can be released.'));
   return section;
 }
 section.append(node('p','In progress — customer payment is disabled.'));
 const eligible=request.status==='NEW'&&request.quote?.status==='OFFERED'&&request.quoteEmail?.status==='SENT'&&request.projectAccessStatus==='ACTIVE'&&(request.payment==null||request.payment.status==='CHECKOUT_EXPIRED');
 if(!eligible){
   section.append(node('small','A sent quote, active private link and no unresolved payment attempt are required.'));
   return section;
 }
 const label=node('label',null);
 const checkbox=node('input');checkbox.type='checkbox';
 label.append(checkbox,document.createTextNode(' I confirm the bronze pour is complete and this casting is ready for purchase.'));
 const button=node('button','Mark pour complete & enable payment','secondary');button.type='button';button.disabled=true;
 const status=node('p','');status.setAttribute('role','status');
 checkbox.onchange=()=>{button.disabled=!checkbox.checked;};
 button.onclick=async()=>{
   if(!active()||!checkbox.checked)return;
   if(dirty()){status.textContent='Publish or discard unsaved progress before enabling payment.';return;}
   if(!confirm('Enable payment and send a readiness email? This release cannot be undone here.'))return;
   checkbox.disabled=true;button.disabled=true;status.textContent='Enabling payment…';
   try {await save({action:'ENABLE',pourComplete:true,expectedRevision:request.revision});if(active())reload();}
   catch(e){if(active()){status.textContent='Unable to confirm release. Reload the request before trying again.';const refresh=node('button','Reload request','secondary');refresh.type='button';refresh.onclick=reload;section.append(refresh);}}
 };
 section.append(label,button,status);
 return section;
}
