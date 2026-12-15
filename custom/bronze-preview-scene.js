import * as THREE from "three";

export function createBronzePreviewScene(bounds) {
    const scene = new THREE.Scene();

    scene.background = new THREE.Color(
        0x151815
    );

    const material = new THREE.MeshStandardMaterial({
        color: 0x94603c,
        metalness: 0.50,
        roughness: 0.42
    });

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

    const normalizedSize = bounds.size.map(
        value => value * bounds.scale
    );

    const radius = Math.hypot(
        ...normalizedSize
    ) / 2;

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

    return {
        scene,
        material,
        camera
    };
}
