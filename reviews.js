(() => {
  "use strict";
  const endpoint="https://5nz8v5z5b3.execute-api.us-east-2.amazonaws.com";
  const root=document.getElementById("foundry-reviews"); if(!root)return;
  const $=id=>document.getElementById(id);
  const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;};
  async function call(path,data) {
    if(!/^https:\/\/[a-z0-9]+\.execute-api\.us-east-2\.amazonaws\.com$/.test(endpoint))throw Error("Reviews are not configured.");
    const r=await fetch(endpoint+path,{method:data?"POST":"GET",cache:"no-store",...(data?{headers:{"Content-Type":"application/json"},body:JSON.stringify(data)}:{})});
    const body=await r.json().catch(()=>({}));if(!r.ok)throw Error(body.message||"Unable to load reviews.");return body;
  }
  const status=(node,msg,error=false)=>{node.textContent=msg;node.classList.toggle("review-error",error);};
  const formatDate=n=>new Date(Number(n)*1000).toLocaleDateString(undefined,{year:"numeric",month:"long",day:"numeric"});
  function card(r){
    const item=el("article",null,"review-card");
    const stars=el("div","★".repeat(r.rating)+"☆".repeat(5-r.rating),"review-stars");stars.setAttribute("aria-label",r.rating+" out of 5 stars");item.append(stars);
    const meta=el("div",null,"review-meta");meta.append(el("strong",r.displayName),el("span",formatDate(r.createdAt)),el("span",r.verifiedPurchase?"Verified purchase":"Unverified review",r.verifiedPurchase?"review-verified":""));
    item.append(meta);if(r.productTitle)item.append(el("p",r.productTitle,"review-meta"));item.append(el("p",r.body));
    if(r.reply){const reply=el("div",null,"review-reply");reply.append(el("strong","Response from Like a Fish Foundry"),el("p",r.reply));item.append(reply);}
    return item;
  }
  let before=null;let loading=false;
  async function load(more=false){
    if(loading)return;loading=true;$("review-more").disabled=true;
    try{
      const d=await call("/reviews/list"+(more&&before?"?before="+encodeURIComponent(before):""));
      if(!more)$("review-list").replaceChildren();
      d.reviews.forEach(r=>$("review-list").append(card(r)));
      before=d.nextBefore||null;$("review-more").hidden=!before;
      status($("review-list-status"),$("review-list").children.length?"":"No reviews yet. Be the first to share your experience.");
    }catch(e){status($("review-list-status"),e.message,true);}
    finally{loading=false;$("review-more").disabled=false;}
  }
  $("review-more").onclick=()=>load(true);
  function show(mode){$("review-unverified").hidden=mode!=="unverified";$("review-email").hidden=mode!=="verified";$("review-mode-unverified").setAttribute("aria-pressed",String(mode==="unverified"));$("review-mode-verified").setAttribute("aria-pressed",String(mode==="verified"));}
  $("review-mode-unverified").onclick=()=>show("unverified");$("review-mode-verified").onclick=()=>show("verified");
  async function submit(form,path,body,onSuccess,feedback){
    const b=form.querySelector('button[type="submit"]');b.disabled=true;status(feedback,"Submitting…");
    try{const d=await call(path,body);status(feedback,d.message);onSuccess?.();}catch(e){status(feedback,e.message,true);}finally{b.disabled=false;}
  }
  $("review-unverified").onsubmit=e=>{
    e.preventDefault();const form=e.currentTarget;const d=new FormData(form);
    submit(form,"/reviews/unverified",{rating:Number(d.get("rating")),body:d.get("body"),displayName:d.get("displayName"),genuineExperience:d.has("genuine")},()=>form.reset(),$("review-unverified-status"));
  };
  $("review-email").onsubmit=e=>{
    e.preventDefault();const form=e.currentTarget;const d=new FormData(form);
    submit(form,"/reviews/request",{email:d.get("email")},()=>form.reset(),$("review-email-status"));
  };
  let token=new URLSearchParams(location.hash.slice(1)).get("token");
  if(token&&$("review-verified-form")){
    history.replaceState({},document.title,location.pathname+location.search);
    const form=$("review-verified-form");form.hidden=false;$("review-entry").hidden=true;
    (async()=>{try{
      const d=await call("/reviews/verify",{token});
      status($("review-verified-status"),d.purchases.length?"Choose the products you would like to review.":"There are no eligible purchases remaining.");
      for(const r of d.purchases){
        const field=el("fieldset",null,"review-card");field.dataset.purchaseId=r.purchaseId;field.append(el("legend",r.title));
        const sel=el("select");sel.setAttribute("aria-label","Rating for "+r.title);sel.append(new Option("Skip this item",""));for(let i=5;i>=1;i--)sel.append(new Option(i+" star"+(i===1?"":"s"),String(i)));
        const body=el("textarea");body.rows=3;body.maxLength=2000;body.placeholder="Describe your experience";body.setAttribute("aria-label","Review for "+r.title);field.append(sel,body);$("review-purchases").append(field);
      }
      form.querySelector('button[type="submit"]').hidden=!d.purchases.length;
    }catch(e){status($("review-verified-status"),e.message,true);}})();
    form.onsubmit=e=>{
      e.preventDefault();const rows=[...$("review-purchases").children].filter(f=>f.querySelector("select").value).map(f=>({purchaseId:f.dataset.purchaseId,rating:Number(f.querySelector("select").value),body:f.querySelector("textarea").value,displayName:$("review-verified-name").value}));
      if(!rows.length||rows.some(r=>r.body.trim().length<5)){status($("review-verified-status"),"Choose at least one rating and write a review of 5 or more characters.",true);return;}
      submit(form,"/reviews/submit",{token,reviews:rows},()=>{token=null;$("review-purchases").replaceChildren();form.querySelector('button[type="submit"]').hidden=true;},$("review-verified-status"));
    };
  }
  load();
})();
