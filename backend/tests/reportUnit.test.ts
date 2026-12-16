import mongoose from 'mongoose';
import {
  createReport,
  getReports,
  getReportById,
  verifyReport,
  rejectReport,
  deleteReport,
} from '../src/controllers/reportController';
import { SafetyReport } from '../src/models/SafetyReport';

function mockReq(overrides: any = {}) {
  return {
    body: {},
    params: {},
    query: {},
    headers: {},
    ...overrides,
  } as any;
}

function mockRes() {
  const res: any = {};
  res.statusCode = 200;
  res.status = jest.fn((code: number) => {
    res.statusCode = code;
    return res;
  });
  res.json = jest.fn((data: any) => {
    res.body = data;
    return res;
  });
  return res;
}

describe('SafetyReport Controller Unit Tests (In-Process)', () => {
  const adminId = new mongoose.Types.ObjectId();
  const userId = new mongoose.Types.ObjectId();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects submission when category is missing', async () => {
    const req = mockReq({
      user: { userId: userId.toString(), role: 'user' },
      body: { description: 'Street light broken' },
    });
    const res = mockRes();
    const next = jest.fn();

    await createReport(req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.body.error).toMatch(/category is mandatory/i);
  });

  it('rejects description shorter than 10 characters', async () => {
    const req = mockReq({
      user: { userId: userId.toString(), role: 'user' },
      body: { category: 'poor_lighting', description: 'Too short' },
    });
    const res = mockRes();
    const next = jest.fn();

    await createReport(req, res, next);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.body.error).toMatch(/at least 10 characters/i);
  });

  it('allows submission without location permission', async () => {
    jest.spyOn(SafetyReport.prototype, 'save').mockImplementation(function (this: any) {
      this._id = new mongoose.Types.ObjectId();
      return Promise.resolve(this);
    });

    const req = mockReq({
      user: { userId: userId.toString(), role: 'user' },
      body: {
        category: 'road_damage',
        description: 'Large pothole on the curve causing riders to swerve',
      },
    });
    const res = mockRes();
    const next = jest.fn();

    await createReport(req, res, next);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.body.report.status).toBe('pending');
    expect(res.body.report.category).toBe('road_damage');
  });

  it('blocks non-admin users from verifying reports', async () => {
    const req = mockReq({
      user: { userId: userId.toString(), role: 'user' }, // normal user
      params: { id: new mongoose.Types.ObjectId().toString() },
    });
    const res = mockRes();
    const next = jest.fn();

    await verifyReport(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.body.error).toMatch(/administrator/i);
  });

  it('allows administrator to verify reports', async () => {
    const reportDoc = new SafetyReport({
      userId,
      category: 'poor_lighting',
      description: 'Verified broken light pole',
      status: 'pending',
    });

    jest.spyOn(SafetyReport, 'findById').mockResolvedValue(reportDoc as any);
    jest.spyOn(reportDoc, 'save').mockResolvedValue(reportDoc as any);

    const req = mockReq({
      user: { userId: adminId.toString(), role: 'admin' }, // admin
      params: { id: reportDoc._id.toString() },
    });
    const res = mockRes();
    const next = jest.fn();

    await verifyReport(req, res, next);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(reportDoc.status).toBe('verified');
    expect(reportDoc.verifiedBy?.toString()).toBe(adminId.toString());
  });

  it('blocks non-admin users from rejecting reports', async () => {
    const req = mockReq({
      user: { userId: userId.toString(), role: 'user' },
      params: { id: new mongoose.Types.ObjectId().toString() },
      body: { reason: 'Invalid' },
    });
    const res = mockRes();
    const next = jest.fn();

    await rejectReport(req, res, next);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(res.body.error).toMatch(/administrator/i);
  });
});
