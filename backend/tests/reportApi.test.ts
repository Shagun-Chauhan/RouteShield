import request from 'supertest';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import app from '../src/app';
import { SafetyReport } from '../src/models/SafetyReport';
import { User } from '../src/models/User';
import { config } from '../src/config/env';

// Mock in-memory database store for fast, reliable unit/integration testing
let mockUsers: any[] = [];
let mockReports: any[] = [];

// Helper to create test tokens
function createTestToken(userId: string, email: string, role: 'user' | 'admin' = 'user') {
  return jwt.sign({ userId, email, role }, config.jwtSecret, { expiresIn: '1h' });
}

const normalUserId = new mongoose.Types.ObjectId().toString();
const adminUserId = new mongoose.Types.ObjectId().toString();
const normalUserToken = createTestToken(normalUserId, 'user@example.com', 'user');
const adminUserToken = createTestToken(adminUserId, 'admin@example.com', 'admin');

beforeEach(() => {
  mockUsers = [
    {
      _id: new mongoose.Types.ObjectId(normalUserId),
      name: 'Regular User',
      email: 'user@example.com',
      password: 'hashedpassword123',
      role: 'user',
      comparePassword: jest.fn().mockResolvedValue(true),
      toJSON() {
        return { id: this._id.toString(), name: this.name, email: this.email, role: this.role };
      },
    },
    {
      _id: new mongoose.Types.ObjectId(adminUserId),
      name: 'Admin User',
      email: 'admin@example.com',
      password: 'hashedadminpassword',
      role: 'admin',
      comparePassword: jest.fn().mockResolvedValue(true),
      toJSON() {
        return { id: this._id.toString(), name: this.name, email: this.email, role: this.role };
      },
    },
  ];

  mockReports = [];

  // Mock User queries
  jest.spyOn(User, 'findOne').mockImplementation(((query: any) => {
    const user = mockUsers.find((u) => u.email === query.email);
    return {
      select: jest.fn().mockResolvedValue(user || null),
    } as any;
  }) as any);

  jest.spyOn(User, 'findById').mockImplementation(((id: any) => {
    const user = mockUsers.find((u) => u._id.toString() === id.toString());
    return Promise.resolve(user || null) as any;
  }) as any);

  // Mock SafetyReport prototype save
  jest.spyOn(SafetyReport.prototype, 'save').mockImplementation(function (this: any) {
    if (!this._id) {
      this._id = new mongoose.Types.ObjectId();
    }
    const idx = mockReports.findIndex((r) => r._id.toString() === this._id.toString());
    if (idx >= 0) {
      mockReports[idx] = this;
    } else {
      mockReports.push(this);
    }
    return Promise.resolve(this);
  });

  // Mock SafetyReport find
  jest.spyOn(SafetyReport, 'find').mockImplementation(((query: any) => {
    let results = [...mockReports];
    if (query?.category) {
      results = results.filter((r) => r.category === query.category);
    }
    if (query?.status) {
      results = results.filter((r) => r.status === query.status);
    }
    return {
      sort: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue(results),
    } as any;
  }) as any);

  // Mock SafetyReport findById
  jest.spyOn(SafetyReport, 'findById').mockImplementation(((id: any) => {
    const report = mockReports.find((r) => r._id.toString() === id.toString());
    return Promise.resolve(report || null) as any;
  }) as any);

  // Mock SafetyReport findByIdAndDelete
  jest.spyOn(SafetyReport, 'findByIdAndDelete').mockImplementation(((id: any) => {
    const idx = mockReports.findIndex((r) => r._id.toString() === id.toString());
    if (idx >= 0) {
      const deleted = mockReports.splice(idx, 1)[0];
      return Promise.resolve(deleted) as any;
    }
    return Promise.resolve(null) as any;
  }) as any);

  // Mock SafetyReport updateMany
  jest.spyOn(SafetyReport, 'updateMany').mockImplementation((() => {
    return Promise.resolve({ matchedCount: 0, modifiedCount: 0 }) as any;
  }) as any);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('Community-Based Safety Reporting API', () => {
  describe('POST /api/reports - Submission & Validation', () => {
    it('1. User submits a poor-lighting report successfully', async () => {
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'poor_lighting',
          description: 'Street lamps have been out of order for 3 nights on this segment',
          approximateLocation: true,
          location: { lat: 18.5204, lng: 73.8567 },
        });

      expect(res.status).toBe(201);
      expect(res.body.report).toBeDefined();
      expect(res.body.report.category).toBe('poor_lighting');
      expect(res.body.report.status).toBe('pending');
      expect(res.body.report.approximateLocation).toBe(true);
      expect(res.body.report.expiresAt).toBeDefined();
      expect(res.body.report.latitude).toBeCloseTo(18.52, 2);
    });

    it('2. User submits a road-obstruction report', async () => {
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'road_obstruction',
          description: 'Fallen tree branch blocking the left lane near the turn',
          approximateLocation: false,
          location: { lat: 18.5235, lng: 73.8682 },
        });

      expect(res.status).toBe(201);
      expect(res.body.report.category).toBe('road_obstruction');
      expect(res.body.report.status).toBe('pending');
    });

    it('3. User submits a pothole / road damage report', async () => {
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'road_damage',
          description: 'Deep potholes right after the intersection posing risk to two-wheelers',
          location: { lat: 18.517, lng: 73.854 },
        });

      expect(res.status).toBe(201);
      expect(res.body.report.category).toBe('road_damage');
      expect(res.body.report.status).toBe('pending');
    });

    it('4. User submits without location permission (location omitted)', async () => {
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'suspicious_activity',
          description: 'Group loitering near unlit corner without active streetlights',
        });

      expect(res.status).toBe(201);
      expect(res.body.report.category).toBe('suspicious_activity');
      expect(res.body.report.status).toBe('pending');
      expect(res.body.report.latitude).toBeUndefined();
    });

    it('5. User submits an empty or too short description (<10 chars) => 400 Bad Request', async () => {
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'other',
          description: 'Dark road',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/at least 10 characters/);
    });

    it('User submits empty category => 400 Bad Request', async () => {
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          description: 'Street light broken near the grocery shop',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/category is mandatory/i);
    });

    it('12. Unauthorized request without JWT token => 401 Unauthorized', async () => {
      const res = await request(app).post('/api/reports').send({
        category: 'poor_lighting',
        description: 'Unauthorized submission attempt on safety report',
      });

      expect(res.status).toBe(401);
      expect(res.body.error).toBeDefined();
    });
  });

  describe('GET /api/reports - Retrieval & Filtering', () => {
    beforeEach(async () => {
      // Seed reports
      await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'poor_lighting',
          description: 'Segment A lighting fixture completely dark',
          location: { lat: 18.5204, lng: 73.8567 },
        });

      await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'road_obstruction',
          description: 'Construction debris spread across the pedestrian walkway',
          location: { lat: 18.53, lng: 73.87 },
        });
    });

    it('6. Report appears in the community reports list', async () => {
      const res = await request(app).get('/api/reports');
      expect(res.status).toBe(200);
      expect(res.body.reports).toBeDefined();
      expect(res.body.reports.length).toBe(2);
      expect(res.body.reports[0].description).toBeDefined();
      expect(res.body.reports[0].categoryLabel).toBeDefined();
    });

    it('Filters reports by category', async () => {
      const res = await request(app).get('/api/reports?category=poor_lighting');
      expect(res.status).toBe(200);
      expect(res.body.reports.length).toBe(1);
      expect(res.body.reports[0].category).toBe('poor_lighting');
    });

    it('Does NOT expose reporter personal info (email, password)', async () => {
      const res = await request(app).get('/api/reports');
      expect(res.status).toBe(200);
      for (const r of res.body.reports) {
        expect(r.userId?.password).toBeUndefined();
        expect(r.userId?.email).toBeUndefined();
      }
    });
  });

  describe('Report Moderation & Verification', () => {
    let reportId: string;

    beforeEach(async () => {
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send({
          category: 'poor_lighting',
          description: 'Verified candidate: broken lamp post outside campus gate',
          location: { lat: 18.5204, lng: 73.8567 },
        });
      reportId = res.body.report.id || res.body.report._id;
    });

    it('7. Administrator verifies a report successfully', async () => {
      const res = await request(app)
        .patch(`/api/reports/${reportId}/verify`)
        .set('Authorization', `Bearer ${adminUserToken}`)
        .send();

      expect(res.status).toBe(200);
      expect(res.body.report.status).toBe('verified');
      expect(res.body.report.verifiedBy).toBe(adminUserId);
      expect(res.body.report.verifiedAt).toBeDefined();
    });

    it('8. Administrator rejects a report with reason', async () => {
      const res = await request(app)
        .patch(`/api/reports/${reportId}/reject`)
        .set('Authorization', `Bearer ${adminUserToken}`)
        .send({ reason: 'Duplicate report already addressed by municipal team' });

      expect(res.status).toBe(200);
      expect(res.body.report.status).toBe('rejected');
      expect(res.body.report.rejectionReason).toBe('Duplicate report already addressed by municipal team');
    });

    it('9. Normal user attempts to verify a report => 403 Forbidden', async () => {
      const res = await request(app)
        .patch(`/api/reports/${reportId}/verify`)
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send();

      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/administrator/i);
    });

    it('Normal user attempts to reject a report => 403 Forbidden', async () => {
      const res = await request(app)
        .patch(`/api/reports/${reportId}/reject`)
        .set('Authorization', `Bearer ${normalUserToken}`)
        .send();

      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/administrator/i);
    });

    it('Administrator deletes a report successfully', async () => {
      const res = await request(app)
        .delete(`/api/reports/${reportId}`)
        .set('Authorization', `Bearer ${adminUserToken}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/removed/i);
    });
  });
});
