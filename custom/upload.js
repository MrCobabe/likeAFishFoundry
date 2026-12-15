const API =
    "https://tcwzl259r4.execute-api.us-east-2.amazonaws.com";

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

        xhr.open("PUT", authorization.uploadUrl);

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
