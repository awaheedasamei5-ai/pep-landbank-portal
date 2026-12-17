import test from 'node:test';
import assert from 'node:assert/strict';
import { contractDraftReference } from '../src/webnext/features/contracts/lib/contractDraftReference.ts';

test('a private draft has the same short reference anywhere its ID is used', () => {
  const id = 'aaaaaaaa-bbbb-4ccc-8ddd-e1a2b3c4d5e6';
  assert.equal(contractDraftReference(id), 'D-A2B3C4D5E6');
  assert.equal(contractDraftReference(id.toUpperCase()), contractDraftReference(id));
  assert.notEqual(contractDraftReference(id), contractDraftReference(id.replace(/6$/, '7')));
});
test('earlier or malformed IDs are not displayed as draft references', () => {
  for (const value of ['', 'earlier-42', 'https://example.test/', 'aaaaaaaa-bbbb-4ccc-8ddd-e1a2b3c4d5e6x']) {
    assert.equal(contractDraftReference(value), null);
  }
});
