import { describe, it, expect } from 'vitest';
import http from 'node:http';
import { WebSocket } from 'ws';
import { attachWs } from '../ws_hub.js';

function listen() {
  return new Promise((resolve) => {
    const server = http.createServer();
    const hub = attachWs(server);
    server.listen(0, () => resolve({ server, hub, port: server.address().port }));
  });
}

describe('attachWs', () => {
  it('broadcasts JSON messages to connected clients', async () => {
    const { server, hub, port } = await listen();
    const client = new WebSocket(`ws://127.0.0.1:${port}/stream`);

    const received = await new Promise((resolve, reject) => {
      client.on('open', () => {
        setTimeout(() => hub.broadcast({ type: 'hello', n: 1 }), 10);
      });
      client.on('message', (buf) => resolve(JSON.parse(buf.toString())));
      client.on('error', reject);
    });

    expect(received).toEqual({ type: 'hello', n: 1 });
    client.close();
    await new Promise(r => server.close(r));
  });
});
