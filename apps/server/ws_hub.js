import { WebSocketServer } from 'ws';

/**
 * @param {import('node:http').Server} server
 */
export function attachWs(server) {
  const wss = new WebSocketServer({ server, path: '/stream' });
  const clients = new Set();

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    ws.on('error', () => clients.delete(ws));
  });

  return {
    broadcast(msg) {
      const data = JSON.stringify(msg);
      for (const c of clients) {
        if (c.readyState === 1) {
          try { c.send(data); } catch { /* ignore */ }
        }
      }
    },
    close() {
      wss.close();
    },
  };
}
