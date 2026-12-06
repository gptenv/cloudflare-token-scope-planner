import test from 'node:test';
import assert from 'node:assert/strict';
import { createStripeCheckout, retrievePaidStripePlan } from '../src/stripe-checkout.mjs';

const input = { operations: [{ method: 'GET', path: '/accounts/{account_id}/workers/scripts' }] };

test('creates a C$0.50 Stripe Checkout Session without storing plan data server-side', async () => {
  let submitted;
  const session = await createStripeCheckout({ input, origin: 'https://worker.test', secretKey: 'sk_test_example', fetcher: async (url, options) => {
    submitted = { url, options };
    return Response.json({ id: 'cs_test_abc123', url: 'https://checkout.stripe.com/c/pay/cs_test_abc123' });
  } });
  const form = new URLSearchParams(submitted.options.body);
  assert.equal(submitted.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(submitted.options.headers.Authorization, 'Bearer sk_test_example');
  assert.equal(form.get('line_items[0][price_data][currency]'), 'cad');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '50');
  assert.equal(session.amount_cents, 50);
  assert.equal(session.currency, 'cad');
  assert.match(form.get('success_url'), /\/stripe\/success\?session_id=\{CHECKOUT_SESSION_ID\}&plan=/);
});

test('returns the plan only after Stripe confirms paid amount, currency and matching plan hash', async () => {
  let metadata;
  let encodedPlan;
  await createStripeCheckout({ input, origin: 'https://worker.test', secretKey: 'sk_test_example', fetcher: async (_url, options) => {
    metadata = new URLSearchParams(options.body).get('metadata[policy_plan_hash]');
    encodedPlan = new URL(new URLSearchParams(options.body).get('success_url')).searchParams.get('plan');
    return Response.json({ id: 'cs_test_abc123', url: 'https://checkout.stripe.com/c/pay/cs_test_abc123' });
  } });
  let requested;
  const report = await retrievePaidStripePlan({ sessionId: 'cs_test_abc123', encodedPlan, secretKey: 'sk_test_example', fetcher: async (url, options) => {
    requested = { url, options };
    return Response.json({ id: 'cs_test_abc123', status: 'complete', payment_status: 'paid', currency: 'cad', amount_total: 50, metadata: { policy_plan_hash: metadata } });
  } });
  assert.equal(report.supported_operation_count, 1);
  assert.equal(requested.url, 'https://api.stripe.com/v1/checkout/sessions/cs_test_abc123');
  assert.equal(requested.options.headers.Authorization, 'Bearer sk_test_example');
});

test('rejects unpaid or mismatched Checkout Sessions', async () => {
  let encodedPlan;
  await createStripeCheckout({ input, origin: 'https://worker.test', secretKey: 'sk_test_example', fetcher: async (_url, options) => {
    encodedPlan = new URL(new URLSearchParams(options.body).get('success_url')).searchParams.get('plan');
    return Response.json({ id: 'cs_test_abc123', url: 'https://checkout.stripe.com/c/pay/cs_test_abc123' });
  } });
  await assert.rejects(retrievePaidStripePlan({
    sessionId: 'cs_test_abc123', encodedPlan,
    secretKey: 'sk_test_example', fetcher: async () => Response.json({ id: 'cs_test_abc123', status: 'complete', payment_status: 'unpaid', currency: 'cad', amount_total: 50, metadata: { policy_plan_hash: 'wrong' } }),
  }), /unpaid or does not match/);
});

test('fails closed when Stripe credentials are unavailable', async () => {
  await assert.rejects(createStripeCheckout({ input, origin: 'https://worker.test' }), /not configured/);
});
