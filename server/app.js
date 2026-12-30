/**
 * API do quadro de metas. Com API_KEY definida, toda rota exige o cabeçalho X-Api-Key.
 * O cabeçalho opcional X-Pessoa (nome, com encodeURIComponent) assina os check-ins.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError, createHttpServer, createRouter, readJson, sendJson, sendText } from './http.js';
import { toCsv } from './csv.js';

const digest = (s) => createHash('sha256').update(String(s)).digest();
const person = (req) => {
  try {
    return decodeURIComponent(String(req.headers['x-pessoa'] ?? '')).trim().slice(0, 60);
  } catch {
    return '';
  }
};

export function createGoalsServer({ goals, apiKey = '', staticDir = null, corsOrigins = [], rateLimit = { limit: 1200, windowMs: 60_000 } }) {
  const expected = apiKey ? digest(apiKey) : null;
  const guard = (handler) => async (ctx) => {
    if (expected) {
      const given = ctx.req.headers['x-api-key'];
      if (!given) throw new HttpError(401, 'missing_key', 'Informe a chave de acesso (cabeçalho X-Api-Key).');
      if (!timingSafeEqual(digest(given), expected)) throw new HttpError(401, 'invalid_key', 'Chave de acesso inválida.');
    }
    return handler(ctx);
  };
  const json = (status, fn) => guard(async (ctx) => sendJson(ctx.res, status, await fn(ctx)));
  const body = (req) => readJson(req, { limit: 64 * 1024 });

  const router = createRouter()
    .get('/api/config', json(200, () => ({ today: goals.today(), timeZone: goals.timeZone, limits: goals.LIMITS, currentCycleId: goals.currentCycleId(), keyRequired: Boolean(expected) })))
    .get('/api/ciclos', json(200, () => goals.cycles()))
    .post('/api/ciclos', json(201, async ({ req }) => goals.createCycle(await body(req))))
    .get('/api/ciclos/:id', json(200, ({ params }) => goals.cycle(params.id)))
    .patch('/api/ciclos/:id', json(200, async ({ req, params }) => goals.updateCycle(params.id, await body(req))))
    .post('/api/ciclos/:id/encerrar', json(200, async ({ req, params }) => goals.closeCycle(params.id, await body(req))))
    .post('/api/ciclos/:id/ordem', json(200, async ({ req, params }) => goals.reorder(params.id, (await body(req)).ids)))
    .get('/api/ciclos/:id/arquivados', json(200, ({ params }) => goals.archived(params.id)))
    .post('/api/objetivos', json(201, async ({ req }) => goals.createGoal(await body(req))))
    .get('/api/objetivos/:id', json(200, ({ params }) => goals.detail(params.id)))
    .patch('/api/objetivos/:id', json(200, async ({ req, params }) => goals.updateGoal(params.id, await body(req))))
    .delete('/api/objetivos/:id', json(200, async ({ req, params }) => goals.removeGoal(params.id, (await body(req)).confirm)))
    .post('/api/objetivos/:id/arquivar', json(200, ({ params }) => goals.archive(params.id)))
    .post('/api/objetivos/:id/restaurar', json(200, ({ params }) => goals.restore(params.id)))
    .post('/api/objetivos/:id/checkin', json(200, async ({ req, params }) => goals.checkin(params.id, await body(req), person(req))))
    .put('/api/objetivos/:id/revisao', json(200, async ({ req, params }) => goals.review(params.id, await body(req))))
    .post('/api/objetivos/:id/krs', json(201, async ({ req, params }) => goals.addKr(params.id, await body(req))))
    .patch('/api/krs/:id', json(200, async ({ req, params }) => goals.updateKr(params.id, await body(req))))
    .delete('/api/krs/:id', json(200, ({ params }) => goals.removeKr(params.id)))
    .post('/api/krs/:id/marcos', json(201, async ({ req, params }) => goals.addMilestone(params.id, await body(req))))
    .patch('/api/marcos/:id', json(200, async ({ req, params }) => goals.updateMilestone(params.id, await body(req))))
    .delete('/api/marcos/:id', json(200, ({ params }) => goals.removeMilestone(params.id)))
    .get(
      '/api/ciclos/:id/exportar.csv',
      guard(({ res, params }) => {
        const rows = goals.csvRows(params.id);
        const head = ['Ciclo', 'Objetivo', 'Responsável', 'Situação', 'Progresso do objetivo (%)', 'Resultado-chave', 'Início', 'Atual', 'Alvo', 'Unidade', 'Progresso (%)', 'Último check-in'];
        return sendText(res, 200, toCsv([head, ...rows]), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="metas-ciclo-${Number(params.id)}.csv"` });
      }),
    );

  return createHttpServer({ router, staticDir, corsOrigins, rateLimit });
}
