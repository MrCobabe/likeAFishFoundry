import {initializeAuth} from "./auth.js";
const endpoint="https://5nz8v5z5b3.execute-api.us-east-2.amazonaws.com";
const $=id=>document.getElementById(id);
let user=null,cursor=null,rows=[],busy=false;
const el=(tag,text)=>{const e=document.createElement(tag);if(text!=null)e.textContent=text;return e;};
async function request(path,data){
  user=await initializeAuth();
  if(!user||user.expired||!user.access_token)throw Error("Sign in again through the dashboard.");
  if(!/^https:\/\/[a-z0-9]+\.execute-api\.us-east-2\.amazonaws\.com$/.test(endpoint))throw Error("Review service not configured.");
  const res=await fetch(endpoint+path,{method:data?"POST":"GET",cache:"no-store",headers:{Authorization:"Bearer "+user.access_token,...(data?{"Content-Type":"application/json"}:{})},...(data?{body:JSON.stringify(data)}:{})});
  const result=await res.json().catch(()=>({}));if(!res.ok)throw Error(result.message||"Review API: "+res.status);return result;
}
function textStatus(t){$("review-status").textContent=t}
async function action(row,action,extra={}){
  if(busy)return;busy=true;textStatus("Saving…");
  try{const d=await request("/admin/reviews/action",{key:row.PK,revision:row.revision||0,action,...extra});rows=rows.map(r=>r.PK===row.PK?d.review:r);render();textStatus("Saved.");}
  catch(e){textStatus(e.message)}finally{busy=false}
}
function render(){
  const filter=$("review-filter").value;const list=$("review-admin-list");list.replaceChildren();
  const visible=rows.filter(r=>filter==="ALL"||r.status===filter).sort((a,b)=>b.createdAt-a.createdAt);
  for(const row of visible){
    const card=el("article");card.className="panel review-admin-card";
    card.append(el("h3",row.displayName+" · "+row.rating+"/5"),el("p",row.status+" · "+(row.verifiedPurchase?"Verified purchase":"Unverified review")+" · "+new Date(row.createdAt*1000).toLocaleDateString()),el("p",row.body));
    if(row.productTitle)card.append(el("p",row.productTitle));
    if(row.moderationReason)card.append(el("p","Moderation reason: "+row.moderationReason));
    const publish=el("button","Publish review");publish.type="button";publish.disabled=row.status==="PUBLISHED";publish.onclick=()=>action(row,"publish");
    const reason=el("select");reason.setAttribute("aria-label","Reason to hide review");reason.append(new Option("Choose a content-policy reason",""));for(const reasonText of [["SPAM","Spam"],["ABUSE","Abusive content"],["PERSONAL_INFORMATION","Personal information"],["UNRELATED","Unrelated content"],["DUPLICATE","Duplicate"],["FRAUD","Fraudulent review"]])reason.append(new Option(reasonText[1],reasonText[0]));
    const hide=el("button","Hide review");hide.type="button";hide.className="secondary";hide.onclick=()=>{if(!reason.value){textStatus("Choose a content-policy reason first.");return;}action(row,"hide",{reason:reason.value});};
    const reply=el("textarea");reply.value=row.reply||"";reply.rows=3;reply.maxLength=2000;reply.placeholder="Your public response (blank removes existing reply)";reply.setAttribute("aria-label","Response from Like a Fish Foundry");
    const save=el("button","Save owner response");save.type="button";save.onclick=()=>action(row,"reply",{reply:reply.value});
    const line=el("div");line.className="heading-actions";line.append(publish,reason,hide);card.append(line,el("h4","Owner response"),reply,save);list.append(card);
  }
  if(!visible.length)list.append(el("p","No matching reviews on this page."));
}
async function load(more=false){
  if(busy)return;busy=true;textStatus("Loading reviews…");
  try{const d=await request("/admin/reviews"+(more&&cursor?"?cursor="+encodeURIComponent(cursor):""));rows=more?[...rows,...d.reviews]:d.reviews;cursor=d.nextCursor;$("review-next").hidden=!cursor;render();textStatus("");}
  catch(e){textStatus(e.message)}finally{busy=false}
}
$("review-refresh").onclick=()=>load();$("review-next").onclick=()=>load(true);$("review-filter").onchange=render;load();
