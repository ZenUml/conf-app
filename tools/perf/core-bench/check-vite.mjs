// Keep this standalone npm harness on the patched Vite 6 line (GHSA-p4f5-76q4-ffq7).
import { version } from 'vite';

console.log('core-bench Vite', version);
const [major, minor, patch] = version.split('.').map(Number);
if (major !== 6 || !(minor > 4 || (minor === 4 && patch >= 6))) {
  throw new Error('Expected Vite >=6.4.6 <7 for core-bench');
}
