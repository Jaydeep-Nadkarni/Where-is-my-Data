// Prints one real snapshot of this machine's connections (for checking the agent without Electron).
import { createMonitor } from './monitor.js';
const snap = await createMonitor().tick();
console.log(JSON.stringify({ connections: snap.length, sample: snap.slice(0, 8) }, null, 1));
