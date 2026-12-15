import { saveDraftQuote } from "./custom-quote.mjs";
import {
    listCustomRequests
} from "./custom-request-data.mjs";

import {
    getCustomRequestDetails,
    createCustomFileDownload
} from "./custom-request-files.mjs";

import { triggerFinancialMonitoring } from "./financial-trigger.mjs";

import {
    createExternalSale,
    getExternalSale,
    listExternalSales,
    updateExternalSale,
    voidExternalSale
} from "./external-sales.mjs";

import { getFinancialSummary } from "./financial-data.mjs";
import { deliverOrderEmail } from "./order-email-delivery.mjs";
import { ScanCommand } from "@aws-sdk/lib-dynamodb";


import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
    DynamoDBDocumentClient,
    GetCommand,
    UpdateCommand
} from "@aws-sdk/lib-dynamodb";

const dynamo = DynamoDBDocumentClient.from(
    new DynamoDBClient({ region: "us-east-2" })
);

const STORE_TABLE = "like-a-fish-foundry-store-dev";

const SETTINGS_KEY = {
    PK: "SETTINGS",
    SK: "STORE"
};


import {
    S3Client,
    GetObjectCommand,
    PutObjectCommand,
    HeadObjectCommand
} from "@aws-sdk/client-s3";

import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";

const s3 = new S3Client({
    region: "us-east-2"
});

const BUCKET = "like-a-fish-foundry-product-cache";
const CATALOG_KEY = "development/products.json";

const MAX_IMAGE_SIZE = 25 * 1024 * 1024;
const MAX_IMAGES = 20;
const UPLOAD_EXPIRATION = 300;
const PREVIEW_EXPIRATION = 1800;

const IMAGE_TYPES = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp"
};

function response(statusCode, data) {
    return {
        statusCode,
        headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store"
        },
        body: JSON.stringify(data)
    };
}

function fail(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    throw error;
}

// AUTHENTICATION

function isAdmin(claims) {
    if (!claims || claims.token_use !== "access") {
        return false;
    }

    const rawGroups = claims["cognito:groups"];

    const groups = Array.isArray(rawGroups)
        ? rawGroups
        : String(rawGroups || "")
            .replace(/[\[\]"]/g, "")
            .split(/[,\s]+/)
            .filter(Boolean);

    return groups.includes("Admins");
}

// S3 CATALOG

async function getCatalog() {
    const result = await s3.send(
        new GetObjectCommand({
            Bucket: BUCKET,
            Key: CATALOG_KEY
        })
    );

    const content = await result.Body.transformToString();
    const catalog = JSON.parse(content);

    const products = Array.isArray(catalog)
        ? catalog
        : catalog.products;

    if (!Array.isArray(products)) {
        throw new Error("Invalid catalog structure");
    }

    return {
        catalog,
        products,
        etag: result.ETag
    };
}

async function saveCatalog(data) {
    if (!data.etag) {
        throw new Error("Missing catalog ETag");
    }

    await s3.send(
        new PutObjectCommand({
            Bucket: BUCKET,
            Key: CATALOG_KEY,
            Body: JSON.stringify(data.catalog, null, 2),
            ContentType: "application/json",
            CacheControl: "no-store",
            IfMatch: data.etag
        })
    );
}


// TRANSACTIONAL INVENTORY

async function getInventoryState(id) {
    const result = await dynamo.send(
        new GetCommand({
            TableName: STORE_TABLE,
            Key: {
                PK: `PRODUCT#${id}`,
                SK: "STATE"
            },
            ConsistentRead: true
        })
    );

    return result.Item ?? null;
}


async function protectInventory(id, changes = {}, deleting = false) {
    const state = await getInventoryState(id);

    if (state?.status === "RESERVED") {
        fail(409, "This product is reserved by an active checkout.");
    }

    if (state?.status === "SOLD") {
        if (deleting) {
            fail(409, "Sold products cannot be deleted. Unpublish instead.");
        }

        if (
            Object.hasOwn(changes, "availability") &&
            changes.availability !== "sold"
        ) {
            fail(409, "A purchased product cannot be made available again.");
        }
    }

    return state;
}

async function withInventory(product) {
    const state = await getInventoryState(product.id);

    const catalogAvailability =
        product.availability ??
        (Number(product.quantity?.available ?? 1) > 0
            ? "available"
            : "sold");

    let availability;

    if (
        state?.status === "SOLD" ||
        catalogAvailability === "sold"
    ) {
        availability = "sold";
    } else if (state?.status === "RESERVED") {
        availability = "reserved";
    } else if (
        catalogAvailability === "available" &&
        (!state || state.status === "AVAILABLE")
    ) {
        availability = "available";
    } else {
        availability = "unavailable";
    }

    return {
        ...product,
        catalogAvailability,
        availability,
        inventoryStatus: state?.status ?? null,
        reservationExpiresAt:
            state?.status === "RESERVED"
                ? state.expiresAt ?? null
                : null,
        soldAt: state?.soldAt ?? null,
        orderId: state?.orderId ?? null
    };
}

async function getAdminProducts() {
    const data = await getCatalog();
    const products = [];

    // Limit simultaneous DynamoDB requests.
    for (let i = 0; i < data.products.length; i += 10) {
        const batch = await Promise.all(
            data.products
                .slice(i, i + 10)
                .map(withInventory)
        );

        products.push(...batch);
    }

    const catalog = Array.isArray(data.catalog)
        ? products
        : {
            ...data.catalog,
            products
        };

    return response(200, catalog);
}

// REQUEST VALIDATION

function parseBody(event) {
    let body;

    try {
        const raw = event.isBase64Encoded
            ? Buffer.from(event.body || "", "base64")
                .toString("utf8")
            : event.body || "{}";

        body = JSON.parse(raw);

    } catch {
        fail(400, "Invalid JSON request");
    }

    if (!body || typeof body !== "object" ||
        Array.isArray(body)) {
        fail(400, "Expected a JSON object");
    }

    return body;
}

function validateProduct(product) {

    // Validate optional shipping weight.
    if (product.weightOz != null &&
        (typeof product.weightOz !== "number" ||
         !Number.isFinite(product.weightOz) ||
         product.weightOz <= 0)) {
        fail(400, "Shipping weight must be a positive number");
    }

    // Validate optional shipping price override.
    if (product.shippingOverrideCents != null &&
        (!Number.isSafeInteger(product.shippingOverrideCents) ||
         product.shippingOverrideCents < 0)) {
        fail(400, "Invalid shipping price override");
    }

    if (typeof product.title !== "string" ||
        !product.title.trim() ||
        product.title.length > 200) {
        fail(400, "A valid product title is required");
    }

    if (typeof product.description !== "string" ||
        product.description.length > 50000) {
        fail(400, "Invalid product description");
    }

    if (typeof product.price !== "number" ||
        !Number.isFinite(product.price) ||
        product.price < 0) {
        fail(400, "Invalid product price");
    }

    if (!["miniatures", "statues", "custom"]
        .includes(product.category)) {
        fail(400, "Invalid product category");
    }

    if (!["available", "sold"]
        .includes(product.availability)) {
        fail(400, "Invalid availability");
    }

    if (!["draft", "published"]
        .includes(product.status)) {
        fail(400, "Invalid publication status");
    }
}

function applyChanges(product, changes) {
    const editableFields = [
        "title",
        "description",
        "price",
        "category",
        "availability",
        "status",
        "weightOz",
        "shippingOverrideCents"
    ];

    for (const field of editableFields) {
        if (Object.hasOwn(changes, field)) {
            product[field] = changes[field];
        }
    }

    validateProduct(product);

    product.title = product.title.trim();
    product.price = Math.round(product.price * 100) / 100;
    product.updatedAt = new Date().toISOString();

    return product;
}


// CASTING RELATIONSHIPS AND ARCHIVAL

function linkCasting(data, product, sourceId) {
    if (typeof sourceId !== "string" || !sourceId) {
        fail(400, "Invalid original casting ID");
    }

    const source = data.products.find(
        item => item.id === sourceId
    );

    if (!source) {
        fail(404, "Original casting not found");
    }

    const modelId = source.modelId ?? source.id;

    source.modelId = modelId;
    product.modelId = modelId;
    product.castFromId = source.id;
}

async function archivePreviousCastings(data, product) {
    if (
        product.status !== "published" ||
        product.availability !== "available" ||
        product.archivedAt
    ) {
        return;
    }

    const modelId = product.modelId ?? product.id;

    for (const previous of data.products) {
        if (
            previous.id === product.id ||
            (previous.modelId ?? previous.id) !== modelId ||
            previous.archivedAt
        ) {
            continue;
        }

        const state = await getInventoryState(previous.id);

        if (state?.status === "RESERVED") {
            continue;
        }

        const availability =
            previous.availability ??
            (Number(previous.quantity?.available ?? 1) > 0
                ? "available"
                : "sold");

        if (
            state?.status !== "SOLD" &&
            availability !== "sold"
        ) {
            continue;
        }

        previous.availability = "sold";
        previous.status = "draft";
        previous.archivedAt = new Date().toISOString();
        previous.updatedAt = previous.archivedAt;
        previous.replacedById = product.id;
    }
}

// CREATE PRODUCT

async function createProduct(event) {
    const changes = parseBody(event);
    const data = await getCatalog();

    const product = {
        id: `laf-${randomUUID()}`,
        title: "",
        description: "",
        category: "miniatures",
        price: 0,
        currency: "USD",
        availability: "available",
        status: "draft",
        weightOz: null,
        shippingOverrideCents: null,
        images: [],
        createdAt: new Date().toISOString()
    };

    applyChanges(product, changes);

    product.modelId = product.id;

    if (Object.hasOwn(changes, "castFromId")) {
        linkCasting(data, product, changes.castFromId);

        product.status = "draft";
        product.availability = "available";
    }

    data.products.push(product);

    await archivePreviousCastings(data, product);

    await saveCatalog(data);

    return response(201, product);
}

// UPDATE PRODUCT

async function updateProduct(event, id) {
    const changes = parseBody(event);
    const data = await getCatalog();

    const product = data.products.find(
        item => item.id === id
    );

    if (!product) {
        fail(404, "Product not found");
    }

    // Supply defaults for imported eBay products.

    product.availability ??=
        Number(product.quantity?.available ?? 1) > 0
            ? "available"
            : "sold";

    product.status ??= "draft";
    product.description ??= "";

    if (product.archivedAt) {
        fail(409, "Archived castings cannot be modified. Use Cast another.");
    }

    const inventory = await protectInventory(id, changes);

    if (inventory?.status === "SOLD") {
        changes.availability = "sold";
    }

    applyChanges(product, changes);

    if (Object.hasOwn(changes, "status") &&
        changes.status === "published") {
        await archivePreviousCastings(data, product);
    }

    await saveCatalog(data);

    return response(200, await withInventory(product));
}

// DELETE PRODUCT

async function deleteProduct(id) {
    const data = await getCatalog();

    const index = data.products.findIndex(
        item => item.id === id
    );

    if (index === -1) {
        fail(404, "Product not found");
    }

    if (data.products[index].archivedAt) {
        fail(409, "Archived castings cannot be deleted.");
    }

    await protectInventory(id, {}, true);

    data.products.splice(index, 1);

    await saveCatalog(data);

    return response(200, {
        success: true,
        id
    });
}


// PHOTOGRAPH MANAGEMENT

function findProduct(data, id) {
    const product = data.products.find(
        item => item.id === id
    );

    if (!product) {
        fail(404, "Product not found");
    }

    return product;
}

function imagePrefix(id) {
    if (!/^laf-[a-zA-Z0-9-]+$/.test(id)) {
        fail(400, "Invalid product ID");
    }

    return `development/images/${id}/`;
}

function productImages(product) {
    return Array.isArray(product.images)
        ? product.images
        : [];
}

function allowedImageKey(key, id) {
    return typeof key === "string" && (
        key.startsWith(imagePrefix(id)) ||
        key.startsWith("independent/images/")
    );
}

// GENERATE UPLOAD URL

async function createImageUpload(event, id) {
    const body = parseBody(event);
    const data = await getCatalog();
    const product = findProduct(data, id);

    if (product.archivedAt) {
        fail(409, "Archived photographs cannot be modified.");
    }

    await protectInventory(id);

    if (productImages(product).length >= MAX_IMAGES) {
        fail(400, "Product photograph limit reached");
    }

    const { contentType, size } = body;

    if (!Object.hasOwn(IMAGE_TYPES, contentType)) {
        fail(400, "Unsupported photograph format");
    }

    if (!Number.isSafeInteger(size) ||
        size <= 0 ||
        size > MAX_IMAGE_SIZE) {
        fail(400, "Photograph must be between 1 byte and 25 MB");
    }

    const extension = IMAGE_TYPES[contentType];

    const key =
        `${imagePrefix(id)}${randomUUID()}.${extension}`;

    const command = new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        ContentType: contentType,
        ContentLength: size,
        IfNoneMatch: "*"
    });

    const uploadUrl = await getSignedUrl(
        s3,
        command,
        {
            expiresIn: UPLOAD_EXPIRATION,
            signableHeaders: new Set([
                "content-type",
                "content-length",
                "if-none-match"
            ])
        }
    );

    return response(200, {
        key,
        uploadUrl,
        contentType,
        headers: {
            "Content-Type": contentType,
            "If-None-Match": "*"
        },
        expiresIn: UPLOAD_EXPIRATION
    });
}

// RETRIEVE PHOTOGRAPH PREVIEWS

async function getProductImages(id) {
    const data = await getCatalog();
    const product = findProduct(data, id);

    const images = await Promise.all(
        productImages(product).map(async key => {
            if (!allowedImageKey(key, id)) {
                fail(400, "Invalid stored photograph reference");
            }

            const previewUrl = await getSignedUrl(
                s3,
                new GetObjectCommand({
                    Bucket: BUCKET,
                    Key: key
                }),
                {
                    expiresIn: PREVIEW_EXPIRATION
                }
            );

            return {
                key,
                previewUrl
            };
        })
    );

    return response(200, {
        images,
        expiresIn: PREVIEW_EXPIRATION
    });
}

// SAVE PHOTOGRAPH REFERENCES AND ORDER

async function updateProductImages(event, id) {
    const body = parseBody(event);
    const data = await getCatalog();
    const product = findProduct(data, id);

    const images = body.images;

    if (!Array.isArray(images) ||
        images.length > MAX_IMAGES) {
        fail(400, "Invalid photograph list");
    }

    if (new Set(images).size !== images.length) {
        fail(400, "Duplicate photographs are not allowed");
    }

    const existingImages = new Set(
        productImages(product)
    );

    for (const key of images) {
        if (!allowedImageKey(key, id)) {
            fail(400, "Invalid photograph reference");
        }

        if (existingImages.has(key)) {
            continue;
        }

        if (!key.startsWith(imagePrefix(id))) {
            fail(400, "Photograph belongs to another product");
        }

        let metadata;

        try {
            metadata = await s3.send(
                new HeadObjectCommand({
                    Bucket: BUCKET,
                    Key: key
                })
            );
        } catch (error) {
            if ([403, 404].includes(
                error.$metadata?.httpStatusCode
            )) {
                fail(400, "Uploaded photograph could not be verified");
            }

            throw error;
        }

        if (!Number.isSafeInteger(metadata.ContentLength) ||
            metadata.ContentLength <= 0 ||
            metadata.ContentLength > MAX_IMAGE_SIZE) {
            fail(400, "Invalid uploaded photograph size");
        }

        if (!Object.hasOwn(
            IMAGE_TYPES,
            metadata.ContentType
        )) {
            fail(400, "Invalid uploaded photograph format");
        }
    }

    if (product.archivedAt) {
        fail(409, "Archived photographs cannot be modified.");
    }

    await protectInventory(id);

    product.images = images;
    product.updatedAt = new Date().toISOString();

    await saveCatalog(data);

    return response(200, await withInventory(product));
}


// ORDER MANAGEMENT

function publicOrder(order) {
    return {
        orderId: order.orderId,
        status: order.status,
        fulfillmentStatus: order.fulfillmentStatus,
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        currency: order.currency,
        items: order.items ?? [],
        productIds: order.productIds ?? [],
        subtotalCents: order.subtotalCents,
        shippingCents: order.shippingCents,
        taxCents: order.taxCents,
        totalCents: order.totalCents,
        customer: order.customer ?? null,
        shippingDetails: order.shippingDetails ?? null,
        shipment: order.shipment ?? null,
        shipmentEmailStatus:
            order.shipmentEmailStatus ?? null,
        confirmationEmailStatus:
            order.confirmationEmailStatus ?? "PENDING",
        confirmationEmailSentAt:
            order.confirmationEmailSentAt ?? null,
        confirmationEmailError:
            order.confirmationEmailError ?? null,
        confirmationEmailStartedAt:
            order.confirmationEmailAttempt?.startedAt ?? null,
        shipmentEmailSentAt:
            order.shipmentEmailSentAt ?? null,
        shipmentEmailError:
            order.shipmentEmailError ?? null,
        shipmentEmailStartedAt:
            order.shipmentEmailAttempt?.startedAt ?? null,
        shipmentEmailCorrection:
            order.shipmentEmailCorrection ?? false
    };
}

async function listOrders() {
    const orders = [];
    let lastKey;

    do {
        const result = await dynamo.send(
            new ScanCommand({
                TableName: STORE_TABLE,
                FilterExpression:
                    "begins_with(PK, :prefix) AND SK = :details",
                ExpressionAttributeValues: {
                    ":prefix": "ORDER#",
                    ":details": "DETAILS"
                },
                ExclusiveStartKey: lastKey,
                ConsistentRead: true
            })
        );

        for (const item of result.Items ?? []) {
            orders.push(publicOrder(item));
        }

        lastKey = result.LastEvaluatedKey;

    } while (lastKey);

    orders.sort((a, b) =>
        String(b.createdAt ?? "").localeCompare(
            String(a.createdAt ?? "")
        )
    );

    return response(200, {
        orders,
        count: orders.length
    });
}

async function getOrder(id) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)) {
        fail(400, "Invalid order ID");
    }

    const result = await dynamo.send(
        new GetCommand({
            TableName: STORE_TABLE,
            Key: {
                PK: `ORDER#${id}`,
                SK: "DETAILS"
            },
            ConsistentRead: true
        })
    );

    if (!result.Item) {
        fail(404, "Order not found");
    }

    return response(200, publicOrder(result.Item));
}




async function retryOrderEmail(id, kind) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)) {
        fail(400, "Invalid order ID");
    }

    if (!["confirmation", "shipment"].includes(kind)) {
        fail(400, "Invalid email type");
    }

    const key = {
        PK: `ORDER#${id}`,
        SK: "DETAILS"
    };

    const existing = await dynamo.send(
        new GetCommand({
            TableName: STORE_TABLE,
            Key: key,
            ConsistentRead: true
        })
    );

    const order = existing.Item;

    if (!order) {
        fail(404, "Order not found");
    }

    if (order.status !== "PAID") {
        fail(409, "Only paid orders can receive these emails");
    }

    if (kind === "shipment" &&
        (order.fulfillmentStatus !== "SHIPPED" ||
         !order.shipment?.updatedAt)) {
        fail(409, "Order has not shipped");
    }

    const revision = kind === "shipment"
        ? order.shipment.updatedAt
        : order.createdAt;

    const result = await deliverOrderEmail(
        dynamo,
        STORE_TABLE,
        id,
        kind,
        {
            retryFailed: true,
            expectedRevision: revision
        }
    );

    console.log("Manual order email request", {
        orderId: id,
        kind,
        outcome: result.outcome
    });

    const refreshed = await dynamo.send(
        new GetCommand({
            TableName: STORE_TABLE,
            Key: key,
            ConsistentRead: true
        })
    );

    if (!refreshed.Item) {
        fail(404, "Order not found");
    }

    return response(200, {
        outcome: result.outcome,
        order: publicOrder(refreshed.Item)
    });
}


async function respondWithShipmentEmail(order) {
    try {
        const result = await deliverOrderEmail(
            dynamo,
            STORE_TABLE,
            order.orderId,
            "shipment",
            {
                expectedRevision: order.shipment.updatedAt
            }
        );

        console.log("Shipment email", {
            orderId: order.orderId,
            outcome: result.outcome
        });

        const refreshed = await dynamo.send(
            new GetCommand({
                TableName: STORE_TABLE,
                Key: {
                    PK: `ORDER#${order.orderId}`,
                    SK: "DETAILS"
                },
                ConsistentRead: true
            })
        );

        if (refreshed.Item) {
            order = refreshed.Item;
        }

    } catch (error) {
        console.error("Shipment email failed", {
            orderId: order.orderId,
            name: error.name
        });
    }

    return response(200, publicOrder(order));
}

async function updateShipment(id, changes) {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id)) {
        fail(400, "Invalid order ID");
    }

    if (!changes || typeof changes !== "object" ||
        Array.isArray(changes)) {
        fail(400, "Invalid shipment information");
    }

    const carrier = changes.carrier;
    const trackingNumber =
        typeof changes.trackingNumber === "string"
            ? changes.trackingNumber.trim()
            : "";

    const allowedCarriers = [
        "USPS", "UPS", "FedEx", "Other"
    ];

    if (!allowedCarriers.includes(carrier)) {
        fail(400, "Invalid shipping carrier");
    }

    if (!/^[A-Za-z0-9 -]{1,100}$/.test(trackingNumber) ||
        !/[A-Za-z0-9]/.test(trackingNumber)) {
        fail(400, "Invalid tracking number");
    }

    const key = {
        PK: `ORDER#${id}`,
        SK: "DETAILS"
    };

    const existing = await dynamo.send(
        new GetCommand({
            TableName: STORE_TABLE,
            Key: key,
            ConsistentRead: true
        })
    );

    const order = existing.Item;

    if (!order) {
        fail(404, "Order not found");
    }

    if (order.status !== "PAID") {
        fail(409, "Only paid orders can be shipped");
    }

    if (!["UNFULFILLED", "SHIPPED"].includes(
        order.fulfillmentStatus
    )) {
        fail(409, "Order cannot be shipped");
    }

    if (order.fulfillmentStatus === "SHIPPED" &&
        order.shipment?.carrier === carrier &&
        order.shipment?.trackingNumber === trackingNumber) {
        return await respondWithShipmentEmail(order);
    }

    if (order.shipmentEmailStatus === "SENDING") {
        fail(409,
            "A shipment email is being processed. " +
            "Review its status before changing tracking."
        );
    }

    const correction =
        order.fulfillmentStatus === "SHIPPED";

    const now = new Date(
        Math.max(
            Date.now(),
            (Date.parse(order.shipment?.updatedAt) || 0) + 1
        )
    ).toISOString();

    const shipment = {
        carrier,
        trackingNumber,
        shippedAt: order.shipment?.shippedAt ?? now,
        updatedAt: now
    };

    try {
        const result = await dynamo.send(
            new UpdateCommand({
                TableName: STORE_TABLE,
                Key: key,
                UpdateExpression:
                    "SET fulfillmentStatus = :shipped, " +
                    "shipment = :shipment, " +
                    "shipmentEmailStatus = :pending, " +
                    "shipmentEmailCorrection = :correction, " +
                    "updatedAt = :now " +
                    "REMOVE shipmentEmailAttempt, " +
                    "shipmentEmailMessageId, " +
                    "shipmentEmailSentAt, " +
                    "shipmentEmailError",
                ConditionExpression:
                    "attribute_exists(PK) AND " +
                    "#status = :paid AND " +
                    "fulfillmentStatus = :previous AND " +
                    "updatedAt = :previousUpdatedAt AND " +
                    "(attribute_not_exists(shipmentEmailStatus) OR " +
                    "shipmentEmailStatus <> :sending)",
                ExpressionAttributeNames: {
                    "#status": "status"
                },
                ExpressionAttributeValues: {
                    ":shipped": "SHIPPED",
                    ":shipment": shipment,
                    ":pending": "PENDING",
                    ":sending": "SENDING",
                    ":correction": correction,
                    ":now": now,
                    ":paid": "PAID",
                    ":previous": order.fulfillmentStatus,
                    ":previousUpdatedAt": order.updatedAt
                },
                ReturnValues: "ALL_NEW"
            })
        );

        return await respondWithShipmentEmail(result.Attributes);

    } catch (error) {
        if (error.name === "ConditionalCheckFailedException") {
            fail(409, "Order changed. Refresh and try again.");
        }

        throw error;
    }
}

// MAIN API HANDLER


// SHIPPING SETTINGS

async function getShippingSettings() {
    const result = await dynamo.send(
        new GetCommand({
            TableName: STORE_TABLE,
            Key: SETTINGS_KEY,
            ConsistentRead: true
        })
    );

    if (!result.Item?.shipping) {
        fail(404, "Shipping settings not found");
    }

    return response(200, {
        shipping: result.Item.shipping,
        revision: result.Item.shippingRevision ?? null
    });
}

function validateShippingSettings(data) {
    if (!data || typeof data !== "object") {
        fail(400, "Invalid shipping settings");
    }

    const { packagingWeightOz, handlingFeeCents, rates } = data;

    if (!Number.isFinite(packagingWeightOz) ||
        packagingWeightOz < 0 ||
        packagingWeightOz > 320) {
        fail(400, "Invalid packaging weight");
    }

    if (!Number.isSafeInteger(handlingFeeCents) ||
        handlingFeeCents < 0 ||
        handlingFeeCents > 100000) {
        fail(400, "Invalid handling fee");
    }

    if (!Array.isArray(rates) ||
        rates.length < 1 ||
        rates.length > 30) {
        fail(400, "Provide between 1 and 30 shipping rates");
    }

    let previousWeight = 0;

    for (const rate of rates) {
        if (!rate ||
            !Number.isFinite(rate.maxWeightOz) ||
            rate.maxWeightOz <= previousWeight ||
            rate.maxWeightOz > 1120) {
            fail(400, "Weight brackets must be unique and ascending");
        }

        if (!Number.isSafeInteger(rate.priceCents) ||
            rate.priceCents < 0 ||
            rate.priceCents > 100000) {
            fail(400, "Invalid shipping price");
        }

        previousWeight = rate.maxWeightOz;
    }

    return {
        packagingWeightOz,
        handlingFeeCents,
        rates: rates.map(rate => ({
            maxWeightOz: rate.maxWeightOz,
            priceCents: rate.priceCents
        }))
    };
}

async function updateShippingSettings(event) {
    let data;

    try {
        const body = event.isBase64Encoded
            ? Buffer.from(event.body, "base64").toString("utf8")
            : event.body;

        data = JSON.parse(body);
    } catch {
        fail(400, "Invalid JSON");
    }

    const shipping = validateShippingSettings(data);
    const revision = randomUUID();

    if (data.revision !== null &&
        typeof data.revision !== "string") {
        fail(400, "Invalid settings revision");
    }

    const values = {
        ":packaging": shipping.packagingWeightOz,
        ":handling": shipping.handlingFeeCents,
        ":rates": shipping.rates,
        ":revision": revision
    };

    let condition =
        "attribute_exists(PK) AND attribute_exists(#shipping)";

    if (data.revision === null) {
        condition += " AND attribute_not_exists(shippingRevision)";
    } else {
        condition += " AND shippingRevision = :previous";
        values[":previous"] = data.revision;
    }

    try {
        const result = await dynamo.send(
            new UpdateCommand({
                TableName: STORE_TABLE,
                Key: SETTINGS_KEY,
                UpdateExpression:
                    "SET #shipping.packagingWeightOz = :packaging, " +
                    "#shipping.handlingFeeCents = :handling, " +
                    "#shipping.#rates = :rates, " +
                    "shippingRevision = :revision",
                ConditionExpression: condition,
                ExpressionAttributeNames: {
                    "#shipping": "shipping",
                    "#rates": "rates"
                },
                ExpressionAttributeValues: values,
                ReturnValues: "ALL_NEW"
            })
        );

        return response(200, {
            shipping: result.Attributes.shipping,
            revision
        });

    } catch (error) {
        if (error.name === "ConditionalCheckFailedException") {
            fail(409, "Settings changed. Reopen settings and try again.");
        }

        throw error;
    }
}

export const handler = async (event) => {
    try {
        const claims =
            event.requestContext?.authorizer?.jwt?.claims;

        if (!claims) {
            return response(401, {
                error: "Authentication required"
            });
        }

        if (!isAdmin(claims)) {
            return response(403, {
                error: "Administrator access required"
            });
        }

        const method = event.requestContext?.http?.method;
        const path = event.rawPath;

        // CUSTOM CASTING REQUESTS

        if (
            path === "/admin/custom-requests" &&
            method === "GET"
        ) {
            return response(
                200,
                await listCustomRequests(
                    dynamo,
                    STORE_TABLE
                )
            );
        }

        const draftQuoteMatch = path?.match(
            /^\/admin\/custom-requests\/([^/]+)\/quote$/
        );
        if (draftQuoteMatch && method === "PUT") {
            return response(200, await saveDraftQuote(
                dynamo, STORE_TABLE, draftQuoteMatch[1], parseBody(event)
            ));
        }

        const customDownloadMatch = path?.match(
            /^\/admin\/custom-requests\/([^/]+)\/files\/([^/]+)\/download$/
        );

        if (customDownloadMatch && method === "GET") {
            return response(
                200,
                await createCustomFileDownload(
                    dynamo,
                    s3,
                    STORE_TABLE,
                    customDownloadMatch[1],
                    customDownloadMatch[2]
                )
            );
        }

        const customRequestMatch = path?.match(
            /^\/admin\/custom-requests\/([^/]+)$/
        );

        if (customRequestMatch && method === "GET") {
            return response(
                200,
                await getCustomRequestDetails(
                    dynamo,
                    s3,
                    STORE_TABLE,
                    customRequestMatch[1]
                )
            );
        }



        const emailRetryMatch = path?.match(
            /^\/admin\/orders\/([^/]+)\/emails\/([^/]+)\/retry$/
        );

        if (emailRetryMatch && method === "POST") {
            return await retryOrderEmail(
                emailRetryMatch[1],
                emailRetryMatch[2]
            );
        }

        const shipmentMatch = path?.match(
            /^\/admin\/orders\/([^/]+)\/shipment$/
        );

        if (shipmentMatch && method === "PUT") {
            let changes;

            try {
                changes = JSON.parse(
                    event.isBase64Encoded
                        ? Buffer.from(
                            event.body ?? "", "base64"
                          ).toString("utf8")
                        : event.body ?? "{}"
                );
            } catch {
                fail(400, "Invalid JSON");
            }

            return await updateShipment(
                shipmentMatch[1],
                changes
            );
        }




        function parseFinancialBody() {
            const body = event.isBase64Encoded
                ? Buffer.from(event.body ?? "", "base64").toString("utf8")
                : event.body ?? "{}";

            if (Buffer.byteLength(body, "utf8") > 16384) {
                fail(413, "Request too large");
            }

            let data;

            try {
                data = JSON.parse(body);
            } catch {
                fail(400, "Invalid JSON");
            }

            if (!data || typeof data !== "object" || Array.isArray(data)) {
                fail(400, "Invalid request data");
            }

            return data;
        }

        if (path === "/admin/financial/sales") {
            if (method === "GET") {
                const rawYear = event.queryStringParameters?.year;

                const currentYear = Number(
                    new Intl.DateTimeFormat("en-US", {
                        timeZone: "America/Boise",
                        year: "numeric"
                    }).format(new Date())
                );

                if (
                    rawYear !== undefined &&
                    !/^[0-9]{4}$/.test(rawYear)
                ) {
                    fail(400, "Invalid financial year");
                }

                const year = rawYear === undefined
                    ? currentYear
                    : Number(rawYear);

                const sales = await listExternalSales(
                    dynamo, STORE_TABLE, year
                );

                return response(200, {
                    year,
                    sales,
                    count: sales.length
                });
            }

            if (method === "POST") {
                const sale = await createExternalSale(
                    dynamo,
                    STORE_TABLE,
                    parseFinancialBody()
                );

                await triggerFinancialMonitoring(
                    "external-sale-created"
                );

                return response(201, sale);
            }
        }

        const externalVoidMatch = path?.match(
            /^\/admin\/financial\/sales\/([^/]+)\/void$/
        );

        if (externalVoidMatch && method === "POST") {
            const data = parseFinancialBody();

            const sale = await voidExternalSale(
                dynamo,
                STORE_TABLE,
                externalVoidMatch[1],
                data.revision
            );

            return response(200, sale);
        }

        const externalSaleMatch = path?.match(
            /^\/admin\/financial\/sales\/([^/]+)$/
        );

        if (externalSaleMatch) {
            const id = externalSaleMatch[1];

            if (method === "GET") {
                return response(
                    200,
                    await getExternalSale(
                        dynamo, STORE_TABLE, id
                    )
                );
            }

            if (method === "PUT") {
                const sale = await updateExternalSale(
                    dynamo,
                    STORE_TABLE,
                    id,
                    parseFinancialBody()
                );

                await triggerFinancialMonitoring(
                    "external-sale-updated"
                );

                return response(200, sale);
            }
        }

        if (path === "/admin/financial/summary" && method === "GET") {
            const rawYear = event.queryStringParameters?.year;
            let year;

            if (rawYear !== undefined) {
                if (!/^[0-9]{4}$/.test(rawYear)) {
                    return response(400, {
                        error: "Invalid financial year"
                    });
                }

                year = Number(rawYear);

                if (year < 2000 || year > 9999) {
                    return response(400, {
                        error: "Invalid financial year"
                    });
                }
            }

            const summary = await getFinancialSummary(
                dynamo,
                STORE_TABLE,
                year
            );

            return response(200, summary);
        }

        if (path === "/admin/orders" && method === "GET") {
            return await listOrders();
        }

        const orderMatch = path?.match(
            /^\/admin\/orders\/([^/]+)$/
        );

        if (orderMatch && method === "GET") {
            return await getOrder(orderMatch[1]);
        }


        if (path === "/admin/settings/shipping") {
            if (method === "GET") {
                return await getShippingSettings();
            }

            if (method === "PUT") {
                return await updateShippingSettings(event);
            }
        }



        const imageMatch = path?.match(
            /^\/admin\/products\/([^/]+)\/images(\/upload)?$/
        );

        if (imageMatch) {
            const id = decodeURIComponent(imageMatch[1]);
            const isUpload = Boolean(imageMatch[2]);

            if (isUpload && method === "POST") {
                return await createImageUpload(event, id);
            }

            if (!isUpload && method === "GET") {
                return await getProductImages(id);
            }

            if (!isUpload && method === "PUT") {
                return await updateProductImages(event, id);
            }
        }


        if (path === "/admin/products") {
            if (method === "GET") {
                return await getAdminProducts();
            }

            if (method === "POST") {
                return await createProduct(event);
            }
        }

        const match = path?.match(
            /^\/admin\/products\/([^/]+)$/
        );

        if (match) {
            const id = decodeURIComponent(match[1]);

            if (method === "PUT") {
                return await updateProduct(event, id);
            }

            if (method === "DELETE") {
                return await deleteProduct(id);
            }
        }

        return response(404, {
            error: "Endpoint not found"
        });

    } catch (error) {
        if (error.statusCode) {
            return response(error.statusCode, {
                error: error.message
            });
        }

        if (error.$metadata?.httpStatusCode === 412 ||
            error.$metadata?.httpStatusCode === 409) {
            return response(409, {
                error: "The catalog changed during your request. Refresh and try again."
            });
        }

        console.error("Admin API error:", error);

        return response(500, {
            error: "Unable to complete catalog operation"
        });
    }
};
