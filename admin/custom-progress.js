const MAX_PHOTOS=30, MAX_BYTES=1024*1024;
const stages=[
    ['PLANNING','Planning'],['MODELS_PRINTED','Models printed'],
    ['PREPARING_MOLDS','Preparing molds'],['CASTING','Bronze casting'],
    ['FINISHING','Finishing and polishing'],['READY_TO_SHIP','Ready to ship'],
    ['SHIPPED','Shipped']
];
const make=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
const button=(label,cls='secondary')=>{const b=make('button',label,cls);b.type='button';return b;};
function dateLabel(v){return v&&Number.isFinite(Date.parse(v))?new Date(v).toLocaleString():'—';}
function safePhotoUrl(value,requestId,photoId){
    try{
        const u=new URL(value),bucket='like-a-fish-foundry-stl-uploads';
        if(u.protocol!=='https:'||u.port||u.username||u.password)return null;
        const key=`/development/progress/${requestId}/${photoId}.jpg`;
        return ([bucket+'.s3.us-east-2.amazonaws.com',bucket+'.s3.amazonaws.com'].includes(u.hostname)&&u.pathname===key)||
            (['s3.us-east-2.amazonaws.com','s3.amazonaws.com'].includes(u.hostname)&&u.pathname==='/'+bucket+key)?u.href:null;
    }catch{return null;}
}
const toBlob=(canvas,quality)=>new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
const dataUrl=blob=>new Promise((resolve,reject)=>{const f=new FileReader();f.onload=()=>resolve(f.result);f.onerror=()=>reject(Error('Unable to read photo.'));f.readAsDataURL(blob);});
export async function compressProgressPhoto(file) {
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size<=0||file.size>25*1024*1024)throw Error('Choose a JPEG, PNG, or WebP photo up to 25 MiB.');
    const url=URL.createObjectURL(file),image=new Image();
    try{
        image.src=url;await image.decode();
        if(!image.naturalWidth||!image.naturalHeight)throw Error('Invalid photo.');
        const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
        if(!ctx)throw Error('Photo conversion is not available.');
        let ratio=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
        for(let round=0;round<5;round++){
            canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
            canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
            ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);
            ctx.drawImage(image,0,0,canvas.width,canvas.height);
            for(const quality of [0.9,0.8,0.65]){
                const blob=await toBlob(canvas,quality);
                if(blob?.type==='image/jpeg'&&blob.size>0&&blob.size<=MAX_BYTES)return await dataUrl(blob);
            }
            ratio*=0.75;
        }
        throw Error('Unable to compress this photo under 1 MiB.');
    }finally{URL.revokeObjectURL(url);}
}
export function renderProgressEditor(request,upload,publish,reload,active,preview){
    const section=make('section',null,'custom-quote custom-progress');
    section.append(make('h3','Production progress'));
    const approved=request.quote?.status==='PAID'||['ACCEPTED','LEGACY_RELEASED'].includes(request.approval?.status);
    if(!approved){section.append(make('p','Waiting for customer quote approval before production can begin.'));return section;}
    const eligible=['OFFERED','PAID'].includes(request.quote?.status)&&['NEW','QUOTED','AWAITING_PAYMENT','PAID','IN_PRODUCTION','COMPLETED','SHIPPED'].includes(request.status)&&request.quoteEmail?.status!=='SENDING';
    if(!eligible){section.append(make('p','Production updates become available after the quote is offered and email processing is complete.'));return section;}
    const current=request.projectProgress;
    const photos=(current?.photos||[]).map(p=>({photoId:p.photoId,caption:p.caption||'',url:safePhotoUrl(p.url,request.requestId,p.photoId)}));
    let busy=false,dirty=false,needsReload=false;
    const form=make('form'),fields=make('fieldset',null,'progress-fields');
    const stage=make('select');for(const [value,label] of stages){const option=make('option',label);option.value=value;stage.append(option);}stage.value=current?.stage||'PLANNING';
    const completion=make('input');completion.type='date';completion.value=current?.estimatedCompletion||'';
    const notes=make('textarea');notes.rows=4;notes.maxLength=2000;notes.value=current?.notes||'';
    for(const [label,el] of [['Current production stage',stage],['Estimated completion (optional)',completion],['Customer-visible progress notes',notes]]){const l=make('label',label);l.append(el);fields.append(l);}
    const grid=make('div',null,'progress-photo-grid');
    const empty=make('p','No progress photos yet.');
    const chooser=make('input');chooser.type='file';chooser.multiple=true;chooser.accept='image/jpeg,image/png,image/webp';chooser.setAttribute('aria-label','Choose progress photos');
    const count=make('small');
    const add=button('Add photos');add.onclick=()=>chooser.click();
    const save=button('Publish Progress Update','');save.type='submit';
    const refresh=button('Reload saved progress');refresh.onclick=()=>{if(!dirty||confirm('Discard unpublished progress changes and reload?'))reload();};
    const msg=make('p');msg.setAttribute('role','status');
    const published=make('p',current?.updatedAt?'Last published: '+dateLabel(current.updatedAt):'No progress has been published yet.');
    const history=make('div',null,'progress-admin-history');
    if(current?.history?.length){
        history.append(make('h4','Published history'));
        for(const h of [...current.history].reverse()){
            const row=make('div');row.append(make('strong',stages.find(([k])=>k===h.stage)?.[1]||h.stage),make('small',dateLabel(h.createdAt)));if(h.summary)row.append(make('p',h.summary));if(h.notes)row.append(make('p',h.notes));history.append(row);
        }
    }
    function controls(){
        fields.disabled=busy||needsReload;
        chooser.disabled=busy||needsReload||photos.length>=MAX_PHOTOS;
        add.disabled=chooser.disabled;save.disabled=busy||needsReload||(!dirty&&!!current);
        refresh.disabled=busy;
        for(const b of grid.querySelectorAll('button,input'))b.disabled=busy||needsReload||b.dataset.boundary==='true';
        section.dataset.dirty=String(dirty);
        count.textContent=`${photos.length} / ${MAX_PHOTOS} photos`;
        empty.hidden=photos.length>0;
    }
    function markDirty(){dirty=true;msg.textContent='Unpublished changes. Publish to update the customer page.';controls();}
    function draw(){
        grid.replaceChildren();
        photos.forEach((p,index)=>{
            const card=make('article',null,'progress-photo-card');
            const src=p.localUrl||p.url;
            if(src){
                const img=make('img');img.alt=p.caption||'Progress photo '+(index+1);img.referrerPolicy='no-referrer';img.src=src;
                const enlarge=button('','progress-image');enlarge.setAttribute('aria-label','Enlarge progress photo '+(index+1));enlarge.append(img);enlarge.onclick=()=>preview(src,p.caption||'Progress photo '+(index+1));
                img.onerror=()=>{enlarge.replaceChildren(make('span','Preview unavailable'));enlarge.dataset.boundary='true';enlarge.disabled=true;};
                card.append(enlarge);
            }else card.append(make('div','Preview unavailable','progress-image progress-placeholder'));
            const label=make('label','Caption');const caption=make('input');caption.value=p.caption;caption.maxLength=300;caption.placeholder='Optional photo caption';caption.oninput=()=>{p.caption=caption.value;markDirty();};label.append(caption);card.append(label);
            const actions=make('div',null,'progress-photo-actions');
            const up=button('← Earlier'),down=button('Later →'),remove=button('Remove');
            up.dataset.boundary=String(index===0);down.dataset.boundary=String(index===photos.length-1);
            up.onclick=()=>{if(index===0)return;[photos[index-1],photos[index]]=[photos[index],photos[index-1]];markDirty();draw();};
            down.onclick=()=>{if(index===photos.length-1)return;[photos[index],photos[index+1]]=[photos[index+1],photos[index]];markDirty();draw();};
            remove.onclick=()=>{photos.splice(index,1);markDirty();draw();};
            actions.append(up,down,remove);card.append(actions);grid.append(card);
        });
        controls();
    }
    function fieldChanged(){markDirty();}
    stage.onchange=fieldChanged;completion.onchange=fieldChanged;notes.oninput=fieldChanged;
    chooser.onchange=async()=>{
        const files=[...chooser.files];chooser.value='';
        if(!files.length||busy||needsReload)return;
        const available=MAX_PHOTOS-photos.length;
        if(files.length>available){msg.textContent='Select no more than '+available+' additional photos.';return;}
        busy=true;controls();
        const errors=[];
        for(const file of files){
            if(!active())return;
            msg.textContent='Preparing '+file.name+'…';
            try{const localUrl=await compressProgressPhoto(file);if(!active())return;photos.push({photoId:null,caption:'',localUrl});dirty=true;}
            catch(e){errors.push(file.name+': '+e.message);}
        }
        if(!active())return;
        busy=false;draw();msg.textContent=errors.length?errors.join(' · '):'Photos prepared locally. Publish when ready.';
    };
    form.onsubmit=async event=>{
        event.preventDefault();if(busy||needsReload||!active()||save.disabled)return;
        if(!confirm('Publish this production stage, notes, and photo gallery to the existing customer project page? No email will be sent.'))return;
        busy=true;controls();
        let publishing=false;
        try{
            for(let i=0;i<photos.length;i++){
                if(!active())return;
                const photo=photos[i];if(photo.photoId)continue;
                msg.textContent=`Uploading photo ${i+1} of ${photos.length}…`;
                const result=await upload({expectedRevision:request.revision,imageBase64:photo.localUrl.split(',')[1]});
                if(!active())return;
                if(result.requestId!==request.requestId||!/^[a-f0-9]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(result.photoId))throw Error('Unexpected photo upload response.');
                photo.photoId=result.photoId;
            }
            publishing=true;msg.textContent='Publishing progress…';
            const result=await publish({expectedRevision:request.revision,stage:stage.value,estimatedCompletion:completion.value||null,notes:notes.value.trim(),photos:photos.map(p=>({photoId:p.photoId,caption:p.caption.trim()}))});
            if(!active())return;
            if(result.requestId!==request.requestId||typeof result.revision!=='string')throw Error('Unexpected publish response.');
            dirty=false;await reload();
        }catch(e){
            if(!active())return;
            needsReload=publishing||e.status===409;
            msg.textContent=needsReload?'Publish or revision could not be confirmed. Reload the saved request before continuing.':'A photo upload failed. Your saved gallery is unchanged. Retry publishing when ready.';
        }finally{if(active()){busy=false;draw();}}
    };
    const heading=make('div',null,'progress-gallery-heading');
    heading.append(make('h4','Progress photo gallery'),count);
    const controlsRow=make('div',null,'quote-actions');controlsRow.append(add,save,refresh);
    // File input is visually hidden but triggered by the accessible Add photos button.
    chooser.hidden=true;
    form.append(fields,heading,empty,grid,chooser,controlsRow,msg,published);
    section.append(form,history);draw();return section;
}
