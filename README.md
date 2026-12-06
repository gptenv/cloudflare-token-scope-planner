# Cloudflare Token Scope Planner

Cloudflare API permissions are difficult to infer from endpoint paths. This stateless MCP server looks up API operations in Cloudflare's published OpenAPI specification and returns the API-token permission groups Cloudflare documents as accepted for each operation.

It does not accept, validate, create, or store Cloudflare API tokens. It does not make requests to your Cloudflare account. Every request is processed in memory.

## Free trial and paid plan

- `preview_operation` is free and resolves one API operation.
- `plan_batch` accepts 1–25 operations for **$0.01 USDC on Base** using x402.
- `GET /example` is a free worked example.

Every operation lists Cloudflare's accepted permission-group alternatives from the `x-api-token-group` OpenAPI metadata. Choose at least one accepted group per operation. The service does not silently choose broader permissions or claim that a group has been tested against your account. Unknown operations are reported as unresolved instead of guessed.

## Connect an MCP client

```json
{
  "mcpServers": {
    "cloudflare-token-scope-planner": {
      "url": "https://cloudflare-token-scope-planner.defcronyke.workers.dev/mcp"
    }
  }
}
```

Start with the free `preview_operation` tool. For multiple endpoints, call `plan_batch`. An unsigned paid call returns an x402 payment quote.

## HTTP API

```sh
curl -sS https://cloudflare-token-scope-planner.defcronyke.workers.dev/example
```

Paid batch request:

```json
{
  "operations": [
    { "method": "GET", "path": "/accounts/{account_id}/workers/scripts" },
    { "method": "GET", "path": "/accounts/{account_id}/d1/database" }
  ]
}
```

Send the JSON to `POST /v1/plan` with an x402 V2 client. The OpenAPI document and `/.well-known/x402` expose the request schema and current price.

## Payment options

The automated endpoint accepts x402 USDC on Base to `0x8CDcbCAC0453b1e94aFf0DDB552d409fea6b7F9F`. For a manual BTC, Interac e-Transfer, PayPal, or other EVM asset payment, contact `jeremy@jeremycarter.ca` before sending so the amount and delivery can be arranged. The service cannot automatically verify or fulfill those manual payments. Stripe Checkout is not configured until the SaladFinder Stripe connection is reauthorized and its production credentials can be configured.

The source includes `POST /v1/stripe-checkout` for one-time C$0.50 Checkout Sessions and verifies payment directly with Stripe before returning a report. Configure `STRIPE_SECRET_KEY` as a Cloudflare Worker secret using the SaladFinder Stripe account. The Stripe connection needs reauthentication before the account-specific integration can be configured or exercised.

## Data source and limitations

`src/operation-index.json` is a compact snapshot of the operation paths, methods, summaries, and `x-api-token-group` values from Cloudflare's public [API schema](https://github.com/cloudflare/api-schemas). It was generated on 2026-12-06 and includes **3,244 operations** with permission metadata. Cloudflare changes its API and permissions; refresh the snapshot before release when current permission requirements matter.

Cloudflare's accepted groups are alternatives for an API operation, not proof that a particular token is valid. Resource scope, account plan, account-specific permission availability, and Cloudflare's current validation rules still apply. This tool is a planning aid; review the final token permissions in Cloudflare before creating or using a token.

## Development

```sh
npm ci
npm test
npm run build
```

Set `PAY_TO` in the Cloudflare Worker environment to the seller's EVM address before deployment. No database, external paid API, or paid model is required. The only runtime payment dependency is PayAI's x402 facilitator.

## License

Project source is MIT licensed. Cloudflare API schema metadata is attributed to Cloudflare and remains subject to the upstream repository's license.
