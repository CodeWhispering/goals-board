/**
 * Ciclos, metas (objetivos), resultados-chave, marcos, check-ins e revisão de fim de ciclo.
 */
import { openDatabase, transaction } from './db.js';
import { HttpError } from './http.js';
import { addDays, daysBetween, finalScore, goalProgress, isDate, krProgress, quarterRange, status, todayIn, weekStart } from './shared/progress.js';

export const LIMITS = { title: 120, description: 1000, owner: 60, unit: 20, comment: 1000, text: 2000, krs: 8, milestones: 20, goals: 30, cycleName: 60, value: 1e12 };
export const CONFIDENCE = ['alta', 'media', 'baixa'];
export const DECISIONS = ['concluir', 'levar'];

const MIGRATIONS = [
  `CREATE TABLE cycles (
     id INTEGER PRIMARY KEY,
     name TEXT NOT NULL,
     start_date TEXT NOT NULL,
     end_date TEXT NOT NULL,
     closed_at TEXT,
     created_at TEXT NOT NULL
   );
   CREATE TABLE goals (
     id INTEGER PRIMARY KEY,
     cycle_id INTEGER NOT NULL REFERENCES cycles(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     owner TEXT NOT NULL DEFAULT '',
     position INTEGER NOT NULL,
     archived_at TEXT,
     carried_from INTEGER,
     review TEXT,
     created_at TEXT NOT NULL
   );
   CREATE TABLE krs (
     id INTEGER PRIMARY KEY,
     goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     kind TEXT NOT NULL,
     start_value REAL NOT NULL DEFAULT 0,
     target_value REAL NOT NULL DEFAULT 0,
     current_value REAL NOT NULL DEFAULT 0,
     unit TEXT NOT NULL DEFAULT '',
     position INTEGER NOT NULL
   );
   CREATE TABLE milestones (
     id INTEGER PRIMARY KEY,
     kr_id INTEGER NOT NULL REFERENCES krs(id) ON DELETE CASCADE,
     title TEXT NOT NULL,
     due_date TEXT,
     done_at TEXT,
     position INTEGER NOT NULL
   );
   CREATE TABLE checkins (
     id INTEGER PRIMARY KEY,
     goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
     date TEXT NOT NULL,
     week TEXT NOT NULL,
     confidence TEXT NOT NULL,
     comment TEXT NOT NULL DEFAULT '',
     author TEXT NOT NULL DEFAULT '',
     snapshot TEXT NOT NULL,
     progress REAL NOT NULL,
     created_at TEXT NOT NULL,
     UNIQUE (goal_id, week)
   );`,
];

const invalid = (details) => new HttpError(422, 'validation_failed', 'Confira os campos destacados.', details);
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const cleanText = (s) => String(s ?? '').replace(/\r\n/g, '\n').trim();
const num = (v) => (v === '' || v === null || v === undefined ? NaN : typeof v === 'number' ? v : Number(String(v).replace(',', '.')));

export function createGoals(file = ':memory:', { now = () => new Date(), timeZone = 'America/Sao_Paulo' } = {}) {
  const db = openDatabase(file, MIGRATIONS);
  const today = () => todayIn(timeZone, now());
  const stamp = () => now().toISOString();

  // ---------------------------------------------------------------- leitura
  const getRow = (table, id, what) => {
    const r = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(id));
    if (!r) throw new HttpError(404, 'not_found', `${what} não encontrado.`);
    return r;
  };
  const cycleRow = (id) => getRow('cycles', id, 'Ciclo');
  const goalRow = (id) => getRow('goals', id, 'Objetivo');
  const toCycle = (r) => ({ id: r.id, name: r.name, start: r.start_date, end: r.end_date, closedAt: r.closed_at });

  function krsOf(goalId) {
    return db
      .prepare('SELECT * FROM krs WHERE goal_id = ? ORDER BY position, id')
      .all(goalId)
      .map((r) => {
        const kr = { id: r.id, title: r.title, kind: r.kind, start: r.start_value, target: r.target_value, current: r.current_value, unit: r.unit };
        if (r.kind === 'milestones') {
          kr.milestones = db
            .prepare('SELECT * FROM milestones WHERE kr_id = ? ORDER BY position, id')
            .all(r.id)
            .map((m) => ({ id: m.id, title: m.title, due: m.due_date, done: Boolean(m.done_at), doneAt: m.done_at }));
        }
        kr.progress = krProgress(kr);
        return kr;
      });
  }
  const checkinsOf = (goalId) =>
    db
      .prepare('SELECT * FROM checkins WHERE goal_id = ? ORDER BY date, id')
      .all(goalId)
      .map((c) => ({ id: c.id, date: c.date, week: c.week, confidence: c.confidence, comment: c.comment, author: c.author, progress: c.progress, values: JSON.parse(c.snapshot) }));

  function goal(r, cycle, { full = false } = {}) {
    const krs = krsOf(r.id);
    const progress = goalProgress(krs);
    const checkins = checkinsOf(r.id);
    const t = today();
    const ref = cycle.closedAt || t > cycle.end ? cycle.end : t;
    const out = {
      id: r.id,
      cycleId: r.cycle_id,
      title: r.title,
      description: r.description,
      owner: r.owner,
      archivedAt: r.archived_at,
      carriedFrom: r.carried_from,
      review: r.review ? JSON.parse(r.review) : null,
      krs,
      progress,
      ...status(progress, cycle, ref),
      lastCheckin: checkins.at(-1) ?? null,
      checkinThisWeek: checkins.some((c) => c.week === weekStart(t)),
      // pontos para o gráfico de evolução: início do ciclo (0) e um por check-in
      history: [{ date: cycle.start, progress: 0 }, ...checkins.map((c) => ({ date: c.date, progress: c.progress }))],
    };
    if (full) out.checkins = checkins.slice().reverse();
    return out;
  }

  function cycleSummary(c) {
    const cycle = toCycle(c);
    const goals = db.prepare('SELECT * FROM goals WHERE cycle_id = ? AND archived_at IS NULL ORDER BY position, id').all(c.id).map((g) => goal(g, cycle));
    const t = today();
    const counts = Object.fromEntries(['concluida', 'comecando', 'no_ritmo', 'atencao', 'em_risco'].map((s) => [s, goals.filter((g) => g.status === s).length]));
    const totalDays = daysBetween(cycle.start, cycle.end) + 1;
    const phase = cycle.closedAt ? 'encerrado' : t < cycle.start ? 'futuro' : t > cycle.end ? 'revisao' : 'ativo';
    return {
      ...cycle,
      phase,
      totalDays,
      day: Math.min(totalDays, Math.max(0, daysBetween(cycle.start, t) + 1)),
      week: Math.min(Math.ceil(totalDays / 7), Math.max(0, Math.floor(daysBetween(cycle.start, t) / 7) + 1)),
      weeks: Math.ceil(totalDays / 7),
      progress: goals.length ? goals.reduce((s, g) => s + g.progress, 0) / goals.length : 0,
      counts,
      goals,
    };
  }

  const assertOpen = (cycleId) => {
    const c = cycleRow(cycleId);
    if (c.closed_at) throw new HttpError(409, 'cycle_closed', 'Este ciclo já foi encerrado; ele fica só para consulta.');
    return c;
  };
  const openGoal = (id) => {
    const g = goalRow(id);
    assertOpen(g.cycle_id);
    return g;
  };

  // ---------------------------------------------------------------- ciclos
  function validateCycle(input, { partial = false, ignore = null } = {}) {
    const d = {};
    const out = {};
    let src = input;
    if (input.quarter !== undefined) {
      const q = quarterRange(input.quarter);
      if (!q) return invalid({ quarter: 'Use o formato 2027-T1.' });
      src = { name: input.name || q.name, start: q.start, end: q.end };
    }
    if (!partial || src.name !== undefined) {
      out.name = clean(src.name);
      if (!out.name) d.name = 'Dê um nome ao ciclo.';
      else if (out.name.length > LIMITS.cycleName) d.name = `Até ${LIMITS.cycleName} caracteres.`;
    }
    for (const k of ['start', 'end']) {
      if (!partial || src[k] !== undefined) {
        out[k] = src[k];
        if (!isDate(out[k])) d[k] = 'Data inválida.';
      }
    }
    if (out.start && out.end && !d.start && !d.end) {
      const len = daysBetween(out.start, out.end) + 1;
      if (len < 7) d.end = 'O ciclo precisa ter pelo menos uma semana.';
      else if (len > 366) d.end = 'O ciclo pode ter no máximo um ano.';
      else {
        const clash = db.prepare('SELECT name FROM cycles WHERE start_date <= ? AND end_date >= ? AND id IS NOT ?').get(out.end, out.start, ignore);
        if (clash) d.start = `Coincide com o ciclo “${clash.name}”.`;
      }
    }
    if (Object.keys(d).length) return invalid(d);
    return out;
  }

  function createCycle(input = {}) {
    const v = validateCycle(input);
    if (v instanceof HttpError) throw v;
    const r = db.prepare('INSERT INTO cycles (name, start_date, end_date, created_at) VALUES (?, ?, ?, ?) RETURNING *').get(v.name, v.start, v.end, stamp());
    return cycleSummary(r);
  }

  function updateCycle(id, input = {}) {
    const c = assertOpen(id);
    const merged = { name: input.name ?? c.name, start: input.start ?? c.start_date, end: input.end ?? c.end_date };
    const v = validateCycle(merged, { ignore: c.id });
    if (v instanceof HttpError) throw v;
    const firstCheckin = db.prepare('SELECT MIN(k.date) AS d FROM checkins k JOIN goals g ON g.id = k.goal_id WHERE g.cycle_id = ?').get(c.id).d;
    if (firstCheckin && v.start > firstCheckin) throw invalid({ start: `Já há check-in em ${firstCheckin}; o início não pode ficar depois disso.` });
    db.prepare('UPDATE cycles SET name = ?, start_date = ?, end_date = ? WHERE id = ?').run(v.name, v.start, v.end, c.id);
    return cycleSummary(cycleRow(c.id));
  }

  const cycles = () => db.prepare('SELECT * FROM cycles ORDER BY start_date DESC').all().map((c) => {
    const s = cycleSummary(c);
    return { id: s.id, name: s.name, start: s.start, end: s.end, closedAt: s.closedAt, phase: s.phase, progress: s.progress, goals: s.goals.length };
  });

  /** Ciclo "atual": o ativo hoje; senão o que espera revisão; senão o próximo; senão o mais recente. */
  function currentCycleId() {
    const t = today();
    const all = db.prepare('SELECT * FROM cycles ORDER BY start_date').all();
    const pick = all.find((c) => !c.closed_at && c.start_date <= t && c.end_date >= t) ?? all.find((c) => !c.closed_at && c.end_date < t) ?? all.find((c) => c.start_date > t) ?? all.at(-1);
    return pick?.id ?? null;
  }

  // ---------------------------------------------------------------- metas
  function validateKr(input, { partial = false, kind } = {}) {
    const d = {};
    const out = {};
    if (!partial || input.title !== undefined) {
      out.title = clean(input.title);
      if (!out.title) d.title = 'Descreva o resultado-chave.';
      else if (out.title.length > LIMITS.title) d.title = `Até ${LIMITS.title} caracteres.`;
    }
    out.kind = kind ?? input.kind ?? 'number';
    if (!['number', 'milestones'].includes(out.kind)) d.kind = 'Tipo inválido.';
    if (out.kind === 'number') {
      for (const k of ['start', 'target']) {
        if (!partial || input[k] !== undefined) {
          out[k] = num(input[k]);
          if (!Number.isFinite(out[k]) || Math.abs(out[k]) > LIMITS.value) d[k] = 'Informe um número.';
        }
      }
      if (!partial && !d.start && !d.target && out.start === out.target) d.target = 'O alvo precisa ser diferente do ponto de partida.';
      if (!partial || input.unit !== undefined) {
        out.unit = clean(input.unit);
        if (out.unit.length > LIMITS.unit) d.unit = `Até ${LIMITS.unit} caracteres.`;
      }
    } else if (!partial || input.milestones !== undefined) {
      const list = Array.isArray(input.milestones) ? input.milestones.map((m) => (typeof m === 'string' ? { title: m } : m)) : [];
      out.milestones = list.map((m) => ({ title: clean(m.title), due: m.due || null })).filter((m) => m.title);
      if (!out.milestones.length) d.milestones = 'Liste pelo menos um marco.';
      else if (out.milestones.length > LIMITS.milestones) d.milestones = `No máximo ${LIMITS.milestones} marcos.`;
      else if (out.milestones.some((m) => m.title.length > LIMITS.title)) d.milestones = `Cada marco com até ${LIMITS.title} caracteres.`;
      else if (out.milestones.some((m) => m.due && !isDate(m.due))) d.milestones = 'Há uma data de marco inválida.';
    }
    return { out, d };
  }

  function insertKr(goalId, kr, position) {
    const r = db
      .prepare('INSERT INTO krs (goal_id, title, kind, start_value, target_value, current_value, unit, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .get(goalId, kr.title, kr.kind, kr.start ?? 0, kr.target ?? 0, kr.current ?? kr.start ?? 0, kr.unit ?? '', position);
    (kr.milestones ?? []).forEach((m, i) => db.prepare('INSERT INTO milestones (kr_id, title, due_date, done_at, position) VALUES (?, ?, ?, ?, ?)').run(r.id, m.title, m.due ?? null, m.doneAt ?? null, i));
    return r.id;
  }

  function validateGoal(input, { partial = false } = {}) {
    const d = {};
    const out = {};
    if (!partial || input.title !== undefined) {
      out.title = clean(input.title);
      if (!out.title) d.title = 'Escreva o objetivo.';
      else if (out.title.length > LIMITS.title) d.title = `Até ${LIMITS.title} caracteres.`;
    }
    if (!partial || input.description !== undefined) {
      out.description = cleanText(input.description);
      if (out.description.length > LIMITS.description) d.description = `Até ${LIMITS.description} caracteres.`;
    }
    if (!partial || input.owner !== undefined) {
      out.owner = clean(input.owner);
      if (out.owner.length > LIMITS.owner) d.owner = `Até ${LIMITS.owner} caracteres.`;
    }
    return { out, d };
  }

  function createGoal(input = {}) {
    const cycle = assertOpen(input.cycleId ?? -1);
    const { out, d } = validateGoal(input);
    const list = Array.isArray(input.krs) ? input.krs : [];
    if (!list.length) d.krs = 'Adicione pelo menos um resultado-chave.';
    else if (list.length > LIMITS.krs) d.krs = `No máximo ${LIMITS.krs} resultados-chave.`;
    const krs = list.map((k) => validateKr(k));
    krs.forEach((k, i) => Object.entries(k.d).forEach(([f, m]) => (d[`krs.${i}.${f}`] = m)));
    const active = db.prepare('SELECT COUNT(*) AS n FROM goals WHERE cycle_id = ? AND archived_at IS NULL').get(cycle.id).n;
    if (active >= LIMITS.goals) d.title = `O ciclo já tem ${LIMITS.goals} objetivos; foque nos que importam.`;
    if (Object.keys(d).length) throw invalid(d);
    const id = transaction(db, () => {
      const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM goals WHERE cycle_id = ?').get(cycle.id).p;
      const g = db.prepare('INSERT INTO goals (cycle_id, title, description, owner, position, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id').get(cycle.id, out.title, out.description, out.owner, pos, stamp()).id;
      krs.forEach((k, i) => insertKr(g, k.out, i));
      return g;
    });
    return detail(id);
  }

  const detail = (id) => {
    const g = goalRow(id);
    return goal(g, toCycle(cycleRow(g.cycle_id)), { full: true });
  };

  function updateGoal(id, input = {}) {
    const g = openGoal(id);
    const { out, d } = validateGoal(input, { partial: true });
    if (Object.keys(d).length) throw invalid(d);
    const m = { title: g.title, description: g.description, owner: g.owner, ...out };
    db.prepare('UPDATE goals SET title = ?, description = ?, owner = ? WHERE id = ?').run(m.title, m.description, m.owner, g.id);
    return detail(g.id);
  }

  function setArchived(id, on) {
    const g = openGoal(id);
    db.prepare('UPDATE goals SET archived_at = ? WHERE id = ?').run(on ? stamp() : null, g.id);
    return detail(g.id);
  }

  const archived = (cycleId) =>
    db
      .prepare('SELECT id, title, archived_at FROM goals WHERE cycle_id = ? AND archived_at IS NOT NULL ORDER BY archived_at DESC')
      .all(Number(cycleId))
      .map((r) => ({ id: r.id, title: r.title, archivedAt: r.archived_at }));

  function removeGoal(id, confirm) {
    const g = openGoal(id);
    if (!g.archived_at) throw new HttpError(409, 'not_archived', 'Arquive o objetivo antes de apagar.');
    if (clean(confirm) !== g.title) throw invalid({ confirm: `Digite “${g.title}” para confirmar.` });
    db.prepare('DELETE FROM goals WHERE id = ?').run(g.id);
    return { ok: true };
  }

  function reorder(cycleId, ids) {
    assertOpen(cycleId);
    const own = db.prepare('SELECT id FROM goals WHERE cycle_id = ?').all(Number(cycleId)).map((r) => r.id);
    if (!Array.isArray(ids) || ids.length !== own.length || !ids.every((x) => own.includes(Number(x)))) throw invalid({ ids: 'Envie todos os objetivos do ciclo, cada um uma vez.' });
    transaction(db, () => ids.forEach((x, i) => db.prepare('UPDATE goals SET position = ? WHERE id = ?').run(i, Number(x))));
    return cycleSummary(cycleRow(cycleId));
  }

  // ---------------------------------------------------------------- resultados-chave e marcos
  const krRow = (id) => getRow('krs', id, 'Resultado-chave');

  function addKr(goalId, input = {}) {
    const g = openGoal(goalId);
    const n = db.prepare('SELECT COUNT(*) AS n FROM krs WHERE goal_id = ?').get(g.id).n;
    if (n >= LIMITS.krs) throw invalid({ title: `No máximo ${LIMITS.krs} resultados-chave.` });
    const { out, d } = validateKr(input);
    if (Object.keys(d).length) throw invalid(d);
    transaction(db, () => insertKr(g.id, out, n));
    return detail(g.id);
  }

  function updateKr(id, input = {}) {
    const kr = krRow(id);
    openGoal(kr.goal_id);
    const { out, d } = validateKr({ ...input, milestones: undefined }, { partial: true, kind: kr.kind });
    const start = out.start ?? kr.start_value;
    const target = out.target ?? kr.target_value;
    if (kr.kind === 'number' && !d.start && !d.target && start === target) d.target = 'O alvo precisa ser diferente do ponto de partida.';
    if (Object.keys(d).length) throw invalid(d);
    db.prepare('UPDATE krs SET title = ?, start_value = ?, target_value = ?, unit = ? WHERE id = ?').run(out.title ?? kr.title, start, target, out.unit ?? kr.unit, kr.id);
    return detail(kr.goal_id);
  }

  function removeKr(id) {
    const kr = krRow(id);
    openGoal(kr.goal_id);
    const n = db.prepare('SELECT COUNT(*) AS n FROM krs WHERE goal_id = ?').get(kr.goal_id).n;
    if (n <= 1) throw new HttpError(409, 'last_kr', 'Um objetivo precisa de pelo menos um resultado-chave.');
    db.prepare('DELETE FROM krs WHERE id = ?').run(kr.id);
    return detail(kr.goal_id);
  }

  function addMilestone(krId, input = {}) {
    const kr = krRow(krId);
    openGoal(kr.goal_id);
    if (kr.kind !== 'milestones') throw new HttpError(409, 'wrong_kind', 'Este resultado-chave é numérico; não tem marcos.');
    const title = clean(input.title);
    const d = {};
    if (!title) d.title = 'Descreva o marco.';
    else if (title.length > LIMITS.title) d.title = `Até ${LIMITS.title} caracteres.`;
    if (input.due && !isDate(input.due)) d.due = 'Data inválida.';
    const n = db.prepare('SELECT COUNT(*) AS n FROM milestones WHERE kr_id = ?').get(kr.id).n;
    if (n >= LIMITS.milestones) d.title = `No máximo ${LIMITS.milestones} marcos.`;
    if (Object.keys(d).length) throw invalid(d);
    db.prepare('INSERT INTO milestones (kr_id, title, due_date, position) VALUES (?, ?, ?, ?)').run(kr.id, title, input.due || null, n);
    return detail(kr.goal_id);
  }

  function updateMilestone(id, input = {}) {
    const m = getRow('milestones', id, 'Marco');
    const kr = krRow(m.kr_id);
    openGoal(kr.goal_id);
    const d = {};
    const title = input.title === undefined ? m.title : clean(input.title);
    if (!title) d.title = 'Descreva o marco.';
    else if (title.length > LIMITS.title) d.title = `Até ${LIMITS.title} caracteres.`;
    const due = input.due === undefined ? m.due_date : input.due || null;
    if (due && !isDate(due)) d.due = 'Data inválida.';
    if (Object.keys(d).length) throw invalid(d);
    const doneAt = input.done === undefined ? m.done_at : input.done ? m.done_at ?? today() : null;
    db.prepare('UPDATE milestones SET title = ?, due_date = ?, done_at = ? WHERE id = ?').run(title, due, doneAt, m.id);
    return detail(kr.goal_id);
  }

  function removeMilestone(id) {
    const m = getRow('milestones', id, 'Marco');
    const kr = krRow(m.kr_id);
    openGoal(kr.goal_id);
    const n = db.prepare('SELECT COUNT(*) AS n FROM milestones WHERE kr_id = ?').get(kr.id).n;
    if (n <= 1) throw new HttpError(409, 'last_milestone', 'O resultado-chave precisa de pelo menos um marco.');
    db.prepare('DELETE FROM milestones WHERE id = ?').run(m.id);
    return detail(kr.goal_id);
  }

  // ---------------------------------------------------------------- check-in
  /**
   * Check-in semanal: atualiza os valores dos resultados-chave numéricos, registra a
   * confiança e um comentário e guarda uma foto do progresso. Um por semana: outro na
   * mesma semana substitui o anterior. Só dentro do ciclo.
   */
  function checkin(goalId, input = {}, author = '') {
    const g = openGoal(goalId);
    if (g.archived_at) throw new HttpError(409, 'archived', 'Restaure o objetivo para fazer check-in.');
    const c = toCycle(cycleRow(g.cycle_id));
    const t = today();
    if (t < c.start) throw new HttpError(409, 'cycle_not_started', `O ciclo começa em ${c.start}.`);
    if (t > c.end) throw new HttpError(409, 'cycle_ended', 'O ciclo terminou: agora é hora da revisão.');
    const d = {};
    if (!CONFIDENCE.includes(input.confidence)) d.confidence = 'Diga qual é sua confiança: alta, média ou baixa.';
    const comment = cleanText(input.comment);
    if (comment.length > LIMITS.comment) d.comment = `Até ${LIMITS.comment} caracteres.`;
    const krs = krsOf(g.id);
    const values = input.values && typeof input.values === 'object' ? input.values : {};
    const updates = [];
    for (const kr of krs.filter((k) => k.kind === 'number')) {
      if (values[kr.id] === undefined) continue;
      const v = num(values[kr.id]);
      if (!Number.isFinite(v) || Math.abs(v) > LIMITS.value) d[`values.${kr.id}`] = 'Informe um número.';
      else updates.push([kr.id, v]);
    }
    if (Object.keys(values).some((k) => !krs.some((kr) => String(kr.id) === k && kr.kind === 'number'))) d.values = 'Há um valor para um resultado-chave que não é deste objetivo.';
    if (Object.keys(d).length) throw invalid(d);
    transaction(db, () => {
      for (const [id, v] of updates) db.prepare('UPDATE krs SET current_value = ? WHERE id = ?').run(v, id);
      const now = krsOf(g.id);
      const snapshot = now.map((k) => ({ krId: k.id, title: k.title, value: k.kind === 'number' ? k.current : null, progress: k.progress }));
      db.prepare(
        `INSERT INTO checkins (goal_id, date, week, confidence, comment, author, snapshot, progress, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (goal_id, week) DO UPDATE SET date = excluded.date, confidence = excluded.confidence, comment = excluded.comment, author = excluded.author, snapshot = excluded.snapshot, progress = excluded.progress, created_at = excluded.created_at`,
      ).run(g.id, t, weekStart(t), input.confidence, comment, clean(author).slice(0, LIMITS.owner), JSON.stringify(snapshot), goalProgress(now), stamp());
    });
    return detail(g.id);
  }

  // ---------------------------------------------------------------- revisão e encerramento
  function review(goalId, input = {}) {
    const g = openGoal(goalId);
    const c = toCycle(cycleRow(g.cycle_id));
    if (today() < addDays(c.end, -13)) throw new HttpError(409, 'too_early', 'A revisão abre nas duas últimas semanas do ciclo.');
    const d = {};
    const worked = cleanText(input.worked);
    const learned = cleanText(input.learned);
    if (worked.length > LIMITS.text) d.worked = `Até ${LIMITS.text} caracteres.`;
    if (learned.length > LIMITS.text) d.learned = `Até ${LIMITS.text} caracteres.`;
    if (!worked && !learned) d.learned = 'Escreva pelo menos o que funcionou ou o que fica de aprendizado.';
    if (!DECISIONS.includes(input.decision)) d.decision = 'Escolha: encerrar o objetivo ou levar para o próximo ciclo.';
    if (Object.keys(d).length) throw invalid(d);
    const krs = krsOf(g.id);
    const rev = { worked, learned, decision: input.decision, score: finalScore(goalProgress(krs)), date: today() };
    db.prepare('UPDATE goals SET review = ? WHERE id = ?').run(JSON.stringify(rev), g.id);
    return detail(g.id);
  }

  /**
   * Encerra o ciclo: exige revisão de todos os objetivos ativos. Os marcados como "levar"
   * são copiados para o ciclo `nextCycleId`, partindo de onde pararam.
   */
  function closeCycle(id, { nextCycleId } = {}) {
    const c = assertOpen(id);
    if (today() <= c.end_date) throw new HttpError(409, 'cycle_running', `O ciclo vai até ${c.end_date}; encerre depois disso.`);
    const goals = db.prepare('SELECT * FROM goals WHERE cycle_id = ? AND archived_at IS NULL ORDER BY position, id').all(c.id);
    const pending = goals.filter((g) => !g.review);
    if (pending.length) throw new HttpError(409, 'reviews_pending', `Falta revisar: ${pending.map((g) => `“${g.title}”`).join(', ')}.`, { pending: pending.map((g) => g.id) });
    const carry = goals.filter((g) => JSON.parse(g.review).decision === 'levar');
    let next = null;
    if (carry.length) {
      if (nextCycleId === undefined || nextCycleId === null || nextCycleId === '') throw invalid({ nextCycleId: 'Escolha o ciclo que vai receber os objetivos levados adiante.' });
      next = getRow('cycles', nextCycleId, 'Ciclo');
      if (next.closed_at || next.id === c.id || next.start_date <= c.end_date) throw invalid({ nextCycleId: 'Escolha um ciclo aberto que comece depois deste.' });
    }
    transaction(db, () => {
      for (const g of carry) {
        const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM goals WHERE cycle_id = ?').get(next.id).p;
        const ng = db.prepare('INSERT INTO goals (cycle_id, title, description, owner, position, carried_from, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id').get(next.id, g.title, g.description, g.owner, pos, g.id, stamp()).id;
        krsOf(g.id).forEach((kr, i) => {
          // número: parte do valor alcançado; marcos: só os que ficaram por fazer
          const copy = kr.kind === 'number' ? { ...kr, start: kr.current } : { ...kr, milestones: kr.milestones.filter((m) => !m.done) };
          if (copy.kind === 'number' && copy.start === copy.target) return;
          if (copy.kind === 'milestones' && !copy.milestones.length) return;
          insertKr(ng, copy, i);
        });
        if (!db.prepare('SELECT 1 FROM krs WHERE goal_id = ?').get(ng)) db.prepare('DELETE FROM goals WHERE id = ?').run(ng);
      }
      db.prepare('UPDATE cycles SET closed_at = ? WHERE id = ?').run(stamp(), c.id);
    });
    return { cycle: cycleSummary(cycleRow(c.id)), carried: carry.length };
  }

  function csvRows(cycleId) {
    const c = cycleSummary(cycleRow(cycleId));
    const label = { concluida: 'concluída', comecando: 'começando', no_ritmo: 'no ritmo', atencao: 'atenção', em_risco: 'em risco' };
    const rows = [];
    for (const g of c.goals) {
      for (const kr of g.krs) {
        const val = kr.kind === 'number' ? [kr.start, kr.current, kr.target, kr.unit] : ['', `${kr.milestones.filter((m) => m.done).length} de ${kr.milestones.length} marcos`, '', ''];
        rows.push([c.name, g.title, g.owner, label[g.status], Math.round(g.progress * 100), kr.title, ...val, Math.round(kr.progress * 100), g.lastCheckin?.date ?? '']);
      }
    }
    return rows;
  }

  return {
    LIMITS,
    CONFIDENCE,
    today,
    timeZone,
    cycles,
    cycle: (id) => cycleSummary(cycleRow(id)),
    currentCycleId,
    createCycle,
    updateCycle,
    closeCycle,
    createGoal,
    detail,
    updateGoal,
    archive: (id) => setArchived(id, true),
    restore: (id) => setArchived(id, false),
    archived,
    removeGoal,
    reorder,
    addKr,
    updateKr,
    removeKr,
    addMilestone,
    updateMilestone,
    removeMilestone,
    checkin,
    review,
    csvRows,
    close: () => db.close(),
    db,
  };
}
