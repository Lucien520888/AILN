/**
 * Copies the boot-phase shims into dist/ after webpack runs.
 * They are plain JS (no bundling needed) and must land at the paths declared
 * in boot.json.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const targets = [
  { src: 'boot-scripts/earlyload.js', dest: 'dist/earlyload/earlyload.js' },
  { src: 'boot-scripts/preload.js', dest: 'dist/preload/preload.js' },
];

for (const t of targets) {
  const from = path.join(root, t.src);
  const to = path.join(root, t.dest);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  console.log(`boot shim → ${t.dest}`);
}
