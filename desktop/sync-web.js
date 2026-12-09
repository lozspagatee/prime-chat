// Copies the web app (one folder up) into desktop/web so it is packaged with the desktop app.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..'), dst = path.join(__dirname, 'web');
fs.rmSync(dst, { recursive: true, force: true });
for (const f of ['index.html', 'manifest.webmanifest', 'js', 'vendor', 'icons']) fs.cpSync(path.join(src, f), path.join(dst, f), { recursive: true });
console.log('web app copied to', dst);
