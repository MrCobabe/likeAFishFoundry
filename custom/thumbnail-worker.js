import {
    renderLargeSTL
} from "./large-stl-renderer.js";

self.addEventListener("message", async event => {
    const file = event.data?.file;

    try {
        if (!(file instanceof Blob)) {
            throw new Error("No STL file provided.");
        }

        if (
            typeof OffscreenCanvas === "undefined"
        ) {
            throw new Error(
                "Background rendering is unsupported."
            );
        }

        const thumbnail = await renderLargeSTL(
            file,
            (message, percent) => {
                self.postMessage({
                    type: "progress",
                    message,
                    percent
                });
            }
        );

        self.postMessage({
            type: "complete",
            thumbnail
        });

    } catch (error) {
        self.postMessage({
            type: "error",
            message:
                error.message ||
                "Unable to generate preview."
        });
    }
});
