import React, { useEffect, useState, useRef } from 'react';

const POLL_INTERVAL = 1500;

export default function QrLogin({ onClose }) {
  const [qr, setQr] = useState(null);      // { key, qrImg }
  const [status, setStatus] = useState('loading...');
  const pollTimer = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    (async () => {
      try {
        const r = await fetch(`${window.claudio.serverUrl}/api/ncm/qr`, { method: 'POST' });
        if (!r.ok) throw new Error(`${r.status}`);
        const data = await r.json();
        if (!mounted.current) return;
        setQr(data);
        setStatus('waiting for scan...');
        poll(data.key);
      } catch (err) {
        setStatus(`failed: ${String(err)}`);
      }
    })();

    return () => {
      mounted.current = false;
      if (pollTimer.current) clearTimeout(pollTimer.current);
    };
  }, []);

  async function poll(key) {
    if (!mounted.current) return;
    try {
      const r = await fetch(`${window.claudio.serverUrl}/api/ncm/qr/poll`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key }),
      });
      const s = await r.json();
      if (!mounted.current) return;

      if (s.code === 803) {
        setStatus('logged in ✔  cookie saved');
        setTimeout(() => mounted.current && onClose(), 1200);
        return;
      }
      if (s.code === 800) {
        setStatus('QR expired, close and retry');
        return;
      }
      if (s.code === 802) setStatus('scanned, confirm on phone...');
      else if (s.code === 801) setStatus('waiting for scan...');
      else setStatus(`code ${s.code}: ${s.message || ''}`);

      pollTimer.current = setTimeout(() => poll(key), POLL_INTERVAL);
    } catch (err) {
      setStatus(`poll error: ${String(err)}`);
      pollTimer.current = setTimeout(() => poll(key), POLL_INTERVAL * 2);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>SCAN TO LOGIN</h2>
        <div className="qr">
          {qr?.qrImg ? <img src={qr.qrImg} alt="QR" /> : <div style={{ padding: 80, color: '#888' }}>loading...</div>}
        </div>
        <div className="status">{status}</div>
        <button className="link-btn" onClick={onClose}>close</button>
      </div>
    </div>
  );
}
