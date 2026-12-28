import { Router } from 'express';
import { resumen } from '../controllers/metrics.controller.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.get('/', requireAuth, resumen);

export default router;
