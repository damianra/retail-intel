// requireAuth: demands `Authorization: Bearer <jwt>` with a current
// token_version. Sets req.usuario = {id, email, nombre, rol}.
import { usuarioParaToken, verificarAccessToken } from '../models/auth.model.js';

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'authentication required' });
  }
  try {
    const payload = await verificarAccessToken(token);
    const usuario = await usuarioParaToken(payload);
    if (!usuario) {
      return res.status(401).json({ error: 'invalid or expired session' });
    }
    req.usuario = usuario;
    next();
  } catch {
    res.status(401).json({ error: 'invalid or expired session' });
  }
}

// requireRole('ADMIN') runs AFTER requireAuth — 403 when
// req.usuario.rol is not in the list.
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.usuario || !roles.includes(req.usuario.rol)) {
      return res.status(403).json({ error: 'insufficient permissions' });
    }
    next();
  };
}
