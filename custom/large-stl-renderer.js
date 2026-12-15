import * as THREE from "three";

import {
    inspectBinarySTL,
    readTriangleBatches
} from "./binary-stl.js";

import {
    calculateSTLBounds
} from "./stl-bounds.js";

import {
    createBatchGeometry
} from "./stl-batch-geometry.js";

import {
    createBronzePreviewScene
} from "./bronze-preview-scene.js";

const PREVIEW_SIZE = 512;
const MAX_THUMBNAIL_SIZE = 512 * 1024;
const MAX_FILE_SIZE = 500 * 1024 * 1024;

export async function renderLargeSTL(
    file,
    onProgress = () => {}
) {
    if (file.size > MAX_FILE_SIZE) {
        throw new Error("STL exceeds preview size limit.");
    }

    const info = await inspectBinarySTL(file);

    if (!info) {
        throw new Error(
            "Large previews require binary STL files."
        );
    }

    onProgress("Calculating model dimensions…", 0);

    const bounds = await calculateSTLBounds(
        file,
        info.triangleCount,
        fraction => onProgress(
            "Calculating model dimensions…",
            Math.round(fraction * 35)
        )
    );

    let renderer;
    let material;
    let target;
    let outputMaterial;
    let outputGeometry;

    try {
        const canvas = new OffscreenCanvas(
            PREVIEW_SIZE,
            PREVIEW_SIZE
        );

        renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: false,
            alpha: false
        });

        renderer.setPixelRatio(1);

        renderer.setSize(
            PREVIEW_SIZE,
            PREVIEW_SIZE,
            false
        );

        renderer.outputColorSpace =
            THREE.SRGBColorSpace;

        renderer.toneMapping =
            THREE.ACESFilmicToneMapping;

        renderer.toneMappingExposure = 1.0;

        renderer.autoClear = false;

        target = new THREE.WebGLRenderTarget(
            PREVIEW_SIZE,
            PREVIEW_SIZE,
            {
                depthBuffer: true,
                stencilBuffer: false,
                type: THREE.HalfFloatType
            }
        );

        const gl = renderer.getContext();

        if (
            gl.getParameter(gl.MAX_SAMPLES) >= 4
        ) {
            target.samples = 4;
        }

        const setup =
            createBronzePreviewScene(bounds);

        const { scene, camera } = setup;

        material = setup.material;

        // A scene background can force a clear.
        // Clear manually instead.
        scene.background = null;

        renderer.setRenderTarget(target);

        renderer.setClearColor(0x151815, 1);

        // Clear color and depth exactly once.
        renderer.clear(true, true, true);

        for await (
            const batch of readTriangleBatches(
                file,
                info.triangleCount
            )
        ) {
            const geometry =
                createBatchGeometry(batch, bounds);

            const mesh = new THREE.Mesh(
                geometry,
                material
            );

            mesh.rotation.x = -Math.PI / 2;

            mesh.frustumCulled = false;

            scene.add(mesh);

            try {
                // Retain color and depth from earlier batches.
                renderer.render(scene, camera);

            } finally {
                scene.remove(mesh);
                geometry.dispose();
            }

            const fraction =
                (batch.first + batch.count) /
                info.triangleCount;

            onProgress(
                "Rendering bronze preview…",
                35 + Math.round(fraction * 60)
            );
        }

        // Transfer the completed image to the output canvas.
        renderer.setRenderTarget(null);

        const outputScene = new THREE.Scene();

        const outputCamera =
            new THREE.OrthographicCamera(
                -1, 1, 1, -1, 0, 2
            );

        outputCamera.position.z = 1;

        outputGeometry =
            new THREE.PlaneGeometry(2, 2);

        outputMaterial =
            new THREE.MeshBasicMaterial({
                map: target.texture,
                depthTest: false,
                depthWrite: false,
                toneMapped: true
            });

        outputScene.add(
            new THREE.Mesh(
                outputGeometry,
                outputMaterial
            )
        );

        renderer.clear(true, true, true);

        renderer.render(
            outputScene,
            outputCamera
        );

        onProgress("Compressing preview…", 97);

        for (const quality of [0.85, 0.65, 0.45]) {
            const blob = await canvas.convertToBlob({
                type: "image/webp",
                quality
            });

            if (
                blob.type === "image/webp" &&
                blob.size <= MAX_THUMBNAIL_SIZE
            ) {
                onProgress("Preview ready", 100);
                return blob;
            }
        }

        throw new Error(
            "Unable to compress model preview."
        );

    } finally {
        material?.dispose();
        target?.dispose();
        outputMaterial?.dispose();
        outputGeometry?.dispose();

        if (renderer) {
            renderer.dispose();
            renderer.forceContextLoss();
        }
    }
}
