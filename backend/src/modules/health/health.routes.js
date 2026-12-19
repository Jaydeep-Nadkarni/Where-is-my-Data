import { Router } from 'express';

export function healthRoutes(healthService) {
  const r = Router();
  r.get('/health', (_req, res) => res.json(healthService.liveness()));
  r.get('/health/ready', async (_req, res) => {
    const result = await healthService.readiness();
    res.status(result.status === 'ready' ? 200 : 503).json(result);
  });
  return r;
}
