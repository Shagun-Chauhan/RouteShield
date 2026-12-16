import { assessSegment } from '../src/services/safetyEngine';
import {
  assessRouteWithReports,
  pointToPathDistanceMeters,
  SegmentInput,
} from '../src/services/reportSafetyService';
import { ISafetyReport } from '../src/models/SafetyReport';

const now = new Date('2026-11-20T12:00:00Z');
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000);

describe('Route Safety Assessment & Community Reports Integration', () => {
  const sampleSegment: SegmentInput = {
    id: 'seg-station-road',
    name: 'Station Road',
    path: [
      { lat: 18.5286, lng: 73.8744 },
      { lat: 18.524, lng: 73.868 },
    ],
  };

  it('10. Expired reports (>14 days) are excluded from safety calculations', () => {
    const expiredReport: Partial<ISafetyReport> = {
      category: 'poor_lighting',
      status: 'verified',
      latitude: 18.526,
      longitude: 73.871,
      createdAt: daysAgo(20),
      expiresAt: daysAgo(6), // expired 6 days ago
    };

    const activeReport: Partial<ISafetyReport> = {
      category: 'poor_lighting',
      status: 'verified',
      latitude: 18.526,
      longitude: 73.871,
      createdAt: daysAgo(2),
      expiresAt: new Date(now.getTime() + 12 * 86_400_000), // active
    };

    // Assessment with only expired report
    const withExpired = assessRouteWithReports([sampleSegment], [expiredReport], now);
    // Assessment with active report
    const withActive = assessRouteWithReports([sampleSegment], [activeReport], now);

    // The expired report should be excluded, leaving segment with unknown risk / null score
    expect(withExpired[0].riskScore).toBeNull();
    expect(withExpired[0].riskLevel).toBe('unknown');

    // The active verified report raises risk
    expect(withActive[0].riskScore).not.toBeNull();
    expect(withActive[0].riskScore!).toBeGreaterThan(0);
  });

  it('Only verified reports affect route safety scores; unverified reports do not raise risk', () => {
    const unverifiedReport: Partial<ISafetyReport> = {
      category: 'road_obstruction',
      status: 'pending', // unverified
      latitude: 18.526,
      longitude: 73.871,
      createdAt: daysAgo(1),
      expiresAt: new Date(now.getTime() + 13 * 86_400_000),
    };

    const verifiedReport: Partial<ISafetyReport> = {
      category: 'road_obstruction',
      status: 'verified',
      latitude: 18.526,
      longitude: 73.871,
      createdAt: daysAgo(1),
      expiresAt: new Date(now.getTime() + 13 * 86_400_000),
    };

    const resUnverified = assessRouteWithReports([sampleSegment], [unverifiedReport], now);
    const resVerified = assessRouteWithReports([sampleSegment], [verifiedReport], now);

    // Unverified report does not increase risk score (score is 0)
    expect(resUnverified[0].riskScore).toBe(0);
    // Verified report does increase risk score
    expect(resVerified[0].riskScore!).toBeGreaterThan(resUnverified[0].riskScore!);
  });

  it('11. Multiple reports about the same hazard have diminishing marginal risk', () => {
    // 1 verified report
    const report1: Partial<ISafetyReport> = {
      category: 'poor_lighting',
      status: 'verified',
      latitude: 18.526,
      longitude: 73.871,
      createdAt: daysAgo(1),
      expiresAt: new Date(now.getTime() + 13 * 86_400_000),
    };

    // 2nd report of SAME category
    const report2: Partial<ISafetyReport> = {
      ...report1,
      latitude: 18.5261,
      longitude: 73.8711,
    };

    // 3rd report of SAME category
    const report3: Partial<ISafetyReport> = {
      ...report1,
      latitude: 18.5262,
      longitude: 73.8712,
    };

    const res1 = assessRouteWithReports([sampleSegment], [report1], now);
    const res2 = assessRouteWithReports([sampleSegment], [report1, report2], now);
    const res3 = assessRouteWithReports([sampleSegment], [report1, report2, report3], now);

    const score1 = res1[0].riskScore!;
    const score2 = res2[0].riskScore!;
    const score3 = res3[0].riskScore!;

    const delta1to2 = score2 - score1;
    const delta2to3 = score3 - score2;

    // Delta for second report is less than or equal to first report (diminishing returns)
    expect(delta1to2).toBeLessThanOrEqual(score1);
    expect(delta2to3).toBeLessThanOrEqual(delta1to2);

    // Confidence increases with multiple confirming reports
    expect(res3[0].confidence).toBeGreaterThan(res1[0].confidence);
  });

  it('Associates reports with segments using geographic proximity', () => {
    // Near segment (within 100 meters of the path)
    const nearReport: Partial<ISafetyReport> = {
      category: 'road_damage',
      status: 'verified',
      latitude: 18.526,
      longitude: 73.871,
      createdAt: daysAgo(1),
      expiresAt: new Date(now.getTime() + 13 * 86_400_000),
    };

    // Far away (several kilometers away in another part of city)
    const farReport: Partial<ISafetyReport> = {
      category: 'road_damage',
      status: 'verified',
      latitude: 18.600,
      longitude: 73.950,
      createdAt: daysAgo(1),
      expiresAt: new Date(now.getTime() + 13 * 86_400_000),
    };

    const resNear = assessRouteWithReports([sampleSegment], [nearReport], now, 400);
    const resFar = assessRouteWithReports([sampleSegment], [farReport], now, 400);

    // Near report affects segment
    expect(resNear[0].riskScore).not.toBeNull();
    expect(resNear[0].reasons.length).toBeGreaterThan(0);

    // Far report is ignored for this segment
    expect(resFar[0].riskScore).toBeNull();
    expect(resFar[0].riskLevel).toBe('unknown');
  });

  it('Recent reports have more influence than older reports due to decay', () => {
    const recent = assessSegment(
      { reports: [{ category: 'hazard', verified: true, observedAt: daysAgo(1) }] },
      now
    );
    const older = assessSegment(
      { reports: [{ category: 'hazard', verified: true, observedAt: daysAgo(25) }] },
      now
    );

    expect(recent.riskScore!).toBeGreaterThan(older.riskScore!);
  });
});
