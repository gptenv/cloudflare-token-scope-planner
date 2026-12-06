import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOperation, planOperations, previewOperation, operationIndex } from '../src/planner.mjs';

test('operation index includes the Cloudflare permission metadata snapshot', () => {
  assert.equal(operationIndex.snapshot_date, '2026-12-06');
  assert.ok(operationIndex.operations.length > 3000);
});

test('normalizes Cloudflare API URLs and client/v4 paths', () => {
  assert.deepEqual(normalizeOperation({ method: ' get ', path: 'https://api.cloudflare.com/client/v4/accounts/{account_id}/workers/scripts' }), {
    method: 'GET', path: '/accounts/{account_id}/workers/scripts',
  });
  assert.deepEqual(normalizeOperation({ method: 'post', path: '/client/v4/accounts/{account_id}/d1/database' }), {
    method: 'POST', path: '/accounts/{account_id}/d1/database',
  });
});

test('maps exact API method and path to documented accepted permission groups', () => {
  const report = planOperations([
    { method: 'GET', path: '/accounts/{account_id}/workers/scripts' },
    { method: 'GET', path: '/accounts/{account_id}/d1/database' },
  ]);
  assert.equal(report.supported_operation_count, 2);
  assert.equal(report.unresolved_operation_count, 0);
  assert.ok(report.operations[0].permission_groups.includes('Workers Scripts Read'));
  assert.ok(report.operations[1].permission_groups.includes('D1 Read'));
  assert.ok(report.permission_group_catalog.includes('D1 Read'));
});

test('does not guess a permission group for unsupported API operations', () => {
  const report = planOperations([{ method: 'GET', path: '/accounts/{account_id}/not-a-real-endpoint' }]);
  assert.equal(report.unresolved_operation_count, 1);
  assert.deepEqual(report.operations[0].permission_groups, []);
  assert.match(report.operations[0].note, /Do not guess/);
});

test('free preview is restricted to one operation and labels the trial', () => {
  const report = previewOperation({ method: 'GET', path: '/accounts/{account_id}/workers/scripts' });
  assert.equal(report.operations.length, 1);
  assert.match(report.trial, /One operation preview/);
});

test('rejects malformed paths, methods and oversized batches', () => {
  assert.throws(() => normalizeOperation({ method: 'GET', path: '/zones?name=example.com' }), /without a query string/);
  assert.throws(() => normalizeOperation({ method: '', path: '/zones' }), /HTTP method/);
  assert.throws(() => planOperations([]), /between 1 and 25/);
  assert.throws(() => planOperations(Array.from({ length: 26 }, () => ({ method: 'GET', path: '/zones' }))), /between 1 and 25/);
});
