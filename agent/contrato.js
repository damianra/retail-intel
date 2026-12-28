// SPEC-05 — recommendation contract (zod).
//
// Two schemas, matching the governing principle (the LLM narrates,
// never classifies):
// - narrativaSchema: what the model is asked to produce — title,
//   action, impact, confidence, narrative. Structural fields stay
//   code-computed.
// - recomendacionSchema: the full row as `persistir` inserts it —
//   LLM fields + deterministic fields from detectar-patrones.
import { z } from 'zod';

export const narrativaSchema = z.object({
  titulo: z.string().min(1).max(200),
  accion: z.string().min(1),
  impacto_estimado: z.string().min(1),
  confianza: z.number().min(0).max(1),
  narrativa_md: z.string().min(1),
});

export const recomendacionSchema = narrativaSchema.extend({
  tipo: z.enum([
    'quiebre_recurrente',
    'riesgo_quiebre',
    'quiebre_sistemico',
    'precio_riesgo',
  ]),
  entidad_tipo: z.enum(['producto', 'categoria', 'proveedor']),
  entidad_id: z.number().int(),
  severidad: z.enum(['verde', 'amarillo', 'rojo', 'critico']),
  evidencia: z
    .array(z.object({ metrica: z.string(), valor: z.union([z.number(), z.string()]) }))
    .min(1),
  reglas_aplicadas: z.array(z.string()),
});
