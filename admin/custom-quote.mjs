import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { randomUUID } from 'node:crypto';
import { getCustomRequest } from './custom-request-data.mjs';
import { validateQuote, fail } from './quote-validation.mjs';

export async function saveDraftQuote(dynamo, tableName, requestId, input) {
    const fields = validateQuote(input);
    const request = await getCustomRequest(dynamo, tableName, requestId);
    if (request.revision !== input.expectedRevision) fail(409, 'Request changed. Refresh and try again.');
    if (request.status !== 'NEW' || request.payment != null || request.production != null || (request.quote != null && request.quote.status !== 'DRAFT')) fail(409, 'This request cannot be edited as a draft.');
    const {Item: settings} = await dynamo.send(new GetCommand({TableName:tableName, Key:{PK:'SETTINGS', SK:'STORE'}, ConsistentRead:true}));
    if (settings?.currency !== 'USD' || settings.salesTaxEnabled !== false) fail(409, 'Draft quotes require USD and disabled sales tax until tax calculation is implemented.');
    const now = new Date().toISOString();
    const revision = randomUUID();
    const quote = {...fields, status:'DRAFT', revision:randomUUID(), createdAt:request.quote?.createdAt ?? now, updatedAt:now, sentAt:null};
    try {
        await dynamo.send(new UpdateCommand({
            TableName:tableName, Key:{PK:`CUSTOMREQUEST#${requestId}`, SK:'DETAILS'},
            UpdateExpression:'SET #q = :quote, #r = :next, updatedAt = :now',
            ConditionExpression:'#r = :expected AND #s = :new AND (attribute_not_exists(#p) OR attribute_type(#p, :nullType)) AND (attribute_not_exists(#prod) OR attribute_type(#prod, :nullType)) AND (attribute_not_exists(#q) OR attribute_type(#q, :nullType) OR #q.#s = :draft)',
            ExpressionAttributeNames:{'#q':'quote','#r':'revision','#s':'status','#p':'payment','#prod':'production'},
            ExpressionAttributeValues:{':quote':quote, ':next':revision, ':now':now, ':expected':input.expectedRevision, ':new':'NEW', ':nullType':'NULL', ':draft':'DRAFT'}
        }));
    } catch (error) {
        if (error.name === 'ConditionalCheckFailedException') fail(409, 'Request changed. Refresh and try again.');
        throw error;
    }
    return {requestId, revision, status:'NEW', quote};
}
