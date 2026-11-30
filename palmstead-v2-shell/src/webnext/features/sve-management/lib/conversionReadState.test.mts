import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversionReadState } from './conversionReadState.ts';

const empty = { status: 'success', fetchStatus: 'idle', data: [] } as const;
test('all successfully loaded empty lists are a valid empty report', () => {
  assert.equal(conversionReadState([empty, empty, empty, empty]), 'ready');
});
test('a partial, pending report is not rendered as empty or zero', () => {
  assert.equal(conversionReadState([empty, { status: 'pending', fetchStatus: 'fetching', data: undefined }]), 'loading');
});
test('failed refresh with remaining stale data is not displayed as current', () => {
  assert.equal(conversionReadState([empty, { status: 'error', fetchStatus: 'idle', data: [] }]), 'error');
});
test('a paused source is reported unavailable and can recover', () => {
  assert.equal(conversionReadState([empty, { status: 'pending', fetchStatus: 'paused', data: undefined }]), 'error');
  assert.equal(conversionReadState([empty, { ...empty, data: [1] }]), 'ready');
});
