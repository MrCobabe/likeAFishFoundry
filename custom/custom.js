import { openThumbnailViewer } from "./thumbnail-viewer.js";

import {
    MultiUploadSession
} from "./multi-upload-session.js";

const byId = id => document.getElementById(id);

const form = byId("quote-form");
const fileInput = byId("quote-file");
const submitButton = byId("quote-submit");
const status = byId("quote-status");
const dropZone = byId("quote-drop-zone");
const fileInfo = byId("quote-file-info");
const componentList = byId("quote-components");

const progress = byId("upload-progress");
const progressBar = byId("upload-progress-bar");

const MAX_FILES = 10;
const MAX_FILE_SIZE = 500 * 1024 * 1024;
const MAX_TOTAL_SIZE = 2 * 1024 * 1024 * 1024;

const BUTTON_TEXT = "Request Casting Quote ↗";

let components = [];
let uploadSession = null;
let busy = false;
let previewQueue = Promise.resolve();

function setStatus(message) {
    status.textContent = message;
}

function locked() {
    return busy ||
        Boolean(uploadSession?.submissionAttempted);
}

function formatSize(bytes) {
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KiB`;
    }

    if (bytes >= 1024 * 1024 * 1024) {
        return `${(bytes / (1024 ** 3)).toFixed(2)} GiB`;
    }

    return `${(bytes / (1024 ** 2)).toFixed(1)} MiB`;
}

function totalSize() {
    return components.reduce(
        (sum, component) => sum + component.file.size,
        0
    );
}

function validateFile(file) {
    if (!file.name.toLowerCase().endsWith(".stl")) {
        return `${file.name}: Only STL files are accepted.`;
    }

    if (
        file.name.length > 255 ||
        file.name !== file.name.trim() ||
        /[\\/\x00-\x1f\x7f]/.test(file.name)
    ) {
        return "Please use valid STL filenames.";
    }

    if (
        file.size <= 0 ||
        file.size > MAX_FILE_SIZE
    ) {
        return `${file.name}: File must be between 1 byte and 500 MiB.`;
    }

    return null;
}

function element(tag, className, text) {
    const node = document.createElement(tag);

    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;

    return node;
}

function updateSummary() {
    fileInfo.textContent = components.length
        ? `${components.length} component(s) · ${formatSize(totalSize())}`
        : "No files selected";
}

function updateOverallProgress() {
    const total = totalSize();

    const uploaded = components.reduce(
        (sum, component) =>
            sum + component.file.size *
                component.percent / 100,
        0
    );

    const percent = total
        ? Math.floor(uploaded / total * 100)
        : 0;

    progressBar.style.width = `${percent}%`;

    progress.setAttribute(
        "aria-valuenow",
        String(percent)
    );
}

function updateComponentProgress(component, percent) {
    component.percent = percent;

    component.bar.style.width = `${percent}%`;

    component.uploadStatus.textContent =
        percent === 100
            ? "Uploaded"
            : percent === 0
                ? "Waiting to upload"
                : `Uploading… ${percent}%`;

    component.card.classList.toggle(
        "is-uploaded",
        percent === 100
    );

    updateOverallProgress();
}

function resetUploadSession() {
    uploadSession = null;

    for (const component of components) {
        updateComponentProgress(component, 0);
    }

    progress.classList.add("hidden");
    submitButton.textContent = BUTTON_TEXT;
}

function updateControls() {
    const disabled = locked();

    for (const field of form.querySelectorAll(
        "input, textarea, select"
    )) {
        field.disabled = disabled;
    }

    for (const component of components) {
        component.removeButton.disabled = disabled;
    }

    submitButton.disabled = busy;

    dropZone.setAttribute(
        "aria-disabled",
        String(disabled)
    );
}

function removeComponent(component) {
    if (locked()) return;

    components = components.filter(
        item => item !== component
    );

    if (component.previewUrl) {
        URL.revokeObjectURL(component.previewUrl);
    }

    component.card.remove();

    resetUploadSession();
    updateSummary();
    updateControls();
    setStatus("");
}

function createComponent(file) {
    const component = {
        file,
        thumbnail: null,
        previewUrl: null,
        previewPromise: null,
        percent: 0
    };

    const card = element(
        "div",
        "quote-component"
    );

    const preview = element(
        "div",
        "quote-component-preview",
        "◇"
    );

    const details = element(
        "div",
        "quote-component-details"
    );

    const name = element(
        "strong",
        "quote-component-name",
        file.name
    );

    const size = element(
        "span",
        "quote-component-meta",
        formatSize(file.size)
    );

    const previewStatus = element(
        "span",
        "quote-component-preview-status",
        "Waiting for preview…"
    );

    const uploadStatus = element(
        "span",
        "quote-component-upload-status",
        "Waiting to upload"
    );

    const track = element(
        "div",
        "quote-component-progress"
    );

    const bar = element(
        "div",
        "quote-component-progress-bar"
    );

    track.append(bar);

    const removeButton = element(
        "button",
        "quote-component-remove",
        "×"
    );

    removeButton.type = "button";

    removeButton.setAttribute(
        "aria-label",
        `Remove ${file.name}`
    );

    removeButton.addEventListener(
        "click",
        () => removeComponent(component)
    );

    details.append(
        name,
        size,
        previewStatus,
        track,
        uploadStatus
    );

    card.append(
        preview,
        details,
        removeButton
    );

    Object.assign(component, {
        card,
        preview,
        previewStatus,
        uploadStatus,
        bar,
        removeButton
    });

    componentList.append(card);

    return component;
}

async function preparePreview(component) {
    if (!components.includes(component)) return;

    component.previewStatus.textContent =
        "Generating preview…";

    try {
        const { generateThumbnail } =
            await import("./thumbnail.bundle.js");

        if (!components.includes(component)) return;

        let thumbnail;

        if (component.file.size > 20 * 1024 * 1024) {
            const { generateLargeThumbnail } =
                await import("./large-thumbnail.js");

            thumbnail = await generateLargeThumbnail(
                component.file,
                (message, percent) => {
                    if (components.includes(component)) {
                        component.previewStatus.textContent =
                            `${message} ${percent}%`;
                    }
                }
            );
        } else {
            thumbnail = await generateThumbnail(
                component.file
            );
        }

        if (!components.includes(component)) return;

        component.thumbnail = thumbnail;

        component.previewUrl =
            URL.createObjectURL(thumbnail);

        const image = document.createElement("img");

        image.src = component.previewUrl;
        image.alt = `Preview of ${component.file.name}`;

        const previewButton =
            document.createElement("button");

        previewButton.type = "button";
        previewButton.className =
            "quote-thumbnail-button";

        previewButton.setAttribute(
            "aria-label",
            `Enlarge preview of ${component.file.name}`
        );

        previewButton.title = "Click to enlarge";

        previewButton.addEventListener("click", () => {
            openThumbnailViewer(
                component.previewUrl,
                component.file.name
            );
        });

        previewButton.append(image);

        component.preview.replaceChildren(
            previewButton
        );

        component.previewStatus.textContent =
            "Preview ready";

    } catch {
        if (!components.includes(component)) return;

        component.previewStatus.textContent =
            "Preview unavailable — STL accepted";
    }
}

function addFiles(files) {
    if (locked()) return;

    const incoming = Array.from(files);

    if (!incoming.length) return;

    if (
        components.length + incoming.length >
        MAX_FILES
    ) {
        setStatus(
            `You may select up to ${MAX_FILES} STL files.`
        );
        return;
    }

    for (const file of incoming) {
        const error = validateFile(file);

        if (error) {
            setStatus(error);
            return;
        }
    }

    const incomingSize = incoming.reduce(
        (sum, file) => sum + file.size,
        0
    );

    if (
        totalSize() + incomingSize >
        MAX_TOTAL_SIZE
    ) {
        setStatus(
            "Combined file size cannot exceed 2 GiB."
        );
        return;
    }

    resetUploadSession();

    for (const file of incoming) {
        const component = createComponent(file);

        components.push(component);

        // Generate one preview at a time.
        component.previewPromise =
            previewQueue.then(
                () => preparePreview(component)
            );

        previewQueue =
            component.previewPromise.catch(() => {});
    }

    updateSummary();
    updateControls();
    setStatus("");
}

fileInput.addEventListener("change", () => {
    addFiles(fileInput.files);

    // Allow another batch to be selected.
    fileInput.value = "";
});

dropZone.addEventListener("dragover", event => {
    event.preventDefault();

    if (locked()) return;

    dropZone.classList.add("is-dragging");
});

dropZone.addEventListener("dragleave", () => {
    dropZone.classList.remove("is-dragging");
});

dropZone.addEventListener("drop", event => {
    event.preventDefault();

    dropZone.classList.remove("is-dragging");

    if (locked()) return;

    addFiles(event.dataTransfer.files);
});

function readDetails() {
    const details = {
        name: byId("quote-name").value.trim(),
        email: byId("quote-email").value.trim(),
        quantity: Number(byId("quote-quantity").value),
        message: byId("quote-message").value.trim()
    };

    if (
        !details.name ||
        !details.email ||
        !details.message
    ) {
        throw new Error(
            "Please complete all required fields."
        );
    }

    if (
        !Number.isInteger(details.quantity) ||
        details.quantity < 1 ||
        details.quantity > 1000
    ) {
        throw new Error(
            "Please enter a quantity from 1 to 1,000."
        );
    }

    return details;
}

function clearCompletedRequest() {
    for (const component of components) {
        if (component.previewUrl) {
            URL.revokeObjectURL(component.previewUrl);
        }
    }

    components = [];
    uploadSession = null;

    componentList.replaceChildren();

    form.reset();
    updateSummary();

    progress.classList.add("hidden");
    progressBar.style.width = "0%";

    submitButton.textContent = BUTTON_TEXT;
}

form.addEventListener("submit", async event => {
    event.preventDefault();

    if (busy) return;

    if (!components.length) {
        setStatus("Please select at least one STL file.");
        return;
    }

    let details;

    try {
        details = uploadSession?.submissionDetails ||
            readDetails();

    } catch (error) {
        setStatus(error.message);
        return;
    }

    if (!uploadSession) {
        uploadSession = new MultiUploadSession(
            components.map(component => component.file)
        );
    }

    busy = true;

    updateControls();

    submitButton.textContent = "Submitting…";

    progress.classList.remove("hidden");

    try {
        if (!uploadSession.submissionAttempted) {
            setStatus("Preparing available previews…");

            await Promise.allSettled(
                components.map(
                    component => component.previewPromise
                )
            );
        }

        const result = await uploadSession.submit(
            details,
            components.map(
                component => component.thumbnail
            ),
            setStatus,
            (index, percent) => {
                updateComponentProgress(
                    components[index],
                    percent
                );
            }
        );

        if (result.status === "COMPLETED") {
            clearCompletedRequest();

            setStatus(
                "Your casting request has been received! " +
                "We'll review your models and contact you by email. " +
                `Request reference: ${result.requestId}`
            );

        } else if (result.status === "PROCESSING") {
            setStatus(
                "Your request has been accepted and is still processing. " +
                `Reference: ${result.requestId}. ` +
                "You do not need to upload your files again."
            );

            submitButton.textContent =
                "Check Request Status ↗";

        } else {
            throw new Error(
                "Unable to confirm request status."
            );
        }

    } catch (error) {
        if (uploadSession?.accepted) {
            setStatus(
                "Your request has been accepted. " +
                "Processing confirmation is temporarily unavailable. " +
                "Please check its status again."
            );

            submitButton.textContent =
                "Check Request Status ↗";

        } else if (uploadSession?.submissionAttempted) {
            setStatus(
                "We couldn't confirm your request yet. " +
                "Please retry without refreshing this page. " +
                "Your original submission will be reused. " +
                (error.message || "")
            );

            submitButton.textContent =
                "Retry Submission ↗";

        } else {
            setStatus(
                (error.message || "Upload interrupted.") +
                " Retry to continue with your remaining files."
            );

            submitButton.textContent =
                "Retry Upload ↗";
        }

    } finally {
        busy = false;
        updateControls();
    }
});

window.addEventListener("beforeunload", event => {
    if (
        busy ||
        (
            uploadSession?.submissionAttempted &&
            !uploadSession.accepted
        )
    ) {
        event.preventDefault();
        event.returnValue = "";
    }
});

updateSummary();
updateControls();
