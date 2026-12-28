import { Router } from 'express';
import * as c from '../controllers/intel.controller.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);
router.get('/quiebres/resumen', c.resumen);
router.get('/quiebres/heatmap', c.heatmap);
router.get('/quiebres/top', c.top);
router.get('/quiebres/proveedores', c.proveedores);
router.get('/quiebres/correlacion-precio', c.correlacionPrecio);
router.get('/precios/resumen', c.resumenPrecios);
router.get('/precios/tabla', c.tablaPrecios);
router.get('/precios/cadenas', c.cadenasPrecios);
router.get('/trends/precios', c.tendenciasPrecios);
router.get('/alertas', c.alertas);
router.get('/ejecutivo', c.ejecutivo);
router.post('/consulta', c.consulta);

export default router;
