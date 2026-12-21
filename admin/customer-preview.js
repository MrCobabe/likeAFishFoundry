// Render the existing customer page using a fresh, authenticated admin read.
let currentPreview = null;

export function closeCustomerPreview() {
    currentPreview?.dispose();
}

export function customerView(request, id) {
    if (request?.requestId !== id ||
        request.projectAccessStatus !== 'ACTIVE' ||
        !['OFFERED', 'PAID'].includes(request.quote?.status)) return null;

    const q = request.quote;
    const p = request.projectProgress;
    return {
        requestId: id,
        quote: {
            status: q.status, revision: q.revision,
            unitPriceCents: q.unitPriceCents, quantity: q.quantity,
            shippingCents: q.shippingCents, subtotalCents: q.subtotalCents,
            taxCents: q.taxCents, totalCents: q.totalCents, currency: q.currency,
            dimensions: {unit:q.dimensions?.unit, width:q.dimensions?.width,
                height:q.dimensions?.height, depth:q.dimensions?.depth},
            turnaround:q.turnaround, notes:q.notes
        },
        files: (request.files ?? []).map(f => ({
            fileName:f.fileName, thumbnailUrl:f.thumbnailUrl
        })),
        // The customer endpoint grants 300-second thumbnail URLs.
        thumbnailExpiresIn: Math.min(request.thumbnailExpiresIn || 300, 300),
        projectProgress: p ? {
            stage:p.stage, estimatedCompletion:p.estimatedCompletion,
            notes:p.notes, updatedAt:p.updatedAt, photoExpiresIn:p.photoExpiresIn,
            photos:(p.photos ?? []).map(f=>({photoId:f.photoId,caption:f.caption,url:f.url})),
            history:(p.history ?? []).map(h=>({stage:h.stage,notes:h.notes,createdAt:h.createdAt,summary:h.summary}))
        } : null,
        paymentReleased: request.paymentReleaseAvailable!==false && ['ACCEPTED','LEGACY_RELEASED','LEGACY_PAID'].includes(request.approval?.status) && request.paymentRelease?.quoteRevision===q.revision &&
            !!request.paymentRelease?.enabledAt && !!request.paymentRelease?.pourCompletedAt,
        paymentState: q.status==='PAID'?'PAID':request.payment?.status ?? 'AVAILABLE',
        approval:request.approval?{status:request.approval.status,decidedAt:request.approval.decidedAt}:null,
        decisionEnabled:false,
        paymentEnabled: false
    };
}

export function openCustomerPreview(id, fetchRequest, active) {
    closeCustomerPreview();
    if (!active()) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'customer-page-preview';
    dialog.setAttribute('aria-label','Customer page preview');
    const header = document.createElement('div');
    header.className = 'customer-page-preview-header';
    const heading = document.createElement('strong');
    heading.textContent = 'Customer page preview · Published content';
    const close = document.createElement('button');
    close.className = 'secondary';
    close.type = 'button';
    close.textContent = 'Close preview';
    header.append(heading,close);
    const frame = document.createElement('iframe');
    frame.title = 'Published customer project';
    frame.referrerPolicy = 'no-referrer';
    dialog.append(header,frame);
    let disposed = false, latest = 0;
    const session = {
        dispose() {
            if(disposed) return;
            disposed = true;
            window.removeEventListener('message',receive);
            if(dialog.open) dialog.close();
            dialog.remove();
            if(currentPreview===session) currentPreview=null;
        }
    };
    function expectedFrame() {
        try {
            const url = new URL(frame.contentWindow.location.href);
            return url.origin===location.origin && url.pathname==='/project/' &&
                url.search==='?admin-preview=1';
        } catch { return false; }
    }
    async function receive(event) {
        if(disposed || event.source!==frame.contentWindow || event.origin!==location.origin ||
            !expectedFrame() || event.data?.type!=='foundry-preview-request' ||
            !Number.isSafeInteger(event.data.generation)) return;
        if(!active()) { session.dispose(); return; }
        const generation = event.data.generation;
        const sequence = ++latest;
        let data=null, temporary=false;
        try { data=customerView(await fetchRequest(),id); }
        catch { temporary=true; }
        if(disposed || sequence!==latest || !expectedFrame()) return;
        if(!active()) { session.dispose(); return; }
        frame.contentWindow.postMessage({type:'foundry-preview-response',generation,data,temporary},location.origin);
    }
    close.onclick=()=>session.dispose();
    dialog.addEventListener('close',()=>session.dispose());
    currentPreview=session;
    window.addEventListener('message',receive);
    document.body.append(dialog);
    frame.src='/project/?admin-preview=1';
    dialog.showModal();
}
