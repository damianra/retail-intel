import { Router } from 'express';
import { feedback, list } from '../controllers/recomendaciones.controller.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);
router.get('/', list);
router.post('/:id/feedback', feedback);

export default router;
