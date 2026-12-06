import index from './operation-index.json' with { type: 'json' };

const lookup = new Map(index.operations.map(operation => [`${operation.method} ${operation.path}`, operation]));

export function normalizeOperation(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Each operation must be an object.');
  const method = String(input.method ?? '').trim().toUpperCase();
  if (!/^[A-Z]{3,10}$/.test(method)) throw new Error('Use an HTTP method such as GET, POST, PUT, PATCH, or DELETE.');
  let path = String(input.path ?? '').trim();
  if (!path || path.length > 512 || /[?#\\\s]/.test(path)) throw new Error('Use a Cloudflare API path without a query string.');
  path = path.replace(/^https?:\/\/api\.cloudflare\.com\/client\/v4/i, '').replace(/^\/client\/v4/i, '');
  if (!path.startsWith('/')) path = '/' + path;
  return { method, path };
}

export function planOperations(inputs) {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 25) {
    throw new Error('Provide between 1 and 25 Cloudflare API operations.');
  }
  const operations = inputs.map(input => {
    const normalized = normalizeOperation(input);
    const source = lookup.get(`${normalized.method} ${normalized.path}`);
    if (!source) return { ...normalized, supported: false, permission_groups: [], note: 'No exact operation with permission metadata was found in this snapshot. Do not guess a permission.' };
    return {
      ...normalized,
      supported: true,
      operation_id: source.operation_id,
      summary: source.summary,
      permission_groups: source.permission_groups,
      note: 'Cloudflare OpenAPI x-api-token-group lists accepted permission groups for this operation. Choose at least one accepted group.'
    };
  });
  const uniqueGroups = [...new Set(operations.flatMap(operation => operation.permission_groups))].sort();
  return {
    source: index.source,
    snapshot_date: index.snapshot_date,
    supported_operation_count: operations.filter(operation => operation.supported).length,
    unresolved_operation_count: operations.filter(operation => !operation.supported).length,
    operations,
    permission_group_catalog: uniqueGroups,
    privacy: 'Requests are processed in memory. API tokens, account IDs, zone IDs, and request bodies are not stored or sent to Cloudflare.',
    caveat: 'This report maps documented permission alternatives. It does not create, test, or validate a token, and Cloudflare may change the API or permission catalog after this snapshot.'
  };
}

export function previewOperation(input) {
  const result = planOperations([input]);
  return { ...result, trial: 'One operation preview. Batch plans of up to 25 operations are available through the paid plan tool.' };
}

export { index as operationIndex };
