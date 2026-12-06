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
