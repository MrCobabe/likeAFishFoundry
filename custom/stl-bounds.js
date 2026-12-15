import {
    readTriangleBatches
} from "./binary-stl.js";

export async function calculateSTLBounds(
    file,
    triangleCount,
    onProgress = () => {}
) {
    const min = [
        Infinity,
        Infinity,
        Infinity
    ];

    const max = [
        -Infinity,
        -Infinity,
        -Infinity
    ];

    for await (
        const batch of readTriangleBatches(
            file,
            triangleCount
        )
    ) {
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

                    if (!Number.isFinite(value)) {
                        throw new Error(
                            "STL contains invalid coordinates."
                        );
                    }

                    if (value < min[axis]) {
                        min[axis] = value;
                    }

                    if (value > max[axis]) {
                        max[axis] = value;
                    }
                }
            }
        }

        onProgress(
            (batch.first + batch.count) /
            triangleCount
        );
    }

    const size = max.map(
        (value, axis) => value - min[axis]
    );

    const center = max.map(
        (value, axis) =>
            (value + min[axis]) / 2
    );

    const largest = Math.max(...size);

    if (
        !Number.isFinite(largest) ||
        largest <= 0
    ) {
        throw new Error(
            "Invalid model dimensions."
        );
    }

    return {
        min,
        max,
        size,
        center,
        largest,
        scale: 2 / largest
    };
}
