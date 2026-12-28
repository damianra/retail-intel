import { Router } from 'express';
import {
  aprobar,
  editar,
  list,
  proponer,
  rechazar,
} from '../controllers/reglas.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);
router.get('/', list);
router.post('/', proponer); // any user may propose (origen='manual')
router.patch('/:id', editar); // edits insert version+1 propuesta
// HITL gate: ADMIN or the dedicated APROBADOR role transitions a
// propuesta (SPEC-09.3 — same approval pattern as PO >$50k).
router.post('/:id/aprobar', requireRole('ADMIN', 'APROBADOR'), aprobar);
router.post('/:id/rechazar', requireRole('ADMIN', 'APROBADOR'), rechazar);

export default router;
