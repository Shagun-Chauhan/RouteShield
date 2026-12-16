import { assessSegment, Evidence, SegmentAssessment } from './safetyEngine';
import { ISafetyReport } from '../models/SafetyReport';

export interface RoutePoint {
  lat: number;
  lng: number;
}

export interface SegmentInput {
  id: string;
  name: string;
  path: RoutePoint[];
}

// Distance from point to line segment in meters
export function pointToSegmentDistanceMeters(p: RoutePoint, a: RoutePoint, b: RoutePoint): number {
  const R = 6371000;
  // Convert lat/lng to approximate local meters relative to 'a'
  const cosLat = Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const toMetersX = (lng: number) => (lng * (Math.PI / 180) * R * cosLat);
  const toMetersY = (lat: number) => (lat * (Math.PI / 180) * R);

  const px = toMetersX(p.lng);
  const py = toMetersY(p.lat);
  const ax = toMetersX(a.lng);
  const ay = toMetersY(a.lat);
  const bx = toMetersX(b.lng);
  const by = toMetersY(b.lat);

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    const distSq = (px - ax) * (px - ax) + (py - ay) * (py - ay);
    return Math.sqrt(distSq);
  }

  // Projection factor t of point p onto segment ab
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;

  const distSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
  return Math.sqrt(distSq);
}

// Distance from a report point to a full polyline path
export function pointToPathDistanceMeters(point: RoutePoint, path: RoutePoint[]): number {
  if (path.length === 0) return Infinity;
  if (path.length === 1) {
    const R = 6371000;
    const dLat = ((point.lat - path[0].lat) * Math.PI) / 180;
    const dLng = ((point.lng - path[0].lng) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos((point.lat * Math.PI) / 180) *
        Math.cos((path[0].lat * Math.PI) / 180) *
        Math.sin(dLng / 2) *
        Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  let minDistance = Infinity;
  for (let i = 0; i < path.length - 1; i++) {
    const d = pointToSegmentDistanceMeters(point, path[i], path[i + 1]);
    if (d < minDistance) minDistance = d;
  }
  return minDistance;
}

export interface AssessedSegmentResult extends SegmentAssessment {
  id: string;
  name: string;
}

export interface RouteOptionResult {
  id: string;
  label: string;
  durationMin: number;
  extraMin: number;
  distanceKm: number;
  riskLevel: 'low' | 'moderate' | 'high' | 'unknown';
  confidenceLevel: 'low' | 'medium' | 'high';
  recommended: boolean;
  explanation: string;
  path: RoutePoint[];
  segments: AssessedSegmentResult[];
}

/**
 * Associates community reports with route segments and evaluates their safety.
 *
 * Rules strictly enforced:
 * - Only verified reports affect route safety scores.
 * - Expired reports are excluded.
 * - Proximity threshold is checked (reports within 400m of the segment).
 * - Freshness decay is applied via safetyEngine.
 * - Multiple reports of the same hazard have diminishing marginal risk.
 * - Unverified reports are not treated as confirmed incidents.
 */
export function assessRouteWithReports(
  segments: SegmentInput[],
  reports: Partial<ISafetyReport>[],
  now = new Date(),
  proximityMeters = 400
): AssessedSegmentResult[] {
  // 1. Filter out expired reports
  const activeReports = reports.filter((r) => {
    if (!r.createdAt) return false;
    const expiresAt = r.expiresAt ? new Date(r.expiresAt) : new Date(new Date(r.createdAt).getTime() + 14 * 86_400_000);
    return expiresAt > now;
  });

  return segments.map((seg) => {
    // 2. Find reports within geographic proximity of this segment
    const matchedEvidenceReports: { category: string; verified: boolean; observedAt: Date }[] = [];

    for (const r of activeReports) {
      if (r.latitude === undefined || r.longitude === undefined) continue;

      const reportPoint: RoutePoint = { lat: r.latitude, lng: r.longitude };
      const dist = pointToPathDistanceMeters(reportPoint, seg.path);

      if (dist <= proximityMeters) {
        matchedEvidenceReports.push({
          category: r.category || 'other',
          // Only reports marked 'verified' will have verified=true
          verified: r.status === 'verified',
          observedAt: new Date(r.createdAt!),
        });
      }
    }

    // Build evidence object for safety engine
    const evidence: Evidence = {
      reports: matchedEvidenceReports,
    };

    const assessment = assessSegment(evidence, now);

    return {
      id: seg.id,
      name: seg.name,
      ...assessment,
    };
  });
}
