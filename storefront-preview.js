  const PRODUCTS_ENDPOINT = "https://9khq3qvcfi.execute-api.us-east-2.amazonaws.com/products";
  const grid = document.getElementById("product-grid");
  const statueGrid = document.getElementById("statue-grid");
  document.getElementById("year").textContent = new Date().getFullYear();
  let products = [];
  let catalogReady = false;
  const byId = id => document.getElementById(id);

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
    return `<article class="product" data-images='${escapeHtml(JSON.stringify(images))}' data-image-index="0"><div class="product-image">${media}${controls}</div><div class="product-body"><span class="product-category">${categoryLabel(p.category)}</span><h3>${escapeHtml(p.title || "Foundry creation")}</h3><div class="product-bottom"><span class="price">${escapeHtml(formatPrice(p))}</span><button type="button" class="btn" disabled>${p.availability==="sold"?"Sold":"Purchasing paused"}</button></div></div></article>`;
  }
  function emptyState(message) {
    return `<div class="empty"><h3>Catalog update in progress</h3><p>${escapeHtml(message)}</p></div>`;
  }
  function render() {
    const query = document.getElementById("shop-search").value.trim().toLowerCase();
    const visible = products.filter(p => String(p.title||"").toLowerCase().includes(query) && (!document.getElementById("available-only").checked || p.availability === "available"));
    const availabilityRank = p => p.availability === "available" ? 0 : p.availability === "reserved" ? 1 : p.availability === "sold" ? 3 : 2;
    visible.sort((a, b) => availabilityRank(a) - availabilityRank(b));
    const miniatures = visible.filter(p => p.category === "miniatures");
    grid.innerHTML = miniatures.length ? miniatures.map(productCard).join("") : emptyState("We’re preparing our bronze miniatures for the new shop.");
    const statues = visible.filter(p => p.category === "statues");
    statueGrid.innerHTML = statues.length ? statues.map(productCard).join("") : emptyState("We’re preparing our bronze statues for the new shop.");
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
    } catch (error) {
      catalogReady = false;
      console.error("Unable to load products:", error);
      grid.innerHTML = emptyState("Catalog temporarily unavailable. Please refresh to try again.");
      statueGrid.innerHTML = emptyState("Catalog temporarily unavailable.");
    }
  }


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
    const photo=e.target.closest(".photo-open");if(!photo)return;const card=photo.closest(".product");try{galleryImages=JSON.parse(card.dataset.images);}catch{return;}if(!galleryImages.length)return;galleryIndex=Number(card.dataset.imageIndex)||0;byId("gallery-title").textContent=card.querySelector("h3").textContent;showGalleryImage();byId("photo-dialog").showModal();
  });

  loadProducts();
