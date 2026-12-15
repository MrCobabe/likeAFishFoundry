export function generateLargeThumbnail(
    file,
    onProgress = () => {}
) {
    return new Promise((resolve, reject) => {
        const worker = new Worker(
            new URL(
                "./thumbnail-worker.bundle.js",
                import.meta.url
            ),
            { type: "module" }
        );

        let finished = false;
        let timeout;

        function finish(error, thumbnail) {
            if (finished) return;

            finished = true;

            clearTimeout(timeout);
            worker.terminate();

            if (error) {
                reject(error);
            } else {
                resolve(thumbnail);
            }
        }

        timeout = setTimeout(() => {
            finish(
                new Error("Preview generation timed out.")
            );
        }, 180000);

        worker.onmessage = event => {
            const result = event.data;

            switch (result.type) {
                case "progress":
                    onProgress(
                        result.message,
                        result.percent
                    );
                    break;

                case "complete":
                    if (
                        result.thumbnail instanceof Blob &&
                        result.thumbnail.type === "image/webp" &&
                        result.thumbnail.size > 0 &&
                        result.thumbnail.size <= 512 * 1024
                    ) {
                        finish(null, result.thumbnail);
                    } else {
                        finish(
                            new Error("Invalid thumbnail.")
                        );
                    }
                    break;

                case "error":
                    finish(
                        new Error(result.message)
                    );
                    break;
            }
        };

        worker.onerror = event => {
            finish(
                new Error(
                    event.message ||
                    "Background preview failed."
                )
            );
        };

        worker.onmessageerror = () => {
            finish(
                new Error("Unable to read preview result.")
            );
        };

        try {
            worker.postMessage({ file });
        } catch (error) {
            finish(error);
        }
    });
}
