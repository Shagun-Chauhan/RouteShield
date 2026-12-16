import mongoose, { Document, Schema, Model, Types } from 'mongoose';
import { config } from '../config/env';

export const REPORT_CATEGORIES = [
  'poor_lighting',
  'road_obstruction',
  'road_damage',
  'suspicious_activity',
  'unsafe_area',
  'accident_hazard',
  'other',
] as const;

export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<ReportCategory, string> = {
  poor_lighting: 'Poor Street Lighting',
  road_obstruction: 'Road Obstruction',
  road_damage: 'Road Damage / Potholes',
  suspicious_activity: 'Suspicious Activity',
  unsafe_area: 'Unsafe Area',
  accident_hazard: 'Accident / Emergency Hazard',
  other: 'Other',
};

// Maps any legacy/frontend alias to the canonical category
export function normalizeCategory(input?: string): ReportCategory | null {
  if (!input) return null;
  const raw = input.toLowerCase().trim();
  const aliasMap: Record<string, ReportCategory> = {
    'poor street lighting': 'poor_lighting',
    'poor_lighting': 'poor_lighting',
    'poor lighting': 'poor_lighting',
    'lighting': 'poor_lighting',

    'road obstruction': 'road_obstruction',
    'road_obstruction': 'road_obstruction',
    'obstruction': 'road_obstruction',

    'road damage / potholes': 'road_damage',
    'road damage': 'road_damage',
    'road_damage': 'road_damage',
    'potholes': 'road_damage',
    'pothole': 'road_damage',

    'suspicious activity': 'suspicious_activity',
    'suspicious_activity': 'suspicious_activity',

    'unsafe area': 'unsafe_area',
    'unsafe_area': 'unsafe_area',

    'accident / emergency hazard': 'accident_hazard',
    'accident hazard': 'accident_hazard',
    'accident_hazard': 'accident_hazard',
    'accident': 'accident_hazard',
    'emergency hazard': 'accident_hazard',
    'hazard': 'accident_hazard',

    'other': 'other',
  };

  return aliasMap[raw] || (REPORT_CATEGORIES.includes(raw as ReportCategory) ? (raw as ReportCategory) : null);
}

export interface ISafetyReport extends Document {
  userId: Types.ObjectId;
  category: ReportCategory;
  description: string;
  approximateLocation: boolean;
  latitude?: number;
  longitude?: number;
  location?: {
    type: 'Point';
    coordinates: [number, number]; // [longitude, latitude] GeoJSON
  };
  status: 'pending' | 'verified' | 'rejected' | 'expired';
  verifiedBy?: Types.ObjectId;
  verifiedAt?: Date;
  rejectionReason?: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
  isExpired(): boolean;
}

const SafetyReportSchema = new Schema<ISafetyReport>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'User ID is required'],
      index: true,
    },
    category: {
      type: String,
      required: [true, 'Category is mandatory'],
      enum: {
        values: REPORT_CATEGORIES,
        message: 'Invalid report category: {VALUE}',
      },
      index: true,
    },
    description: {
      type: String,
      required: [true, 'Description is required'],
      trim: true,
      minlength: [10, 'Description must contain at least 10 characters'],
      maxlength: [300, 'Maximum description length: 300 characters'],
    },
    approximateLocation: {
      type: Boolean,
      default: true,
    },
    latitude: {
      type: Number,
      min: [-90, 'Latitude must be between -90 and 90'],
      max: [90, 'Latitude must be between -90 and 90'],
    },
    longitude: {
      type: Number,
      min: [-180, 'Longitude must be between -180 and 180'],
      max: [180, 'Longitude must be between -180 and 180'],
    },
    location: {
      type: {
        type: String,
        enum: ['Point'],
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
      },
    },
    status: {
      type: String,
      enum: ['pending', 'verified', 'rejected', 'expired'],
      default: 'pending',
      index: true,
    },
    verifiedBy: {
      type: Schema.Types.ObjectId,
      ref: 'User',
    },
    verifiedAt: {
      type: Date,
    },
    rejectionReason: {
      type: String,
      trim: true,
      maxlength: 200,
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + config.reportExpiryDays * 24 * 60 * 60 * 1000),
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

// Geospatial index for proximity queries
SafetyReportSchema.index({ location: '2dsphere' }, { sparse: true });

// Compound indexes for efficient dashboard and area filtering
SafetyReportSchema.index({ status: 1, expiresAt: 1 });
SafetyReportSchema.index({ category: 1, status: 1 });
SafetyReportSchema.index({ createdAt: -1 });

// Helper to check expiry
SafetyReportSchema.methods.isExpired = function (): boolean {
  return new Date() > this.expiresAt;
};

// Sanitize for public / community viewing: never expose reporter personal information
SafetyReportSchema.methods.toJSON = function () {
  const obj = this.toObject();
  obj.id = obj._id.toString();
  // Ensure we do not leak reporter details
  if (obj.userId && typeof obj.userId === 'object') {
    delete obj.userId.password;
    delete obj.userId.email;
  }
  delete obj.__v;
  return obj;
};

export const SafetyReport: Model<ISafetyReport> =
  mongoose.models.SafetyReport || mongoose.model<ISafetyReport>('SafetyReport', SafetyReportSchema);
