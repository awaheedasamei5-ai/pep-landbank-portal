// Rollout candidate. Do not deploy or enable until isolated Auth,
// Storage, endpoint, and retention gates have been verified.
import { bucket, maxRequest, StorageSaveFailure, readBounded, saveVerifiedQuotation, readVerifiedQuotation } from './quotation-original-storage-protocol.mjs';

Deno.serve(async (request) => {
  const configuredOrigin = Deno.env.get('PALMSTEAD_QUOTATION_ARCHIVE_ORIGIN');
  const origin = request.headers.get('origin');
  const cors = { 'access-control-allow-origin': configuredOrigin ?? 'null', 'vary': 'origin',
    'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info', 'access-control-allow-methods': 'POST, OPTIONS' };
  const send = (body, status) => Response.json(body, { status, headers: { ...cors, 'cache-control': 'no-store' } });
  if (!configuredOrigin || origin !== configuredOrigin) return send({ error: 'Archive unavailable' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const url = Deno.env.get('SUPABASE_URL');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  const service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anon || !service) return send({ error: 'Archive unavailable' }, 503);
  if (request.method !== 'POST' || !request.headers.get('content-type')?.startsWith('application/json')) {
    return send({ error: 'Archive unavailable' }, 405);
  }
  const auth = request.headers.get('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._-]{16,8192}$/.test(auth)) return send({ error: 'Archive unavailable' }, 403);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(16000)]);
  async function ask(path, key, authorization, options = {}) {
    return fetch(new URL(path, url), {
      ...options, redirect: 'error', signal, cache: 'no-store',
      headers: { ...options.headers, apikey: key, authorization, 'cache-control': 'no-store' },
    });
  }
  async function rpc(name, body, privileged = false) {
    const response = await ask('/rest/v1/rpc/' + name, privileged ? service : anon, privileged ? 'Bearer ' + service : auth,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok || !Array.isArray(data)) {
      throw new StorageSaveFailure(data?.code === '42501' ? 403 : data?.code === '22023' ? 422 : data?.code === '54000' ? 409 : 503);
    }
    return data;
  }
  try {
    const user = await ask('/auth/v1/user', anon, auth);
    if (!user.ok) throw new StorageSaveFailure(403);
    const actor = (await user.json()).id;
    let payload;
    try { payload = JSON.parse(new TextDecoder().decode(await readBounded(request.body, maxRequest, signal))); }
    catch { throw new StorageSaveFailure(422); }
    const transport = {
      reserve: body => rpc('reserve_pipeline_quotation_original', body, true),
      async insertOnly(path, bytes) {
        const result = await ask(`/storage/v1/object/${bucket}/${path}`, service, 'Bearer ' + service,
          { method: 'POST', headers: { 'content-type': 'application/pdf', 'x-upsert': 'false' }, body: bytes });
        await result.body?.cancel();
        if (!result.ok) throw new StorageSaveFailure(503);
      },
      async freshRead(path) {
        const result = await ask(`/storage/v1/object/${bucket}/${path}?cacheNonce=${crypto.randomUUID()}`, service, 'Bearer ' + service);
        if (!result.ok) {
          await result.body?.cancel();
          throw new StorageSaveFailure(503);
        }
        return result.body;
      },
      commit: body => rpc('commit_pipeline_quotation_original', body, true),
      lookup: body => rpc('lookup_pipeline_quotation_object', body, true),
    };
    if (payload?.operation === 'read') return send(await readVerifiedQuotation(payload, actor, transport, signal), 200);
    if (payload?.operation !== 'save') throw new StorageSaveFailure(422);
    return send(await saveVerifiedQuotation(payload, actor, transport, signal), 200);
  } catch (failure) {
    return send({ error: 'Archive could not be confirmed' }, failure instanceof StorageSaveFailure ? failure.status : 503);
  }
});
