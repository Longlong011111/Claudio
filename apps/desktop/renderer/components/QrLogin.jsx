import React from 'react';
export default function QrLogin({ onClose }) {
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>SCAN TO LOGIN</h2>
        <div className="qr">[qr placeholder]</div>
        <div className="status">(not wired yet)</div>
        <button onClick={onClose}>close</button>
      </div>
    </div>
  );
}
