import { jsonResponse } from './_shared/guards.ts';
import type { WorkerModule } from './registry.ts';

export const healthModule: WorkerModule = {
  name: 'health',
  register(router) {
    router.get('/api/v2/health', () => {
      return jsonResponse({
        ok: true,
        module: 'health',
        version: 'v2',
        timestamp: new Date().toISOString(),
      });
    });
  },
};
