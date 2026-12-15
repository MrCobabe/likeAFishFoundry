import { setupCustomRequests, clearCustomRequests } from "./custom-requests.js";

import {
    initializeAuth,
    signIn,
    signOut,
    onSessionExpired
} from "./auth.js";

const element = id => document.getElementById(id);

const ADMIN_PRODUCTS_ENDPOINT =
    "https://suoyz1vzm5.execute-api.us-east-2.amazonaws.com/admin/products";

let catalog = [];
let requestVersion = 0;

let editingProduct = null;
let castFromId = null;
let originalFormState = "";
let editorBusy = false;
let photoVersion = 0;
let photos = [];
let photosReady = false;
let draggedKey = null;
let photoDirty = false;

function availability(product) {
    if (["available", "sold", "reserved", "unavailable"].includes(product.availability)) {
        return product.availability;
    }
    const count = product.quantity?.available;
    return typeof count === "number" && Number.isFinite(count) && count >= 0
        ? (count > 0 ? "available" : "sold") : "unknown";
}

const archived = () => Boolean(editingProduct?.archivedAt);
const locked = () => archived() || reserved();
const reserved = () => editingProduct?.inventoryStatus === "RESERVED" || availability(editingProduct ?? {}) === "reserved";
const purchased = () => editingProduct?.inventoryStatus === "SOLD";
function expiryLabel(product) {
    const seconds = Number(product.reservationExpiresAt);
    return seconds > 0 && Number.isFinite(seconds) ? `Checkout deadline: ${new Date(seconds * 1000).toLocaleString()}` : "Awaiting checkout resolution";
}
function priceLabel(product) {
    const raw = typeof product.price === "object" ? product.price?.value : product.price;
    if (raw == null || raw === "" || !Number.isFinite(Number(raw))) return "—";
    try {
        return new Intl.NumberFormat("en-US", {
            style: "currency", currency: product.price?.currency ?? product.currency ?? "USD"
        }).format(Number(raw));
    } catch { return String(raw); }
}

function renderProducts() {
    const query = element("product-search").value.trim().toLowerCase();
    const filter = element("availability-filter").value;
    const body = element("products-body");
    body.replaceChildren();
    const active = catalog.filter(p => !p.archivedAt);
    element("archived-count").textContent = catalog.length - active.length;
    element("total-count").textContent = active.length;
    element("available-count").textContent = active.filter(p => availability(p) === "available").length;
    element("sold-count").textContent = active.filter(p => availability(p) === "sold").length;
    element("reserved-count").textContent = active.filter(p => availability(p) === "reserved").length;
    element("unavailable-count").textContent = active.filter(p => ["unavailable", "unknown"].includes(availability(p))).length;
    const visible = catalog.filter(p => {
        const text = `${p.title ?? p.name ?? ""} ${p.category ?? ""}`.toLowerCase();
        if (filter === "archived") return Boolean(p.archivedAt) && text.includes(query);
        if (p.archivedAt) return false;
        return text.includes(query) && (filter === "all" || availability(p) === filter || (filter === "unavailable" && availability(p) === "unknown"));
    });
    for (const product of visible) {
        const row = document.createElement("tr");
        const state = product.archivedAt ? "archived" : availability(product);

        row.classList.add("editable-product");
        row.tabIndex = 0;

        row.setAttribute(
            "aria-label",
            `${["reserved", "archived"].includes(state) ? "View" : "Edit"} ${product.title ?? "product"}`
        );

        row.addEventListener("click", () => {
            openEditor(product);
        });

        row.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                openEditor(product);
            }
        });
        for (const value of [product.title ?? product.name ?? "Untitled", product.category ?? "Uncategorized", priceLabel(product)]) {
            const cell = row.insertCell();
            cell.textContent = String(value);
        }
        const cell = row.insertCell();
        const badge = document.createElement("span");
        badge.className = `availability ${state}`;
        badge.textContent = {archived: "Archived", available: "Available", sold: "Sold", reserved: "Reserved", unavailable: "Unavailable", unknown: "Needs review"}[state];
        cell.appendChild(badge);
        if (!product.archivedAt) { const note = document.createElement("small"); note.className = "inventory-deadline"; note.textContent = product.status === "published" ? "Published" : "Draft"; cell.append(note); }
        if (state === "reserved") { const note = document.createElement("small"); note.className = "inventory-deadline"; note.textContent = expiryLabel(product); cell.append(note); }
        body.appendChild(row);
    }
    element("products-status").textContent = `${visible.length} of ${filter === "archived" ? catalog.length - active.length : active.length} products shown.`;
}

function clearCatalog() {
    catalog = [];
    element("products-body").replaceChildren();
    for (const id of ["total-count", "available-count", "sold-count", "reserved-count", "unavailable-count", "archived-count"]) element(id).textContent = "—";
    element("product-search").disabled = true;
    element("availability-filter").disabled = true;
    element("new-product-button").disabled = true;
}

element("product-search").addEventListener("input", renderProducts);
element("availability-filter").addEventListener("change", renderProducts);

async function loadProducts() {
    const status = element("products-status");
    const version = ++requestVersion;
    const refresh = element("refresh-products-button");

    element("products-panel").hidden = false;

    status.textContent = "Loading products...";
    clearCatalog();
    refresh.disabled = true;

    try {
        const user = await initializeAuth();

        if (!user || user.expired || !user.access_token) {
            showPanel("login-panel");
            return;
        }

        const response = await fetch(ADMIN_PRODUCTS_ENDPOINT, {
            method: "GET",
            headers: {
                "Authorization": `Bearer ${user.access_token}`,
                "Accept": "application/json"
            },
            cache: "no-store"
        });

        if (response.status === 401) {
            throw new Error(
                "Session rejected. Please sign out and sign back in."
            );
        }

        if (response.status === 403) {
            throw new Error(
                "Administrator access required. Please sign out and sign back in."
            );
        }

        if (!response.ok) {
            throw new Error(
                `Product API returned HTTP ${response.status}`
            );
        }

        const data = await response.json();
        const products = Array.isArray(data)
            ? data
            : data.products;

        if (!Array.isArray(products)) {
            throw new Error("Unexpected catalog format.");
        }

        if (version !== requestVersion) return;
        catalog = products;
        element("product-search").disabled = false;
        element("availability-filter").disabled = false;
        element("new-product-button").disabled = false;
        renderProducts();

    } catch (error) {
        if (version !== requestVersion) return;
        console.error("Product retrieval failed:", error);
        status.textContent = error.message;
    } finally {
        refresh.disabled = false;
    }
}

element("manage-products-button")
    .addEventListener("click", loadProducts);

element("refresh-products-button")
    .addEventListener("click", loadProducts);


function showPanel(id) {
    const panels = [
        "loading-panel",
        "login-panel",
        "error-panel",
        "dashboard"
    ];

    for (const panel of panels) {
        element(panel).hidden = panel !== id;
    }

    element("account").hidden = id !== "dashboard";
}

function showError(error) {
    console.error("Authentication error:", error);

    element("error-message").textContent =
        "Unable to complete authentication. Please try again.";

    showPanel("error-panel");
}

element("login-button").addEventListener("click", async () => {
    try {
        await signIn();
    } catch (error) {
        showError(error);
    }
});

element("logout-button").addEventListener("click", async () => {
    try {
        await signOut();
    } catch (error) {
        showError(error);
    }
});

element("retry-button").addEventListener("click", async () => {
    try {
        await signIn();
    } catch (error) {
        showError(error);
    }
});

onSessionExpired(() => {
    clearCustomRequests();
    element("custom-panel").hidden = true;
    clearFinancials();
    element("financial-panel").hidden = true;

    element("user-email").textContent = "";

    clearOrders();
    element("orders-panel").hidden = true;
    requestVersion++;
    settingsVersion++;
    element("settings-panel").hidden = true;

    resetPhotos();
    editingProduct = null;
    castFromId = null;
    originalFormState = "";

    element("product-form").reset();
    element("product-editor").hidden = true;
    element("dashboard-cards").hidden = false;
    element("development-notice").hidden = false;

    clearCatalog();

    element("products-panel").hidden = true;

    showPanel("login-panel");
});

async function start() {
    showPanel("loading-panel");

    try {
        const user = await initializeAuth();

        if (!user || user.expired) {
            showPanel("login-panel");
            return;
        }

        element("user-email").textContent =
            user.profile.email || "Administrator";

        showPanel("dashboard");

    } catch (error) {
        showError(error);
    }
}

function readEditor() {
    return {
        weightOz: (element("weight-lbs").value === "" && element("weight-oz").value === "") ? null : Number(element("weight-lbs").value)*16 + Number(element("weight-oz").value),
        shippingOverrideCents: element("shipping-override").value === "" ? null : Math.round(Number(element("shipping-override").value)*100),
        title: element("editor-title").value.trim(),
        category: element("editor-category").value,
        price: Number(element("editor-price").value),
        description: element("editor-description").value,
        availability: document.querySelector(
            'input[name="availability"]:checked'
        ).value,
        status: document.querySelector(
            'input[name="publication"]:checked'
        ).value
    };
}

function formState() {
    return JSON.stringify({
        ...readEditor(),
        rawPrice: element("editor-price").value
    });
}

function editorIsDirty() {
    return !element("product-editor").hidden &&
        (photoDirty || formState() !== originalFormState);
}

function openEditor(product = null) {
    if (editorBusy) return;

    resetPhotos();
    editingProduct = product;
    castFromId = null;

    element("product-form").reset();

    element("editor-heading").textContent =
        product ? (archived() ? "View archived casting" : reserved() ? "View reserved product" : "Edit product") : "New product";

    element("editor-title").value =
        product?.title ?? "";

    element("editor-description").value =
        product?.description ?? "";

    element("editor-category").value =
        product?.category ?? "miniatures";

    const price = typeof product?.price === "object"
        ? product.price?.value
        : product?.price;

    element("editor-price").value = price ?? "";
    element("weight-lbs").value = product?.weightOz == null ? "" : Math.floor(product.weightOz/16);
    element("weight-oz").value = product?.weightOz == null ? "" : product.weightOz%16;
    element("shipping-override").value = product?.shippingOverrideCents == null ? "" : (product.shippingOverrideCents/100).toFixed(2);

    const productAvailability = product
        ? availability(product)
        : "available";

    document.querySelector(
        `input[name="availability"][value="${
            (productAvailability === "sold" || purchased() || product?.catalogAvailability === "sold")
                ? "sold"
                : "available"
        }"]`
    ).checked = true;

    const publication = product?.status === "published"
        ? "published"
        : "draft";

    document.querySelector(
        `input[name="publication"][value="${publication}"]`
    ).checked = true;

    element("delete-product-button").hidden = !product || archived();
    element("save-product-button").hidden = locked();
    element("publish-product-button").hidden = locked();
    element("save-product-button").textContent = product?.status === "published" ? "Unpublish / save draft" : "Save draft";
    element("publish-product-button").textContent = product?.status === "published" ? "Save published product" : "Publish";
    element("cast-another-button").hidden = !product;

    element("editor-message").textContent = "";

    element("products-panel").hidden = true;
    element("dashboard-cards").hidden = true;
    element("development-notice").hidden = true;
    element("product-editor").hidden = false;

    const notice = element("inventory-notice");
    notice.hidden = !archived() && !product?.castFromId && !reserved() && !purchased() && !["unavailable", "unknown"].includes(productAvailability);
    notice.textContent = archived() ? "Archived casting — original details and photographs are preserved. Use Cast another to create a new draft." : reserved() ? `Reserved — ${expiryLabel(product)}. Editing is locked until checkout is resolved.` : purchased() ? "Purchased — availability and deletion are locked. You can unpublish this product." : product?.castFromId ? "Replacement casting — publishing as available archives previous sold castings of this model." : "Inventory needs review. Refresh before making availability changes.";
    setEditorBusy(false);
    originalFormState = formState();
    loadPhotos();

    window.scrollTo({ top: 0, behavior: "smooth" });

    element("editor-title").focus({
        preventScroll: true
    });
}

function closeEditor(force = false) {
    if (editorBusy && !force) return;

    if (!force && editorIsDirty()) {
        const discard = window.confirm(
            "Discard your unsaved changes?"
        );

        if (!discard) return;
    }

    resetPhotos();
    editingProduct = null;
    castFromId = null;
    originalFormState = "";

    element("product-editor").hidden = true;
    element("dashboard-cards").hidden = false;
    element("development-notice").hidden = false;
    element("products-panel").hidden = false;
    if (!force) loadProducts();
}

function setEditorBusy(busy) {
    editorBusy = busy;

    for (const control of element("product-form").elements) {
        control.disabled = busy || (locked() && control.id !== "cancel-editor-button" && control.id !== "photo-refresh" && control.id !== "cast-another-button") || (purchased() && (control.name === "availability" || control.id === "delete-product-button"));
    }

    if (castFromId && !editingProduct) {
        
        document.querySelector('input[name="availability"][value="sold"]').disabled = true;
    }
    element("back-to-products").disabled = busy;
    element("logout-button").disabled = busy;
    syncPhotoControls();
}

async function productRequest(method, id = null, data = null, suffix = "") {
    const user = await initializeAuth();

    if (!user || user.expired || !user.access_token) {
        throw new Error(
            "Your session has expired. Please sign in again."
        );
    }

    const url = id
        ? `${ADMIN_PRODUCTS_ENDPOINT}/${encodeURIComponent(id)}${suffix}`
        : ADMIN_PRODUCTS_ENDPOINT;

    const headers = {
        "Authorization": `Bearer ${user.access_token}`,
        "Accept": "application/json"
    };

    const options = {
        method,
        headers,
        cache: "no-store"
    };

    if (data !== null) {
        headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(data);
    }

    const response = await fetch(url, options);

    const result = await response.json().catch(() => null);

    if (response.status === 401 || response.status === 403) {
        throw new Error(
            "Access denied. Please sign in again."
        );
    }

    if (response.status === 409) {
        throw new Error(
            (result?.error ?? "The catalog changed during your request.") + " Refresh the catalog before retrying."
        );
    }

    if (!response.ok) {
        throw new Error(
            result?.message ??
            result?.error ??
            `Request failed: HTTP ${response.status}`
        );
    }

    return result;
}

async function saveProduct(event) {
    event.preventDefault();

    if (editorBusy || locked()) return;

    const data = readEditor();
    data.status = event.submitter?.id === "publish-product-button" ? "published" : "draft";
    const message = element("editor-message");

    if (!data.title) {
        message.textContent = "Please enter a product title.";
        return;
    }

    if (
        element("editor-price").value === "" ||
        !Number.isFinite(data.price) ||
        data.price < 0
    ) {
        message.textContent = "Please enter a valid price.";
        return;
    }

    if (data.weightOz !== null && (!Number.isFinite(data.weightOz) || data.weightOz <= 0)) { message.textContent = "Enter a positive weight or leave both weight fields blank."; return; }
    const sourceId = editingProduct?.castFromId ?? castFromId;
    if (!photosReady) { message.textContent = "Wait for photographs to load or refresh them."; return; }
    if (sourceId && data.status === "published" && data.availability === "available" && !photos.length) {
        message.textContent = "Add a photograph of the new casting before publishing."; return;
    }
    if (editingProduct?.status === "published" && data.status === "draft" && !confirm("Unpublish this listing?")) return;
    setEditorBusy(true);
    const version = photoVersion;
    const active = () => version === photoVersion && !element("dashboard").hidden;
    try {
        if (!editingProduct) {
            message.textContent = "Creating draft…";
            const saved = await productRequest("POST", null, {...data, status: "draft", ...(sourceId ? {castFromId: sourceId, availability: "available"} : {})});
            if (!active()) return;
            editingProduct = saved;
            if (!saved?.id) throw Error("Draft response did not contain a product ID. Refresh the catalog before retrying.");
            if (sourceId && saved.castFromId !== sourceId) throw Error("Casting relationship was not saved. Do not publish this draft; refresh the catalog.");
        }
        if (sourceId && editingProduct.castFromId !== sourceId) throw Error("Casting relationship missing. Publication stopped.");
        const id = editingProduct.id;
        if (photoDirty) {
            const bar = element("photo-progress");
            bar.hidden = false;
            for (const photo of photos) {
                if (!photo.file || photo.uploadedKey) continue;
                message.textContent = `Uploading ${photo.file.name}…`;
                bar.value = 0;
                const upload = await productRequest("POST", id, {contentType: photo.file.type, size: photo.file.size}, "/images/upload");
                if (!active()) return;
                await uploadFile(photo.file, upload, value => { if (active()) bar.value = value; });
                if (!active()) return;
                photo.uploadedKey = upload.key;
            }
            const saved = await productRequest("PUT", id, {images: photos.map(p => p.uploadedKey ?? p.key)}, "/images");
            if (!active()) return;
            editingProduct.images = saved.images;
        }
        message.textContent = data.status === "published" ? "Publishing…" : "Saving draft…";
        const saved = await productRequest("PUT", id, data);
        if (!active()) return;
        if (saved.status !== data.status) throw Error("Publication status was not saved. Refresh and verify the draft.");
        closeEditor(true);
        await loadProducts();
        if (!element("new-product-button").disabled) element("products-status").textContent = data.status === "published" ? "Product published successfully." : "Draft saved successfully.";
    } catch (error) {
        if (active()) message.textContent = error.message + (editingProduct?.id ? " Existing product ID retained; retry without creating another draft." : " If creation may have succeeded, check the catalog before retrying.");
    } finally {
        element("photo-progress").hidden = true;
        setEditorBusy(false);
    }
}

// Prepare a separate draft using only editable listing fields.
function castAnother() {
    if (editorBusy || !editingProduct?.id) return;
    if (!window.confirm("Prepare a new draft from the saved product details? Unsaved edits will be discarded. Photographs and sales history will not be copied.")) return;
    const source = editingProduct;
    const price = typeof source.price === "object" ? source.price?.value : source.price;
    openEditor();
    castFromId = source.id;
    
    document.querySelector('input[name="availability"][value="sold"]').disabled = true;
    element("editor-title").value = source.title ?? "";
    element("editor-description").value = source.description ?? "";
    element("editor-category").value = source.category ?? "miniatures";
    element("editor-price").value = price ?? "";
    element("weight-lbs").value = source.weightOz == null ? "" : Math.floor(source.weightOz / 16);
    element("weight-oz").value = source.weightOz == null ? "" : source.weightOz % 16;
    element("shipping-override").value = source.shippingOverrideCents == null ? "" : (source.shippingOverrideCents / 100).toFixed(2);
    element("editor-heading").textContent = "Cast another — new draft";
    element("editor-message").textContent = "Add photographs now, then save a draft or publish. Publishing archives previous sold castings of this model.";
}

element("cast-another-button").addEventListener("click", castAnother);

async function deleteProduct() {
    if (editorBusy || locked() || purchased() || !editingProduct?.id) return;

    const confirmed = window.confirm(
        `Permanently remove "${editingProduct.title}" ` +
        "from the development catalog?"
    );

    if (!confirmed) return;

    const id = editingProduct.id;
    const message = element("editor-message");

    setEditorBusy(true);
    message.textContent = "Deleting product...";

    try {
        await productRequest("DELETE", id);

        if (element("dashboard").hidden) return;

        closeEditor(true);
        await loadProducts();

        if (!element("new-product-button").disabled) {
            element("products-status").textContent =
                "Product deleted successfully.";
        }

    } catch (error) {
        message.textContent = error.message;

    } finally {
        setEditorBusy(false);
    }
}

element("new-product-button").addEventListener(
    "click",
    () => openEditor()
);

element("back-to-products").addEventListener(
    "click",
    () => closeEditor()
);

element("cancel-editor-button").addEventListener(
    "click",
    () => closeEditor()
);

element("product-form").addEventListener(
    "submit",
    saveProduct
);

element("delete-product-button").addEventListener(
    "click",
    deleteProduct
);

window.addEventListener("beforeunload", event => {
    if (editorIsDirty() || editorBusy || settingsDirty() || settingsBusy) {
        event.preventDefault();
        event.returnValue = "";
    }
});


function resetPhotos() {
    photoVersion++;
    for (const photo of photos) if (photo.file) URL.revokeObjectURL(photo.previewUrl);
    photos = [];
    photoDirty = false;
    photosReady = false;
    draggedKey = null;
    element("photo-gallery").replaceChildren();
    element("photo-message").textContent = "";
    element("photo-progress").hidden = true;
    element("photo-input").value = "";
    element("photo-dialog").close();
    element("photo-full").removeAttribute("src");
}
function syncPhotoControls() {
    element("photo-add").disabled = editorBusy || locked() || !photosReady || photos.length >= 20;
    element("photo-refresh").disabled = editorBusy || !editingProduct || photoDirty;
    for (const button of element("photo-gallery").querySelectorAll("button")) {
        button.disabled = editorBusy || !photosReady || (locked() && !button.classList.contains("photo-preview")) || button.dataset.boundary === "true";
    }
    for (const tile of element("photo-gallery").children) tile.draggable = !editorBusy && !locked() && photosReady;
}
function photoButton(label, action, boundary = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "secondary";
    button.textContent = label;
    button.dataset.boundary = String(boundary);
    button.addEventListener("click", action);
    return button;
}
function renderPhotos() {
    const gallery = element("photo-gallery");
    gallery.replaceChildren();
    element("photo-count").textContent = `${photos.length} / 20 photographs`;
    photos.forEach((photo, index) => {
        const tile = document.createElement("article");
        tile.className = "photo-tile";
        const preview = photoButton("", () => {
            element("photo-full").src = photo.previewUrl;
            element("photo-dialog").showModal();
        });
        preview.className = "photo-preview";
        preview.setAttribute("aria-label", `Preview photograph ${index + 1}`);
        const img = document.createElement("img");
        img.src = photo.previewUrl;
        img.alt = `Product photograph ${index + 1}`;
        img.loading = "lazy";
        preview.append(img);
        const label = document.createElement("strong");
        label.textContent = (index === 0 ? "Primary photograph" : `Photograph ${index + 1}`) + (photo.file ? " · New" : "");
        const actions = document.createElement("div");
        actions.className = "photo-actions";
        actions.append(photoButton("←", () => movePhoto(index, index - 1), index === 0),
            photoButton("→", () => movePhoto(index, index + 1), index === photos.length - 1),
            photoButton("Make primary", () => movePhoto(index, 0), index === 0),
            photoButton("Remove", () => {
                if (confirm("Remove this photograph from the listing? The original file will remain stored."))
                    savePhotoOrder(photos.filter(p => p.key !== photo.key).map(p => p.key));
            }));
        tile.append(preview, label, actions);
        tile.addEventListener("dragstart", event => {
            if (editorBusy || locked() || !photosReady) { event.preventDefault(); return; }
            draggedKey = photo.key;
            event.dataTransfer.setData("text/plain", photo.key);
            event.dataTransfer.effectAllowed = "move";
        });
        tile.addEventListener("dragend", () => { draggedKey = null; });
        tile.addEventListener("dragover", event => { if (draggedKey && !editorBusy) event.preventDefault(); });
        tile.addEventListener("drop", event => {
            event.preventDefault();
            const from = photos.findIndex(p => p.key === draggedKey);
            draggedKey = null;
            if (from >= 0) movePhoto(from, index);
        });
        gallery.append(tile);
    });
    syncPhotoControls();
}
async function loadPhotos() {
    const id = editingProduct?.id;
    const version = ++photoVersion;
    photosReady = false;
    syncPhotoControls();
    const message = element("photo-message");
    if (!id) {
        photosReady = true;
        renderPhotos();
        message.textContent = "Add photographs now. They upload when you save or publish.";
        return;
    }
    message.textContent = "Loading photographs…";
    try {
        const result = await productRequest("GET", id, null, "/images");
        if (version !== photoVersion) return;
        photos = result.images;
        photosReady = true;
        editingProduct.images = photos.map(p => p.key);
        renderPhotos();
        message.textContent = photos.length ? "Photographs saved." : "No photographs yet.";
    } catch (error) {
        if (version === photoVersion) message.textContent = error.message;
    } finally {
        if (version === photoVersion) syncPhotoControls();
    }
}
function movePhoto(from, to) {
    if (editorBusy || locked() || !photosReady || from === to || to < 0 || to >= photos.length) return;
    const keys = photos.map(p => p.key);
    keys.splice(to, 0, keys.splice(from, 1)[0]);
    savePhotoOrder(keys);
}
function savePhotoOrder(keys) {
    if (editorBusy || locked() || !photosReady) return;
    for (const photo of photos) if (photo.file && !keys.includes(photo.key)) URL.revokeObjectURL(photo.previewUrl);
    photos = keys.map(key => photos.find(p => p.key === key));
    photoDirty = true;
    renderPhotos();
    element("photo-message").textContent = "Photograph changes pending save.";
}
function uploadFile(file, upload, progress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", upload.uploadUrl);
        for (const [key, value] of Object.entries(upload.headers)) xhr.setRequestHeader(key, value);
        xhr.upload.onprogress = event => { if (event.lengthComputable) progress(event.loaded / event.total * 100); };
        xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`S3 upload failed: HTTP ${xhr.status}`));
        xhr.onerror = () => reject(new Error("Photograph upload network error."));
        xhr.ontimeout = () => reject(new Error("Photograph upload timed out."));
        xhr.timeout = 300000;
        xhr.send(file);
    });
}
function uploadPhotos(files) {
    if (editorBusy || locked() || !photosReady || !files.length) return;
    const message = element("photo-message");
    if (files.length + photos.length > 20 || files.some(f => !["image/jpeg", "image/png", "image/webp"].includes(f.type) || f.size <= 0 || f.size > 25 * 1024 * 1024)) {
        message.textContent = "Choose JPEG, PNG or WebP files up to 25 MB, with at most 20 photographs total."; return;
    }
    for (const file of files) photos.push({key: `local-${crypto.randomUUID()}`, file, previewUrl: URL.createObjectURL(file)});
    photoDirty = true;
    renderPhotos();
    message.textContent = "Photographs ready. Save draft or publish to upload.";
}
element("photo-add").addEventListener("click", () => element("photo-input").click());
element("photo-input").addEventListener("change", event => {
    const files = Array.from(event.target.files);
    event.target.value = "";
    uploadPhotos(files);
});
element("photo-refresh").addEventListener("click", loadPhotos);
element("photo-close").addEventListener("click", () => element("photo-dialog").close());
element("photo-dialog").addEventListener("close", () => element("photo-full").removeAttribute("src"));

let settingsVersion = 0, settingsBusy = false, settingsOriginal = null, settingsRevision = null;
const settingsUrl = ADMIN_PRODUCTS_ENDPOINT.replace(/products$/, "settings/shipping");
function shippingData() {
    const rows = [...element("rate-rows").children];
    const num = input => input.value === "" ? NaN : Number(input.value);
    return { packagingWeightOz: num(element("pack-weight")), handlingFeeCents: Math.round(num(element("handling-fee"))*100), rates: rows.map(row => {const [w,p] = row.querySelectorAll("input"); return {maxWeightOz:num(w),priceCents:Math.round(num(p)*100)};}).sort((a,b)=>a.maxWeightOz-b.maxWeightOz) };
}
function settingsDirty(){return !element("settings-panel").hidden && settingsOriginal !== null && JSON.stringify(shippingData()) !== settingsOriginal;}
function validShipping(s){return Number.isFinite(s.packagingWeightOz)&&s.packagingWeightOz>=0&&s.packagingWeightOz<=320&&Number.isSafeInteger(s.handlingFeeCents)&&s.handlingFeeCents>=0&&s.handlingFeeCents<=100000&&s.rates.length>0&&s.rates.length<=30&&s.rates.every((r,i)=>Number.isFinite(r.maxWeightOz)&&r.maxWeightOz>0&&r.maxWeightOz<=1120&&Number.isSafeInteger(r.priceCents)&&r.priceCents>=0&&r.priceCents<=100000&&(!i||r.maxWeightOz>s.rates[i-1].maxWeightOz));}
function previewShipping(){const s=shippingData(), w=Number(element("test-weight").value); const total=w+s.packagingWeightOz; const rate=s.rates.find(r=>r.maxWeightOz>=total); element("shipping-preview").textContent=!validShipping(s)||!Number.isFinite(w)||w<=0?"Enter valid rates and a positive test weight.":`${total.toFixed(2)} oz packed — ${rate?"$"+((rate.priceCents+s.handlingFeeCents)/100).toFixed(2):"Custom quote"}`;}
function addRate(w="",p=""){const row=document.createElement("tr"); for(const [v,step,label] of [[w,"any","Maximum weight in ounces"],[p,"0.01","Shipping charge in dollars"]]){const input=document.createElement("input");input.type="number";input.min="0";input.step=step;input.required=true;input.value=v;input.setAttribute("aria-label",label);row.insertCell().append(input);} const b=document.createElement("button");b.type="button";b.className="secondary";b.textContent="Remove";b.onclick=()=>{row.remove();previewShipping();};row.insertCell().append(b);element("rate-rows").append(row);}
async function settingsRequest(method,data){const user=await initializeAuth();if(!user||user.expired||!user.access_token)throw Error("Please sign in again.");const response=await fetch(settingsUrl,{method,headers:{Authorization:`Bearer ${user.access_token}`,"Content-Type":"application/json"},cache:"no-store",...(data?{body:JSON.stringify(data)}:{})});const result=await response.json().catch(()=>null);if(!response.ok)throw Error(result?.error||`Settings API: HTTP ${response.status}`);return result;}
function settingsLock(b){settingsBusy=b;element("settings-fields").disabled=b;element("settings-close").disabled=b;element("logout-button").disabled=b;}
element("settings-open").onclick=async()=>{const v=++settingsVersion;settingsOriginal=null;element("settings-panel").hidden=false;element("dashboard-cards").hidden=true;element("products-panel").hidden=true;settingsLock(true);element("settings-message").textContent="Loading settings…";try{const result=await settingsRequest("GET");if(v!==settingsVersion)return;const s=result.shipping;settingsRevision=result.revision??null;element("pack-weight").value=s.packagingWeightOz;element("handling-fee").value=(s.handlingFeeCents/100).toFixed(2);element("rate-rows").replaceChildren();s.rates.forEach(r=>addRate(r.maxWeightOz,(r.priceCents/100).toFixed(2)));settingsOriginal=JSON.stringify(shippingData());previewShipping();element("settings-message").textContent="";}catch(e){if(v===settingsVersion)element("settings-message").textContent=e.message;}finally{settingsLock(false);if(settingsOriginal===null)element("settings-fields").disabled=true;}};
element("settings-close").onclick=()=>{if(settingsBusy||settingsDirty()&&!confirm("Discard unsaved shipping changes?"))return;settingsVersion++;element("settings-panel").hidden=true;element("dashboard-cards").hidden=false;};
element("rate-add").onclick=()=>{if(element("rate-rows").children.length<30)addRate();previewShipping();};
element("settings-form").addEventListener("input",previewShipping);
element("settings-form").onsubmit=async e=>{e.preventDefault();if(settingsBusy||settingsOriginal===null)return;const s=shippingData();if(!validShipping(s)){element("settings-message").textContent="Use valid, unique weight brackets and nonnegative charges.";return;}const v=settingsVersion;settingsLock(true);try{const result=await settingsRequest("PUT",{...s,revision:settingsRevision});if(v!==settingsVersion)return;settingsRevision=result.revision??null;settingsOriginal=JSON.stringify(s);element("settings-message").textContent="Shipping settings saved.";}catch(e){if(v===settingsVersion)element("settings-message").textContent=e.message;}finally{settingsLock(false);}};
// Order management — separate from catalog editing.
const ordersEndpoint = ADMIN_PRODUCTS_ENDPOINT.replace(/products$/, "orders");
let orders = [], orderVersion = 0, selectedOrder = null, orderBusy = false;
const orderMoney = cents => Number.isSafeInteger(cents) ? new Intl.NumberFormat("en-US", {style:"currency",currency:"USD"}).format(cents/100) : "—";
const orderDate = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "—";
const orderState = o => o.fulfillmentStatus === "SHIPPED" ? "Shipped" : o.fulfillmentStatus === "UNFULFILLED" ? "Awaiting shipment" : String(o.fulfillmentStatus ?? "Unknown");
function orderNode(tag, text, cls) { const n=document.createElement(tag); n.textContent=text; if(cls)n.className=cls; return n; }
async function orderRequest(method, suffix="", data=null) {
 const user=await initializeAuth(); if(!user||user.expired||!user.access_token) throw Error("Please sign in again.");
 const r=await fetch(ordersEndpoint+suffix,{method,cache:"no-store",headers:{Authorization:`Bearer ${user.access_token}`,Accept:"application/json",...(data?{"Content-Type":"application/json"}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const result=await r.json().catch(()=>null); if(!r.ok) throw Error(r.status===401||r.status===403?"Access denied. Sign in again.":result?.error||result?.message||`Orders API: HTTP ${r.status}`); return result;
}
function clearOrders(){orderVersion++;orders=[];selectedOrder=null;element("orders-list").replaceChildren();element("order-items").replaceChildren();element("order-totals").replaceChildren();for(const id of ["order-title","order-state","order-customer","order-address","order-shipped-date","order-email-state","email-action-message","order-detail-message","orders-message"])element(id).textContent="";element("order-shipment-form").reset();element("order-track-link").hidden=true;element("order-track-link").removeAttribute("href");element("order-detail").hidden=true;for(const id of ["orders-awaiting","orders-shipped","orders-count","orders-total"])element(id).textContent="—";}
function renderOrders(){
 const q=element("orders-search").value.trim().toLowerCase(), f=element("orders-filter").value;
 element("orders-awaiting").textContent=orders.filter(o=>o.fulfillmentStatus==="UNFULFILLED").length;
 element("orders-shipped").textContent=orders.filter(o=>o.fulfillmentStatus==="SHIPPED").length;
 element("orders-count").textContent=orders.length;
 element("orders-total").textContent=orderMoney(orders.filter(o=>o.status==="PAID").reduce((s,o)=>s+o.totalCents,0));
 const visible=orders.filter(o=>(f==="all"||o.fulfillmentStatus===f)&&[o.orderId,o.customer?.name,o.customer?.email,...(o.items??[]).map(i=>i.title)].join(" ").toLowerCase().includes(q));
 const list=element("orders-list");list.replaceChildren();
 for(const o of visible){const b=orderNode("button","","order-row secondary");b.type="button";const info=orderNode("span","","order-row-info");info.append(orderNode("strong",`#${o.orderId.slice(0,8).toUpperCase()} · ${o.customer?.name??"Customer"}`),orderNode("small",`${orderDate(o.createdAt)} · ${(o.items??[]).map(i=>i.title).join(", ")}`));b.append(info,orderNode("span",orderState(o),`availability ${o.fulfillmentStatus==="SHIPPED"?"available":"reserved"}`),orderNode("strong",orderMoney(o.totalCents)));b.onclick=()=>openOrder(o.orderId);list.append(b);}
 element("orders-message").textContent=`${visible.length} of ${orders.length} orders shown.`;
}
function orderListMode(){selectedOrder=null;element("order-detail").hidden=true;element("order-items").replaceChildren();element("orders-list").hidden=false;element("orders-search").disabled=false;element("orders-filter").disabled=false;}
async function loadOrders(){if(orderBusy)return;clearOrders();orderListMode();const v=orderVersion;element("orders-refresh").disabled=true;element("orders-message").textContent="Loading orders…";try{const r=await orderRequest("GET");if(v!==orderVersion)return;if(!Array.isArray(r?.orders))throw Error("Unexpected order response.");orders=r.orders;renderOrders();}catch(e){if(v===orderVersion)element("orders-message").textContent=e.message;}finally{if(v===orderVersion)element("orders-refresh").disabled=false;}}
function addressText(o){const a=o.shippingDetails?.address;if(!a)return "";return [o.shippingDetails.name,a.line1,a.line2,[a.city,a.state,a.postal_code].filter(Boolean).join(" "),a.country].filter(Boolean).join("\n");}
function renderOrderDetail(o){selectedOrder=o;element("order-title").textContent=`Order #${o.orderId.toUpperCase()}`;element("order-state").textContent=`${o.status} · ${orderState(o)} · ${orderDate(o.createdAt)}`;element("order-customer").textContent=[o.customer?.name,o.customer?.email,o.customer?.phone].filter(Boolean).join(" · ");element("order-address").textContent=addressText(o)||"No shipping address recorded";element("order-copy").disabled=!addressText(o);const totals=element("order-totals");totals.replaceChildren();for(const [label,value] of [["Subtotal",o.subtotalCents],["Shipping",o.shippingCents],["Tax",o.taxCents],["Total paid",o.totalCents]])totals.append(orderNode("dt",label),orderNode("dd",orderMoney(value)));element("order-carrier").value=o.shipment?.carrier??"USPS";element("order-tracking").value=o.shipment?.trackingNumber??"";element("order-shipped-date").textContent=o.shipment?.shippedAt?`Shipped ${orderDate(o.shipment.shippedAt)}`:"Not yet shipped";element("order-save").textContent=o.fulfillmentStatus==="SHIPPED"?"Save tracking correction":"Mark as shipped";element("order-shipment-form").hidden=o.status!=="PAID"||!["SHIPPED","UNFULFILLED"].includes(o.fulfillmentStatus);renderNotifications(o);const link=element("order-track-link");const bases={USPS:"https://tools.usps.com/go/TrackConfirmAction?tLabels=",UPS:"https://www.ups.com/track?tracknum=",FedEx:"https://www.fedex.com/fedextrack/?trknbr="};const base=bases[o.shipment?.carrier];link.hidden=!(base&&o.shipment?.trackingNumber);if(!link.hidden)link.href=base+encodeURIComponent(o.shipment.trackingNumber);else link.removeAttribute("href");}
async function openOrder(id){if(orderBusy)return;const v=++orderVersion;selectedOrder=null;element("orders-list").hidden=true;element("orders-search").disabled=true;element("orders-filter").disabled=true;element("orders-message").textContent="Loading order…";element("order-detail").hidden=true;try{const o=await orderRequest("GET",`/${encodeURIComponent(id)}`);if(v!==orderVersion)return;renderOrderDetail(o);element("order-detail").hidden=false;element("orders-message").textContent="";element("order-detail-message").textContent="";element("email-action-message").textContent="";const items=element("order-items");items.replaceChildren();for(const i of o.items??[]){const card=orderNode("div","","order-item");card.append(orderNode("strong",i.title??"Casting"),orderNode("small",`${orderMoney(i.priceCents)} · ${i.weightOz??"—"} oz`));const gallery=orderNode("div","","order-photos");card.append(gallery);items.append(card);productRequest("GET",i.id,null,"/images").then(r=>{if(v!==orderVersion)return;for(const p of r.images??[]){if(!p.previewUrl)continue;const b=orderNode("button","","photo-preview");b.type="button";const img=document.createElement("img");img.src=p.previewUrl;img.alt=i.title??"Casting photograph";img.loading="lazy";b.append(img);b.onclick=()=>{element("photo-full").src=p.previewUrl;element("photo-dialog").showModal();};gallery.append(b);}if(!gallery.children.length)gallery.textContent="No saved photographs.";}).catch(()=>{if(v===orderVersion)gallery.textContent="Photographs unavailable.";});}}catch(e){if(v===orderVersion){orderListMode();element("orders-message").textContent=e.message;}}}
element("orders-open").onclick=()=>{requestVersion++;element("products-panel").hidden=true;element("dashboard-cards").hidden=true;element("orders-panel").hidden=false;loadOrders();};
element("orders-close").onclick=()=>{if(orderBusy)return;clearOrders();element("orders-panel").hidden=true;element("dashboard-cards").hidden=false;};
element("orders-refresh").onclick=loadOrders;
element("order-back").onclick=()=>{if(!orderBusy)loadOrders();};
element("orders-search").oninput=renderOrders;element("orders-filter").onchange=renderOrders;
element("order-copy").onclick=async()=>{try{await navigator.clipboard.writeText(addressText(selectedOrder));element("order-detail-message").textContent="Shipping address copied.";}catch{element("order-detail-message").textContent="Copy unavailable. Select the address manually.";}};
element("order-shipment-form").onsubmit=async e=>{e.preventDefault();if(orderBusy||!selectedOrder)return;const carrier=element("order-carrier").value,trackingNumber=element("order-tracking").value.trim();if(!/^[A-Za-z0-9 -]{1,100}$/.test(trackingNumber)||!/[A-Za-z0-9]/.test(trackingNumber)){element("order-detail-message").textContent="Enter a valid tracking number.";return;}if(!confirm(selectedOrder.fulfillmentStatus==="SHIPPED"?"Save this tracking correction?":"Mark this paid order as shipped?"))return;const v=orderVersion,id=selectedOrder.orderId;orderBusy=true;const controls=["order-carrier","order-tracking","order-save","order-back","orders-close","orders-refresh","logout-button"];controls.forEach(id=>element(id).disabled=true);renderNotifications(selectedOrder);try{const o=await orderRequest("PUT",`/${encodeURIComponent(id)}/shipment`,{carrier,trackingNumber});if(v!==orderVersion)return;orders=orders.map(x=>x.orderId===id?o:x);renderOrders();renderOrderDetail(o);element("orders-message").textContent="";element("order-detail-message").textContent=`Shipment saved. Shipping email: ${o.shipmentEmailStatus ?? "PENDING"}.`;}catch(e){if(v===orderVersion)element("order-detail-message").textContent=e.message+" Refresh before retrying.";}finally{orderBusy=false;controls.forEach(id=>element(id).disabled=false);if(selectedOrder)renderNotifications(selectedOrder);}};


function renderNotifications(o) {
    const panel = element("order-email-state");
    panel.replaceChildren();
    for (const [kind, label] of [["confirmation", "Order confirmation"], ["shipment", "Shipping confirmation"]]) {
        const eligible = o.status === "PAID" && (kind !== "shipment" || (o.fulfillmentStatus === "SHIPPED" && o.shipment?.updatedAt));
        const state = eligible ? (o[`${kind}EmailStatus`] ?? "PENDING") : "NOT_APPLICABLE";
        const started = Date.parse(o[`${kind}EmailStartedAt`] ?? "");
        const stale = state === "SENDING" && (!Number.isFinite(started) || Date.now() - started >= 120000);
        const labels = {SENT:"Sent", PENDING:"Pending", FAILED:"Failed", SENDING:"Sending", UNCERTAIN:"Review required", NOT_APPLICABLE:"Not applicable"};
        const row = orderNode("div", "", "notification-row");
        const head = orderNode("div", "", "notification-head");
        head.append(orderNode("strong", label), orderNode("span", labels[state] ?? "Unknown", `notification-status state-${Object.hasOwn(labels,state) ? state.toLowerCase() : "unknown"}`));
        row.append(head);
        const notes = {SENT:"Accepted by Amazon SES.", PENDING:"Waiting to be sent.", FAILED:"Retry is subject to server safety checks.", SENDING:stale?"Interrupted attempt: check status before taking action.":"An attempt is in progress. Refresh to check its status.", UNCERTAIN:"Delivery is uncertain. Review before contacting the customer; automatic resend is blocked.", NOT_APPLICABLE:kind==="shipment"?"Available after a paid order ships.":"Only paid orders are eligible."};
        row.append(orderNode("p", notes[state] ?? "Refresh and review this status."));
        if (o[`${kind}EmailSentAt`]) row.append(orderNode("small", `Accepted: ${orderDate(o[`${kind}EmailSentAt`])}`));
        if (o[`${kind}EmailError`]) row.append(orderNode("small", `Error: ${o[`${kind}EmailError`]}`));
        if (eligible && (["PENDING","FAILED","SENDING"].includes(state))) {
            const b = orderNode("button", state === "PENDING" ? "Send email" : state === "FAILED" ? "Retry email" : stale ? "Review interrupted attempt" : "Check status", "secondary");
            b.type = "button"; b.disabled = orderBusy;
            b.onclick = () => manageOrderEmail(kind, stale ? "STALE_SENDING" : state);
            row.append(b);
        }
        panel.append(row);
    }
}
async function manageOrderEmail(kind, state) {
    if (orderBusy || !selectedOrder) return;
    if (state !== "SENDING" && !confirm(state === "STALE_SENDING" ? "Review this interrupted attempt? If its status has since changed to pending or failed, this action may send a test email." : "Send this development email to the test inbox?")) return;
    // Preserve unsaved tracking edits rather than silently replacing them.
    if (element("order-carrier").value !== (selectedOrder.shipment?.carrier ?? "USPS") || element("order-tracking").value !== (selectedOrder.shipment?.trackingNumber ?? "")) {
        element("email-action-message").textContent = "Save or discard tracking edits before managing emails."; return;
    }
    const v = orderVersion, id = selectedOrder.orderId;
    const controls = ["order-carrier","order-tracking","order-save","order-back","orders-close","orders-refresh","logout-button"];
    orderBusy = true; controls.forEach(k => element(k).disabled = true); renderNotifications(selectedOrder);
    element("email-action-message").textContent = "Checking email status…";
    try {
        // A status check uses GET first; never send a pending or failed email from a check-only action.
        let result;
        if (state === "SENDING") {
            const fresh = await orderRequest("GET", `/${encodeURIComponent(id)}`);
            if (v !== orderVersion) return;
            // The retry endpoint can claim a newly failed attempt, so do not invoke it from a check-only action.
            result = {order:fresh, outcome:fresh[`${kind}EmailStatus`]};
        } else {
            result = await orderRequest("POST", `/${encodeURIComponent(id)}/emails/${kind}/retry`, {});
        }
        if (v !== orderVersion) return;
        if (result?.order?.orderId !== id) throw Error("Unexpected order response.");
        orders = orders.map(x => x.orderId === id ? result.order : x);
        renderOrders(); renderOrderDetail(result.order);
        element("orders-message").textContent = "";
        const messages = {SENT:"Email accepted by SES.", FAILED:"Email rejected. Review the error before retrying.", UNCERTAIN:"Delivery uncertain; no automatic resend.", REVIEW_REQUIRED:"Manual review required; no resend performed.", ALREADY_SENDING:"An attempt is already in progress.", CLAIM_CONFLICT:"Another request changed this email. Review the refreshed status.", STALE_REVISION:"Shipment changed. Review the refreshed order.", SENDING:"Still marked sending. If interrupted, review the attempt before resending."};
        element("email-action-message").textContent = messages[result.outcome] ?? `Current outcome: ${result.outcome ?? "Unknown"}.`;
    } catch(e) {
        if(v === orderVersion) element("email-action-message").textContent = e.message + " Refresh the order before retrying.";
    } finally {
        orderBusy = false; controls.forEach(k => element(k).disabled = false); if(selectedOrder) renderNotifications(selectedOrder);
    }
}


// Financial dashboard

const financialEndpoint = ADMIN_PRODUCTS_ENDPOINT.replace(
    /products$/, "financial/summary"
);

const annualThreshold = 500000;
let financialVersion = 0;

const financialMonths = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
];

const financialMoney = cents =>
    new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD"
    }).format(cents / 100);

function financialCurrentYear() {
    return Number(new Intl.DateTimeFormat("en-US", {
        year: "numeric",
        timeZone: "America/Boise"
    }).format(new Date()));
}

function initializeFinancialYears() {
    const select = element("financial-year");
    const current = financialCurrentYear();

    select.replaceChildren();

    for (let year = current; year >= 2026; year--) {
        const option = document.createElement("option");
        option.value = String(year);
        option.textContent = String(year);
        select.append(option);
    }

    select.value = String(current);
}

function clearFinancials() {
    financialVersion++;

    element("financial-content").hidden = true;
    element("financial-total").textContent = "—";
    element("financial-remaining").textContent = "—";
    element("financial-chart").replaceChildren();
    element("financial-month-detail").textContent = "";
    element("financial-message").textContent = "";
    element("financial-percent").textContent = "0%";

    const fill = element("financial-progress-fill");
    fill.style.width = "0%";
    fill.className = "";

    const progress = element("financial-progress");
    progress.setAttribute("aria-valuenow", "0");
    progress.removeAttribute("aria-valuetext");

    element("financial-refresh").disabled = false;
}

function renderFinancials(data, year) {
    const validCents = value =>
        Number.isSafeInteger(value) && value >= 0;

    const total = data?.annual?.grossRevenueCents;

    if (
        data?.year !== year ||
        data?.currency !== "USD" ||
        !validCents(total) ||
        !Array.isArray(data.months) ||
        data.months.length !== 12
    ) {
        throw Error("Unexpected financial summary.");
    }

    const monthly = Array.from({length: 12}, (_, index) => {
        const matches = data.months.filter(
            m => m.month === index + 1
        );

        if (
            matches.length !== 1 ||
            !validCents(matches[0].grossRevenueCents)
        ) {
            throw Error("Invalid monthly revenue data.");
        }

        return matches[0].grossRevenueCents;
    });

    if (monthly.reduce((sum, value) => sum + value, 0) !== total) {
        throw Error("Monthly and annual totals do not match.");
    }

    const remaining = Math.max(0, annualThreshold - total);
    const percent = total / annualThreshold * 100;

    element("financial-total").textContent =
        financialMoney(total);

    element("financial-remaining").textContent =
        financialMoney(remaining);

    element("financial-percent").textContent =
        `${percent.toFixed(2)}% reached`;

    const fill = element("financial-progress-fill");

    fill.style.width = `${Math.min(100, percent)}%`;

    fill.className =
        total >= 500000 ? "limit-reached" :
        total >= 450000 ? "near-limit" :
        total >= 400000 ? "warning" : "";

    element("financial-progress").setAttribute(
        "aria-valuenow",
        String(Math.min(total, annualThreshold) / 100)
    );

    element("financial-progress").setAttribute(
        "aria-valuetext",
        `${financialMoney(total)} of $5,000`
    );

    const chart = element("financial-chart");
    chart.replaceChildren();

    const maximum = Math.max(1, ...monthly);

    monthly.forEach((amount, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "financial-month";

        const description =
            `${financialMonths[index]} ${year}: ${financialMoney(amount)}`;

        button.title = description;
        button.setAttribute("aria-label", description);

        const area = document.createElement("span");
        area.className = "financial-bar-area";

        const bar = document.createElement("span");
        bar.className = "financial-bar";
        bar.style.height = `${amount / maximum * 100}%`;

        area.append(bar);

        const label = document.createElement("span");
        label.textContent = financialMonths[index];

        button.append(area, label);

        const showAmount = () => {
            element("financial-month-detail").textContent =
                description;
        };

        button.addEventListener("click", showAmount);
        button.addEventListener("focus", showAmount);
        button.addEventListener("mouseenter", showAmount);

        chart.append(button);
    });

    element("financial-month-detail").textContent =
        "Select a month to view its revenue.";

    element("financial-content").hidden = false;
}

async function loadFinancials() {
    clearFinancials();

    const version = financialVersion;
    const year = Number(element("financial-year").value);
    const message = element("financial-message");

    const active = () =>
        version === financialVersion &&
        !element("financial-panel").hidden &&
        !element("dashboard").hidden;

    element("financial-refresh").disabled = true;
    message.textContent = "Loading financial overview…";

    try {
        const user = await initializeAuth();

        if (!active()) return;

        if (!user || user.expired || !user.access_token) {
            throw Error("Your session has expired. Please sign in again.");
        }

        const response = await fetch(
            `${financialEndpoint}?year=${encodeURIComponent(year)}`,
            {
                method: "GET",
                cache: "no-store",
                headers: {
                    Authorization: `Bearer ${user.access_token}`,
                    Accept: "application/json"
                }
            }
        );

        if (!active()) return;

        if (response.status === 401 || response.status === 403) {
            throw Error("Access denied. Please sign in again.");
        }

        if (!response.ok) {
            throw Error(`Financial API: HTTP ${response.status}`);
        }

        const data = await response.json();

        if (!active()) return;

        renderFinancials(data, year);
        message.textContent = "";

    } catch (error) {
        if (active()) {
            message.textContent = error.message;
        }
    } finally {
        if (active()) {
            element("financial-refresh").disabled = false;
        }
    }
}

element("financial-open").onclick = () => {
    requestVersion++;

    element("products-panel").hidden = true;
    element("dashboard-cards").hidden = true;
    element("financial-panel").hidden = false;

    initializeFinancialYears();
    loadFinancials();
};

element("financial-close").onclick = () => {
    clearFinancials();
    element("financial-panel").hidden = true;
    element("dashboard-cards").hidden = false;
};

element("financial-refresh").onclick = loadFinancials;
element("financial-year").onchange = loadFinancials;

setupCustomRequests();
start();
