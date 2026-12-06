import assert from 'node:assert/strict';
import test from 'node:test';

test('Edge archive uses the authenticated actor, bounded private transport, and no links or content for Staff', async () => {
  const manager = '00000000-0000-4000-8000-000000000011';
  const staff = '00000000-0000-4000-8000-000000000012';
  const lead = '00000000-0000-4000-8000-000000000013';
  const archive = '00000000-0000-4000-8000-000000000014';
  const request = '00000000-0000-4000-8000-000000000015';
  const storageObject = '00000000-0000-4000-8000-000000000016';
  const api = 'http://127.0.0.1:29181', origin = 'http://127.0.0.1:29182';
  const anon = 'fixture-public-auth-only-key', service = 'fixture-server-only-capability';
  const values = { SUPABASE_URL: api, SUPABASE_ANON_KEY: anon, SUPABASE_SERVICE_ROLE_KEY: service,
    PALMSTEAD_QUOTATION_ARCHIVE_ORIGIN: origin };
  const tokens = { manager: 'fixture.manager.auth-token', staff: 'fixture.staff.auth-token' };
  const pdf = new TextEncoder().encode('%PDF-1.4\nfictional management quote\n');
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', pdf)).toString('hex');
  const record = { archive_id: archive, lead_id: lead, version_no: 1, archived_at: '2026-12-06T09:12:00Z',
    source_lead_version: 4, content_sha256: digest, byte_length: pdf.length };
  let handler, object = null, writes = 0, reads = 0, bucketCreated = false, incompatibleBucket = false, quotaFull = false;
  const originalFetch = globalThis.fetch;
  const originalDeno = globalThis.Deno;
  try {
    globalThis.Deno = { serve: cb => {handler = cb; }, env: { get: key => values[key] } };
    globalThis.fetch = async (url, options) => {
      const u = new URL(url);
      assert.equal(u.origin, api);
      assert.equal(options.redirect, 'error');
      assert.equal(options.cache, 'no-store');
      const headers = new Headers(options.headers);
      if (u.pathname === '/auth/v1/user') {
        assert.equal(headers.get('apikey'), anon);
        const token = headers.get('authorization');
        if (token === 'Bearer ' + tokens.manager) return Response.json({id:manager});
        if (token === 'Bearer ' + tokens.staff) return Response.json({id:staff});
        return Response.json({}, {status:401});
      }
      assert.equal(headers.get('apikey'), service);
      assert.equal(headers.get('authorization'), 'Bearer ' + service);
      if (u.pathname.startsWith('/rest/v1/rpc/')) {
        const input = JSON.parse(options.body);
        const actor = input.p_expected_actor_id ?? input.p_actor_id;
        assert.equal(input.p_lead_id, lead);
        if (actor === staff) return Response.json({code:'42501'}, {status:403});
        assert.equal(actor, manager);
        if (u.pathname.endsWith('reserve_pipeline_quotation_original')) {
          assert.equal(input.p_request_id, request);
          if (quotaFull) return Response.json({code:'54000'}, {status:400});
          return Response.json([{archive_id: archive}]);
        }
        assert.equal(input.p_archive_id, archive);
        if (u.pathname.endsWith('commit_pipeline_quotation_original')) {
          assert.equal(input.p_readback_sha256, digest);
          assert.equal(input.p_readback_bytes, pdf.length);
          return Response.json([record]);
        }
        assert.ok(u.pathname.endsWith('lookup_pipeline_quotation_object'));
        return Response.json([{...record, storage_object_id:storageObject}]);
      }
      if (u.pathname === '/storage/v1/bucket/pipeline-quotation-originals') {
        return bucketCreated ? Response.json({id:'pipeline-quotation-originals',public:incompatibleBucket,
          file_size_limit:2097152,allowed_mime_types:['application/pdf']}) :
          Response.json({code:'NoSuchBucket'}, {status:404});
      }
      if (u.pathname === '/storage/v1/bucket') {
        assert.equal(options.method,'POST');
        assert.equal(JSON.parse(options.body).public,false);
        bucketCreated=true;
        return Response.json({});
      }
      assert.equal(u.pathname, `/storage/v1/object/pipeline-quotation-originals/${lead}/${archive}.pdf`);
      if (options.method === 'POST') {
        assert.equal(headers.get('x-upsert'), 'false');
        if (object) return new Response(null, {status:409});
        object = new Uint8Array(options.body);
        writes++;
        return new Response(null, {status:200});
      }
      assert.ok(u.searchParams.get('cacheNonce'));
      reads++;
      return new Response(object, {headers:{'content-type':'application/pdf'}});
    };
    await import('../supabase/functions/private-quotation-original/handler.mjs');
    const call = (actor, body, requestOrigin=origin) => handler(new Request(api+'/functions/v1/private-quotation-original',{
      method:'POST', headers:{origin:requestOrigin, authorization:'Bearer '+tokens[actor], 'content-type':'application/json'},
      body:JSON.stringify(body)
    }));
    const save = {operation:'save',lead_id:lead,actor_id:manager,expected_owner:'fixture-owned',source_lead_version:4,
      request_id:request,pdf_base64:Buffer.from(pdf).toString('base64'),sha256:digest};
    const read = {operation:'read',lead_id:lead,archive_id:archive};
    assert.equal((await call('manager', read, 'http://127.0.0.1:29199')).status,403);
    assert.equal((await call('staff', {...save, actor_id:staff})).status,403);
    assert.equal((await call('staff', read)).status,403);
    assert.equal(writes,0);
    assert.equal(reads,0);
    assert.equal(bucketCreated,false);
    quotaFull = true;
    assert.equal((await call('manager', save)).status,409);
    assert.equal(writes,0);
    quotaFull = false;
    const saved = await call('manager', save);
    assert.equal(saved.status,200);
    assert.equal(saved.headers.get('cache-control'),'no-store');
    assert.deepEqual(await saved.json(),[record]);
    assert.equal((await call('manager',save)).status,200);
    assert.equal(writes,1);
    incompatibleBucket=true;
    assert.equal((await call('manager',save)).status,503);
    assert.equal(writes,1);
    assert.equal((await call('staff',read)).status,403);
    const verified = await call('manager',read);
    const [file] = await verified.json();
    assert.deepEqual(Buffer.from(file.pdf_base64,'base64'),Buffer.from(pdf));
    assert.equal(file.storage_object_id,undefined);
    assert.equal(file.url,undefined);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalDeno === undefined) delete globalThis.Deno; else globalThis.Deno = originalDeno;
  }
});
