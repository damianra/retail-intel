// Q3 resolution: one parameterized pipeline, node sets per profile.
// corridas.agente + candidate_hash already isolate runs per profile;
// retrieve/narrar/persistir/reindex are profile-agnostic.
import { leerQuiebres } from './nodes/leer-quiebres.js';
import { detectarPatrones } from './nodes/detectar-patrones.js';
import { leerPrecios } from './nodes/leer-precios.js';
import { detectarPrecios } from './nodes/detectar-precios.js';

export const PERFILES = {
  quiebres: {
    agente: 'analista-quiebres',
    leer: leerQuiebres,
    detectar: detectarPatrones,
  },
  precios: {
    agente: 'analista-precios',
    leer: leerPrecios,
    detectar: detectarPrecios,
  },
};
