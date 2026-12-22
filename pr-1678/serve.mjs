import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [toolRoot, root, port] = process.argv.slice(2);
const { createServer } = await import(pathToFileURL(resolve(toolRoot, 'node_modules/vite/dist/node/index.js')));
process.chdir(root);
process.env.NODE_ENV = 'development';
process.env.FORGE_TUNNEL = '1';
process.env.PRODUCT_TYPE = 'lite';
process.env.VITE_MIXPANEL_TOKEN = 'welcome-browser-fixture';
const server = await createServer({
  root, cacheDir: resolve(toolRoot, 'node_modules/.vite-welcome-timing-' + port),
  server: { host: '127.0.0.1', port: Number(port), strictPort: true, hmr: false },
});
await server.listen();
server.printUrls();
