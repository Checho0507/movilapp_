export type RoutePoint = {
  latitude: number;
  longitude: number;
};

type Coordinates = {
  lat: number;
  lng: number;
};

type OsrmResponse = {
  code?: unknown;
  routes?: Array<{
    distance?: unknown;
    duration?: unknown;
    geometry?: {
      coordinates?: unknown;
    };
  }>;
};

export type DrivingRoute = {
  coordinates: RoutePoint[];
  distanceMeters: number;
  durationSeconds: number;
};

export async function fetchDrivingRouteDetails(
  waypoints: Coordinates[],
  signal?: AbortSignal,
): Promise<DrivingRoute> {
  if (waypoints.length < 2) {
    throw new Error('A driving route requires at least two waypoints');
  }

  for (const point of waypoints) {
    if (
      !Number.isFinite(point.lat) || point.lat < -90 || point.lat > 90 ||
      !Number.isFinite(point.lng) || point.lng < -180 || point.lng > 180
    ) {
      throw new Error('Driving route received invalid waypoint coordinates');
    }
  }

  const coordinates = waypoints.map(({ lat, lng }) => `${lng},${lat}`).join(';');
  const url =
    `https://router.project-osrm.org/route/v1/driving/${coordinates}` +
    '?overview=full&geometries=geojson&steps=false';
  const response = await fetch(url, {
    headers: { 'User-Agent': 'MovilApp/1.0' },
    signal,
  });

  if (!response.ok) {
    throw new Error(`Route service returned HTTP ${response.status}`);
  }

  const result = (await response.json()) as OsrmResponse;
  const route = result.routes?.[0];
  const routeCoordinates = route?.geometry?.coordinates;
  if (
    result.code !== 'Ok' ||
    !Array.isArray(routeCoordinates) ||
    routeCoordinates.length < 2 ||
    typeof route?.distance !== 'number' ||
    !Number.isFinite(route.distance) ||
    typeof route.duration !== 'number' ||
    !Number.isFinite(route.duration)
  ) {
    throw new Error('Route service returned no usable route');
  }

  return {
    coordinates: routeCoordinates.map((coordinate) => {
      if (
        !Array.isArray(coordinate) ||
        typeof coordinate[0] !== 'number' ||
        typeof coordinate[1] !== 'number' ||
        !Number.isFinite(coordinate[0]) ||
        !Number.isFinite(coordinate[1])
      ) {
        throw new Error('Route service returned invalid coordinates');
      }
      return { latitude: coordinate[1], longitude: coordinate[0] };
    }),
    distanceMeters: route.distance,
    durationSeconds: route.duration,
  };
}

export async function fetchDrivingRoute(
  origin: Coordinates,
  destination: Coordinates,
  signal?: AbortSignal,
): Promise<RoutePoint[]> {
  const route = await fetchDrivingRouteDetails([origin, destination], signal);
  return route.coordinates;
}
