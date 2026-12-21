// The public storefront groups products by category and availability, preserving catalog order within those groups.
export function moveProduct(order, source, target, category) {
    const slots=[], group=[];
    order.forEach((p,i)=>{ if (!p.archivedAt && p.category===category) {slots.push(i);group.push(p);} });
    const from=group.findIndex(p=>p.id===source), to=group.findIndex(p=>p.id===target);
    if(from<0||to<0||from===to)return order.slice();
    group.splice(to,0,group.splice(from,1)[0]);
    const next=order.slice();
    slots.forEach((slot,i)=>{next[slot]=group[i];});
    return next;
}
export function setupCatalogOrder({getCatalog, reload, auth, endpoint}) {
    const make=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
    const button=make("button","Reorder listings");
    button.type="button";button.className="secondary";button.disabled=true;
    document.getElementById("new-product-button").before(button);
    const dialog=make("dialog");dialog.className="catalog-order-dialog";dialog.setAttribute("aria-label","Reorder listings");
    const title=make("h2","Reorder listings");
    const intro=make("p","Arrange each category. Available listings still appear before sold or reserved ones.");
    const label=make("label","Category");
    const category=make("select");category.setAttribute("aria-label","Listing category");
    for(const [value,text] of [["miniatures","Miniatures"],["statues","Statues"]]){const o=make("option",text);o.value=value;category.append(o);}
    label.append(category);
    const list=make("ol");list.className="catalog-order-list";
    const status=make("p");status.setAttribute("role","status");
    const actions=make("div");actions.className="heading-actions";
    const cancel=make("button","Cancel");cancel.type="button";cancel.className="secondary";
    const save=make("button","Save order");save.type="button";
    actions.append(cancel,save);dialog.append(title,intro,label,list,status,actions);
    document.body.append(dialog);
    let expected=[], ordered=[], busy=false, dragging=null, stale=false;
    const ids=()=>ordered.map(p=>p.id);
    const dirty=()=>ids().some((id,i)=>id!==expected[i]);
    function render(focusId, direction) {
        list.replaceChildren();
        const group=ordered.filter(p=>!p.archivedAt&&p.category===category.value);
        group.forEach((p,i)=>{
            const row=make("li");row.draggable=!busy&&!stale;
            const name=make("span",p.title||p.id);
            const note=make("small",[p.status==="published"?"Published":"Draft",p.availability].filter(Boolean).join(" · "));
            name.append(note);
            row.append(name);
            for(const [delta,text] of [[-1,"↑"],[1,"↓"]]){
                const move=make("button",text);move.type="button";move.className="secondary";move.disabled=busy||stale||!group[i+delta];
                move.setAttribute("aria-label",(delta<0?"Move up: ":"Move down: ")+(p.title||p.id));
                move.addEventListener("click",()=>{ordered=moveProduct(ordered,p.id,group[i+delta].id,category.value);render(p.id,delta);});
                row.append(move);
                if(focusId===p.id&&direction===delta&&!move.disabled)queueMicrotask(()=>move.focus());
            }
            row.addEventListener("dragstart",event=>{dragging=p.id;event.dataTransfer.setData("text/plain",p.id);event.dataTransfer.effectAllowed="move";});
            row.addEventListener("dragover",event=>{if(dragging&&!busy&&!stale){event.preventDefault();event.dataTransfer.dropEffect="move";}});
            row.addEventListener("drop",event=>{event.preventDefault();if(dragging&&!busy&&!stale){ordered=moveProduct(ordered,dragging,p.id,category.value);dragging=null;render();}});
            row.addEventListener("dragend",()=>{dragging=null;});
            list.append(row);
        });
        if(!group.length)list.append(make("li","No listings in this category."));
        save.disabled=busy||stale||!dirty();cancel.disabled=busy;category.disabled=busy;
    }
    button.addEventListener("click",()=>{
        const catalog=getCatalog();
        if(!catalog.length)return;
        ordered=catalog.slice();expected=ids();busy=false;stale=false;dragging=null;status.textContent="";
        render();dialog.showModal();
    });
    category.addEventListener("change",()=>render());
    cancel.addEventListener("click",()=>dialog.close());
    dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault();});
    save.addEventListener("click",async()=>{
        if(busy||stale||!dirty())return;
        busy=true;status.textContent="Saving order…";render();
        try{
            const user=await auth();
            if(!user||user.expired||!user.access_token)throw Error("Sign in again before saving.");
            const response=await fetch(endpoint+"/order",{method:"PUT",headers:{Authorization:"Bearer "+user.access_token,"Content-Type":"application/json"},body:JSON.stringify({expectedIds:expected,orderedIds:ids()})});
            if(response.status===409){stale=true;throw Error("Catalog changed. Cancel, refresh the catalog and try again.");}
            if(!response.ok)throw Error("Unable to save order (HTTP "+response.status+").");
            dialog.close();await reload();
        }catch(error){status.textContent=error.message||"Unable to save order. Refresh before retrying.";}
        finally{busy=false;render();}
    });
    return {setEnabled(value){button.disabled=!value;}};
}
