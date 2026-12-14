import {
  completeRequestPage,
  REQUEST_PAGE_SIZE,
} from "../src/app/(main)/dashboard/finance/_components/finance-request-page.ts";
import assert from "node:assert/strict";
import test from "node:test";

const rows = (count) => Array.from({ length: count }, (_, id) => ({ id }));

test("request pages expose the exact RLS-scoped total through the final page", () => {
  const first = completeRequestPage({ data: rows(REQUEST_PAGE_SIZE), count: 27, error: null }, 0);
  const last = completeRequestPage({ data: rows(2), count: 27, error: null }, 1);
  assert.equal(first.count, 27);
  assert.equal(first.pages, 2);
  assert.equal(last.rows.length, 2);
  assert.equal(last.pages, 2);
  assert.deepEqual(completeRequestPage({ data: [], count: 0, error: null }, 0), { rows: [], count: 0, pages: 1 });
});

test("an unverified, truncated or out-of-range page is never shown as the full register", () => {
  assert.throws(() => completeRequestPage({ data: rows(24), count: 27, error: null }, 0), /incomplete page/);
  assert.throws(() => completeRequestPage({ data: [], count: 27, error: null }, 2), /incomplete page/);
  assert.throws(() => completeRequestPage({ data: rows(25), count: null, error: null }, 0), /could not verify/);
  assert.throws(
    () => completeRequestPage({ data: rows(25), count: 25, error: Error("offline") }, 0),
    /could not verify/,
  );
});
