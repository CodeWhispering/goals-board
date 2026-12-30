// Demonstração: banco em memória com ciclos e objetivos com check-ins. npm run build && npm run demo
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const emitWarning = process.emitWarning;
process.emitWarning = (w, ...a) => (String(w).includes('SQLite') ? undefined : emitWarning.call(process, w, ...a));
const { createGoals } = await import('../server/goals.js');
const { createGoalsServer } = await import('../server/app.js');
const { seed } = await import('./exemplos.mjs');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const i = process.argv.indexOf('--porta');
const port = Number(i >= 0 ? process.argv[i + 1] : 3047);
const goals = createGoals(':memory:', { timeZone: process.env.FUSO || 'America/Sao_Paulo' });
const ids = seed(goals);
const dist = resolve(root, 'dist');
const server = createGoalsServer({ goals, staticDir: existsSync(dist) ? dist : null, rateLimit: { limit: 5000, windowMs: 60_000 } });
server.listen(port, '127.0.0.1', () => {
  console.log(`Demonstração em http://127.0.0.1:${port} — objetivos de exemplo, apagados ao sair`);
  process.send?.({ ready: true, port, ids });
});
const stop = () => server.close(() => process.exit(0));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
