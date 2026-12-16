import {
  distanceToPathMeters,
  evaluateOpeningHours,
  findSafeHavens,
  findSafeHavensForRoute,
  haversineMeters,
  mapOsmPlaceType,
  SafeHavenProviderUnavailable,
  sampleRoutePoints,
} from '../src/services/safeHavenService';

const PUNE_ORIGIN = { lat: 18.5204, lng: 73.8567 };

describe('safe haven helpers', () => {
  test('calculates distance between nearby points', () => {
    const distance = haversineMeters(PUNE_ORIGIN, { lat: 18.5210, lng: 73.8575 });
    expect(distance).toBeGreaterThan(100);
    expect(distance).toBeLessThan(120);
  });

  test('maps OpenStreetMap tags to hospital, police, and public categories', () => {
    expect(mapOsmPlaceType({ amenity: 'hospital' })).toBe('hospital');
    expect(mapOsmPlaceType({ amenity: 'clinic' })).toBe('hospital');
    expect(mapOsmPlaceType({ amenity: 'police' })).toBe('police');
    expect(mapOsmPlaceType({ amenity: 'fire_station' })).toBe('police');
    expect(mapOsmPlaceType({ amenity: 'library' })).toBe('public');
    expect(mapOsmPlaceType({ railway: 'station' })).toBe('public');
    expect(mapOsmPlaceType({ amenity: 'cafe' })).toBeNull();
  });

  test('evaluates opening hours conservatively without inventing unknown statuses', () => {
    const wedMorning = new Date(2026, 11, 16, 10, 30); // Wed 10:30 local
    const sunNight = new Date(2026, 11, 20, 22, 0); // Sun 22:00 local

    expect(evaluateOpeningHours('24/7', sunNight)).toBe(true);
    expect(evaluateOpeningHours('Mo-Fr 08:00-20:00', wedMorning)).toBe(true);
    expect(evaluateOpeningHours('Mo-Fr 08:00-20:00; Su off', sunNight)).toBe(false);
    expect(evaluateOpeningHours('sunrise-sunset', wedMorning)).toBeUndefined();
    expect(evaluateOpeningHours(undefined, wedMorning)).toBeUndefined();
  });
});

describe('findSafeHavens with OpenStreetMap', () => {
  test('parses Overpass nodes and way centers sorted by distance', async () => {
    const fetchImpl = jest.fn(async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'way',
              id: 201,
              center: { lat: 18.523, lon: 73.859 },
              tags: { name: 'City Police Station', amenity: 'police', opening_hours: '24/7' },
            },
            {
              type: 'node',
              id: 101,
              lat: 18.521,
              lon: 73.857,
              tags: { name: 'Central Hospital', amenity: 'hospital' },
            },
            {
              type: 'node',
              id: 102,
              lat: 18.521,
              lon: 73.857,
              tags: { amenity: 'hospital' }, // unnamed, should be skipped
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const places = await findSafeHavens(PUNE_ORIGIN, 5000, fetchImpl);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(places).toHaveLength(2);
    expect(places[0]).toMatchObject({
      name: 'Central Hospital',
      type: 'hospital',
    });
    expect(places[0].openNow).toBeUndefined();
    expect(places[1]).toMatchObject({
      name: 'City Police Station',
      type: 'police',
      openNow: true,
      hours: '24/7',
    });
    expect(places[0].distanceM).toBeLessThan(places[1].distanceM);
  });

  test('falls back to Nominatim when Overpass returns 502', async () => {
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('overpass')) {
        return new Response('Busy', { status: 502 });
      }
      if (url.includes('q=hospital')) {
        return new Response(
          JSON.stringify([
            {
              osm_type: 'way',
              osm_id: 1,
              name: 'Kamla Nehru Hospital',
              category: 'amenity',
              type: 'hospital',
              lat: '18.5228',
              lon: '73.8620',
              extratags: { opening_hours: '24/7' },
            },
            {
              osm_type: 'node',
              osm_id: 2,
              name: 'Hospital Road Cafe',
              category: 'amenity',
              type: 'cafe',
              lat: '18.5210',
              lon: '73.8570',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    const places = await findSafeHavens(PUNE_ORIGIN, 5000, fetchImpl);

    expect(places).toHaveLength(1);
    expect(places[0]).toMatchObject({
      name: 'Kamla Nehru Hospital',
      type: 'hospital',
      openNow: true,
      hours: '24/7',
    });
  });

  test('throws SafeHavenProviderUnavailable when all OpenStreetMap providers fail', async () => {
    const fetchImpl = jest.fn(async () => new Response('Unavailable', { status: 503 })) as unknown as typeof fetch;

    await expect(findSafeHavens(PUNE_ORIGIN, 5000, fetchImpl)).rejects.toBeInstanceOf(
      SafeHavenProviderUnavailable,
    );
  });
});

describe('findSafeHavensForRoute', () => {
  const routePath = [
    { lat: 18.5286, lng: 73.8744 },
    { lat: 18.5204, lng: 73.8600 },
    { lat: 18.5120, lng: 73.8480 },
  ];

  test('computes shortest distance to a route polyline and samples spaced waypoints', () => {
    expect(distanceToPathMeters({ lat: 18.5204, lng: 73.8600 }, routePath)).toBeLessThan(1);
    expect(distanceToPathMeters({ lat: 18.5500, lng: 73.9000 }, routePath)).toBeGreaterThan(3000);

    const sampled = sampleRoutePoints(routePath, 1000, 5);
    expect(sampled[0]).toEqual(routePath[0]);
    expect(sampled[sampled.length - 1]).toEqual(routePath[routePath.length - 1]);
  });

  test('filters places to corridor around selected route and sorts by distance to route', async () => {
    const fetchImpl = jest.fn(async () =>
      new Response(
        JSON.stringify({
          elements: [
            {
              type: 'node',
              id: 1,
              lat: 18.5120,
              lon: 73.8480,
              tags: { name: 'Destination Police Post', amenity: 'police' },
            },
            {
              type: 'node',
              id: 2,
              lat: 18.5210,
              lon: 73.8610,
              tags: { name: 'Midroute Hospital', amenity: 'hospital', opening_hours: '24/7' },
            },
            {
              type: 'node',
              id: 3,
              lat: 18.5600,
              lon: 73.9100,
              tags: { name: 'Far Off-Route Hospital', amenity: 'hospital' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    const places = await findSafeHavensForRoute(routePath, 1000, fetchImpl);

    expect(places.map((p) => p.name)).toEqual([
      'Destination Police Post',
      'Midroute Hospital',
    ]);
    expect(places[0].distanceM).toBeLessThan(places[1].distanceM);
    expect(places[1].openNow).toBe(true);
  });
});
