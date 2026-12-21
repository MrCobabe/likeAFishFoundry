const PRODUCTS_ENDPOINT = "https://9khq3qvcfi.execute-api.us-east-2.amazonaws.com/products";
  const grid = document.getElementById("product-grid");
  const statueGrid = document.getElementById("statue-grid");
  document.getElementById("year").textContent = new Date().getFullYear();
  let products = [];

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
  }
  function safeImageUrl(value) {
    try { const u = new URL(value); return u.protocol === "https:" && ["like-a-fish-foundry-prod-catalog-891377401503.s3.us-east-2.amazonaws.com","like-a-fish-foundry-prod-catalog-891377401503.s3.amazonaws.com"].includes(u.hostname) && u.pathname.startsWith("/production/images/") ? u.href : ""; } catch { return ""; }
  }
  function formatPrice(product) {
    if (product.price === null || product.price === undefined || product.price === "") return "Price unavailable";
    try { return new Intl.NumberFormat("en-US", {style:"currency", currency: product.currency || "USD"}).format(Number(product.price)); }
    catch { return `$${Number(product.price).toFixed(2)}`; }
  }
  function categoryLabel(category) {
    if (category === "miniatures") return "Bronze Miniature";
    if (category === "statues") return "Bronze Statue";
    return "Foundry Piece";
  }
  function productCard(p) {
    const images = Array.isArray(p.images) ? p.images.map(safeImageUrl).filter(Boolean) : [];
    const first = images[0];
    const media = first
            ? `<button type="button" class="photo-open" aria-label="Enlarge photograph of ${escapeHtml(p.title)}"><img src="${escapeHtml(first)}" alt="${escapeHtml(p.title)}" loading="lazy" data-product-image></button>`
            : `<div class="product-placeholder"><span class="sigil" aria-hidden="true">✧</span><small>Like a Fish Foundry</small></div>`;
    const controls = images.length > 1 ? `<div class="image-nav"><button type="button" data-gallery-prev aria-label="Previous image">‹</button><button type="button" data-gallery-next aria-label="Next image">›</button></div><div class="image-count">1 / ${images.length}</div><div class="image-dots">${images.map((_,i)=>`<button type="button" class="image-dot${i===0?" active":""}" data-gallery-dot="${i}" aria-label="Show image ${i+1}"></button>`).join("")}</div>` : "";
    return `<article class="product" data-images='${escapeHtml(JSON.stringify(images))}' data-image-index="0"><div class="product-image">${media}${controls}</div><div class="product-body"><span class="product-category">${categoryLabel(p.category)}</span><h3><a href="/shop/${encodeURIComponent(p.id)}" style="color:inherit;text-decoration:none">${escapeHtml(p.title || "Foundry creation")}</a></h3><div class="product-bottom"><span class="price">${escapeHtml(formatPrice(p))}</span><button type="button" class="btn" data-add="${escapeHtml(p.id)}" ${p.availability!=="available"||cart.has(p.id)?"disabled":""}>${p.availability==="sold"?"Sold":p.availability==="reserved"?"Temporarily reserved":p.availability!=="available"?"Unavailable":cart.has(p.id)?"Added to cart":"Add to cart"}</button></div></div></article>`;
  }
  function emptyState(message) {
    return `<div class="empty"><h3>No pieces found</h3><p>${escapeHtml(message)}</p></div>`;
  }
  function render() {
    const query = document.getElementById("shop-search").value.trim().toLowerCase();
    const visible = products.filter(p => String(p.title||"").toLowerCase().includes(query) && (!document.getElementById("available-only").checked || p.availability === "available"));
    const availabilityRank = p => p.availability === "available" ? 0 : p.availability === "reserved" ? 1 : p.availability === "sold" ? 3 : 2;
    visible.sort((a, b) => availabilityRank(a) - availabilityRank(b));
    const miniatures = visible.filter(p => p.category === "miniatures");
    grid.innerHTML = miniatures.length ? miniatures.map(productCard).join("") : emptyState("No bronze miniatures are currently listed.");
    const statues = visible.filter(p => p.category === "statues");
    statueGrid.innerHTML = statues.length ? statues.map(productCard).join("") : emptyState("No bronze statues are currently listed.");
  }
  function changeGallery(card, nextIndex) {
    let images = [];
    try { images = JSON.parse(card.dataset.images || "[]"); } catch {}
    if (!images.length) return;
    const index = (nextIndex + images.length) % images.length;
    card.dataset.imageIndex = String(index);
    const img = card.querySelector("[data-product-image]");
    if (img) img.src = images[index];
    const count = card.querySelector(".image-count");
    if (count) count.textContent = `${index + 1} / ${images.length}`;
    card.querySelectorAll("[data-gallery-dot]").forEach(dot => dot.classList.toggle("active", Number(dot.dataset.galleryDot) === index));
  }
  document.addEventListener("click", event => {
    const control = event.target.closest("[data-gallery-prev],[data-gallery-next],[data-gallery-dot]");
    if (!control) return;
    const card = control.closest(".product");
    if (!card) return;
    const current = Number(card.dataset.imageIndex || 0);
    if (control.hasAttribute("data-gallery-prev")) changeGallery(card, current - 1);
    else if (control.hasAttribute("data-gallery-next")) changeGallery(card, current + 1);
    else changeGallery(card, Number(control.dataset.galleryDot));
  });

  async function loadProducts() {
    try {
      const response = await fetch(PRODUCTS_ENDPOINT, {headers:{"Accept":"application/json"}});
      if (!response.ok) throw new Error(`Product API returned ${response.status}.`);
      const feed = await response.json();
      if (!feed || !Array.isArray(feed.products)) throw new Error("Product feed was not in the expected format.");
      const allProducts = feed.products;
      const customListing = allProducts.find(p => p.category === "custom");
      products = allProducts.filter(p => p !== customListing);

      if (customListing && Array.isArray(customListing.images) && customListing.images.length) {
        const showcase = document.getElementById("custom-showcase");
        const image = safeImageUrl(customListing.images[0]);
        if (showcase && image) {
          showcase.innerHTML = `<div class="custom-caption"><strong>Turn your STL into bronze.</strong><small>Upload your STL components to request a custom casting quote.</small></div><img src="${escapeHtml(image)}" alt="Example of a custom bronze miniature cast by Like a Fish Foundry">`;
        }
      }

      catalogReady = true;
      render();
      renderCart();
    } catch (error) {
      catalogReady = false;
      renderCart();
      console.error("Unable to load products:", error);
      grid.innerHTML = emptyState("Catalog temporarily unavailable. Please refresh to try again.");
      statueGrid.innerHTML = emptyState("Catalog temporarily unavailable.");
    }
  }

  const CHECKOUT_ENDPOINT = "https://pe8e4daskg.execute-api.us-east-2.amazonaws.com/checkout";
  const CANONICAL_ORIGIN = "https://likeafishfoundry.com";
  function canonicalShop() {
    if (window.location.origin === CANONICAL_ORIGIN) return true;
    window.location.assign(CANONICAL_ORIGIN + "/#miniatures");
    return false;
  }
  let checkoutBusy = false;
  let catalogReady = false;
  let cart = new Set();
  try { const saved = JSON.parse(localStorage.getItem("foundry-cart-prod") || "[]"); if(Array.isArray(saved)) cart = new Set(saved.filter(x=>typeof x==="string")); } catch {}
  const byId = id => document.getElementById(id);
  function persistCart(){try{localStorage.setItem("foundry-cart-prod",JSON.stringify([...cart]));}catch{}}
  let estimateKey="", estimateVersion=0, estimateTimer=null, estimateAbort=null, estimateResult=null;
  const money=cents=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(cents/100);
  function displayEstimate(){
    const shipping=byId("cart-shipping"),grand=byId("cart-grand-total");
    shipping.hidden=!catalogReady||cart.size===0;
    grand.hidden=true;
    if(shipping.hidden)return;
    if(estimateResult?.currency==="USD"){
      byId("cart-total").textContent="Subtotal: "+money(estimateResult.subtotalCents);
      shipping.textContent="Shipping (US): "+money(estimateResult.shippingCents);
      grand.textContent="Estimated total: "+money(estimateResult.totalCents);
      grand.hidden=false;
    }else{
      shipping.textContent=estimateResult?.message||"Calculating shipping…";
    }
  }
  function updateCartEstimate(force=false){
    const ids=[...cart].sort(),key=JSON.stringify(ids);
    const canEstimate=catalogReady&&ids.length>0&&ids.length<=30&&ids.every(id=>products.some(p=>p.id===id&&p.availability==="available"));
    const nextKey=canEstimate?key:"unavailable";
    if(!force&&nextKey===estimateKey){displayEstimate();return;}
    estimateKey=nextKey;estimateVersion++;const version=estimateVersion;
    if(estimateTimer!==null)clearTimeout(estimateTimer);
    if(estimateAbort)estimateAbort.abort();
    estimateResult=canEstimate?null:{message:"Shipping will be shown at checkout for reserved or unavailable items."};
    displayEstimate();
    if(!canEstimate)return;
    estimateTimer=setTimeout(async()=>{
      if(version!==estimateVersion)return;
      const controller=new AbortController();estimateAbort=controller;
      const timeout=setTimeout(()=>controller.abort(),10000);
      try{
        const response=await fetch(CHECKOUT_ENDPOINT+"/estimate",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({productIds:ids}),signal:controller.signal});
        if(!response.ok)throw Error("Estimate unavailable");
        const quote=await response.json();
        if(quote.currency!=="USD"||!["subtotalCents","shippingCents","taxCents","totalCents"].every(k=>Number.isSafeInteger(quote[k])&&quote[k]>=0)||quote.subtotalCents+quote.shippingCents+quote.taxCents!==quote.totalCents)throw Error("Invalid estimate");
        if(version!==estimateVersion)return;
        estimateResult=quote;
      }catch{
        if(version!==estimateVersion)return;
        estimateResult={message:"Shipping estimate unavailable. Final shipping will be shown before payment."};
      }finally{clearTimeout(timeout);}
      if(version===estimateVersion)displayEstimate();
    },300);
  }
  function renderCart(){
    byId("cart-count").textContent=cart.size;
    const items=byId("cart-items"); items.replaceChildren(); let total=0;
    for(const id of cart){
      const p=products.find(x=>x.id===id); const valid=["available","reserved"].includes(p?.availability) && Number.isFinite(Number(p.price)) && p.price!==null && p.price!=="";
      const row=document.createElement("div"); row.className="cart-line";
      const label=document.createElement("span"); label.textContent=p ? `${p.title} — ${valid?formatPrice(p)+(p.availability==="reserved"?" (reserved)":""):p.availability==="sold"?"Sold":"Unavailable"}` : catalogReady?"Piece no longer listed":"Catalog not loaded";
      if(valid) total+=Number(p.price);
      const remove=document.createElement("button"); remove.type="button"; remove.className="btn outline"; remove.textContent="Remove"; remove.onclick=()=>{cart.delete(id);persistCart();renderCart();if(catalogReady)render();}; const photo = safeImageUrl(p?.images?.[0]); if(photo){const thumb=document.createElement("img");thumb.className="cart-thumb";thumb.src=photo;thumb.alt="";row.append(thumb);} row.append(label,remove);items.append(row);
    }
    if(!cart.size) items.textContent="Your cart is empty.";
    byId("checkout-submit").disabled = checkoutBusy || !catalogReady || !cart.size || cart.size > 30 || [...cart].some(id => !products.some(p => p.id === id && ["available","reserved"].includes(p.availability) && Number.isFinite(Number(p.price)) && Number(p.price) > 0));
    items.querySelectorAll("button").forEach(button => button.disabled = checkoutBusy);
    byId("cart-total").textContent=`Available subtotal: ${new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(total)}`;
    updateCartEstimate();
  }
  function checkoutToken() {
    const key = "foundry-checkout-token-prod";
    let token = localStorage.getItem(key);
    if (!/^[a-f0-9]{64}$/.test(token || "")) {
      token = Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2,"0")).join("");
      localStorage.setItem(key, token);
    }
    return token;
  }
  byId("checkout-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (checkoutBusy || byId("checkout-submit").disabled || !canonicalShop()) return;
    const status = byId("checkout-status");
    const email = byId("checkout-email").value.trim();
    const productIds = [...cart];
    checkoutBusy = true;
    byId("checkout-email").disabled = true;
    byId("cart-close").disabled = true;
    renderCart();
    status.textContent = "Preparing secure checkout…";
    let redirecting = false;
    try {
      let ownershipToken;
      try { ownershipToken = checkoutToken(); }
      catch { status.textContent = "Please enable browser storage to use checkout."; return; }
      const response = await fetch(CHECKOUT_ENDPOINT, {
        method: "POST", headers: {"Content-Type":"application/json"},
        body: JSON.stringify({productIds,email,ownershipToken}),
        signal: AbortSignal.timeout(35000)
      });
      if (!response.ok) {
        status.textContent = response.status === 409 ? "Some pieces are reserved or unavailable. If resuming, use the original email and cart." : response.status === 429 ? "Too many requests. Please wait a moment and retry." : "Checkout is temporarily unavailable. Please retry with the same cart and email.";
        return;
      }
      const result = await response.json();
      const url = new URL(result.checkoutUrl);
      if (url.origin !== "https://checkout.stripe.com" || url.username || url.password)
        throw new Error("Unexpected checkout URL");

      status.textContent = "Redirecting to Stripe…";
      window.location.assign(url.href);
      redirecting = true;
    } catch {
      status.textContent = "Unable to open checkout. Please retry with the same cart and email.";
    } finally {
      if (!redirecting) resetCheckoutControls();
    }
  });
  function resetCheckoutControls() {
    checkoutBusy = false;
    byId("checkout-email").disabled = false;
    byId("cart-close").disabled = false;
    renderCart();
  }
  byId("cart-dialog").addEventListener("cancel", event => { if (checkoutBusy) event.preventDefault(); });
  window.addEventListener("pageshow", event => { if (event.persisted) { resetCheckoutControls(); byId("checkout-status").textContent = ""; } });
  const returnParams = new URLSearchParams(location.search);
  const checkoutReturn = returnParams.get("checkout");
  const returnedSession = returnParams.get("session_id");
  let confirmationBusy = false;
  function cleanReturnUrl() {
    const url = new URL(location.href);
    url.searchParams.delete("checkout"); url.searchParams.delete("session_id");
    history.replaceState(null,"",url);
  }
  async function confirmReturnedOrder() {
    if (confirmationBusy) return;
    confirmationBusy = true;
    const dialog = byId("confirmation-dialog");
    const title = byId("confirmation-title"), message = byId("confirmation-message");
    const retry = byId("confirmation-retry");
    if (!dialog.open) dialog.showModal();
    retry.hidden = true;
    title.textContent = "Verifying your order…";
    message.textContent = "Please wait while we confirm your payment.";
    try {
      const token = localStorage.getItem("foundry-checkout-token-prod");
      if (!returnedSession || !/^[a-f0-9]{64}$/.test(token || "")) {
        title.textContent = "Unable to verify order";
        message.textContent = "Use the original checkout browser or contact us. Do not pay again if Stripe confirmed your payment.";
        return;
      }
      for (let attempt=0; attempt<6; attempt++) {
        const response = await fetch(CHECKOUT_ENDPOINT + "/confirm", {
          method:"POST", headers:{"Content-Type":"application/json"},
          body:JSON.stringify({sessionId:returnedSession,ownershipToken:token}),
          signal:AbortSignal.timeout(15000)
        });
        if (response.status===403) {
          title.textContent="Unable to verify order";
          message.textContent="We could not verify this checkout on this browser. Contact us if you paid.";
          return;
        }
        if (!response.ok) throw new Error("Confirmation unavailable");
        const result=await response.json();
        if (result.status==="CONFIRMED" && typeof result.orderId==="string" && Array.isArray(result.productIds) && result.productIds.every(id=>typeof id==="string")) {
          // Merge the latest stored cart so unrelated items in another tab survive.
          try { const latest=JSON.parse(localStorage.getItem("foundry-cart-prod")||"[]"); if(Array.isArray(latest)) cart=new Set(latest.filter(id=>typeof id==="string")); } catch {}
          for(const id of result.productIds) cart.delete(id);
          persistCart();
          for(const p of products) if(result.productIds.includes(p.id)) p.availability="sold";
          if(catalogReady) render();
          renderCart();
          if(byId("cart-dialog").open) byId("cart-dialog").close();
          title.textContent="Thank you for your order!";
          message.textContent="Your payment is confirmed. Order number: " + result.orderId;
          cleanReturnUrl();
          await loadProducts();
          return;
        }
        if(result.status==="EXPIRED" || result.status==="NOT_COMPLETED") {
          title.textContent="Checkout not completed";
          message.textContent="Your cart has been kept. If Stripe confirmed payment, contact us before retrying.";
          cleanReturnUrl(); return;
        }
        if(result.status!=="PROCESSING") throw new Error("Unexpected confirmation status");
        if(attempt<5) await new Promise(resolve=>setTimeout(resolve,2000));
      }
      title.textContent="Order confirmation pending";
      message.textContent="Your payment may still be processing. Check again later; please do not pay again.";
      retry.hidden=false;
    } catch {
      title.textContent="Confirmation temporarily unavailable";
      message.textContent="Your cart is unchanged. Check again before attempting another payment.";
      retry.hidden=false;
    } finally { confirmationBusy=false; }
  }
  byId("confirmation-retry").onclick=confirmReturnedOrder;
  byId("confirmation-close").onclick=()=>byId("confirmation-dialog").close();
  if (checkoutReturn === "cancelled") {
    byId("checkout-status").textContent="Checkout closed. Use the same email and cart to resume while your reservation is active.";
    cleanReturnUrl();
    byId("cart-dialog").showModal();
  }
  byId("cart-open").onclick=()=>{if(!canonicalShop())return;renderCart();updateCartEstimate(true);byId("cart-dialog").showModal();};
  byId("cart-close").onclick=()=>byId("cart-dialog").close();
  byId("shop-search").oninput=()=>{if(catalogReady)render();};
  byId("available-only").onchange=()=>{if(catalogReady)render();};
  let galleryImages=[], galleryIndex=0;
  function showGalleryImage(){
    byId("gallery-stage").classList.remove("zoom");byId("gallery-stage").scrollTo(0,0);byId("gallery-zoom").textContent="Zoom in";
    byId("gallery-image").src=galleryImages[galleryIndex];byId("gallery-count").textContent=`${galleryIndex+1} / ${galleryImages.length}`;
    byId("gallery-prev").disabled=byId("gallery-next").disabled=galleryImages.length<2;
  }
  function stepGallery(n){if(!galleryImages.length)return;galleryIndex=(galleryIndex+n+galleryImages.length)%galleryImages.length;showGalleryImage();}
  function zoomGallery(){const zoom=byId("gallery-stage").classList.toggle("zoom");byId("gallery-zoom").textContent=zoom?"Zoom out":"Zoom in";}
  byId("gallery-close").onclick=()=>byId("photo-dialog").close();byId("gallery-prev").onclick=()=>stepGallery(-1);byId("gallery-next").onclick=()=>stepGallery(1);byId("gallery-zoom").onclick=zoomGallery;byId("gallery-image").onclick=zoomGallery;
  byId("photo-dialog").addEventListener("keydown",e=>{if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();stepGallery(e.key==="ArrowLeft"?-1:1);}});
  let touchStart=null;
  byId("gallery-stage").addEventListener("touchstart",e=>{touchStart=e.touches.length===1&&!byId("gallery-stage").classList.contains("zoom")?[e.touches[0].clientX,e.touches[0].clientY]:null;},{passive:true});
  byId("gallery-stage").addEventListener("touchend",e=>{if(!touchStart)return;const t=e.changedTouches[0],dx=t.clientX-touchStart[0],dy=t.clientY-touchStart[1];touchStart=null;if(Math.abs(dx)>60&&Math.abs(dx)>Math.abs(dy)*1.5)stepGallery(dx<0?1:-1);},{passive:true});
  document.addEventListener("click",e=>{
    const add=e.target.closest("[data-add]");if(add){if(!canonicalShop())return;const p=products.find(x=>x.id===add.dataset.add);if(p?.availability==="available"){cart.add(p.id);persistCart();renderCart();add.disabled=true;add.textContent="Added to cart";}return;}
    const photo=e.target.closest(".photo-open");if(!photo)return;const card=photo.closest(".product");try{galleryImages=JSON.parse(card.dataset.images);}catch{return;}if(!galleryImages.length)return;galleryIndex=Number(card.dataset.imageIndex)||0;byId("gallery-title").textContent=card.querySelector("h3").textContent;showGalleryImage();byId("photo-dialog").showModal();
  });
  renderCart();

  function addFromProductPage(){
    if(checkoutReturn || window.location.origin!==CANONICAL_ORIGIN || !catalogReady)return;
    const requested=returnParams.getAll("cartAdd");
    if(!requested.length)return;
    const url=new URL(location.href);
    url.searchParams.delete("cartAdd");
    history.replaceState(null,"",url);
    const id=requested.length===1?requested[0]:"";
    const product=/^laf-[A-Za-z0-9-]{1,80}$/.test(id)?products.find(p=>p.id===id):null;
    const status=byId("checkout-status");
    if(product?.availability!=="available"){
      status.textContent="That piece is no longer available.";
    }else if(cart.size>=30&&!cart.has(id)){
      status.textContent="Your cart is full.";
    }else{
      cart.add(id);
      persistCart();
      status.textContent=product.title+" added to your cart.";
      render();
    }
    renderCart();
    if(!byId("cart-dialog").open)byId("cart-dialog").showModal();
  }
  loadProducts().then(()=>{
    if(checkoutReturn === "success") confirmReturnedOrder();
    else addFromProductPage();
  });
