
import {
    initializeAuth,
    signIn,
    signOut,
    onSessionExpired
} from "./auth.js";

const element = id => document.getElementById(id);

const ADMIN_PRODUCTS_ENDPOINT =
    "https://suoyz1vzm5.execute-api.us-east-2.amazonaws.com/admin/products";

async function loadProducts() {
    const status = element("products-status");
    const body = element("products-body");
    const refresh = element("refresh-products-button");

    element("products-panel").hidden = false;

    status.textContent = "Loading products...";
    body.replaceChildren();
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
        console.log("Sample product:",
            Array.isArray(data) ? data[0] : data.products[0]
        );

        const products = Array.isArray(data)
            ? data
            : data.products;

        if (!Array.isArray(products)) {
            throw new Error("Unexpected catalog format.");
        }

        for (const product of products) {
            const row = document.createElement("tr");

            const values = [
                product.title ?? product.name ?? "Untitled",
                product.category ?? "Uncategorized",
                typeof product.price === "object"
                    ? `${product.price?.value ?? "—"} ${product.price?.currency ?? ""}`
                    : product.price ?? "—",
                product.stock ?? product.quantity ?? "—"
            ];

            for (const value of values) {
                const cell = document.createElement("td");
                cell.textContent = String(value);
                row.appendChild(cell);
            }

            body.appendChild(row);
        }

        status.textContent =
            `${products.length} products loaded successfully.`;

    } catch (error) {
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
    element("products-body").replaceChildren();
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
