// One destination plus at most three intermediate waypoints in mobile browsers.
// https://developers.google.com/maps/documentation/urls/get-started#directions-action
export const HOME_BANNER_ROUTE_LIMIT = 4;

export type HomeRouteStop = {
  id: string;
  lat: number | null;
  lng: number | null;
};

function hasCoordinates(stop: HomeRouteStop): boolean {
  return typeof stop.lat === "number" && Number.isFinite(stop.lat) && Math.abs(stop.lat) <= 90
    && typeof stop.lng === "number" && Number.isFinite(stop.lng) && Math.abs(stop.lng) <= 180;
}

export function homeBannerRouteUrl(stops: readonly HomeRouteStop[]): string | null {
  // Never silently discard an unavailable stop or exceed the portable limit.
  if (!stops.length || stops.length > HOME_BANNER_ROUTE_LIMIT
    || new Set(stops.map((stop) => stop.id)).size !== stops.length
    || stops.some((stop) => !hasCoordinates(stop))) return null;

  const coordinate = (stop: HomeRouteStop) => `${stop.lat},${stop.lng}`;
  const parameters = new URLSearchParams({
    api: "1",
    travelmode: "driving",
    dir_action: "navigate",
    destination: coordinate(stops[stops.length - 1]),
  });
  if (stops.length > 1) parameters.set("waypoints", stops.slice(0, -1).map(coordinate).join("|"));
  // Do not include names, IDs, staff or client location, or a tracked origin.
  return `https://www.google.com/maps/dir/?${parameters}`;
}
