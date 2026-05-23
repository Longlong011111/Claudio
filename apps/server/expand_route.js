/**
 * HTTP wrappers for NCM calls used by the Python expand_library script.
 * The script doesn't reimplement NCM auth — it inherits whatever cookie
 * the Node server currently holds (set by QR login + persisted via setCookie).
 *
 * All routes are GET, JSON response. 401 means no cookie / login required;
 * 502 means NCM returned an error or network failed.
 */
function send502(res, err) {
  return res.status(502).json({ error: 'upstream_failed', detail: String(err?.message || err) });
}

function sendBadId(res, field) {
  return res.status(400).json({ error: `missing_${field}` });
}

export function registerExpandRoutes(app) {
  // Dynamic-imported so the route file itself stays decoupled from ncm_api's
  // import-time side effects. Helps test mocking too.
  let ncm;
  async function getNcm() {
    if (!ncm) ncm = await import('./ncm_api.js');
    return ncm;
  }

  app.get('/api/ncm/personal_fm', async (_req, res) => {
    try {
      const api = await getNcm();
      const songs = await api.personalFm();
      res.json({ songs });
    } catch (err) {
      if (err?.message === 'not_logged_in') return res.status(401).json({ error: 'not_logged_in' });
      send502(res, err);
    }
  });

  app.get('/api/ncm/recommend_songs', async (_req, res) => {
    try {
      const api = await getNcm();
      const songs = await api.dailyRecommendSongs();
      res.json({ songs });
    } catch (err) {
      if (err?.message === 'not_logged_in') return res.status(401).json({ error: 'not_logged_in' });
      send502(res, err);
    }
  });

  app.get('/api/ncm/simi_artist', async (req, res) => {
    const id = req.query.id;
    if (!id) return sendBadId(res, 'id');
    const limit = Number(req.query.limit) || 10;
    try {
      const api = await getNcm();
      const artists = await api.simiArtist(String(id), limit);
      res.json({ artists });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/artist_top_song', async (req, res) => {
    const id = req.query.id;
    if (!id) return sendBadId(res, 'id');
    const limit = Number(req.query.limit) || 5;
    try {
      const api = await getNcm();
      const songs = await api.artistTopSongs(String(id), limit);
      res.json({ songs });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/artist_songs', async (req, res) => {
    const id = req.query.id;
    if (!id) return sendBadId(res, 'id');
    const limit = Number(req.query.limit) || 5;
    try {
      const api = await getNcm();
      const songs = await api.artistRecentSongs(String(id), limit);
      res.json({ songs });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/search_artist', async (req, res) => {
    const keywords = req.query.keywords;
    if (!keywords) return sendBadId(res, 'keywords');
    const limit = Number(req.query.limit) || 3;
    try {
      const api = await getNcm();
      const artists = await api.searchArtist(String(keywords), limit);
      res.json({ artists });
    } catch (err) { send502(res, err); }
  });

  app.get('/api/ncm/song_detail', async (req, res) => {
    const ids = req.query.ids;
    if (!ids) return sendBadId(res, 'ids');
    try {
      const api = await getNcm();
      const songs = await api.songDetail(String(ids));
      res.json({ songs });
    } catch (err) { send502(res, err); }
  });
}
