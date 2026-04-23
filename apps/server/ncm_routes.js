import { createLoginQR, pollLoginStatus, saveCookie } from './ncm_auth.js';
import { setCookie as setApiCookie } from './ncm_api.js';

export function registerNcmRoutes(app) {
  app.post('/api/ncm/qr', async (_req, res) => {
    try {
      const out = await createLoginQR();
      res.json(out);
    } catch (err) {
      res.status(500).json({ error: 'qr_create_failed', detail: String(err) });
    }
  });

  app.post('/api/ncm/qr/poll', async (req, res) => {
    const { key } = req.body ?? {};
    if (!key) return res.status(400).json({ error: 'missing_key' });
    try {
      const status = await pollLoginStatus(key);
      if (status.code === 803 && status.cookie) {
        saveCookie(status.cookie);
        setApiCookie(status.cookie);
      }
      res.json(status);
    } catch (err) {
      res.status(500).json({ error: 'qr_poll_failed', detail: String(err) });
    }
  });
}
