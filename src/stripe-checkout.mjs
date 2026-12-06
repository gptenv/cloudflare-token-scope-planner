import { normalizeOperation, planOperations } from './planner.mjs';

const CAD_AMOUNT_CENTS = 50;
const json = value => JSON.stringify(value);
const b64url = value => {
  const bytes = new TextEncoder().encode(value);
  const binary = Array.from(bytes, byte => String.fromCharCode(byte)).join('');
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
};
const fromB64url = value => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  return new TextDecoder().decode(Uint8Array.from(binary, character => character.charCodeAt(0)));
};
const sha256 = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))), byte => byte.toString(16).padStart(2, '0')).join('');

export async function createStripeCheckout({ input, origin, secretKey, fetcher = fetch }) {
  if (!secretKey) throw new Error('Stripe Checkout is not configured.');
  if (!Array.isArray(input?.operations) || input.operations.length < 1 || input.operations.length > 25) {
    throw new Error('Provide between 1 and 25 Cloudflare API operations.');
  }
  const operations = input.operations.map(normalizeOperation);
  const report = planOperations(operations);
  const canonical = json(operations);
  const digest = await sha256(canonical);
  const payload = b64url(canonical);
  if (payload.length > 1800) throw new Error('This plan is too large for Stripe’s stateless return URL. Use x402 or split the batch.');
  const form = new URLSearchParams({
    mode: 'payment',
    'line_items[0][price_data][currency]': 'cad',
    'line_items[0][price_data][unit_amount]': String(CAD_AMOUNT_CENTS),
    'line_items[0][price_data][product_data][name]': 'Cloudflare API Permission Plan',
    'line_items[0][quantity]': '1',
    'metadata[policy_plan_hash]': digest,
    success_url: `${origin}/stripe/success?session_id={CHECKOUT_SESSION_ID}&plan=${payload}`,
    cancel_url: `${origin}/?checkout=cancelled`,
  });
  const response = await fetcher('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  });
  const session = await response.json();
  if (!response.ok || typeof session.url !== 'string' || !/^https:\/\/checkout\.stripe\.com\//.test(session.url)) {
    throw new Error('Stripe could not create a Checkout Session.');
  }
  return { checkout_url: session.url, session_id: session.id, currency: 'cad', amount_cents: CAD_AMOUNT_CENTS };
}

export async function retrievePaidStripePlan({ sessionId, encodedPlan, secretKey, fetcher = fetch }) {
  if (!secretKey) throw new Error('Stripe Checkout is not configured.');
  if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId ?? '') || !encodedPlan || encodedPlan.length > 1800) {
    throw new Error('Invalid Checkout return details.');
  }
  let operations;
  try {
    operations = JSON.parse(fromB64url(encodedPlan));
  } catch { throw new Error('Invalid plan data.'); }
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 25) throw new Error('Invalid plan data.');
  operations = operations.map(normalizeOperation);
  const digest = await sha256(json(operations));
  const response = await fetcher(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  const session = await response.json();
  if (!response.ok) throw new Error('Stripe could not verify this Checkout Session.');
  if (session.id !== sessionId || session.status !== 'complete' || session.payment_status !== 'paid' ||
      session.currency !== 'cad' || session.amount_total !== CAD_AMOUNT_CENTS ||
      session.metadata?.policy_plan_hash !== digest) {
    throw new Error('This Checkout Session is unpaid or does not match the requested plan.');
  }
  return planOperations(operations);
}
