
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

function availability(product) {
    if (["available", "sold"].includes(product.availability)) {
        return product.availability;
    }
    const count = product.quantity?.available;
    return typeof count === "number" && Number.isFinite(count) && count >= 0
        ? (count > 0 ? "available" : "sold") : "unknown";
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
    element("total-count").textContent = catalog.length;
    element("available-count").textContent = catalog.filter(p => availability(p) === "available").length;
    element("sold-count").textContent = catalog.filter(p => availability(p) === "sold").length;
    const visible = catalog.filter(p => {
        const text = `${p.title ?? p.name ?? ""} ${p.category ?? ""}`.toLowerCase();
        return text.includes(query) && (filter === "all" || availability(p) === filter);
    });
    for (const product of visible) {
        const row = document.createElement("tr");
        const state = availability(product);
        for (const value of [product.title ?? product.name ?? "Untitled", product.category ?? "Uncategorized", priceLabel(product)]) {
            const cell = row.insertCell();
            cell.textContent = String(value);
        }
        const cell = row.insertCell();
        const badge = document.createElement("span");
        badge.className = `availability ${state}`;
        badge.textContent = {available: "Available", sold: "Sold", unknown: "Needs review"}[state];
        cell.appendChild(badge);
        body.appendChild(row);
    }
    element("products-status").textContent = `${visible.length} of ${catalog.length} products shown.`;
}

function clearCatalog() {
    catalog = [];
    element("products-body").replaceChildren();
    for (const id of ["total-count", "available-count", "sold-count"]) element(id).textContent = "—";
    element("product-search").disabled = true;
    element("availability-filter").disabled = true;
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
    element("user-email").textContent = "";
    requestVersion++;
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

start();
