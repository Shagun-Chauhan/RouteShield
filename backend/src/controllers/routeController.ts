import { Request, Response, NextFunction } from 'express';
import { SafetyReport } from '../models/SafetyReport';
import { assessRouteWithReports, RoutePoint, RouteOptionResult } from '../services/reportSafetyService';

// Sample route geometries in Pune area (consistent with mobile demo and default center)
const SAMPLE_ROUTES = [
  {
    id: 'route-safety-1',
    label: 'Safety-prioritised',
    durationMin: 32,
    extraMin: 6,
    distanceKm: 9.6,
    path: [
      { lat: 18.5286, lng: 73.8744 },
      { lat: 18.524, lng: 73.868 },
      { lat: 18.5204, lng: 73.86 },
      { lat: 18.517, lng: 73.854 },
      { lat: 18.512, lng: 73.848 },
    ],
    segments: [
      {
        id: 'seg-1',
        name: 'Station Road',
        path: [
          { lat: 18.5286, lng: 73.8744 },
          { lat: 18.524, lng: 73.868 },
        ],
      },
      {
        id: 'seg-2',
        name: 'Main Avenue',
        path: [
          { lat: 18.524, lng: 73.868 },
          { lat: 18.5204, lng: 73.86 },
        ],
      },
      {
        id: 'seg-3',
        name: 'Market Lane',
        path: [
          { lat: 18.5204, lng: 73.86 },
          { lat: 18.512, lng: 73.848 },
        ],
      },
    ],
  },
  {
    id: 'route-balanced-2',
    label: 'Balanced',
    durationMin: 27,
    extraMin: 2,
    distanceKm: 8.5,
    path: [
      { lat: 18.5286, lng: 73.8744 },
      { lat: 18.523, lng: 73.865 },
      { lat: 18.516, lng: 73.856 },
      { lat: 18.512, lng: 73.848 },
    ],
    segments: [
      {
        id: 'seg-4',
        name: 'Station Road',
        path: [
          { lat: 18.5286, lng: 73.8744 },
          { lat: 18.523, lng: 73.865 },
        ],
      },
      {
        id: 'seg-5',
        name: 'River Bypass',
        path: [
          { lat: 18.523, lng: 73.865 },
          { lat: 18.512, lng: 73.848 },
        ],
      },
    ],
  },
  {
    id: 'route-fastest-3',
    label: 'Time-prioritised',
    durationMin: 23,
    extraMin: 0,
    distanceKm: 7.8,
    path: [
      { lat: 18.5286, lng: 73.8744 },
      { lat: 18.52, lng: 73.862 },
      { lat: 18.512, lng: 73.848 },
    ],
    segments: [
      {
        id: 'seg-6',
        name: 'Highway Link',
        path: [
          { lat: 18.5286, lng: 73.8744 },
          { lat: 18.512, lng: 73.848 },
        ],
      },
    ],
  },
];

export async function getRoutes(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { origin, destination } = req.query;

    // Fetch active reports from database to integrate with route assessment
    const now = new Date();
    let reports: any[] = [];
    try {
      reports = await SafetyReport.find({
        expiresAt: { $gt: now },
      });
    } catch {
      // In offline / fallback test environment
      reports = [];
    }

    const assessedRoutes: RouteOptionResult[] = SAMPLE_ROUTES.map((route, idx) => {
      const assessedSegments = assessRouteWithReports(route.segments, reports, now);

      // Aggregate route risk and confidence levels
      const maxSegmentRisk = Math.max(
        ...assessedSegments.map((s) => (s.riskScore !== null ? s.riskScore : 0)),
        0
      );

      const hasUnknown = assessedSegments.some((s) => s.riskLevel === 'unknown');
      const allLowConfidence = assessedSegments.every((s) => s.confidenceLevel === 'low');

      let routeRiskLevel: 'low' | 'moderate' | 'high' | 'unknown' = 'low';
      if (maxSegmentRisk >= 55) routeRiskLevel = 'high';
      else if (maxSegmentRisk >= 25) routeRiskLevel = 'moderate';
      else if (hasUnknown && allLowConfidence) routeRiskLevel = 'unknown';

      const avgConfidence =
        assessedSegments.reduce((sum, s) => sum + s.confidence, 0) / (assessedSegments.length || 1);
      const routeConfLevel: 'low' | 'medium' | 'high' =
        avgConfidence >= 0.7 ? 'high' : avgConfidence >= 0.4 ? 'medium' : 'low';

      let explanation = `${route.label} route via ${assessedSegments.map((s) => s.name).join(', ')}.`;
      const verifiedHazardReasons = assessedSegments.flatMap((s) => s.reasons);
      if (verifiedHazardReasons.length > 0) {
        explanation += ` Factors: ${verifiedHazardReasons.slice(0, 3).join('. ')}.`;
      }

      return {
        id: route.id,
        label: route.label,
        durationMin: route.durationMin,
        extraMin: route.extraMin,
        distanceKm: route.distanceKm,
        riskLevel: routeRiskLevel,
        confidenceLevel: routeConfLevel,
        recommended: idx === 0, // First route is recommended
        explanation,
        path: route.path,
        segments: assessedSegments,
      };
    });

    res.status(200).json({ routes: assessedRoutes });
  } catch (err) {
    next(err);
  }
}
