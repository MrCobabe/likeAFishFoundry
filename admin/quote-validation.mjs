export function fail(statusCode, message) {
    throw Object.assign(new Error(message), {statusCode});
}
export function validateQuote(input) {
    const integer = (key, min, max) => {
        const v = input[key];
        if (!Number.isSafeInteger(v) || v < min || v > max) fail(400, `Invalid ${key}.`);
        return v;
    };
    const text = (key, max, required) => {
        const v = input[key] ?? '';
        if (typeof v !== 'string' || v.length > max || (required && !v.trim())) fail(400, `Invalid ${key}.`);
        return v.trim();
    };
    const dimension = key => {
        const v = input[key];
        if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 1000) fail(400, `Invalid ${key}.`);
        return v;
    };
    if (typeof input.expectedRevision !== 'string' || !input.expectedRevision || input.expectedRevision.length > 128) fail(400, 'Request revision required.');
    const unitPriceCents = integer('unitPriceCents', 1, 10000000);
    const quantity = integer('quantity', 1, 1000);
    const shippingCents = integer('shippingCents', 0, 10000000);
    const subtotalCents = unitPriceCents * quantity;
    const totalCents = subtotalCents + shippingCents;
    if (totalCents > 99999999) fail(400, 'Quote total exceeds supported payment limit.');
    return {unitPriceCents, quantity, shippingCents, subtotalCents, taxCents: 0, totalCents, currency: 'USD', dimensions: {unit:'in', width:dimension('width'), height:dimension('height'), depth:dimension('depth')}, turnaround:text('turnaround', 250, true), notes:text('notes', 5000, false)};
}
