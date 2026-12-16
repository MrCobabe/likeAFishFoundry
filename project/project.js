"use strict";

const ENDPOINT = "https://ndl1agabhl.execute-api.us-east-2.amazonaws.com/project/view";
const byId = id => document.getElementById(id);
const text = (id, value) => { byId(id).textContent = value; };
const tokenPattern = /^[a-f0-9]{64}$/;
const token = () => location.hash.slice(1);
let generation = 0;
let activeRequest;
let thumbnailExpiry = 0;

function showState(id) {
    for (const state of ["loading", "unavailable", "project"]) {
        byId(state).hidden = state !== id;
    }
}

function closeViewer() {
    if (byId("viewer").open) byId("viewer").close();
}

function clearProject() {
    closeViewer();
    byId("components").replaceChildren();
    for (const id of ["reference","quote-status","file-count","quantity","width","height","depth","turnaround","notes","unit-price","price-quantity","subtotal","shipping","tax","total","payment-note","preview-status"]) text(id, "");
    thumbnailExpiry = 0;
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

function safeThumbnailUrl(value) {
    if (typeof value !== "string") return null;
    try {
        const u = new URL(value);
        const bucket = "like-a-fish-foundry-stl-uploads";
        const virtualHosts = [bucket + ".s3.us-east-2.amazonaws.com", bucket + ".s3.amazonaws.com"];
        const pathHosts = ["s3.us-east-2.amazonaws.com", "s3.amazonaws.com"];
        if (u.protocol !== "https:" || u.username || u.password || u.port) return null;
        if (!virtualHosts.includes(u.hostname) &&
            !(pathHosts.includes(u.hostname) && u.pathname.startsWith("/" + bucket + "/"))) return null;
        if (!u.pathname.endsWith("/thumbnail.webp")) return null;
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

function openViewer(url, name) {
    if (Date.now() >= thumbnailExpiry) {
        text("preview-status", "Preview link expired. Select Refresh previews to load it again.");
        byId("refresh-previews").focus();
        return;
    }
    text("viewer-title", name);
    const img = byId("viewer-image");
    img.hidden = false;
    byId("viewer-error").hidden = true;
    img.alt = "Bronze preview of " + name;
    img.src = url;
    byId("viewer").showModal();
}

function placeholder(message) {
    const item = document.createElement("div");
    item.className = "no-preview";
    item.textContent = message;
    return item;
}

function renderFile(file) {
    const name = typeof file?.fileName === "string" ? file.fileName : "STL component";
    const figure = document.createElement("figure");
    figure.className = "component";
    const url = safeThumbnailUrl(file?.thumbnailUrl);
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
    byId("components").append(...data.files.map(renderFile));
    if (!count) byId("components").append(placeholder("No components available"));
    byId("refresh-previews").hidden = !data.files.some(f => safeThumbnailUrl(f.thumbnailUrl));
    // Checkout intentionally unavailable until payment integration is deployed.
    byId("payment").disabled = true;
    text("payment", q.status === "PAID" ? "Paid" : "Accept Quote & Pay");
    text("payment-note", q.status === "PAID"
        ? "Your payment has been recorded."
        : "Online payment is not available yet. Please contact the foundry with any questions.");
    showState("project");
}

async function loadProject() {
    const current = ++generation;
    activeRequest?.abort();
    clearProject();
    const value = token();
    if (!tokenPattern.test(value)) {
        unavailable();
        return;
    }
    showState("loading");
    const controller = new AbortController();
    activeRequest = controller;
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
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

byId("retry").addEventListener("click", loadProject);
byId("refresh-previews").addEventListener("click", loadProject);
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
window.addEventListener("hashchange", loadProject);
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
