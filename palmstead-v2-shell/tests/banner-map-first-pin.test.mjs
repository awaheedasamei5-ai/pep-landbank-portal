import assert from "node:assert/strict";
import test from "node:test";
import { applyPendingBannerPin, locateBannerPin } from "../src/webnext/features/banners/lib/bannerMapView.ts";

const north = { id: "north", lat: 5.7, lng: .02 };
const south = { id: "south", lat: 5.6, lng: .04 };

test("a slow map moves once to the latest queued selection after its default fit", async () => {
  const events = [];
  const map = { setView: (...args) => events.push(args) };
  let doneLoading;
  const ready = new Promise((resolve) => { doneLoading = resolve; });
  let pending = locateBannerPin(null, north) ? null : north.id;
  assert.equal(applyPendingBannerPin(null, pending, north), "north");
  pending = locateBannerPin(null, south) ? null : south.id;
  const initialized = ready.then(() => {
    events.push("initial fit");
    pending = applyPendingBannerPin(map, pending, south);
  });
  assert.deepEqual(events, []);
  doneLoading();
  await initialized;
  assert.deepEqual(events, ["initial fit", [[5.6, .04], 15, { animate: false }]]);
  assert.equal(pending, null);
  assert.equal(applyPendingBannerPin(map, pending, south), null);
  assert.equal(events.length, 2);
});

test("a hidden or cleared selection does not move a map, including after filters recover", () => {
  const map = { setView() { assert.fail("Unexpected movement"); } };
  for (const selected of [undefined, north]) {
    const pending = applyPendingBannerPin(null, south.id, selected);
    assert.equal(pending, null);
    assert.equal(applyPendingBannerPin(map, pending, south), null);
  }
  assert.equal(locateBannerPin(map, { id: "unmapped", lat: null, lng: .04 }), false);
});

test("a ready map still navigates immediately", () => {
  let zoom;
  const map = { setView(_, nextZoom) { zoom = nextZoom; } };
  assert.equal(locateBannerPin(map, north), true);
  assert.equal(zoom, 15);
});
