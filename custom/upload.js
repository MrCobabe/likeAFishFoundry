const development = location.origin === "https://independent-store.dc7dcp7dd1m76.amplifyapp.com";
const production = ["https://likeafishfoundry.com","https://www.likeafishfoundry.com","https://production-store.dc7dcp7dd1m76.amplifyapp.com"].includes(location.origin);
if (!development && !production) throw new Error("Unknown Foundry origin.");
const API = development ? "https://tcwzl259r4.execute-api.us-east-2.amazonaws.com" :
    "https://0q5q9msu4a.execute-api.us-east-2.amazonaws.com";
const BUCKET = development ? "like-a-fish-foundry-stl-uploads" : "like-a-fish-foundry-prod-files-891377401503";
const PREFIX = development ? "development" : "production";

// Only send a selected file to a signed upload destination in this environment.
export function validateUploadUrl(value, contentType) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash ||
        !url.searchParams.has("X-Amz-Signature")) throw new Error("Invalid upload destination.");
    const virtual = [BUCKET+".s3.us-east-2.amazonaws.com",BUCKET+".s3.amazonaws.com"];
    const pathStyle = ["s3.us-east-2.amazonaws.com","s3.amazonaws.com"];
    let path;
    if (virtual.includes(url.hostname)) path = url.pathname;
    else if (pathStyle.includes(url.hostname) && url.pathname.startsWith("/"+BUCKET+"/")) path = url.pathname.slice(BUCKET.length+1);
    else throw new Error("Unexpected upload bucket.");
    const parts = path.split("/");
    const id = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
    const filename = contentType==="model/stl"?"model.stl":contentType==="image/webp"?"thumbnail.webp":null;
    if (parts[1]!==PREFIX || parts[2]!=="uploads" || !id.test(parts[3]??"") ||
        !filename || parts.at(-1)!==filename ||
        !(parts.length===6 && id.test(parts[4]) || development && parts.length===5)) {
        throw new Error("Unexpected upload location.");
    }
    return url.href;
}

async function post(path, data) {
    const response = await fetch(`${API}${path}`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify(data),
        cache: "no-store"
    });

    let result;

    try {
        result = await response.json();
    } catch {
        result = {};
    }

    if (!response.ok) {
        const error = new Error(
            result.error ||
            result.message ||
            "Unable to complete the request. Please try again."
        );

        error.status = response.status;
        throw error;
    }

    return result;
}

export async function prepareUpload(file) {
    const result = await post("/custom/upload", {
        fileName: file.name,
        fileSize: file.size
    });

    if (
        !result.uploadId ||
        !result.uploadToken ||
        !result.uploadUrl
    ) {
        throw new Error("Invalid upload authorization.");
    }

    return result;
}

export function uploadFile(
    authorization,
    file,
    contentType,
    onProgress = () => {}
) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();

        xhr.open("PUT", validateUploadUrl(authorization.uploadUrl, contentType));

        xhr.setRequestHeader(
            "Content-Type",
            contentType
        );

        xhr.setRequestHeader(
            "If-None-Match",
            "*"
        );

        xhr.upload.addEventListener(
            "progress",
            event => {
                if (event.lengthComputable) {
                    onProgress(
                        Math.round(
                            event.loaded / event.total * 100
                        )
                    );
                }
            }
        );

        xhr.addEventListener("load", () => {
            if (xhr.status >= 200 && xhr.status < 300) {
                resolve();
            } else {
                const error = new Error(
                    `File upload failed (${xhr.status}).`
                );

                error.status = xhr.status;
                reject(error);
            }
        });

        xhr.addEventListener("error", () => {
            reject(new Error(
                "The upload connection was interrupted."
            ));
        });

        xhr.addEventListener("abort", () => {
            reject(new Error("Upload cancelled."));
        });

        xhr.send(file);
    });
}

export async function uploadThumbnail(
    authorization,
    thumbnail
) {
    const result = await post("/custom/thumbnail", {
        uploadId: authorization.uploadId,
        uploadToken: authorization.uploadToken,
        fileSize: thumbnail.size
    });

    await uploadFile(
        result,
        thumbnail,
        "image/webp"
    );
}

export async function submitRequest(
    authorization,
    file,
    details,
    hasThumbnail
) {
    const result = await post("/custom/submit", {
        uploadId: authorization.uploadId,
        uploadToken: authorization.uploadToken,
        fileName: file.name,
        fileSize: file.size,
        name: details.name,
        email: details.email,
        quantity: details.quantity,
        message: details.message,
        hasThumbnail
    });

    if (!result.success || !result.requestId) {
        throw new Error(
            "The request could not be confirmed."
        );
    }

    return result;
}

export async function prepareMultiUpload(files) {
    const result = await post("/custom/multi/upload", {
        files: files.map(file => ({
            fileName: file.name,
            fileSize: file.size
        }))
    });

    if (
        !result.uploadId ||
        !result.uploadToken ||
        !Array.isArray(result.files) ||
        result.files.length !== files.length
    ) {
        throw new Error("Invalid multi-file authorization.");
    }

    const ids = new Set();

    for (let i = 0; i < files.length; i++) {
        const authorized = result.files[i];

        if (
            !authorized.fileId ||
            !authorized.uploadUrl ||
            ids.has(authorized.fileId) ||
            authorized.fileName !== files[i].name.trim() ||
            authorized.fileSize !== files[i].size
        ) {
            throw new Error("Invalid component authorization.");
        }

        ids.add(authorized.fileId);
    }

    return result;
}

function uploadCredentials(authorization) {
    return {
        uploadId: authorization.uploadId,
        uploadToken: authorization.uploadToken
    };
}

export async function renewMultiUpload(
    authorization,
    fileId
) {
    const result = await post("/custom/multi/renew", {
        ...uploadCredentials(authorization),
        fileId
    });

    if (
        result.uploadId !== authorization.uploadId ||
        result.fileId !== fileId ||
        !result.uploadUrl
    ) {
        throw new Error("Invalid renewed authorization.");
    }

    return result;
}

export async function getMultiFileStatus(
    authorization,
    fileId
) {
    const result = await post("/custom/multi/file-status", {
        ...uploadCredentials(authorization),
        fileId
    });

    if (
        result.status !== "PENDING" &&
        result.status !== "UPLOADED"
    ) {
        throw new Error("Unable to verify component status.");
    }

    return result;
}

export async function uploadMultiThumbnail(
    authorization,
    fileId,
    thumbnail
) {
    let stage = "validation";

    try {
        if (!(thumbnail instanceof Blob)) {
            throw new Error("Invalid thumbnail blob.");
        }

        console.info("[Thumbnail] Preparing upload", {
            size: thumbnail.size,
            type: thumbnail.type
        });

        stage = "authorization";

        const result = await post("/custom/multi/thumbnail", {
            ...uploadCredentials(authorization),
            fileId,
            fileSize: thumbnail.size
        });

        if (
            result.fileId !== fileId ||
            !result.uploadUrl
        ) {
            throw new Error("Invalid thumbnail authorization.");
        }

        console.info("[Thumbnail] Authorization received");

        stage = "S3 upload";

        await uploadFile(
            result,
            thumbnail,
            "image/webp"
        );

        console.info("[Thumbnail] Upload successful");

    } catch (error) {
        console.warn("[Thumbnail] Upload failed", {
            stage,
            status: error.status ?? null,
            errorType: error.name
        });

        throw error;
    }
}

function validateMultiStatus(result, authorization) {
    if (
        !["PENDING", "PROCESSING", "COMPLETED"]
            .includes(result.status)
    ) {
        throw new Error("Invalid submission status.");
    }

    if (
        result.status !== "PENDING" &&
        (
            result.accepted !== true ||
            result.requestId !== authorization.uploadId
        )
    ) {
        throw new Error("Unable to confirm request identity.");
    }

    if (
        result.status === "COMPLETED" &&
        result.completed !== true
    ) {
        throw new Error("Unable to confirm completion.");
    }

    return result;
}

export async function submitMultiRequest(
    authorization,
    details,
    files
) {
    const result = await post("/custom/multi/submit", {
        ...uploadCredentials(authorization),
        name: details.name,
        email: details.email,
        quantity: details.quantity,
        message: details.message,
        files: files.map(file => ({
            fileId: file.fileId,
            hasThumbnail: file.hasThumbnail === true
        }))
    });

    return validateMultiStatus(result, authorization);
}

export async function getMultiSubmissionStatus(
    authorization
) {
    const result = await post("/custom/multi/status", {
        ...uploadCredentials(authorization)
    });

    return validateMultiStatus(result, authorization);
}
