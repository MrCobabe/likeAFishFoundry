
import { UserManager, WebStorageStateStore } from "oidc-client-ts";

import {config as environment} from "./environment.js";
const origin = window.location.origin;

const config = {
    authority: "https://cognito-idp.us-east-2.amazonaws.com/us-east-2_4t766Lukr",

    client_id: environment.clientId,

    redirect_uri: `${origin}/admin/`,
    post_logout_redirect_uri: `${origin}/`,

    response_type: "code",
    scope: "openid email",

    automaticSilentRenew: false,
    loadUserInfo: false,

    userStore: new WebStorageStateStore({
        store: window.sessionStorage
    }),

    stateStore: new WebStorageStateStore({
        store: window.sessionStorage
    })
};

const cognitoDomain =
    "https://us-east-24t766lukr.auth.us-east-2.amazoncognito.com";

const userManager = new UserManager(config);

export async function initializeAuth() {
    const params = new URLSearchParams(window.location.search);

    if (params.has("code") || params.has("error")) {
        try {
            return await userManager.signinRedirectCallback();
        } finally {
            window.history.replaceState(
                {},
                document.title,
                "/admin/"
            );
        }
    }

    const user = await userManager.getUser();

    if (!user || user.expired) {
        await userManager.removeUser();
        return null;
    }

    return user;
}

export async function signIn() {
    await userManager.signinRedirect();
}

export async function signOut() {
    await userManager.removeUser();

    const params = new URLSearchParams({
        client_id: config.client_id,
        logout_uri: config.post_logout_redirect_uri
    });

    window.location.assign(
        `${cognitoDomain}/logout?${params}`
    );
}

export function onSessionExpired(callback) {
    userManager.events.addAccessTokenExpired(callback);
}
