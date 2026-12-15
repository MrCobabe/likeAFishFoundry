import { UploadSession } from "./upload-session.js";

const byId = id => document.getElementById(id);

const form = byId("quote-form");
const fileInput = byId("quote-file");
const submitButton = byId("quote-submit");
const status = byId("quote-status");
const dropZone = byId("quote-drop-zone");
const fileInfo = byId("quote-file-info");

const previewPanel = byId("quote-preview-panel");
const previewImage = byId("quote-preview");
const previewStatus = byId("quote-preview-status");

const progress = byId("upload-progress");
const progressBar = byId("upload-progress-bar");

const MAX_FILE_SIZE = 500 * 1024 * 1024;

const BUTTON_TEXT = "Request Casting Quote ↗";

let selectedFile = null;
let thumbnail = null;
let thumbnailPromise = null;
let previewUrl = null;
let uploadSession = null;
let selectionVersion = 0;
let busy = false;

function setStatus(message) {
    status.textContent = message;
}

function setProgress(percent) {
    progress.classList.remove("hidden");
    progressBar.style.width = `${percent}%`;
    progress.setAttribute("aria-valuenow", String(percent));
}

function formatSize(bytes) {
    if (bytes < 1024 * 1024) {
        return `${(bytes / 1024).toFixed(1)} KB`;
    }

    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validateFile(file) {
    if (!file) {
        return "Please choose an STL file.";
    }

    if (!file.name.toLowerCase().endsWith(".stl")) {
        return "Please choose a file ending in .stl.";
    }

    if (file.name.length > 255 ||
        file.name !== file.name.trim() ||
        /[\\/\x00-\x1f\x7f]/.test(file.name)) {
        return "Please rename your STL using a valid filename.";
    }

    if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
        return "STL files must be between 1 byte and 500 MB.";
    }

    return null;
}

function clearPreview() {
    if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
    }

    thumbnail = null;
    thumbnailPromise = null;

    previewImage.removeAttribute("src");
    previewImage.hidden = true;
    previewPanel.hidden = true;
}

async function preparePreview(file, version) {
    previewPanel.hidden = false;
    previewStatus.textContent = "Generating model preview…";

    try {
        const { generateThumbnail } =
            await import("./thumbnail.bundle.js");

        if (version !== selectionVersion) return;

        const result = await generateThumbnail(file);

        if (version !== selectionVersion) return;

        thumbnail = result;
        previewUrl = URL.createObjectURL(result);

        previewImage.src = previewUrl;
        previewImage.hidden = false;

        previewStatus.textContent =
            "Preview ready. Original STL quality preserved.";

    } catch {
        if (version !== selectionVersion) return;

        thumbnail = null;

        previewStatus.textContent =
            "Preview unavailable. Your STL can still be submitted.";
    }
}

function selectFile(file) {
    if (busy || uploadSession?.submissionAttempted) return;

    selectionVersion++;
    clearPreview();

    selectedFile = null;
    uploadSession = null;

    progress.classList.add("hidden");
    progressBar.style.width = "0%";

    submitButton.textContent = BUTTON_TEXT;
    setStatus("");

    const error = validateFile(file);

    if (error) {
        fileInput.value = "";
        fileInfo.textContent = "No file selected";
        setStatus(error);
        return;
    }

    selectedFile = file;
    uploadSession = new UploadSession(file);

    fileInfo.textContent =
        `${file.name} · ${formatSize(file.size)}`;

    thumbnailPromise =
        preparePreview(file, selectionVersion);
}

fileInput.addEventListener("change", () => {
    selectFile(fileInput.files[0]);
});

dropZone.addEventListener("dragover", event => {
    event.preventDefault();

    if (busy || uploadSession?.submissionAttempted) return;

    dropZone.classList.add("is-dragging");
});

dropZone.addEventListener("dragleave", () => {
    dropZone.classList.remove("is-dragging");
});

dropZone.addEventListener("drop", event => {
    event.preventDefault();
    dropZone.classList.remove("is-dragging");

    if (busy || uploadSession?.submissionAttempted) return;

    const files = event.dataTransfer.files;

    if (files.length !== 1) {
        setStatus("Please select one STL file at a time.");
        return;
    }

    const transfer = new DataTransfer();
    transfer.items.add(files[0]);
    fileInput.files = transfer.files;

    selectFile(files[0]);
});

function readDetails() {
    const details = {
        name: byId("quote-name").value.trim(),
        email: byId("quote-email").value.trim(),
        quantity: Number(byId("quote-quantity").value),
        message: byId("quote-message").value.trim()
    };

    if (!details.name || !details.email || !details.message) {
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
            "Please enter a whole-number quantity from 1 to 1,000."
        );
    }

    return details;
}

function updateControls() {
    const locked = busy ||
        Boolean(uploadSession?.submissionAttempted);

    for (const field of form.querySelectorAll(
        "input, textarea, select"
    )) {
        field.disabled = locked;
    }

    submitButton.disabled = busy;

    dropZone.setAttribute(
        "aria-disabled",
        String(locked)
    );
}

form.addEventListener("submit", async event => {
    event.preventDefault();

    if (busy) return;

    const fileError = validateFile(selectedFile);

    if (fileError) {
        setStatus(fileError);
        return;
    }

    let details;

    try {
        details = uploadSession.submissionDetails ||
            readDetails();
    } catch (error) {
        setStatus(error.message);
        return;
    }

    busy = true;
    updateControls();

    submitButton.textContent = "Submitting…";

    try {
        if (thumbnailPromise) {
            setStatus("Preparing model preview…");
            await thumbnailPromise;
        }

        const result = await uploadSession.submit(
            details,
            thumbnail,
            setStatus,
            percent => {
                setProgress(percent);

                if (percent < 100) {
                    setStatus(`Uploading STL… ${percent}%`);
                }
            }
        );

        selectionVersion++;
        clearPreview();

        selectedFile = null;
        uploadSession = null;

        form.reset();

        fileInfo.textContent = "No file selected";
        progress.classList.add("hidden");

        setStatus(
            "Your casting request has been received! " +
            "We'll review your model and contact you by email. " +
            `Request reference: ${result.requestId}`
        );

        submitButton.textContent = BUTTON_TEXT;

    } catch (error) {
        if (uploadSession?.submissionAttempted) {
            setStatus(
                "We couldn't confirm your request yet. " +
                "Please retry without refreshing this page. " +
                "Your original submission will be reused. " +
                (error.message || "")
            );

            submitButton.textContent = "Retry Submission ↗";

        } else {
            setStatus(
                error.message ||
                "Upload interrupted. Please try again."
            );

            submitButton.textContent = "Retry Upload ↗";
        }

    } finally {
        busy = false;
        updateControls();
    }
});
