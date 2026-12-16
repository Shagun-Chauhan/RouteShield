import { Request, Response, NextFunction } from 'express';
import mongoose from 'mongoose';
import { SafetyReport, normalizeCategory, CATEGORY_LABELS } from '../models/SafetyReport';

// Snap coordinates to approximately 500m grid for privacy
function snapToGrid(coord: number, step = 0.005): number {
  return Math.round(coord / step) * step;
}

// Haversine distance in meters
function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Background / on-demand updater for expired reports: historical records preserved!
async function refreshExpiredReports(): Promise<void> {
  try {
    const now = new Date();
    await SafetyReport.updateMany(
      {
        expiresAt: { $lte: now },
        status: { $in: ['pending', 'verified'] },
      },
      {
        $set: { status: 'expired' },
      }
    );
  } catch (err) {
    // If database is in memory or test mock, continue safely
  }
}

export async function createReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required to submit reports' });
      return;
    }

    const { category, description, approximateLocation = true, location } = req.body;

    // Validate category
    if (!category || typeof category !== 'string' || category.trim().length === 0) {
      res.status(400).json({ error: 'Report category is mandatory' });
      return;
    }

    const normalizedCat = normalizeCategory(category);
    if (!normalizedCat) {
      res.status(400).json({
        error: `Invalid report category. Must be one of: Poor Street Lighting, Road Obstruction, Road Damage / Potholes, Suspicious Activity, Unsafe Area, Accident / Emergency Hazard, Other`,
      });
      return;
    }

    // Validate description
    if (!description || typeof description !== 'string') {
      res.status(400).json({ error: 'Description is required' });
      return;
    }

    const trimmedDesc = description.trim();
    if (trimmedDesc.length < 10) {
      res.status(400).json({ error: 'Description must contain at least 10 characters' });
      return;
    }

    if (trimmedDesc.length > 300) {
      res.status(400).json({ error: 'Maximum description length: 300 characters' });
      return;
    }

    // Process Location (Optional - permission may be denied)
    let parsedLat: number | undefined;
    let parsedLng: number | undefined;
    const isApprox = approximateLocation !== false;

    // Accept location as { lat, lng } or direct lat/lng fields
    const rawLat = location?.lat ?? location?.latitude ?? req.body.latitude ?? req.body.lat;
    const rawLng = location?.lng ?? location?.longitude ?? req.body.longitude ?? req.body.lng;

    if (rawLat !== undefined && rawLng !== undefined && rawLat !== null && rawLng !== null) {
      const numLat = Number(rawLat);
      const numLng = Number(rawLng);

      if (isNaN(numLat) || numLat < -90 || numLat > 90) {
        res.status(400).json({ error: 'Latitude must be a valid number between -90 and 90' });
        return;
      }
      if (isNaN(numLng) || numLng < -180 || numLng > 180) {
        res.status(400).json({ error: 'Longitude must be a valid number between -180 and 180' });
        return;
      }

      if (isApprox) {
        parsedLat = snapToGrid(numLat);
        parsedLng = snapToGrid(numLng);
      } else {
        parsedLat = numLat;
        parsedLng = numLng;
      }
    }

    const report = new SafetyReport({
      userId: new mongoose.Types.ObjectId(req.user.userId),
      category: normalizedCat,
      description: trimmedDesc,
      approximateLocation: isApprox,
      latitude: parsedLat,
      longitude: parsedLng,
      location:
        parsedLat !== undefined && parsedLng !== undefined
          ? {
              type: 'Point',
              coordinates: [parsedLng, parsedLat], // GeoJSON order: [lng, lat]
            }
          : undefined,
      status: 'pending', // Newly submitted reports MUST have status = 'pending'
      expiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000), // 14-day expiry
    });

    await report.save();

    res.status(201).json({
      message: 'Safety report submitted successfully. It will be reviewed by moderation.',
      report: report.toJSON(),
    });
  } catch (err) {
    next(err);
  }
}

export async function getReports(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    await refreshExpiredReports();

    const { category, status, lat, lng, radius, from, to } = req.query;
    const query: any = {};

    // Category filter
    if (category && typeof category === 'string' && category !== 'all') {
      const norm = normalizeCategory(category);
      if (norm) query.category = norm;
    }

    // Status filter
    if (status && typeof status === 'string' && status !== 'all') {
      const validStatuses = ['pending', 'verified', 'rejected', 'expired'];
      if (validStatuses.includes(status.toLowerCase())) {
        query.status = status.toLowerCase();
      }
    }

    // Date range filter
    if (from || to) {
      query.createdAt = {};
      if (from) query.createdAt.$gte = new Date(from as string);
      if (to) query.createdAt.$lte = new Date(to as string);
    }

    let reports = await SafetyReport.find(query).sort({ createdAt: -1 }).limit(150);

    // Dynamic expiry check on returned records
    const now = new Date();
    reports = reports.map((r) => {
      if (r.expiresAt && r.expiresAt <= now && r.status !== 'rejected') {
        r.status = 'expired';
      }
      return r;
    });

    // Location proximity filter (if lat, lng and optional radius provided)
    if (lat && lng) {
      const centerLat = Number(lat);
      const centerLng = Number(lng);
      const maxDistance = Number(radius) || 5000; // default 5km radius

      if (!isNaN(centerLat) && !isNaN(centerLng)) {
        reports = reports.filter((r) => {
          if (r.latitude === undefined || r.longitude === undefined) return false;
          const dist = haversineMeters(centerLat, centerLng, r.latitude, r.longitude);
          return dist <= maxDistance;
        });
      }
    }

    // Expose sanitized JSON (never leaks passwords, emails, or exact reporter details)
    const sanitizedReports = reports.map((r) => {
      const j = r.toJSON();
      (j as any).categoryLabel = CATEGORY_LABELS[r.category] || r.category;
      return j;
    });

    res.status(200).json({ reports: sanitizedReports });
  } catch (err) {
    next(err);
  }
}

export async function getReportById(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ error: 'Invalid report ID format' });
      return;
    }

    const report = await SafetyReport.findById(id);
    if (!report) {
      res.status(404).json({ error: 'Safety report not found' });
      return;
    }

    // Dynamic expiry check
    if (report.expiresAt && report.expiresAt <= new Date() && report.status !== 'rejected') {
      report.status = 'expired';
    }

    const sanitized = report.toJSON();
    (sanitized as any).categoryLabel = CATEGORY_LABELS[report.category] || report.category;

    res.status(200).json({ report: sanitized });
  } catch (err) {
    next(err);
  }
}

export async function verifyReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    // Strict role check: only administrator can verify
    if (req.user.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: Only administrators can verify safety reports' });
      return;
    }

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ error: 'Invalid report ID format' });
      return;
    }

    const report = await SafetyReport.findById(id);
    if (!report) {
      res.status(404).json({ error: 'Safety report not found' });
      return;
    }

    // Normal users cannot verify their own reports (and here admins moderate)
    report.status = 'verified';
    report.verifiedBy = new mongoose.Types.ObjectId(req.user.userId);
    report.verifiedAt = new Date();
    report.rejectionReason = undefined;

    await report.save();

    res.status(200).json({
      message: 'Safety report verified successfully',
      report: report.toJSON(),
    });
  } catch (err) {
    next(err);
  }
}

export async function rejectReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    // Strict role check: only administrator can reject
    if (req.user.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: Only administrators can reject safety reports' });
      return;
    }

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ error: 'Invalid report ID format' });
      return;
    }

    const report = await SafetyReport.findById(id);
    if (!report) {
      res.status(404).json({ error: 'Safety report not found' });
      return;
    }

    const { reason } = req.body;

    report.status = 'rejected';
    report.verifiedBy = new mongoose.Types.ObjectId(req.user.userId);
    report.verifiedAt = new Date();
    if (reason && typeof reason === 'string') {
      report.rejectionReason = reason.trim().substring(0, 200);
    }

    await report.save();

    res.status(200).json({
      message: 'Safety report rejected',
      report: report.toJSON(),
    });
  } catch (err) {
    next(err);
  }
}

export async function deleteReport(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    if (req.user.role !== 'admin') {
      res.status(403).json({ error: 'Forbidden: Only administrators can delete safety reports' });
      return;
    }

    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      res.status(400).json({ error: 'Invalid report ID format' });
      return;
    }

    const result = await SafetyReport.findByIdAndDelete(id);
    if (!result) {
      res.status(404).json({ error: 'Safety report not found' });
      return;
    }

    res.status(200).json({ message: 'Safety report removed successfully' });
  } catch (err) {
    next(err);
  }
}
