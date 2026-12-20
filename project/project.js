"use strict";

const ENDPOINT = "https://kmdwr6azo7.execute-api.us-east-2.amazonaws.com/project/view";
const DECISION_ENDPOINT = "https://kmdwr6azo7.execute-api.us-east-2.amazonaws.com/project/decision";
const byId = id => document.getElementById(id);
const text = (id, value) => { byId(id).textContent = value; };
const tokenPattern = /^[a-f0-9]{64}$/;
const token = () => location.hash.slice(1);
const adminPreview = new URLSearchParams(location.search).get("admin-preview") === "1" &&
    window.parent !== window;

// Never read a token or make a public project request in this mode.
function requestAdminPreview(current, signal) {
    return new Promise((resolve, reject) => {
        function cleanup() {
            window.removeEventListener("message", receive);
            signal.removeEventListener("abort", abort);
        }
        function abort() { cleanup(); reject(new Error("Preview interrupted")); }
        function receive(event) {
            if (event.origin !== location.origin || event.source !== window.parent ||
                event.data?.type !== "foundry-preview-response" ||
                event.data.generation !== current) return;
            cleanup();
            if (event.data.temporary) reject(new Error("Preview request failed"));
            else resolve(event.data.data);
        }
        if (signal.aborted) { abort(); return; }
        window.addEventListener("message", receive);
        signal.addEventListener("abort", abort, {once:true});
        window.parent.postMessage({type:"foundry-preview-request",generation:current},location.origin);
    });
}

let generation = 0;
let decisionRequest, decisionQuote, chosenDecision;
let emailDecision = adminPreview ? null : new URLSearchParams(location.search).get("decision");
let activeRequest;
let thumbnailExpiry = 0;
let progressExpiry = 0;
const productionStages = [
    ["PLANNING","Planning"],["MODELS_PRINTED","Models printed"],["PREPARING_MOLDS","Preparing molds"],["CASTING","Bronze casting"],["FINISHING","Finishing and polishing"],["READY_TO_SHIP","Ready to ship"],["SHIPPED","Shipped"]
];

function showState(id) {
    for (const state of ["loading", "unavailable", "project"]) {
        byId(state).hidden = state !== id;
    }
}

function closeViewer() {
    if (byId("viewer").open) byId("viewer").close();
}

function clearProject() {
    decisionRequest?.abort();
    decisionRequest = null;
    decisionQuote = null;
    chosenDecision = null;
    if (byId("decision-dialog").open) byId("decision-dialog").close();
    byId("approval-section").hidden = true;
    byId("approval-actions").hidden = true;
    byId("refresh-approval").hidden = true;
    text("approval-feedback","");
    byId("payment").disabled = true;
    byId("refresh-payment").hidden = true;
    closeViewer();
    byId("components").replaceChildren();
    for (const id of ["reference","quote-status","file-count","quantity","width","height","depth","turnaround","notes","unit-price","price-quantity","subtotal","shipping","tax","total","payment-note","preview-status"]) text(id, "");
    thumbnailExpiry = 0;
    progressExpiry = 0;
    byId("production-section").hidden = true;
    byId("production-gallery").hidden = true;
    byId("production-history").hidden = true;
    for (const id of ["production-timeline","production-photos","production-history-list"]) byId(id).replaceChildren();
    for (const id of ["production-stage","production-date","production-notes","production-updated","production-photo-status"]) text(id,"");
}

function unavailable(temporary = false) {
    clearProject();
    text("error-title", temporary ? "Unable to open your project" : "Project unavailable");
    text("error-message", temporary
        ? "The foundry could not retrieve your quote right now. Please try again."
        : "This private link is invalid, has been replaced, or the quote is not available yet. Please contact the foundry if you need a new link.");
    byId("retry").hidden = !temporary;
    showState("unavailable");
    byId("error-title").focus();
}

function safeThumbnailUrl(value, requestId) {
    if (typeof value !== "string") return null;
    try {
        const u = new URL(value);
        const bucket = "like-a-fish-foundry-prod-files-891377401503";
        const virtualHosts = [bucket + ".s3.us-east-2.amazonaws.com", bucket + ".s3.amazonaws.com"];
        const pathHosts = ["s3.us-east-2.amazonaws.com", "s3.amazonaws.com"];
        if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash || !u.searchParams.has("X-Amz-Signature")) return null;
        if (!virtualHosts.includes(u.hostname) &&
            !(pathHosts.includes(u.hostname) && u.pathname.startsWith("/" + bucket + "/"))) return null;
        const key=pathHosts.includes(u.hostname)?u.pathname.slice(bucket.length+1):u.pathname;
        if(!/^[a-f0-9-]{36}$/i.test(requestId)||!key.startsWith("/production/models/"+requestId+"/")||!/^\/production\/models\/[a-f0-9-]{36}\/[a-f0-9-]{36}\/thumbnail\.webp$/i.test(key)||!u.searchParams.has("X-Amz-Signature"))return null;
        return u.href;
    } catch { return null; }
}

function validQuote(q) {
    return q && ["OFFERED", "PAID"].includes(q.status) && q.currency === "USD" &&
        Number.isSafeInteger(q.quantity) && q.quantity > 0 &&
        ["unitPriceCents","shippingCents","subtotalCents","taxCents","totalCents"].every(k => Number.isSafeInteger(q[k]) && q[k] >= 0) &&
        q.unitPriceCents * q.quantity === q.subtotalCents &&
        q.subtotalCents + q.shippingCents + q.taxCents === q.totalCents;
}

function openViewer(url, name, progress = false) {
    if (Date.now() >= (progress ? progressExpiry : thumbnailExpiry)) {
        text(progress ? "production-photo-status" : "preview-status", "Image link expired. Refresh to load it again.");
        byId(progress ? "refresh-progress" : "refresh-previews").focus();
        return;
    }
    text("viewer-title", name);
    const img = byId("viewer-image");
    img.hidden = false;
    img.classList.remove("zoomed");
    byId("viewer-zoom").hidden=!progress;
    text("viewer-zoom","Zoom 2×");
    byId("viewer-error").hidden = true;
    img.alt = progress ? name : "Bronze preview of " + name;
    text("viewer-note", progress ? "Photograph from the foundry." : "Digital model preview — actual casting finish may vary.");
    img.src = url;
    byId("viewer").showModal();
}

function placeholder(message) {
    const item = document.createElement("div");
    item.className = "no-preview";
    item.textContent = message;
    return item;
}

function renderFile(file, requestId) {
    const name = typeof file?.fileName === "string" ? file.fileName : "STL component";
    const figure = document.createElement("figure");
    figure.className = "component";
    const url = safeThumbnailUrl(file?.thumbnailUrl,requestId);
    if (url) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "component-image";
        button.setAttribute("aria-label", "Enlarge preview of " + name);
        const img = document.createElement("img");
        img.alt = "Bronze preview of " + name;
        img.referrerPolicy = "no-referrer";
        const zoom = document.createElement("span");
        zoom.textContent = "Enlarge ↗";
        zoom.className = "zoom-label";
        img.addEventListener("error", () => {
            button.replaceWith(placeholder("Preview could not load"));
            text("preview-status", "If a preview fails to load, select Refresh previews.");
        }, { once: true });
        button.addEventListener("click", () => openViewer(url, name));
        button.append(img, zoom);
        figure.append(button);
        img.src = url;
    } else {
        figure.append(placeholder("Preview not available"));
    }
    const caption = document.createElement("figcaption");
    caption.textContent = name;
    figure.append(caption);
    return figure;
}

function safeProgressPhotoUrl(value, requestId, photoId) {
    const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    if (typeof value !== "string" || !uuid.test(requestId) || !uuid.test(photoId)) return null;
    try {
        const u = new URL(value);
        const bucket = "like-a-fish-foundry-prod-files-891377401503";
        const key = `/production/progress/${requestId}/${photoId}.jpg`;
        if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash || !u.searchParams.has("X-Amz-Signature")) return null;
        if ([bucket+".s3.us-east-2.amazonaws.com",bucket+".s3.amazonaws.com"].includes(u.hostname) && u.pathname===key) return u.href;
        if (["s3.us-east-2.amazonaws.com","s3.amazonaws.com"].includes(u.hostname) && u.pathname==="/"+bucket+key) return u.href;
        return null;
    } catch { return null; }
}

function renderProgress(data) {
    const p=data.projectProgress;
    const index=productionStages.findIndex(([key])=>key===p?.stage);
    if(index<0) return;
    const node=(tag,value,cls)=>{const el=document.createElement(tag);if(value!=null)el.textContent=value;if(cls)el.className=cls;return el;};
    text("production-stage",productionStages[index][1]);
    byId("production-date").hidden=true;
    if(typeof p.estimatedCompletion==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(p.estimatedCompletion)){
        const value=new Date(p.estimatedCompletion+"T00:00:00Z");
        if(Number.isFinite(value.getTime())){
            text("production-date","Estimated completion: "+value.toLocaleDateString("en-US",{dateStyle:"long",timeZone:"UTC"}));
            byId("production-date").hidden=false;
        }
    }
    for(let i=0;i<productionStages.length;i++){
        const item=node("li",productionStages[i][1],i===index?"current":i<index?"done":"");
        if(i===index)item.setAttribute("aria-current","step");
        byId("production-timeline").append(item);
    }
    byId("production-notes").hidden=!p.notes;
    text("production-notes",typeof p.notes==="string"?p.notes:"");
    if(typeof p.updatedAt==="string"&&Number.isFinite(Date.parse(p.updatedAt)))text("production-updated","Updated "+new Date(p.updatedAt).toLocaleDateString(undefined,{dateStyle:"medium"}));
    const photos=Array.isArray(p.photos)?p.photos.slice(0,30):[];
    progressExpiry=Date.now()+Math.max(0,(Number(p.photoExpiresIn)||300)-15)*1000;
    if(photos.length){
        byId("production-gallery").hidden=false;
        for(let i=0;i<photos.length;i++){
            const photo=photos[i],name=photo?.caption||"Progress photo "+(i+1);
            const url=safeProgressPhotoUrl(photo?.url,data.requestId,photo?.photoId);
            const figure=node("figure",null,"component progress-photo");
            if(url){
                const b=node("button",null,"component-image progress-photo-image");
                b.type="button";b.setAttribute("aria-label","Enlarge "+name);
                const img=node("img");img.alt=name;img.referrerPolicy="no-referrer";img.loading="lazy";
                img.addEventListener("error",()=>{
                    b.replaceWith(placeholder("Photo could not load"));
                    text("production-photo-status","Refresh updates if a photo fails to load.");
                },{once:true});
                b.addEventListener("click",()=>openViewer(url,name,true));
                b.append(img,node("span","Enlarge ↗","zoom-label"));figure.append(b);img.src=url;
            }else figure.append(placeholder("Photo not available"));
            if(photo?.caption)figure.append(node("figcaption",photo.caption));
            byId("production-photos").append(figure);
        }
    }
    const history=Array.isArray(p.history)?p.history.slice(-20):[];


    for(const entry of history.reverse()){
        const label=productionStages.find(([k])=>k===entry.stage)?.[1];
        if(!label)continue;
        const block=node("div",null,"history-entry");
        block.append(node("strong",label));
        if(Number.isFinite(Date.parse(entry.createdAt)))block.append(node("small",new Date(entry.createdAt).toLocaleDateString(undefined,{dateStyle:"medium"}),"muted"));
        if(entry.summary)block.append(node("p",entry.summary,"notes"));
        if(entry.notes)block.append(node("p",entry.notes,"notes"));
        byId("production-history-list").append(block);
        byId("production-history").hidden=false;
    }
    byId("production-section").hidden=false;
}

function showDecision(action) {
    if (adminPreview || !decisionQuote || decisionRequest || !["ACCEPT","DECLINE"].includes(action) ||
        decisionQuote.token !== token()) return;
    chosenDecision = action;
    const accepting = action === "ACCEPT";
    text("decision-title",accepting?"Accept this quote?":"Decline this quote?");
    text("decision-description",accepting
        ? "I agree to the quoted casting specifications and total of "+decisionQuote.total+". The foundry can begin production. No payment is collected today."
        : "The foundry will be notified that you do not wish to proceed with this quote. You can contact the foundry to discuss a revised quote.");
    byId("decline-reason-label").hidden = accepting;
    byId("decline-reason").value = "";
    text("confirm-decision",accepting?"Confirm acceptance":"Confirm decline");
    if (!byId("decision-dialog").open) byId("decision-dialog").showModal();
    byId("cancel-decision").focus();
}

function renderApproval(data, total) {
    const status=data.approval?.status;
    if(data.quote.status==="PAID" || !["AWAITING_APPROVAL","ACCEPTED","DECLINED"].includes(status)) return;
    const section=byId("approval-section");
    section.hidden=false;section.dataset.status=status;
    const approved=status==="ACCEPTED",declined=status==="DECLINED";
    text("approval-heading",approved?"Quote accepted":declined?"Quote declined":"Your approval is needed");
    let message=approved?"Thank you for approving your quote! The foundry can begin production.":declined?"The foundry has recorded your decision. Contact us if you would like a revised quote.":"Review the price and specifications, then accept or decline. We will wait for your approval before beginning production. No payment is due today.";
    if((approved||declined)&&Number.isFinite(Date.parse(data.approval.decidedAt)))message+=" Recorded "+new Date(data.approval.decidedAt).toLocaleDateString()+".";
    if(adminPreview&&status==="AWAITING_APPROVAL")message+=" Actions are disabled in this admin preview.";
    text("approval-summary",message);
    const canDecide=!adminPreview&&status==="AWAITING_APPROVAL"&&data.decisionEnabled===true&&tokenPattern.test(token())&&
        typeof data.quote.revision==="string"&&/^[a-f0-9-]{36}$/i.test(data.quote.revision);
    byId("approval-actions").hidden=status!=="AWAITING_APPROVAL"||(!canDecide&&!adminPreview);
    for(const id of ["accept-quote","decline-quote"])byId(id).disabled=!canDecide;
    if(canDecide)decisionQuote={revision:data.quote.revision,token:token(),total};
    if(!adminPreview&&status==="AWAITING_APPROVAL"&&!canDecide){
        text("approval-feedback","Approval is not available yet. Refresh the page or contact the foundry.");
        byId("refresh-approval").hidden=false;
    }
}

async function submitDecision() {
    if(adminPreview||!byId("decision-dialog").open||!decisionQuote||decisionRequest||!chosenDecision||decisionQuote.token!==token())return;
    const snapshot=decisionQuote,action=chosenDecision,current=generation;
    const reason=action==="DECLINE"?byId("decline-reason").value.trim():"";
    byId("decision-dialog").close();
    const controller=new AbortController();decisionRequest=controller;
    const timeout=setTimeout(()=>controller.abort(),35000);
    for(const id of ["accept-quote","decline-quote"])byId(id).disabled=true;
    text("approval-feedback","Recording your decision…");
    const stillCurrent=()=>generation===current&&decisionRequest===controller&&token()===snapshot.token;
    try{
        const result=await fetch(DECISION_ENDPOINT,{method:"POST",headers:{"Content-Type":"application/json"},
            body:JSON.stringify({token:snapshot.token,quoteRevision:snapshot.revision,action,confirmed:true,reason}),
            credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",signal:controller.signal});
        if(!stillCurrent())return;
        if([403,404,410].includes(result.status)){unavailable();return;}
        if(!result.ok)throw Error("Decision not confirmed");
        const data=await result.json();
        if(!stillCurrent())return;
        if(data.approval?.status!==(action==="ACCEPT"?"ACCEPTED":"DECLINED"))throw Error("Unexpected decision response");
        await loadProject();
    }catch{
        if(stillCurrent()){
            decisionQuote=null;
            text("approval-feedback","We could not confirm your decision. Refresh quote status before trying again.");
            byId("refresh-approval").hidden=false;
        }
    }finally{
        clearTimeout(timeout);
        if(decisionRequest===controller)decisionRequest=null;
    }
}

function render(data) {
    const q = data.quote;
    if (!validQuote(q) || typeof data.requestId !== "string" || !Array.isArray(data.files)) {
        throw new Error("Invalid project response");
    }
    const currency = new Intl.NumberFormat("en-US", {style: "currency", currency: q.currency});
    const money = cents => currency.format(cents / 100);
    const dim = k => Number.isFinite(q.dimensions?.[k])
        ? q.dimensions[k] + (q.dimensions.unit === "in" ? " in" : "") : "Not specified";

    clearProject();
    text("reference", data.requestId);
    text("quote-status", q.status === "PAID" ? "Payment received" : "Quote offered");
    text("quantity", q.quantity + (q.quantity === 1 ? " complete casting" : " complete castings"));
    for (const k of ["width","height","depth"]) text(k, dim(k));
    text("turnaround", q.turnaround || "Not specified");
    text("notes", q.notes || "");
    byId("notes-section").hidden = !q.notes;
    text("unit-price", money(q.unitPriceCents));
    text("price-quantity", q.quantity);
    text("subtotal", money(q.subtotalCents));
    text("shipping", money(q.shippingCents));
    text("tax", money(q.taxCents));
    text("total", money(q.totalCents));

    const count = data.files.length;
    text("file-count", count + (count === 1 ? " component" : " components"));
    thumbnailExpiry = Date.now() + Math.max(0, (Number(data.thumbnailExpiresIn) || 300) - 15) * 1000;
    byId("components").append(...data.files.map(f=>renderFile(f,data.requestId)));
    if (!count) byId("components").append(placeholder("No components available"));
    byId("refresh-previews").hidden = !data.files.some(f => safeThumbnailUrl(f.thumbnailUrl,data.requestId));
    renderProgress(data);
    const paid = q.status === "PAID";
    const approval=data.approval?.status;
    const awaiting=approval==="AWAITING_APPROVAL", declined=approval==="DECLINED";
    renderApproval(data,money(q.totalCents));
    if(!paid)text("quote-status",declined?"Quote declined":awaiting?"Awaiting your approval":"In progress");
    byId("payment").disabled=true;
    byId("payment").hidden=!paid&&(awaiting||declined);
    byId("payment-note").hidden=!paid&&(awaiting||declined);
    byId("refresh-payment").hidden=adminPreview||paid||awaiting||declined;
    text("payment",paid?"Paid":"In progress");
    text("refresh-payment","Refresh project status");
    text("payment-note",paid?"Your payment has been recorded.":"No payment is due yet. The foundry will contact you when your casting is ready for purchase.");
    showState("project");
    if(decisionQuote && ["accept","decline"].includes(emailDecision)){
        const action=emailDecision.toUpperCase();emailDecision=null;
        // A link can only pre-open the confirmation. It never writes a decision.
        history.replaceState(null,"",location.pathname+"#"+token());
        showDecision(action);
    }
}

async function loadProject() {
    const current = ++generation;
    activeRequest?.abort();
    clearProject();
    const value = adminPreview ? '' : token();
    if (!adminPreview && !tokenPattern.test(value)) {
        unavailable();
        return;
    }
    showState("loading");
    const controller = new AbortController();
    activeRequest = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
        if (adminPreview) {
            const data = await requestAdminPreview(current, controller.signal);
            if (current === generation) {
                if (data) render(data);
                else unavailable();
            }
            return;
        }
        const response = await fetch(ENDPOINT, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({token: value}),
            cache: "no-store",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal: controller.signal
        });
        if (current !== generation) return;
        if ([400,403,404,410].includes(response.status)) {
            unavailable();
            return;
        }
        if (!response.ok) throw new Error("Project request failed");
        const data = await response.json();
        if (current === generation) render(data);
    } catch {
        if (current === generation) unavailable(true);
    } finally {
        clearTimeout(timeout);
    }
}

byId("accept-quote").addEventListener("click",()=>showDecision("ACCEPT"));
byId("decline-quote").addEventListener("click",()=>showDecision("DECLINE"));
byId("confirm-decision").addEventListener("click",submitDecision);
byId("cancel-decision").addEventListener("click",()=>byId("decision-dialog").close());
byId("refresh-approval").addEventListener("click",loadProject);
byId("refresh-payment").addEventListener("click", loadProject);
byId("retry").addEventListener("click", loadProject);
byId("refresh-previews").addEventListener("click", loadProject);
byId("refresh-progress").addEventListener("click", loadProject);
byId("viewer-zoom").addEventListener("click",()=>{const zoom=byId("viewer-image").classList.toggle("zoomed");text("viewer-zoom",zoom?"Reset zoom":"Zoom 2×");});
byId("viewer-close").addEventListener("click", closeViewer);
byId("viewer").addEventListener("click", event => {
    if (event.target === byId("viewer")) closeViewer();
});
byId("viewer").addEventListener("close", () => {
    byId("viewer-image").removeAttribute("src");
});
byId("viewer-image").addEventListener("error", () => {
    if (!byId("viewer").open) return;
    byId("viewer-image").hidden = true;
    byId("viewer-error").hidden = false;
});
if(adminPreview) {
    document.addEventListener("click", event => {
        if(event.target.closest?.("a")) event.preventDefault();
    });
}
window.addEventListener("hashchange", () => {
    emailDecision=null;
    loadProject();
});
window.addEventListener("pageshow", event => {
    if (event.persisted) loadProject();
});
window.addEventListener("pagehide", () => {
    ++generation;
    activeRequest?.abort();
    clearProject();
    showState("loading");
});
loadProject();
