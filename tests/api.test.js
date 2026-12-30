import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createGoals } from '../server/goals.js';
import { createGoalsServer } from '../server/app.js';

process.emitWarning = () => {};
const KEY = 'chave-de-teste-metas-123';
let server, base;
const call = async (method, path, { body, key = KEY, raw, headers = {} } = {}) => {
  const h = { ...headers };
  if (key) h['X-Api-Key'] = key;
  if (body !== undefined) h['Content-Type'] = 'application/json';
  const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return raw ? res : { status: res.status, body: await res.json() };
};
beforeAll(async () => {
  const goals = createGoals(':memory:', { now: () => new Date('2026-11-11T15:00:00Z') });
  server = createGoalsServer({ goals, apiKey: KEY, rateLimit: { limit: 10_000, windowMs: 60_000 } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

describe('API', () => {
  it('exige chave', async () => {
    expect((await call('GET', '/api/ciclos', { key: '' })).status).toBe(401);
    expect((await call('GET', '/api/ciclos', { key: 'errada-errada-errada' })).body.error.code).toBe('invalid_key');
  });

  it('ciclo, objetivo, check-in assinado e CSV', async () => {
    const c = (await call('POST', '/api/ciclos', { body: { quarter: '2026-T4' } })).body;
    expect((await call('GET', '/api/config')).body.currentCycleId).toBe(c.id);
    const bad = await call('POST', '/api/objetivos', { body: { cycleId: c.id, title: 'X', krs: [{ title: '' }] } });
    expect([bad.status, Object.keys(bad.body.error.details)]).toEqual([422, ['krs.0.title', 'krs.0.start', 'krs.0.target']]);
    const g = (await call('POST', '/api/objetivos', { body: { cycleId: c.id, title: 'Ler', krs: [{ title: 'Livros', start: 0, target: 6, unit: 'livros' }] } })).body;
    const r = await call('POST', `/api/objetivos/${g.id}/checkin`, { body: { values: { [g.krs[0].id]: 3 }, confidence: 'alta', comment: 'Metade!' }, headers: { 'X-Pessoa': encodeURIComponent('Ana Lúcia') } });
    expect(r.body.checkins[0]).toMatchObject({ author: 'Ana Lúcia', progress: 0.5 });
    expect(r.body.status).toBe('no_ritmo');
    const csv = await (await call('GET', `/api/ciclos/${c.id}/exportar.csv`, { raw: true })).text();
    expect(csv).toMatch(/Ler;;no ritmo;50;Livros;0;3;6;livros;50;2026-11-11/);
    expect((await call('GET', '/api/objetivos/999')).status).toBe(404);
  });
});
