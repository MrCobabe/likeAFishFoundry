import {config as environment} from "./environment.js";
const money = cents => Number.isSafeInteger(cents) ? new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100) : '—';
const make = (tag,text,cls) => {const e=document.createElement(tag); if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
const displayDate = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : '—';
function cents(value){if(!/^\d+(?:\.\d{1,2})?$/.test(value))return NaN;const [whole,decimal='']=value.split('.');return Number(whole)*100+Number(decimal.padEnd(2,'0'));}
function button(text,cls){const b=make('button',text,cls);b.type='button';return b;}
function row(label,value){const d=make('div');d.append(make('span',label),make('strong',value));return d;}

function deliverySummary(request) {
    const s = make('div',null,'quote-delivery-summary');
    const email = request.quoteEmail;
    const status = email?.status || 'NOT_SENT';
    const labels = {NOT_SENT:'Not sent',SENDING:'Sending — awaiting confirmation',SENT:'Accepted by email service',FAILED:'Failed — retry available',UNCERTAIN:'Unconfirmed — review required'};
    s.append(row('Email status',labels[status] || 'Unknown — review required'));
    if (email?.mode === 'TEST') s.append(row('Delivery mode','TEST — owner inbox only'));
    if (email?.sentAt) s.append(row('Sent at',displayDate(email.sentAt)));
    else if (email?.startedAt) s.append(row('Last attempted',displayDate(email.startedAt)));
    s.append(row('Private project access',request.projectAccessStatus || 'NONE'));
    if (status === 'UNCERTAIN') s.append(make('p','Check your inbox and review delivery before taking further action. Automatic retry is disabled.'));
    if (status === 'SENT') s.append(make('p','The email service accepted this message. Inbox delivery is not guaranteed.'));
    if (status === 'FAILED') s.append(make('p','The service rejected the last attempt. Retrying generates a replacement private link.'));
    return s;
}

function approvalSummary(request){
    const box=make('div',null,'quote-approval-summary');
    const status=request.approval?.status||'NOT_OFFERED';
    box.dataset.approval=status;
    const labels={AWAITING_APPROVAL:'Awaiting customer approval',ACCEPTED:'Customer accepted',DECLINED:'Customer declined',LEGACY_PAID:'Paid before approval workflow',LEGACY_RELEASED:'Released before approval workflow',NOT_OFFERED:'Quote not offered'};
    box.append(make('strong',labels[status]||'Approval unavailable'));
    if(status==='AWAITING_APPROVAL')box.append(make('p','Do not start production until the customer accepts.'));
    if(status==='ACCEPTED'||status==='DECLINED'){
        const d=request.quoteDecision;
        box.append(make('p','Decision recorded: '+displayDate(request.approval?.decidedAt)));
        if(d?.reason)box.append(make('p','Customer reason: '+d.reason,'quote-notes'));
        if(d?.notification?.status)box.append(make('small','Owner notification: '+({SENT:'Accepted by email service',FAILED:'Failed — decision is saved',UNCERTAIN:'Unconfirmed — decision is saved',SENDING:'Sending or awaiting confirmation'}[d.notification.status]||'Unknown')));
    }
    if(request.quoteHistory?.length){
        const history=make('details');history.append(make('summary','Previous quote revisions'));
        for(const h of [...request.quoteHistory].reverse())history.append(make('p',money(h.quote?.totalCents)+' · '+(h.decision?.status||'No decision')+' · replaced '+displayDate(h.replacedAt)));
        box.append(history);
    }
    return box;
}

function confirmDelivery(request,quote,action) {
    const verb = action === 'RETRY' ? 'Retry this quote email?' : 'Publish this saved quote and send the email?';
    return confirm([
        verb,'',
        'Customer: ' + (request.customer?.name || 'Unnamed customer'),
        'Customer email: ' + (request.customer?.email || 'Unavailable'),
        'Quote total: ' + money(quote.totalCents),'',
        environment.testEmail?'TEST MODE: email is sent only to the foundry owner.':'This email will be sent to the saved customer address.',
        'A new private project link will be generated.',
        action === 'RETRY'
            ? 'The previous private link will be replaced.'
            : 'The quote will await customer approval before production can begin.',
        'Payment remains disabled.'
    ].join('\n'));
}

function readOnlyQuote(request, section, save, deliver, reload, active) {
    const q=request.quote;
    if (!q) {section.append(make('p','No saved quote.'));return section;}
    const details=make('div',null,'quote-readonly');
    const specs=make('div',null,'quote-specs');
    for(const [label,value] of [
        ['Quoted quantity',q.quantity],
        ['Width',q.dimensions?.width!=null?q.dimensions.width+' in':'—'],
        ['Height',q.dimensions?.height!=null?q.dimensions.height+' in':'—'],
        ['Depth',q.dimensions?.depth!=null?q.dimensions.depth+' in':'—'],
        ['Estimated turnaround',q.turnaround || '—']
    ]) {const d=make('div');d.append(make('span',label),make('strong',value));specs.append(d);}
    details.append(specs);
    if(q.notes){details.append(make('h4','Customer notes'),make('p',q.notes,'quote-notes'));}
    const totals=make('div',null,'quote-totals');
    for(const [label,value] of [
        ['Price per casting',q.unitPriceCents],['Subtotal',q.subtotalCents],['Shipping',q.shippingCents],['Tax',q.taxCents],['Total',q.totalCents]
    ]) totals.append(row(label,money(value)));
    details.append(totals);
    section.append(details,deliverySummary(request));
    const status=make('p');status.setAttribute('role','status');
    const actions=make('div',null,'quote-actions');
    const refresh=button('Reload quote','secondary');
    refresh.onclick=()=>reload();
    const email=request.quoteEmail;
    const eligible=!request.archivedAt&&request.status==='NEW'&&q.status==='OFFERED'&&request.payment==null&&request.production==null;
    let action, control;
    if(eligible && email?.status==='FAILED' && email.quoteRevision===q.revision && !email.messageId && q.sentAt==null){
        action='RETRY';control=button('Retry Quote Email');
    }else if(email?.status==='SENDING'){
        action='CHECK';control=button('Check Delivery Status','secondary');
    }
    if(control){
        control.onclick=async()=>{
            if(control.disabled||!active())return;
            if(action==='RETRY'&&!confirmDelivery(request,q,action))return;
            control.disabled=true;refresh.disabled=true;
            status.textContent=action==='CHECK'?'Checking delivery…':'Retrying quote delivery…';
            try{
                const result=await deliver({action,expectedRevision:request.revision});
                if(!active())return;
                if(result.requestId!==request.requestId||typeof result.revision!=='string')throw Error('Unexpected delivery response.');
                await reload();
            }catch(e){
                if(!active())return;
                status.textContent='Delivery result not confirmed. Reload the quote and check the recorded status before trying again.';
                refresh.disabled=false;
            }
        };
        actions.append(control);
    }
    const canRevise=eligible&&request.paymentRelease==null&&['SENT','FAILED'].includes(email?.status)&&
        (!request.projectProgress||(request.projectProgress.stage==='PLANNING'&&!request.projectProgress.photos?.length&&!request.projectProgress.history?.some(h=>h.stage!=='PLANNING')));
    if(canRevise){
        const revise=button('Revise Quote','secondary');
        revise.onclick=()=>{if(active())section.replaceWith(renderQuoteEditor(request,save,deliver,reload,active,true));};
        actions.append(revise);
    }
    actions.append(refresh);section.append(actions,status);
    return section;
}

export function renderQuoteEditor(request, save, deliver, reload, active, replacing=false){
    const section=make('section',null,'custom-quote quote-editor');const q=request.quote;
    section.append(make('h3','Casting quote'),make('p',`Requested quantity: ${request.quantity} · ${q?.status || 'No draft yet'}`));
    section.append(approvalSummary(request));
    if(!replacing&&(request.archivedAt||request.status!=='NEW'||request.payment!=null||request.production!=null||(q!=null&&q.status!=='DRAFT')||request.quoteEmail!=null)){
        return readOnlyQuote(request,section,save,deliver,reload,active);
    }
    if(replacing)section.append(make('p','Saving a revised draft withdraws the current offer and clears its approval. The new quote must be sent and accepted again.','approval-warning'));
    const form=make('form');const fields=make('fieldset',null,'quote-fields');const inputs={};
    let revision=request.revision,savedQuote=replacing?null:q,dirty=replacing,busy=false,needsReload=false;
    function field(key,label,value,opts={}){const l=make('label',label);const i=make(opts.multiline?'textarea':'input');if(!opts.multiline)i.type=opts.type||'text';for(const [k,v] of Object.entries(opts)){if(!['multiline','type'].includes(k))i[k]=v;}i.value=value??'';i.name=key;l.append(i);fields.append(l);inputs[key]=i;return i;}
    field('unitPriceCents','Casting price per unit ($)',q?(q.unitPriceCents/100).toFixed(2):'',{type:'number',min:'0.01',max:'100000',step:'0.01',required:true});
    field('quantity','Quoted quantity',q?.quantity??request.quantity,{type:'number',min:'1',max:'1000',step:'1',required:true});
    field('shippingCents','Total shipping ($)',q?(q.shippingCents/100).toFixed(2):'0.00',{type:'number',min:'0',max:'100000',step:'0.01',required:true});
    for(const k of ['width','height','depth'])field(k,`Finished ${k} (in)`,q?.dimensions?.[k],{type:'number',min:'0',max:'1000',step:'any',required:true});
    field('turnaround','Estimated turnaround',q?.turnaround,{required:true,maxLength:250});
    field('notes','Customer notes',q?.notes,{multiline:true,maxLength:5000,rows:4});
    const totals=make('div',null,'quote-totals');const status=make('p');status.setAttribute('role','status');
    const saveBtn=button(replacing?'Save Revised Draft':'Save Draft','secondary');saveBtn.type='submit';
    const sendBtn=button('Send Quote');
    const refresh=button('Reload saved quote','secondary');refresh.hidden=true;
    refresh.onclick=()=>{if(!busy && (!dirty||confirm('Reload this request and discard unsaved edits?')))reload();};
    function payload(){return {expectedRevision:revision,...(replacing?{replaceOffered:true}:{}),unitPriceCents:cents(inputs.unitPriceCents.value),quantity:Number(inputs.quantity.value),shippingCents:cents(inputs.shippingCents.value),width:Number(inputs.width.value),height:Number(inputs.height.value),depth:Number(inputs.depth.value),turnaround:inputs.turnaround.value.trim(),notes:inputs.notes.value.trim()};}
    function calculate(){const p=payload();const subtotal=p.unitPriceCents*p.quantity,total=subtotal+p.shippingCents;totals.replaceChildren();for(const [label,value] of [['Subtotal',subtotal],['Shipping',p.shippingCents],['Sales tax (disabled)',0],['Estimated total',total]])totals.append(row(label,value>=0?money(value):'—'));return p;}
    function updateControls(){
        section.dataset.dirty=String(dirty);
        fields.disabled=busy||needsReload;
        saveBtn.disabled=busy||needsReload;
        sendBtn.disabled=busy||needsReload||dirty||!savedQuote||!revision;
        sendBtn.title=sendBtn.disabled?'Save the current draft before sending.':'Publish and email the saved quote.';
        refresh.hidden=!needsReload;
        refresh.disabled=busy;
    }
    form.oninput=()=>{if(busy||needsReload)return;dirty=true;calculate();status.textContent='Unsaved changes. Save the draft before sending.';updateControls();};
    form.onsubmit=async e=>{
        e.preventDefault();if(busy||needsReload||!active())return;
        const p=calculate();
        if(!revision||!Number.isSafeInteger(p.unitPriceCents)||p.unitPriceCents<1||!Number.isSafeInteger(p.shippingCents)||p.shippingCents<0||!Number.isSafeInteger(p.quantity)||p.quantity<1||p.quantity>1000||p.unitPriceCents*p.quantity+p.shippingCents>99999999||!p.turnaround||['width','height','depth'].some(k=>!Number.isFinite(p[k])||p[k]<=0||p[k]>1000)){status.textContent='Enter valid pricing, quantity, positive dimensions and turnaround.';return;}
        if(replacing&&!confirm('Withdraw the existing quote and save a new draft? Any existing approval will be cleared.'))return;
        busy=true;updateControls();status.textContent='Saving draft…';
        try{
            const result=await save(p);if(!active())return;
            if(result.requestId!==request.requestId||typeof result.revision!=='string'||result.quote?.status!=='DRAFT')throw Error('Unexpected save response.');
            if(replacing){await reload();return;}
            revision=result.revision;savedQuote=result.quote;dirty=false;
            status.textContent=`Draft saved. Total: ${money(savedQuote.totalCents)}. No email sent.`;
        }catch(e){
            if(!active())return;
            status.textContent=e.status===409?'Quote or store settings changed. Reload before saving again.':'Unable to confirm draft save. Reload to verify before retrying.';
            needsReload=true;
        }finally{if(active()){busy=false;updateControls();}}
    };
    sendBtn.onclick=async()=>{
        if(sendBtn.disabled||busy||dirty||needsReload||!savedQuote||!active())return;
        if(!confirmDelivery(request,savedQuote,'SEND'))return;
        busy=true;updateControls();status.textContent=environment.testEmail?'Publishing quote and sending test email…':'Publishing quote and sending customer email…';
        try{
            const result=await deliver({action:'SEND',expectedRevision:revision});
            if(!active())return;
            if(result.requestId!==request.requestId||typeof result.revision!=='string')throw Error('Unexpected delivery response.');
            await reload();
        }catch(e){
            if(!active())return;
            needsReload=true;busy=false;
            status.textContent='Delivery result not confirmed. Reload the quote and check its status before taking further action.';
            updateControls();
        }
    };
    const actions=make('div',null,'quote-actions');actions.append(saveBtn,sendBtn,refresh);if(replacing){const cancel=button('Cancel Revision','secondary');cancel.onclick=()=>{if(!busy&&confirm('Discard revised quote edits?'))reload();};actions.append(cancel);}
    form.append(fields,totals,actions,status,make('small',environment.testEmail?'Test mode: quote emails go only to the foundry owner. Payment is disabled.':'The saved customer will receive the quote. Payment remains disabled until release is available.'));
    section.append(form);calculate();updateControls();return section;
}
