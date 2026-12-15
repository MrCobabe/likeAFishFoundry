import {
    prepareUpload,
    uploadFile,
    uploadThumbnail,
    submitRequest
} from "./upload.js";

export class UploadSession {
    constructor(file) {
        this.file = file;
        this.authorization = null;
        this.modelUploaded = false;
        this.thumbnailUploaded = false;
        this.submissionAttempted = false;
        this.submissionDetails = null;
    }

    async submit(
        details,
        thumbnail,
        onStatus = () => {},
        onProgress = () => {}
    ) {
        if (!this.authorization) {
            onStatus("Preparing secure upload…");

            this.authorization =
                await prepareUpload(this.file);
        }

        if (!this.modelUploaded) {
            onStatus("Uploading your STL…");

            try {
                await uploadFile(
                    this.authorization,
                    this.file,
                    "model/stl",
                    onProgress
                );

                this.modelUploaded = true;

            } catch (error) {
                // A failed or interrupted upload may
                // require a fresh upload authorization.
                this.authorization = null;
                throw error;
            }
        }

        onProgress(100);

        if (
            thumbnail &&
            !this.thumbnailUploaded &&
            !this.submissionAttempted
        ) {
            onStatus("Saving model preview…");

            try {
                await uploadThumbnail(
                    this.authorization,
                    thumbnail
                );

                this.thumbnailUploaded = true;

            } catch {
                // Preview failure must not prevent
                // submission of the original STL.
                onStatus(
                    "Preview unavailable. Continuing…"
                );
            }
        }

        if (!this.submissionAttempted) {
            this.submissionDetails = { ...details };
        }

        this.submissionAttempted = true;

        onStatus("Submitting your casting request…");

        return await submitRequest(
            this.authorization,
            this.file,
            this.submissionDetails,
            this.thumbnailUploaded
        );
    }
}
