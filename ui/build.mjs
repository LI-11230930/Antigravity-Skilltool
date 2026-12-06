import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(__dirname, '../server');
const require = createRequire(path.join(serverDir, 'package.json'));
const { build } = require('esbuild');
const distDir = path.join(serverDir, 'dist');
fs.mkdirSync(distDir, { recursive: true });

const result = await build({
  entryPoints: [path.join(__dirname, 'app.ts')],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  write: false,
  nodePaths: [path.join(serverDir, 'node_modules')],
});

const jsCode = result.outputFiles[0].text;
const cssCode = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Skill Vault Pilot</title>
  <style>${cssCode}</style>
</head>
<body>
  <div id="root"></div>
  <script type="module">${jsCode}</script>
</body>
</html>
`;

const outPath = path.join(distDir, 'app.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`Built self-contained MCP App HTML: ${outPath} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
