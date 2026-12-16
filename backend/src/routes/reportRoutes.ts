import { Router } from 'express';
import {
  createReport,
  getReports,
  getReportById,
  verifyReport,
  rejectReport,
  deleteReport,
} from '../controllers/reportController';
import { authenticateToken, optionalAuth } from '../middleware/auth';
import { reportRateLimiter } from '../middleware/rateLimiter';

const router = Router();

// Submit report (Authenticated + Rate limited)
router.post('/', authenticateToken, reportRateLimiter, createReport);

// Retrieve reports (Filters: category, status, location, date)
router.get('/', optionalAuth, getReports);

// Retrieve details of a particular report
router.get('/:id', optionalAuth, getReportById);

// Moderation: Verify a report (Admin only)
router.patch('/:id/verify', authenticateToken, verifyReport);

// Moderation: Reject a report (Admin only)
router.patch('/:id/reject', authenticateToken, rejectReport);

// Moderation: Delete a report (Admin only)
router.delete('/:id', authenticateToken, deleteReport);

export default router;
