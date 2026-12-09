
import {
    initializeAuth,
    signIn,
    signOut,
    onSessionExpired
} from "./auth.js";

const element = id => document.getElementById(id);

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
