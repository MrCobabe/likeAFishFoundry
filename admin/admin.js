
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
let originalFormState = "";
let editorBusy = false;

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

        row.classList.add("editable-product");
        row.tabIndex = 0;

        row.setAttribute(
            "aria-label",
            `Edit ${product.title ?? "product"}`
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
    element("user-email").textContent = "";

    requestVersion++;

    editingProduct = null;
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
        formState() !== originalFormState;
}

function openEditor(product = null) {
    if (editorBusy) return;

    editingProduct = product;

    element("product-form").reset();

    element("editor-heading").textContent =
        product ? "Edit product" : "New product";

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

    const productAvailability = product
        ? availability(product)
        : "available";

    document.querySelector(
        `input[name="availability"][value="${
            productAvailability === "sold"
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

    const images = Array.isArray(product?.images)
        ? product.images
        : [];

    element("photo-count").textContent =
        images.length === 0
            ? "No photographs"
            : `${images.length} photograph${
                images.length === 1 ? "" : "s"
            } attached`;

    element("photo-gallery").replaceChildren();

    element("delete-product-button").hidden = !product;

    element("editor-message").textContent = "";

    element("products-panel").hidden = true;
    element("dashboard-cards").hidden = true;
    element("development-notice").hidden = true;
    element("product-editor").hidden = false;

    originalFormState = formState();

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

    editingProduct = null;
    originalFormState = "";

    element("product-editor").hidden = true;
    element("dashboard-cards").hidden = false;
    element("development-notice").hidden = false;
    element("products-panel").hidden = false;
}

function setEditorBusy(busy) {
    editorBusy = busy;

    for (const control of element("product-form").elements) {
        control.disabled = busy;
    }

    element("back-to-products").disabled = busy;
    element("logout-button").disabled = busy;
}

async function productRequest(method, id = null, data = null) {
    const user = await initializeAuth();

    if (!user || user.expired || !user.access_token) {
        throw new Error(
            "Your session has expired. Please sign in again."
        );
    }

    const url = id
        ? `${ADMIN_PRODUCTS_ENDPOINT}/${encodeURIComponent(id)}`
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
            "The catalog changed during your request. " +
            "Copy your changes, cancel, and refresh the catalog."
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

    if (editorBusy) return;

    const data = readEditor();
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

    const existingId = editingProduct?.id ?? null;

    setEditorBusy(true);
    message.textContent = "Saving product...";

    try {
        await productRequest(
            existingId ? "PUT" : "POST",
            existingId,
            data
        );

        if (element("dashboard").hidden) return;

        closeEditor(true);
        await loadProducts();

        if (catalog.length > 0) {
            element("products-status").textContent =
                "Product saved successfully.";
        }

    } catch (error) {
        message.textContent = error.message;

    } finally {
        setEditorBusy(false);
    }
}

async function deleteProduct() {
    if (editorBusy || !editingProduct?.id) return;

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
    if (editorIsDirty() || editorBusy) {
        event.preventDefault();
        event.returnValue = "";
    }
});

start();
