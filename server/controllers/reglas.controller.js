import { z } from 'zod';
import { openDb } from '../db.js';
import {
  aprobarRegla,
  listReglas,
  proponerRegla,
  rechazarRegla,
} from '../models/reglas.model.js';

const ESTADOS = new Set([
  'propuesta',
  'aprobada',
  'rechazada',
  'activa',
  'deprecada',
]);

const SLUG_RE = /^[a-z0-9][a-z0-9-]{2,60}$/;

const propuestaSchema = z.object({
  slug: z.string().regex(SLUG_RE, 'slug must be kebab-case'),
  descripcion: z.string().trim().min(10).max(2000),
  formula: z.string().trim().max(4000).nullish(),
  evidencia: z.record(z.unknown()).nullish(),
});

const edicionSchema = propuestaSchema.omit({ slug: true });

const idParam = (v) => (/^\d+$/.test(v ?? '') ? Number(v) : null);

export async function list(req, res) {
  const { estado } = req.query;
  if (estado && !ESTADOS.has(estado)) {
    return res.status(400).json({ error: `invalid estado: ${estado}` });
  }
  res.json({ items: await listReglas(await openDb(), { estado }) });
}

export async function proponer(req, res) {
  const parsed = propuestaSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(422)
      .json({ error: 'invalid rule', issues: parsed.error.issues });
  }
  const row = await proponerRegla(await openDb(), {
    ...parsed.data,
    evidencia: parsed.data.evidencia ?? {},
    origen: 'manual',
    usuarioId: req.usuario.id,
  });
  res.status(201).json(row);
}

// PATCH /:id — editing a rule inserts version+1 as a new propuesta;
// the row itself is never mutated (SPEC-09.4).
export async function editar(req, res) {
  const id = idParam(req.params.id);
  if (id == null) {
    return res.status(400).json({ error: 'id expects a positive integer' });
  }
  const db = await openDb();
  const base = await db.get('SELECT slug FROM reglas_negocio WHERE id = ?', [id]);
  if (!base) return res.status(404).json({ error: 'rule not found' });
  const parsed = edicionSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(422)
      .json({ error: 'invalid rule', issues: parsed.error.issues });
  }
  const row = await proponerRegla(db, {
    slug: base.slug,
    ...parsed.data,
    evidencia: parsed.data.evidencia ?? {},
    origen: 'manual',
    usuarioId: req.usuario.id,
  });
  res.status(201).json(row);
}

const transition = (fn) => async (req, res) => {
  const id = idParam(req.params.id);
  if (id == null) {
    return res.status(400).json({ error: 'id expects a positive integer' });
  }
  const r = await fn(await openDb(), { id, usuarioId: req.usuario.id });
  if (r.error) return res.status(r.status).json({ error: r.error });
  const { status, ...body } = r;
  res.status(status).json(body);
};

export const aprobar = transition(aprobarRegla);
export const rechazar = transition(rechazarRegla);
