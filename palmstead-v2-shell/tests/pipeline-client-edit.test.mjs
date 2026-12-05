import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { clientEditPatch, startClientEdit } from '../src/webnext/features/pipeline/lib/clientEdit.ts';

const v4 = { id: 'fictional', name: 'Example client', contact: 'old-number', smsOptOut: false, version: 4 };
const v5 = { ...v4, contact: 'new-number', smsOptOut: true, version: 5 };

test('a name-only change never includes the contact and retains the draft version', () => {
  const draft = startClientEdit(v4);
  assert.deepEqual(clientEditPatch({ ...draft, name: ' Corrected name ' }), { name: 'Corrected name', expectedVersion: 4 });
  assert.equal(v5.contact, 'new-number');
});

test('an intentional contact edit, including clearing, writes only contact', () => {
  const draft = startClientEdit(v5);
  assert.deepEqual(clientEditPatch({ ...draft, contact: '' }), { contact: '', expectedVersion: 5 });
  assert.deepEqual(clientEditPatch({ ...draft, contact: ' replacement ' }), { contact: 'replacement', expectedVersion: 5 });
});

test('unchanged fields and whitespace-only differences cause no write', () => {
  assert.equal(clientEditPatch({ ...startClientEdit(v5), name: ' Example client ' }), null);
});

test('warm register data is an explicitly unverified first frame, then current contact and preference arrive together', async () => {
  const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  let read;
  const observer = new QueryObserver(qc, {
    queryKey: ['lead', 'fictional'],
    placeholderData: () => v4,
    queryFn: () => new Promise((resolve) => { read = resolve; }),
  });
  const stop = observer.subscribe(() => {});
  assert.equal(observer.getCurrentResult().isPlaceholderData, true);
  assert.equal(observer.getCurrentResult().isFetching, true);
  read(v5);
  await observer.refetch();
  const latest = observer.getCurrentResult();
  assert.equal(latest.isPlaceholderData, false);
  assert.equal(latest.data.smsOptOut, true);
  assert.equal(startClientEdit(latest.data).contact, 'new-number');
  stop();
  qc.clear();
});
