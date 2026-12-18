// Copies the app's pages (web/) into www/ and tells them the address of the server.
// Run: npm run build:web   (the GitHub build does this before every build)
//   EGY_API=https://register.egyplasma.com/admin/applicants/app_api.php  (default: "egyApi" in package.json)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const api = process.env.EGY_API || pkg.egyApi;
const src = path.join(root, 'web');
const out = path.join(root, 'www');

fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(src, out, { recursive: true, filter: f => !path.basename(f).startsWith('.') });
const cfg = path.join(out, 'assets', 'config.js');
fs.writeFileSync(cfg, `// Made by scripts/build-web.mjs\nwindow.EGY_CONFIG = ${JSON.stringify({ api, app: true, version: pkg.version })};\n`);
console.log(`www/ ready, API ${api}`);
