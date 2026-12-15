import * as THREE from "three";
import { STLLoader } from "three/addons/loaders/STLLoader.js";

const PREVIEW_SIZE = 512;
const MAX_PREVIEW_FILE_SIZE = 20 * 1024 * 1024;
const MAX_THUMBNAIL_SIZE = 512 * 1024;

export async function generateThumbnail(file) {
    if (file.size > MAX_PREVIEW_FILE_SIZE) {
        throw new Error("Model is too large for a browser preview.");
    }

    let geometry;
    let material;
    let renderer;

    try {
        const buffer = await file.arrayBuffer();
        geometry = new STLLoader().parse(buffer);

        const positions = geometry.getAttribute("position");

        if (!positions || positions.count < 3) {
            throw new Error("Model contains no usable geometry.");
        }

        geometry.computeBoundingBox();

        const bounds = geometry.boundingBox;
        const size = bounds.getSize(new THREE.Vector3());
        const center = bounds.getCenter(new THREE.Vector3());

        const largest = Math.max(size.x, size.y, size.z);

        if (!Number.isFinite(largest) || largest <= 0) {
            throw new Error("Invalid model dimensions.");
        }

        geometry.translate(-center.x, -center.y, -center.z);
        geometry.scale(2 / largest, 2 / largest, 2 / largest);

        geometry.computeVertexNormals();
        geometry.computeBoundingSphere();

        const scene = new THREE.Scene();
        scene.background = new THREE.Color(0x151815);

        material = new THREE.MeshStandardMaterial({
            color: 0xb58b50,
            metalness: 0.35,
            roughness: 0.48
        });

        const mesh = new THREE.Mesh(geometry, material);

        // STL models commonly use Z as the vertical axis.
        mesh.rotation.x = -Math.PI / 2;

        scene.add(mesh);

        scene.add(
            new THREE.HemisphereLight(
                0xfff2db,
                0x55504a,
                2.0
            )
        );

        const keyLight = new THREE.DirectionalLight(
            0xffe4bd,
            3.0
        );

        keyLight.position.set(4, 6, 5);
        scene.add(keyLight);

        const fillLight = new THREE.DirectionalLight(
            0xffffff,
            1.5
        );

        fillLight.position.set(-4, 2, 3);
        scene.add(fillLight);

        const rimLight = new THREE.DirectionalLight(
            0xffd29a,
            2.5
        );

        rimLight.position.set(1, 4, -5);
        scene.add(rimLight);

        const radius = geometry.boundingSphere.radius;
        const frame = radius * 1.18;

        const camera = new THREE.OrthographicCamera(
            -frame,
            frame,
            frame,
            -frame,
            0.01,
            100
        );

        camera.position.set(4, 3, 5);
        camera.lookAt(0, 0, 0);

        renderer = new THREE.WebGLRenderer({
            antialias: true,
            preserveDrawingBuffer: true
        });

        renderer.setPixelRatio(1);
        renderer.setSize(PREVIEW_SIZE, PREVIEW_SIZE);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.0;

        renderer.render(scene, camera);

        for (const quality of [0.85, 0.65, 0.45]) {
            const blob = await new Promise(resolve => {
                renderer.domElement.toBlob(
                    resolve,
                    "image/webp",
                    quality
                );
            });

            if (
                blob &&
                blob.type === "image/webp" &&
                blob.size <= MAX_THUMBNAIL_SIZE
            ) {
                return blob;
            }
        }

        throw new Error("Unable to create a suitable thumbnail.");

    } finally {
        geometry?.dispose();
        material?.dispose();

        if (renderer) {
            renderer.dispose();
            renderer.forceContextLoss();
        }
    }
}
