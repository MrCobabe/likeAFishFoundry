const HEADER_SIZE = 84;
const TRIANGLE_SIZE = 50;

export const TRIANGLES_PER_BATCH = 50000;

export async function inspectBinarySTL(file) {
    if (file.size < HEADER_SIZE) {
        return null;
    }

    const header = await file
        .slice(0, HEADER_SIZE)
        .arrayBuffer();

    const view = new DataView(header);

    const triangleCount =
        view.getUint32(80, true);

    const expectedSize =
        HEADER_SIZE +
        triangleCount * TRIANGLE_SIZE;

    if (
        triangleCount === 0 ||
        expectedSize !== file.size
    ) {
        return null;
    }

    return {
        triangleCount,
        fileSize: file.size
    };
}

export async function* readTriangleBatches(
    file,
    triangleCount,
    batchSize = TRIANGLES_PER_BATCH
) {
    if (
        !Number.isSafeInteger(triangleCount) ||
        triangleCount <= 0 ||
        HEADER_SIZE + triangleCount * TRIANGLE_SIZE
            !== file.size ||
        !Number.isInteger(batchSize) ||
        batchSize <= 0 ||
        batchSize > TRIANGLES_PER_BATCH
    ) {
        throw new Error("Invalid binary STL batch parameters.");
    }

    for (
        let first = 0;
        first < triangleCount;
        first += batchSize
    ) {
        const count = Math.min(
            batchSize,
            triangleCount - first
        );

        const start =
            HEADER_SIZE +
            first * TRIANGLE_SIZE;

        const end =
            start + count * TRIANGLE_SIZE;

        const buffer = await file
            .slice(start, end)
            .arrayBuffer();

        if (
            buffer.byteLength !==
            count * TRIANGLE_SIZE
        ) {
            throw new Error("Incomplete STL triangle batch.");
        }

        yield {
            first,
            count,
            view: new DataView(buffer)
        };
    }
}
