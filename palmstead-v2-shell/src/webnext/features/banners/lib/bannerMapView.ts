import type { LeafletGlobal, LeafletMapInstance } from "./bannerLogic";

export const bannerTileUrl = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const bannerTileOptions = {
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  maxZoom: 19,
  keepBuffer: 1,
};

export function fitBannerPins(map: LeafletMapInstance, leaflet: LeafletGlobal, points: [number, number][]) {
  if (!points.length) return;
  if (points.length === 1) map.setView(points[0], 14, { animate: false });
  else map.fitBounds(leaflet.latLngBounds(points), { paddingTopLeft: [28, 28], paddingBottomRight: [70, 35], maxZoom: 15, animate: false });
}

export function zoomBannerMap(map: LeafletMapInstance | null, direction: -1 | 1) {
  if (direction === 1) map?.zoomIn(1, { animate: false });
  else map?.zoomOut(1, { animate: false });
}

type FocusablePin = { id: string; lat: number | null; lng: number | null };

export function locateBannerPin(map: LeafletMapInstance | null, pin: FocusablePin) {
  if (!map || pin.lat === null || pin.lng === null) return false;
  map.setView([pin.lat, pin.lng], 15, { animate: false });
  return true;
}

// A loading map consumes only the latest visible picker selection. Once applied,
// ordinary filter changes or zooming must not re-center the camera.
export function applyPendingBannerPin(
  map: LeafletMapInstance | null,
  pendingId: string | null,
  selected: FocusablePin | undefined,
) {
  if (!pendingId || selected?.id !== pendingId) return null;
  return locateBannerPin(map, selected) ? null : pendingId;
}
