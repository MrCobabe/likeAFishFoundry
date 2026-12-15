import {
    prepareMultiUpload,
    renewMultiUpload,
    getMultiFileStatus,
    uploadFile,
    uploadMultiThumbnail,
    submitMultiRequest,
    getMultiSubmissionStatus
} from "./upload.js";

const delay = ms =>
    new Promise(resolve => setTimeout(resolve, ms));

export class MultiUploadSession {
    constructor(files) {
        this.components = files.map(file => ({
            file,
            authorization: null,
            uploaded: false,
            thumbnailUploaded: false
        }));

        this.authorization = null;
        this.submissionAttempted = false;
        this.submissionDetails = null;
        this.submissionFiles = null;
        this.accepted = false;
        this.running = false;
    }

    async prepare() {
        if (this.authorization) return;

        const authorization = await prepareMultiUpload(
            this.components.map(component => component.file)
        );

        this.authorization = authorization;

        this.components.forEach((component, index) => {
            component.authorization =
                authorization.files[index];
        });
    }

    async uploadComponent(component, onProgress) {
        if (component.uploaded) {
            onProgress(100);
            return;
        }

        const fileId = component.authorization.fileId;

        for (let attempt = 0; attempt < 2; attempt++) {
            const current = await getMultiFileStatus(
                this.authorization,
                fileId
            );

            if (current.status === "UPLOADED") {
                component.uploaded = true;
                onProgress(100);
                return;
            }

            const renewed = await renewMultiUpload(
                this.authorization,
                fileId
            );

            try {
                await uploadFile(
                    renewed,
                    component.file,
                    "model/stl",
                    percent => onProgress(
                        Math.min(percent, 99)
                    )
                );

            } catch (error) {
                const verified = await getMultiFileStatus(
                    this.authorization,
                    fileId
                );

                if (verified.status === "UPLOADED") {
                    component.uploaded = true;
                    onProgress(100);
                    return;
                }

                if (
                    attempt === 0 &&
                    [403, 409, 412].includes(error.status)
                ) {
                    continue;
                }

                throw error;
            }

            const verified = await getMultiFileStatus(
                this.authorization,
                fileId
            );

            if (verified.status !== "UPLOADED") {
                throw new Error(
                    "Unable to verify uploaded component."
                );
            }

            component.uploaded = true;
            onProgress(100);
            return;
        }

        throw new Error(
            "Component upload could not be completed."
        );
    }

    async confirmSubmission(result, onStatus) {
        for (let attempt = 0; attempt < 20; attempt++) {
            if (result.status === "COMPLETED") {
                this.accepted = true;
                return result;
            }

            if (result.status !== "PROCESSING") {
                throw new Error(
                    "Submission has not been accepted."
                );
            }

            this.accepted = true;

            onStatus(
                "Your files are uploaded. " +
                "Finishing your casting request…"
            );

            await delay(3000);

            result = await getMultiSubmissionStatus(
                this.authorization
            );
        }

        if (result.status === "COMPLETED") {
            return result;
        }

        return result;
    }

    async submit(
        details,
        thumbnails = [],
        onStatus = () => {},
        onProgress = () => {}
    ) {
        if (this.running) {
            throw new Error(
                "Submission already in progress."
            );
        }

        this.running = true;

        try {
            if (this.submissionAttempted) {
                onStatus(
                    "Checking your original submission…"
                );

                let result =
                    await getMultiSubmissionStatus(
                        this.authorization
                    );

                if (result.status === "PENDING") {
                    result = await submitMultiRequest(
                        this.authorization,
                        this.submissionDetails,
                        this.submissionFiles
                    );
                }

                return await this.confirmSubmission(
                    result,
                    onStatus
                );
            }

            onStatus("Preparing secure uploads…");

            await this.prepare();

            for (
                let index = 0;
                index < this.components.length;
                index++
            ) {
                const component =
                    this.components[index];

                onStatus(
                    `Uploading component ${index + 1} ` +
                    `of ${this.components.length}: ` +
                    component.file.name
                );

                await this.uploadComponent(
                    component,
                    percent => onProgress(
                        index,
                        percent
                    )
                );

                const thumbnail = thumbnails[index];

                if (
                    thumbnail &&
                    !component.thumbnailUploaded
                ) {
                    onStatus(
                        `Saving preview for ` +
                        component.file.name
                    );

                    try {
                        await uploadMultiThumbnail(
                            this.authorization,
                            component.authorization.fileId,
                            thumbnail
                        );

                        component.thumbnailUploaded = true;

                    } catch {
                        onStatus(
                            "Preview unavailable. Continuing…"
                        );
                    }
                }
            }

            this.submissionDetails = { ...details };

            this.submissionFiles =
                this.components.map(component => ({
                    fileId:
                        component.authorization.fileId,
                    hasThumbnail:
                        component.thumbnailUploaded
                }));

            this.submissionAttempted = true;

            onStatus(
                "Submitting your casting request…"
            );

            const result = await submitMultiRequest(
                this.authorization,
                this.submissionDetails,
                this.submissionFiles
            );

            return await this.confirmSubmission(
                result,
                onStatus
            );

        } finally {
            this.running = false;
        }
    }
}
