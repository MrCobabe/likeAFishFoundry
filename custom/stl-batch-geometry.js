import * as THREE from "three";

export function createBatchGeometry(batch, bounds) {
    const positions = new Float32Array(
        batch.count * 9
    );

    const { center, scale } = bounds;

    let index = 0;

    for (
        let triangle = 0;
        triangle < batch.count;
        triangle++
    ) {
        const offset = triangle * 50;

        for (
            let vertex = 0;
            vertex < 3;
            vertex++
        ) {
            const position =
                offset + 12 + vertex * 12;

            for (
                let axis = 0;
                axis < 3;
                axis++
            ) {
                const value =
                    batch.view.getFloat32(
                        position + axis * 4,
                        true
                    );

                positions[index++] =
                    (value - center[axis]) * scale;
            }
        }
    }

    const geometry = new THREE.BufferGeometry();

    geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(
            positions,
            3
        )
    );

    geometry.computeVertexNormals();

    return geometry;
}
