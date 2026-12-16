import { Router } from 'express';
import {
  findSafeHavens,
  findSafeHavensForRoute,
  GeoPoint,
  SafeHavenProviderUnavailable,
} from '../services/safeHavenService';

export const safeHavenRouter = Router();

function isValidCoordinate(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

safeHavenRouter.get('/places/safe-havens', async (req, res) => {
  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);

  if (!isValidCoordinate(lat, lng)) {
    res.status(400).json({ error: 'lat and lng must be valid coordinates' });
    return;
  }

  try {
    const places = await findSafeHavens({ lat, lng });
    res.json({ places });
  } catch (error) {
    if (error instanceof SafeHavenProviderUnavailable) {
      res.status(503).json({ error: error.message });
      return;
    }
    console.error('Safe haven lookup failed:', error);
    res.status(502).json({ error: 'Unable to retrieve safe havens right now' });
  }
});

safeHavenRouter.post('/places/safe-havens/route', async (req, res) => {
  const rawPath = req.body?.path;
  if (!Array.isArray(rawPath) || rawPath.length === 0 || rawPath.length > 200) {
    res.status(400).json({ error: 'path must be an array of 1 to 200 {lat, lng} coordinates' });
    return;
  }

  const path: GeoPoint[] = [];
  for (const pt of rawPath) {
    const lat = Number(pt?.lat);
    const lng = Number(pt?.lng);
    if (!isValidCoordinate(lat, lng)) {
      res.status(400).json({ error: 'Each point in path must have valid lat and lng coordinates' });
      return;
    }
    path.push({ lat, lng });
  }

  const radiusM = req.body?.radiusM === undefined ? 1500 : Number(req.body.radiusM);
  if (!Number.isFinite(radiusM) || radiusM < 100 || radiusM > 10_000) {
    res.status(400).json({ error: 'radiusM must be between 100 and 10000 meters' });
    return;
  }

  try {
    const places = await findSafeHavensForRoute(path, radiusM);
    res.json({ places });
  } catch (error) {
    if (error instanceof SafeHavenProviderUnavailable) {
      res.status(503).json({ error: error.message });
      return;
    }
    console.error('Route safe haven lookup failed:', error);
    res.status(502).json({ error: 'Unable to retrieve safe havens along this route right now' });
  }
});
