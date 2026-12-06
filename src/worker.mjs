import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { x402HTTPResourceServer } from '@x402/core/http';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { bazaarResourceServerExtension, declareDiscoveryExtension } from '@x402/extensions/bazaar';
import { createPaymentWrapper, x402ResourceServer } from '@x402/mcp';
import { Hono } from 'hono';
import { z } from 'zod';
import { operationIndex, planOperations, previewOperation } from './planner.mjs';
import { createStripeCheckout, retrievePaidStripePlan } from './stripe-checkout.mjs';

const NETWORK = 'eip155:8453';
const PRICE = '$0.01';
const PRICE_USD = '0.01';
const USDC_BASE = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const DESCRIPTION = 'Map Cloudflare API operations to accepted API-token permission groups from Cloudflare’s OpenAPI metadata. The service never receives or stores API tokens.';
const example = { operations: [
  { method: 'GET', path: '/accounts/{account_id}/workers/scripts' },
  { method: 'GET', path: '/accounts/{account_id}/d1/database' },
] };
const inputSchema = z.object({ operations: z.array(z.object({ method: z.string(), path: z.string() })).min(1).max(25) });

let cachedServer;
let cachedRecipient;
async function paymentServer(recipient) {
  if (cachedServer && cachedRecipient === recipient) return cachedServer;
  const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: 'https://facilitator.payai.network' }))
    .register(NETWORK, new ExactEvmScheme())
    .registerExtension(bazaarResourceServerExtension);
  await server.initialize();
  cachedServer = server;
  cachedRecipient = recipient;
  return server;
}

function result(value) {
  return { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] };
}

function validPayTo(value) { return /^0x[0-9a-f]{40}$/i.test(value ?? ''); }

const app = new Hono();
let cachedHttpServer;
async function httpPaymentServer(recipient, extensions) {
  const resourceServer = await paymentServer(recipient);
  if (!cachedHttpServer || cachedRecipient !== recipient) {
    cachedHttpServer = new x402HTTPResourceServer(resourceServer, {
      'POST /v1/plan': {
        accepts: [{ scheme: 'exact', network: NETWORK, payTo: recipient, price: PRICE }],
        description: DESCRIPTION,
        mimeType: 'application/json',
        serviceName: 'Cloudflare Token Scope Planner',
        extensions,
      },
    });
    await cachedHttpServer.initialize();
    cachedRecipient = recipient;
  }
  return cachedHttpServer;
}
app.get('/', c => c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Cloudflare Token Scope Planner</title><main style="max-width:52rem;margin:3rem auto;padding:0 1rem;font:16px/1.6 system-ui"><h1>Cloudflare Token Scope Planner</h1><p>Find the permission groups Cloudflare documents for one or more API operations. Start with the free one-operation preview. Batch plans support up to 25 operations and cost ${PRICE} USDC on Base.</p><p>The planner uses Cloudflare’s published OpenAPI permission metadata. It does not accept Cloudflare API tokens or create credentials.</p><p><a href="/example">Free worked example</a> · <a href="/openapi.json">OpenAPI</a> · <a href="/mcp">MCP endpoint</a> · <a href="/payments">Payment options</a></p><h2>Connect with MCP</h2><pre>{"mcpServers":{"cloudflare-token-scope-planner":{"url":"https://cloudflare-token-scope-planner.defcronyke.workers.dev/mcp"}}}</pre><h2>Paid API</h2><p>POST a JSON object with an <code>operations</code> array to <code>/v1/plan</code>. An unsigned request returns an x402 quote.</p></main></html>`));
app.get('/health', c => c.json({ ok: true, service: 'cloudflare-token-scope-planner', snapshot_date: operationIndex.snapshot_date }));
app.get('/example', c => c.json({ example_only: true, request: example, response: planOperations(example.operations), free_trial: 'preview_operation returns a free one-operation report; plan_batch handles up to 25 operations.' }));
app.get('/openapi.json', c => c.json({
  openapi: '3.1.0', info: { title: 'Cloudflare Token Scope Planner', version: '0.1.0', description: DESCRIPTION },
  paths: { '/v1/plan': { post: { operationId: 'plan_cloudflare_token_permissions', summary: DESCRIPTION,
    'x-payment-info': { protocols: [{ x402: {} }], price: { mode: 'fixed', currency: 'USD', amount: PRICE_USD } },
    requestBody: { required: true, content: { 'application/json': { schema: z.toJSONSchema(inputSchema), example } } },
    responses: { 200: { description: 'Operation permission requirements and accepted permission groups.' }, 402: { description: `Requires ${PRICE} USDC on Base.` } } } } },
}));
app.get('/.well-known/x402', async c => {
  const recipient = c.env.PAY_TO;
  if (!validPayTo(recipient)) return c.json({ error: 'Payment configuration unavailable.' }, 503);
  const server = await paymentServer(recipient);
  const accepts = await server.buildPaymentRequirements({ scheme: 'exact', network: NETWORK, payTo: recipient, price: PRICE });
  return c.json({ x402Version: 2, name: 'Cloudflare Token Scope Planner', resources: [{
    url: new URL('/v1/plan', c.req.url).href, method: 'POST', description: DESCRIPTION,
    serviceName: 'Cloudflare Token Scope Planner', mimeType: 'application/json',
    probe_body: example, accepts,
  }] });
});
app.get('/payments', c => c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Payment options</title><main style="max-width:48rem;margin:3rem auto;padding:0 1rem;font:16px/1.6 system-ui"><h1>Payment options</h1><h2>Automatic API checkout</h2><p>Pay per batch using x402 with USDC on Base to <code>0x8CDcbCAC0453b1e94aFf0DDB552d409fea6b7F9F</code>.</p><h2>Manual payment</h2><p>For BTC, Interac e-Transfer, PayPal, or another EVM asset, contact <a href="mailto:jeremy@jeremycarter.ca">jeremy@jeremycarter.ca</a> before sending payment so the amount and delivery can be arranged. BTC address: <code>bc1q7x4n86m5u8lkekzlqjwqnx2fdjdzm0elgwuud5</code>. The service cannot automatically verify or fulfill manual payments.</p><h2>Stripe</h2><p>Stripe Checkout is not configured for this deployment yet.</p></main></html>`));

app.post('/v1/stripe-checkout', async c => {
  try {
    const input = inputSchema.parse(await c.req.json());
    const checkout = await createStripeCheckout({ input, origin: new URL(c.req.url).origin, secretKey: c.env.STRIPE_SECRET_KEY });
    return c.json({ checkout_url: checkout.checkout_url, session_id: checkout.session_id, currency: checkout.currency, amount_cents: checkout.amount_cents });
  } catch (error) {
    const status = /not configured/.test(error.message) ? 503 : 400;
    return c.json({ error: error.message }, status);
  }
});

app.get('/stripe/success', async c => {
  try {
    const plan = await retrievePaidStripePlan({ sessionId: c.req.query('session_id'), encodedPlan: c.req.query('plan'), secretKey: c.env.STRIPE_SECRET_KEY });
    return c.json({ payment_verified: true, provider: 'stripe', plan });
  } catch (error) {
    const status = /not configured/.test(error.message) ? 503 : 402;
    return c.json({ payment_verified: false, error: error.message }, status);
  }
});

app.post('/v1/plan', async c => {
  let body;
  let plan;
  try {
    body = await c.req.json();
    const parsed = inputSchema.parse(body);
    plan = planOperations(parsed.operations);
  } catch (error) {
    return c.json({ error: error.message || 'Invalid request.' }, 400);
  }
  const recipient = c.env.PAY_TO;
  if (!validPayTo(recipient)) return c.json({ error: 'Payment configuration unavailable.' }, 503);
  const extensions = { ...declareDiscoveryExtension({ bodyType: 'json', inputSchema: z.toJSONSchema(inputSchema), input: example,
    output: { example: planOperations(example.operations) } }) };
  const server = await httpPaymentServer(recipient, extensions);
  const requestContext = {
    adapter: {
      getHeader: name => c.req.header(name),
      getMethod: () => c.req.method,
      getPath: () => c.req.path,
      getUrl: () => c.req.url,
      getAcceptHeader: () => c.req.header('Accept') || '',
      getUserAgent: () => c.req.header('User-Agent') || '',
    },
    path: c.req.path,
    method: c.req.method,
    paymentHeader: c.req.header('PAYMENT-SIGNATURE'),
  };
  const result = await server.processHTTPRequest(requestContext);
  if (result.type === 'payment-error') {
    return new Response(JSON.stringify(result.response.body || {}), {
      status: result.response.status,
      headers: result.response.headers,
    });
  }
  if (result.type !== 'payment-verified') return c.json(plan);
  const responseBody = new TextEncoder().encode(JSON.stringify(plan));
  const settle = await server.processSettlement(
    result.paymentPayload,
    result.paymentRequirements,
    result.declaredExtensions,
    { request: requestContext, responseBody, responseHeaders: { 'content-type': 'application/json' } },
    undefined,
    result.beforeHandlerSettlement,
  );
  if (!settle.success) {
    return new Response(JSON.stringify(settle.response.body || {}), { status: settle.response.status, headers: settle.response.headers });
  }
  const headers = new Headers({ 'content-type': 'application/json', ...settle.headers, 'cache-control': 'private' });
  return new Response(responseBody, { status: 200, headers });
});

app.post('/mcp', async c => {
  const recipient = c.env.PAY_TO;
  if (!validPayTo(recipient)) return c.text('Payment configuration unavailable.', 503);
  const server = new McpServer({ name: 'cloudflare-token-scope-planner', version: '0.1.0' }, {
    instructions: 'Preview one operation for free with preview_operation. For a paid batch plan, list up to 25 API method/path pairs with plan_batch. Never provide API tokens or secrets.',
  });
  server.registerTool('preview_operation', {
    title: 'Preview one operation for free',
    description: 'Return the documented accepted token permission groups for one Cloudflare API method and path. Does not create or validate a token.',
    inputSchema: { method: z.string(), path: z.string() },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async args => {
    try { return result(previewOperation(args)); }
    catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  });
  const x402 = await paymentServer(recipient);
  const accepts = await x402.buildPaymentRequirements({ scheme: 'exact', network: NETWORK, payTo: recipient, price: PRICE });
  const wrap = createPaymentWrapper(x402, {
    accepts,
    resource: { url: 'mcp://tool/plan_batch', description: DESCRIPTION, mimeType: 'application/json', serviceName: 'Cloudflare Token Scope Planner' },
    extensions: declareDiscoveryExtension({ toolName: 'plan_batch', description: DESCRIPTION, transport: 'streamable-http',
      inputSchema: z.toJSONSchema(inputSchema), example, output: { example: planOperations(example.operations) } }),
    hooks: { onAfterSettlement: ({ settlement }) => {
      if (/^0x[0-9a-f]{64}$/i.test(settlement.transaction ?? '')) console.info(JSON.stringify({ event: 'x402_settlement_response', tool: 'plan_batch', gross_usdc: PRICE_USD, tx: settlement.transaction }));
    } },
  });
  server.registerTool('plan_batch', {
    title: 'Plan permissions for a batch',
    description: `Map 1 to 25 Cloudflare API operations to documented accepted permission groups. Costs ${PRICE} USDC on Base.`,
    inputSchema: { operations: z.array(z.object({ method: z.string(), path: z.string() })).min(1).max(25) },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, wrap(async args => {
    try { return result(planOperations(args.operations)); }
    catch (error) { return { isError: true, content: [{ type: 'text', text: error.message }] }; }
  }));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(c.req.raw);
  } finally { await server.close(); }
});
app.get('/mcp', c => c.text('Use POST for stateless MCP.', 405, { Allow: 'POST' }));

export default app;
