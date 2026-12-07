// `npm run dev`: starts the Vite dev server, then opens Electron on it. Closing the window stops both.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import electron from 'electron'; // the electron package exports the path to its binary

const server = await createServer({ server: { port: 5174, strictPort: true } });
await server.listen();
const url = server.resolvedUrls.local[0];

const app = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, BOXI_DEV_URL: url } });
app.on('close', async (code) => { await server.close(); process.exit(code ?? 0); });
