import assert from 'node:assert/strict';
import test from 'node:test';
import { ConversationSaveRejected, ConversationSaveUnconfirmed, isConversation, saveConversationOnce, verifyConversation } from '../src/webnext/features/pipeline/lib/leadConversation.ts';

const draft = { lead_id: 'lead-a', author_key: 'staff-a', channel: 'call', body: 'Fictional discussion', next_action: null, next_action_date: null };
const first = { ...draft, id: 'note-a', created_at: '2026-12-06T09:41:00+00:00' };

test('only exact client, author, draft and server timestamp confirm a saved conversation', () => {
  assert.equal(isConversation(first), true);
  assert.equal(verifyConversation(first, draft, first.id), true);
  for (const row of [{...first, lead_id:'b'}, {...first, body:'different'}, {...first, author_key:'staff-b'}, {...first, created_at:'no timestamp'}]) {
    assert.equal(verifyConversation(row, draft, first.id), false);
  }
  assert.equal(isConversation({ ...first, channel: 'invalid' }), false);
  assert.equal(isConversation(null), false);
});

test('a committed write with lost response resolves by reading the same ID', async () => {
  const existing = await saveConversationOnce({ id: first.id, draft,
    write: async () => { throw new Error('Synthetic network interruption'); },
    lookup: async () => first,
  });
  assert.equal(existing, first);
});

test('explicit rejection stays rejected, while missing or mismatched readback remains unconfirmed', async () => {
  await assert.rejects(saveConversationOnce({ id: first.id, draft,
    write: async () => { throw new ConversationSaveRejected(); },
    lookup: async () => { assert.fail('permission rejection should not read'); },
  }), ConversationSaveRejected);
  await assert.rejects(saveConversationOnce({ id: first.id, draft,
    write: async () => null, lookup: async () => ({ ...first, lead_id: 'lead-b' }),
  }), ConversationSaveUnconfirmed);
});
