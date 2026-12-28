import { serviceInfo } from '../models/info.model.js';

export async function info(req, res) {
  res.json(await serviceInfo());
}
