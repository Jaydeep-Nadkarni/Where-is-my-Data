// One Socket.IO connection per tab. The server only says which topic changed; pages then re-read
// through the normal API, so nothing sensitive travels over the socket.
import { useEffect, useState } from 'react';
import { io } from 'socket.io-client';

let socket = null;
const listeners = new Set();
const statusListeners = new Set();
let status = 'connecting';
const setStatus = (s) => { status = s; statusListeners.forEach((fn) => fn(s)); };

function ensure() {
  if (socket) return socket;
  socket = io({ path: '/api/v1/live', transports: ['websocket'], withCredentials: true });
  socket.on('ready', () => setStatus('live'));
  socket.on('disconnect', () => setStatus('offline'));
  socket.on('connect_error', () => setStatus('offline'));
  socket.on('change', (m) => listeners.forEach((fn) => fn(m)));
  return socket;
}

export function closeLive() { socket?.close(); socket = null; setStatus('offline'); }

// Calls onChange whenever one of the topics changes in the signed-in user's space.
export function useLive(topics, onChange) {
  const key = topics.join(',');
  useEffect(() => {
    if (!topics.length) return undefined;
    ensure();
    const fn = (m) => { if (topics.includes(m.topic)) onChange(m); };
    listeners.add(fn);
    return () => listeners.delete(fn);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, onChange]);
}

export function useLiveStatus() {
  const [s, setS] = useState(status);
  useEffect(() => { ensure(); statusListeners.add(setS); return () => statusListeners.delete(setS); }, []);
  return s;
}
