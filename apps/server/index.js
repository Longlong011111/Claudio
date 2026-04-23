import express from 'express';

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  return app;
}

// 直接运行时才 listen；被 import 时不自动启动（便于测试）
const isDirectRun = !!process.argv[1]
  && import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}`;
if (isDirectRun) {
  const app = createApp();
  const port = Number(process.env.PORT ?? 8080);
  app.listen(port, () => console.log(`[server] listening on :${port}`));
}
