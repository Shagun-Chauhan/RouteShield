import { databaseConfigured, query } from '../db/postgres';
import type { QueryResultRow } from 'pg';

export type GeoPoint = { lat: number; lng: number };
export type SafeHavenType = 'hospital' | 'police' | 'public';
export type SafeHaven = {
  name: string;
  type: SafeHavenType;
  location: GeoPoint;
  distanceM: number;
  openNow?: boolean;
  hours?: string;
};

export type OsmProviderMode = 'auto' | 'overpass' | 'nominatim';

export type OsmOptions = {
  provider?: OsmProviderMode;
  overpassUrl?: string;
  nominatimUrl?: string;
  userAgent?: string;
  overpassTimeoutMs?: number;
  nominatimTimeoutMs?: number;
};

export type BoundingBox = {
  south: number;
  north: number;
  west: number;
  east: number;
  latitudeDelta: number;
  longitudeDelta: number;
};

export class SafeHavenProviderUnavailable extends Error {
  constructor(message = 'Safe haven provider is unavailable') {
    super(message);
    this.name = 'SafeHavenProviderUnavailable';
  }
}

const EARTH_RADIUS_M = 6371000;
const MAX_RESULTS = 30;
const CACHE_TTL_MS = 15 * 60 * 1000;
const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const DEFAULT_NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const DEFAULT_USER_AGENT = 'RouteShield/0.1.0';

const HOSPITAL_AMENITIES = new Set(['hospital', 'clinic']);
const POLICE_AMENITIES = new Set(['police', 'fire_station']);
const PUBLIC_AMENITIES = new Set([
  'townhall',
  'library',
  'community_centre',
  'courthouse',
  'public_building',
  'bus_station',
]);

const DAY_INDEX: Record<string, number> = {
  Su: 0,
  Mo: 1,
  Tu: 2,
  We: 3,
  Th: 4,
  Fr: 5,
  Sa: 6,
};

type OsmElement = {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
};

type OverpassResponse = {
  elements?: OsmElement[];
};

type NominatimItem = {
  osm_type?: string;
  osm_id?: number;
  name?: string;
  display_name?: string;
  category?: string;
  class?: string;
  type?: string;
  lat?: string;
  lon?: string;
  extratags?: { opening_hours?: string };
};

interface CachedSafeHavenRow extends QueryResultRow {
  place_id: string;
  name: string;
  type: SafeHavenType;
  latitude: number;
  longitude: number;
  open_now: boolean | null;
  hours: string | null;
}

type RawPlace = {
  placeId: string;
  name: string;
  type: SafeHavenType;
  location: GeoPoint;
  hours?: string;
  explicitOpenNow?: boolean;
};

/** Calculate great-circle distance between two coordinates in meters. */
export function haversineMeters(a: GeoPoint, b: GeoPoint): number {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = radians(b.lat - a.lat);
  const dLng = radians(b.lng - a.lng);
  const lat1 = radians(a.lat);
  const lat2 = radians(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Calculate shortest distance from a point to a route polyline in meters. */
export function distanceToPathMeters(point: GeoPoint, path: GeoPoint[]): number {
  if (path.length === 0) return Infinity;
  if (path.length === 1) return haversineMeters(point, path[0]);

  let best = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const kx = Math.cos((a.lat * Math.PI) / 180) * 111_320;
    const ky = 110_540;
    const bx = (b.lng - a.lng) * kx;
    const by = (b.lat - a.lat) * ky;
    const px = (point.lng - a.lng) * kx;
    const py = (point.lat - a.lat) * ky;
    const len2 = bx * bx + by * by;
    const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, (px * bx + py * by) / len2));
    const dx = px - bx * t;
    const dy = py - by * t;
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
}

/** Sample spaced points along a route polyline including start and end. */
export function sampleRoutePoints(path: GeoPoint[], minStepM = 1500, maxPoints = 5): GeoPoint[] {
  if (path.length <= 2) return [...path];
  const samples: GeoPoint[] = [path[0]];
  let last = path[0];
  for (let i = 1; i < path.length - 1; i++) {
    if (haversineMeters(last, path[i]) >= minStepM) {
      samples.push(path[i]);
      last = path[i];
      if (samples.length >= maxPoints - 1) break;
    }
  }
  const end = path[path.length - 1];
  if (samples[samples.length - 1] !== end) samples.push(end);
  return samples;
}

/** Compute an approximate lat/lng bounding box around an origin and radius. */
export function computeBoundingBox(origin: GeoPoint, radiusM: number): BoundingBox {
  const latitudeDelta = radiusM / 111_320;
  const longitudeDelta = Math.min(
    180,
    radiusM / (111_320 * Math.max(Math.cos((origin.lat * Math.PI) / 180), 0.000001)),
  );
  return {
    south: Math.max(-90, origin.lat - latitudeDelta),
    north: Math.min(90, origin.lat + latitudeDelta),
    west: Math.max(-180, origin.lng - longitudeDelta),
    east: Math.min(180, origin.lng + longitudeDelta),
    latitudeDelta,
    longitudeDelta,
  };
}

/** Compute a bounding box covering an entire route path padded by bufferM. */
export function computePathBoundingBox(path: GeoPoint[], bufferM: number): BoundingBox {
  let minLat = 90;
  let maxLat = -90;
  let minLng = 180;
  let maxLng = -180;
  for (const p of path) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const midLat = (minLat + maxLat) / 2;
  const latPad = bufferM / 111_320;
  const lngPad = Math.min(
    180,
    bufferM / (111_320 * Math.max(Math.cos((midLat * Math.PI) / 180), 0.000001)),
  );
  const south = Math.max(-90, minLat - latPad);
  const north = Math.min(90, maxLat + latPad);
  const west = Math.max(-180, minLng - lngPad);
  const east = Math.min(180, maxLng + lngPad);
  return {
    south,
    north,
    west,
    east,
    latitudeDelta: (north - south) / 2,
    longitudeDelta: (east - west) / 2,
  };
}

/** Map OpenStreetMap tags to a RouteShield safe haven category, or null if unsupported. */
export function mapOsmPlaceType(tags: Record<string, string | undefined> = {}): SafeHavenType | null {
  const amenity = tags.amenity?.toLowerCase();
  const healthcare = tags.healthcare?.toLowerCase();
  const railway = tags.railway?.toLowerCase();

  if ((amenity && HOSPITAL_AMENITIES.has(amenity)) || healthcare === 'hospital') {
    return 'hospital';
  }
  if (amenity && POLICE_AMENITIES.has(amenity)) {
    return 'police';
  }
  if ((amenity && PUBLIC_AMENITIES.has(amenity)) || railway === 'station') {
    return 'public';
  }
  return null;
}

function capitalizeDay(day: string): string {
  return day.slice(0, 1).toUpperCase() + day.slice(1, 2).toLowerCase();
}

function parseDaysSpec(spec: string): Set<number> | null {
  const days = new Set<number>();
  for (const part of spec.split(',')) {
    const trimmed = part.trim();
    const range = trimmed.match(/^([A-Za-z]{2})-([A-Za-z]{2})$/);
    if (range) {
      const start = DAY_INDEX[capitalizeDay(range[1])];
      const end = DAY_INDEX[capitalizeDay(range[2])];
      if (start === undefined || end === undefined) return null;
      let d = start;
      for (let i = 0; i < 7; i++) {
        days.add(d);
        if (d === end) break;
        d = (d + 1) % 7;
      }
      continue;
    }
    const single = DAY_INDEX[capitalizeDay(trimmed)];
    if (single === undefined) return null;
    days.add(single);
  }
  return days;
}

function parseMinutes(hhmm: string): number | null {
  const match = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h > 24 || m > 59 || (h === 24 && m > 0)) return null;
  return h * 60 + m;
}

/**
 * Conservatively evaluate common OSM opening_hours values.
 * Returns undefined when the rule is missing or too complex so status is never invented.
 */
export function evaluateOpeningHours(hours?: string, now = new Date()): boolean | undefined {
  const trimmed = hours?.trim();
  if (!trimmed) return undefined;
  if (/^24\s*\/\s*7$/i.test(trimmed)) return true;

  const clauses = trimmed.split(';').map((c) => c.trim()).filter(Boolean);
  if (clauses.length === 0) return undefined;

  const day = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  let matchedDayRule = false;
  let openMatch = false;

  for (const clause of clauses) {
    const m = clause.match(/^(?:([A-Za-z]{2}(?:-[A-Za-z]{2})?(?:,[A-Za-z]{2}(?:-[A-Za-z]{2})?)*)\s+)?(off|\d{2}:\d{2}-\d{2}:\d{2}(?:,\s*\d{2}:\d{2}-\d{2}:\d{2})*)$/i);
    if (!m) return undefined;

    const days = m[1] ? parseDaysSpec(m[1]) : new Set([0, 1, 2, 3, 4, 5, 6]);
    if (!days) return undefined;
    if (!days.has(day)) continue;

    matchedDayRule = true;
    const schedule = m[2].trim().toLowerCase();
    if (schedule === 'off') {
      openMatch = false;
      continue;
    }

    for (const span of schedule.split(',')) {
      const [startStr, endStr] = span.trim().split('-');
      const start = parseMinutes(startStr);
      const end = parseMinutes(endStr);
      if (start === null || end === null) return undefined;
      if (start === 0 && end === 1440) {
        openMatch = true;
      } else if (end >= start) {
        if (minutes >= start && minutes < end) openMatch = true;
      } else if (minutes >= start || minutes < end) {
        openMatch = true;
      }
    }
  }

  return matchedDayRule ? openMatch : false;
}

function toSafeHaven(raw: RawPlace, distanceM: number): SafeHaven {
  const trimmedHours = raw.hours?.trim() || undefined;
  const openNow = raw.explicitOpenNow ?? evaluateOpeningHours(trimmedHours);
  return {
    name: raw.name,
    type: raw.type,
    location: raw.location,
    distanceM: Math.round(distanceM),
    ...(openNow !== undefined ? { openNow } : {}),
    ...(trimmedHours ? { hours: trimmedHours } : {}),
  };
}

async function findCachedPlacesInBbox(bbox: BoundingBox): Promise<RawPlace[] | null> {
  if (!databaseConfigured) return null;

  try {
    const { rows } = await query<CachedSafeHavenRow>(
      `SELECT place_id, name, type, latitude, longitude, open_now, hours
       FROM safe_havens
       WHERE expires_at > NOW()
         AND latitude BETWEEN $1 AND $2
         AND longitude BETWEEN $3 AND $4`,
      [bbox.south, bbox.north, bbox.west, bbox.east],
    );

    if (rows.length === 0) return null;
    return rows.map((row) => ({
      placeId: row.place_id,
      name: row.name,
      type: row.type,
      location: { lat: Number(row.latitude), lng: Number(row.longitude) },
      hours: row.hours ?? undefined,
      explicitOpenNow: row.open_now ?? undefined,
    }));
  } catch (error) {
    console.error('Safe haven cache read failed:', error);
    return null;
  }
}

async function fetchFromOverpassByBbox(
  bbox: BoundingBox,
  fetchImpl: typeof fetch,
  overpassUrl: string,
  userAgent: string,
  timeoutMs: number,
): Promise<RawPlace[]> {
  const overpassQuery = [
    `[out:json][timeout:4][bbox:${bbox.south.toFixed(5)},${bbox.west.toFixed(5)},${bbox.north.toFixed(5)},${bbox.east.toFixed(5)}];`,
    '(',
    'nwr["amenity"="hospital"];',
    'nwr["amenity"="police"];',
    'nwr["amenity"="fire_station"];',
    'nwr["amenity"="townhall"];',
    'nwr["amenity"="library"];',
    'nwr["amenity"="community_centre"];',
    'nwr["amenity"="courthouse"];',
    'nwr["railway"="station"];',
    ');',
    'out center 50;',
  ].join('');

  const response = await fetchImpl(overpassUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': userAgent,
      Accept: 'application/json',
    },
    body: `data=${encodeURIComponent(overpassQuery)}`,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(`Overpass API returned HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') || '';
  const body = (await response.json()) as OverpassResponse;
  if (!Array.isArray(body.elements)) {
    throw new Error(`Unexpected Overpass response (${contentType || 'unknown content-type'})`);
  }

  const results: RawPlace[] = [];
  for (const el of body.elements) {
    const tags = el.tags || {};
    const name = tags.name?.trim();
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    const mappedType = mapOsmPlaceType(tags);
    if (!name || !mappedType || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const location = { lat: lat as number, lng: lng as number };
    const placeId = el.type && el.id !== undefined
      ? `osm:${el.type}:${el.id}`
      : `osm:${name}:${location.lat}:${location.lng}`;
    results.push({
      placeId,
      name,
      type: mappedType,
      location,
      hours: tags.opening_hours,
    });
  }

  return results;
}

async function fetchFromNominatimByBbox(
  bbox: BoundingBox,
  fetchImpl: typeof fetch,
  nominatimUrl: string,
  userAgent: string,
  timeoutMs: number,
): Promise<RawPlace[]> {
  const queries = ['hospital', 'police', 'fire station', 'library', 'railway station'];
  const combined = new Map<string, RawPlace>();
  let lastError: unknown;
  let successes = 0;

  for (const term of queries) {
    try {
      const url = new URL(nominatimUrl);
      url.searchParams.set('format', 'jsonv2');
      url.searchParams.set('q', term);
      url.searchParams.set(
        'viewbox',
        `${bbox.west.toFixed(5)},${bbox.north.toFixed(5)},${bbox.east.toFixed(5)},${bbox.south.toFixed(5)}`,
      );
      url.searchParams.set('bounded', '1');
      url.searchParams.set('limit', '15');
      url.searchParams.set('extratags', '1');

      const response = await fetchImpl(url, {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        throw new Error(`Nominatim returned HTTP ${response.status}`);
      }

      const items = (await response.json()) as NominatimItem[];
      successes++;
      if (!Array.isArray(items)) continue;

      for (const item of items) {
        const name = item.name?.trim() || item.display_name?.split(',')[0]?.trim();
        const lat = Number(item.lat);
        const lng = Number(item.lon);
        const category = (item.category || item.class || '').toLowerCase();
        const itemType = (item.type || '').toLowerCase();
        const mappedType = mapOsmPlaceType({
          amenity: category === 'amenity' ? itemType : undefined,
          healthcare: category === 'healthcare' ? itemType : undefined,
          railway: category === 'railway' ? itemType : undefined,
        });

        if (!name || !mappedType || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const placeId = item.osm_type && item.osm_id !== undefined
          ? `osm:${item.osm_type}:${item.osm_id}`
          : `osm:${name}:${lat}:${lng}`;
        combined.set(placeId, {
          placeId,
          name,
          type: mappedType,
          location: { lat, lng },
          hours: item.extratags?.opening_hours,
        });
      }
    } catch (error) {
      lastError = error;
    }
  }

  if (successes === 0 && lastError) {
    throw lastError;
  }

  return [...combined.values()];
}

function resolveOsmOptions(options: OsmOptions) {
  const rawMode = (options.provider ?? process.env.OSM_PROVIDER ?? 'auto').toLowerCase();
  const provider: OsmProviderMode =
    rawMode === 'overpass' || rawMode === 'nominatim' ? rawMode : 'auto';
  return {
    provider,
    overpassUrl: options.overpassUrl || process.env.OSM_OVERPASS_URL?.trim() || DEFAULT_OVERPASS_URL,
    nominatimUrl: options.nominatimUrl || process.env.OSM_NOMINATIM_URL?.trim() || DEFAULT_NOMINATIM_URL,
    userAgent: options.userAgent || process.env.OSM_USER_AGENT?.trim() || DEFAULT_USER_AGENT,
    overpassTimeoutMs: options.overpassTimeoutMs ?? 1800,
    nominatimTimeoutMs: options.nominatimTimeoutMs ?? 3000,
  };
}

async function fetchOsmPlacesForBbox(
  bbox: BoundingBox,
  fetchImpl: typeof fetch,
  cfg: ReturnType<typeof resolveOsmOptions>,
): Promise<RawPlace[]> {
  let rawPlaces: RawPlace[] = [];
  let lastError: unknown;

  if (cfg.provider !== 'nominatim') {
    try {
      rawPlaces = await fetchFromOverpassByBbox(
        bbox,
        fetchImpl,
        cfg.overpassUrl,
        cfg.userAgent,
        cfg.overpassTimeoutMs,
      );
    } catch (error) {
      lastError = error;
      if (cfg.provider === 'overpass') {
        throw new SafeHavenProviderUnavailable(
          error instanceof Error ? error.message : 'Overpass API unavailable',
        );
      }
    }
  }

  if (rawPlaces.length === 0 && cfg.provider !== 'overpass') {
    try {
      rawPlaces = await fetchFromNominatimByBbox(
        bbox,
        fetchImpl,
        cfg.nominatimUrl,
        cfg.userAgent,
        cfg.nominatimTimeoutMs,
      );
    } catch (error) {
      lastError = error;
      if (rawPlaces.length === 0) {
        throw new SafeHavenProviderUnavailable(
          error instanceof Error ? error.message : 'OpenStreetMap provider unavailable',
        );
      }
    }
  }

  if (rawPlaces.length === 0 && lastError) {
    throw new SafeHavenProviderUnavailable(
      lastError instanceof Error ? lastError.message : 'OpenStreetMap provider unavailable',
    );
  }

  return rawPlaces;
}

function finalizePlaces(
  rawPlaces: RawPlace[],
  distanceFn: (location: GeoPoint) => number,
  maxDistanceM: number,
): Array<SafeHaven & { placeId: string }> {
  const deduped = new Map<string, SafeHaven & { placeId: string }>();

  for (const raw of rawPlaces) {
    const distance = distanceFn(raw.location);
    if (distance > maxDistanceM) continue;

    const key = `${raw.type}:${raw.name.toLowerCase()}:${raw.location.lat.toFixed(4)}:${raw.location.lng.toFixed(4)}`;
    const existing = deduped.get(key);
    const haven = toSafeHaven(raw, distance);
    if (!existing || haven.distanceM < existing.distanceM) {
      deduped.set(key, { ...haven, placeId: raw.placeId });
    }
  }

  return [...deduped.values()]
    .sort((a, b) => a.distanceM - b.distanceM)
    .slice(0, MAX_RESULTS);
}

async function cacheSafeHavens(places: Array<SafeHaven & { placeId: string }>): Promise<void> {
  if (!databaseConfigured || places.length === 0) return;

  await query('DELETE FROM safe_havens WHERE expires_at <= NOW()').catch(() => {});

  const expiresAt = new Date(Date.now() + CACHE_TTL_MS);
  const values: (string | number | boolean | Date | null)[] = [];
  const valueGroups = places.map((place, index) => {
    const offset = index * 10;
    values.push(
      place.placeId,
      place.name,
      place.type,
      place.location.lat,
      place.location.lng,
      place.distanceM,
      place.openNow ?? null,
      place.hours ?? null,
      'openstreetmap',
      expiresAt,
    );
    return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4},
      $${offset + 5}, $${offset + 6}, $${offset + 7}, $${offset + 8}, $${offset + 9}, $${offset + 10})`;
  });

  await query(
    `INSERT INTO safe_havens (
       place_id, name, type, latitude, longitude, distance_m, open_now, hours, source, expires_at
     ) VALUES ${valueGroups.join(', ')}
     ON CONFLICT (place_id) DO UPDATE SET
       name = EXCLUDED.name,
       type = EXCLUDED.type,
       latitude = EXCLUDED.latitude,
       longitude = EXCLUDED.longitude,
       distance_m = EXCLUDED.distance_m,
       open_now = EXCLUDED.open_now,
       hours = EXCLUDED.hours,
       source = EXCLUDED.source,
       expires_at = EXCLUDED.expires_at`,
    values,
  ).catch((error: unknown) => {
    console.error('Safe haven cache write failed:', error);
  });
}

/**
 * Find nearby Safe Havens (hospitals, police/fire stations, and public facilities)
 * around a single coordinate using PostgreSQL cache and OpenStreetMap APIs.
 */
export async function findSafeHavens(
  origin: GeoPoint,
  radiusM = 5000,
  fetchImpl: typeof fetch = fetch,
  options: OsmOptions = {},
): Promise<SafeHaven[]> {
  const clampedRadius = Math.min(50_000, Math.max(100, radiusM));
  const bbox = computeBoundingBox(origin, clampedRadius);

  const cachedRaw = await findCachedPlacesInBbox(bbox);
  if (cachedRaw) {
    const cached = finalizePlaces(
      cachedRaw,
      (loc) => haversineMeters(origin, loc),
      clampedRadius,
    );
    if (cached.length > 0) {
      return cached.map(({ placeId: _placeId, ...place }) => place);
    }
  }

  const cfg = resolveOsmOptions(options);
  const rawPlaces = await fetchOsmPlacesForBbox(bbox, fetchImpl, cfg);
  const sorted = finalizePlaces(rawPlaces, (loc) => haversineMeters(origin, loc), clampedRadius);
  await cacheSafeHavens(sorted);

  return sorted.map(({ placeId: _placeId, ...place }) => place);
}

/**
 * Find Safe Havens specifically along a selected route path, filtered and sorted
 * by distance to the route polyline.
 */
export async function findSafeHavensForRoute(
  path: GeoPoint[],
  corridorRadiusM = 1500,
  fetchImpl: typeof fetch = fetch,
  options: OsmOptions = {},
): Promise<SafeHaven[]> {
  if (path.length === 0) return [];
  if (path.length === 1) {
    return findSafeHavens(path[0], corridorRadiusM, fetchImpl, options);
  }

  const clampedRadius = Math.min(10_000, Math.max(100, corridorRadiusM));
  const bbox = computePathBoundingBox(path, clampedRadius);
  const samples = sampleRoutePoints(path, clampedRadius, 4);

  const cachedRaw = await findCachedPlacesInBbox(bbox);
  if (cachedRaw) {
    // Only reuse the cache for the route if every sampled section along the route has cached coverage.
    const allSamplesCovered = samples.every((sample) =>
      cachedRaw.some((place) => haversineMeters(sample, place.location) <= clampedRadius * 1.5),
    );
    if (allSamplesCovered) {
      const cached = finalizePlaces(
        cachedRaw,
        (loc) => distanceToPathMeters(loc, path),
        clampedRadius,
      );
      if (cached.length > 0) {
        return cached.map(({ placeId: _placeId, ...place }) => place);
      }
    }
  }

  const cfg = resolveOsmOptions(options);
  const spanM = haversineMeters(
    { lat: bbox.south, lng: bbox.west },
    { lat: bbox.north, lng: bbox.east },
  );

  let rawPlaces: RawPlace[] = [];
  if (spanM <= 25_000) {
    rawPlaces = await fetchOsmPlacesForBbox(bbox, fetchImpl, cfg);
  } else {
    for (const sample of samples) {
      const chunk = await fetchOsmPlacesForBbox(
        computeBoundingBox(sample, clampedRadius * 1.5),
        fetchImpl,
        cfg,
      );
      rawPlaces.push(...chunk);
    }
  }

  const sorted = finalizePlaces(
    rawPlaces,
    (loc) => distanceToPathMeters(loc, path),
    clampedRadius,
  );
  await cacheSafeHavens(sorted);

  return sorted.map(({ placeId: _placeId, ...place }) => place);
}
