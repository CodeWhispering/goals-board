import { beforeEach, describe, expect, it } from 'vitest';
import { createGoals } from '../server/goals.js';
import { elapsed, finalScore, goalProgress, krProgress, quarterRange, status, weekStart } from '../server/shared/progress.js';

process.emitWarning = () => {};
const err = (fn) => {
  try {
    fn();
  } catch (e) {
    return e;
  }
  throw new Error('não lançou');
};
const Q4 = { start: '2026-10-01', end: '2026-12-31' };

describe('progresso e projeção', () => {
  it('resultado-chave numérico nos dois sentidos, limitado entre 0 e 1', () => {
    expect(krProgress({ kind: 'number', start: 0, target: 40, current: 10 })).toBe(0.25);
    expect(krProgress({ kind: 'number', start: 600, target: 300, current: 450 })).toBe(0.5);
    expect(krProgress({ kind: 'number', start: 600, target: 300, current: 700 })).toBe(0);
    expect(krProgress({ kind: 'number', start: 0, target: 5, current: 9 })).toBe(1);
  });

  it('marcos contam pela fração feita; o objetivo é a média', () => {
    const ms = { kind: 'milestones', milestones: [{ done: true }, { done: false }, { done: false }, { done: true }] };
    expect(krProgress(ms)).toBe(0.5);
    expect(goalProgress([ms, { kind: 'number', start: 0, target: 10, current: 10 }])).toBe(0.75);
  });

  it('trimestres e fração do ciclo', () => {
    expect(quarterRange('2027-T1')).toEqual({ name: '1º trimestre de 2027', start: '2027-01-01', end: '2027-03-31' });
    expect(quarterRange('2026-T4').end).toBe('2026-12-31');
    expect(quarterRange('2026-T5')).toBeNull();
    expect(elapsed(Q4, '2026-09-20')).toBe(0);
    expect(elapsed(Q4, '2026-12-31')).toBe(1);
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
  });

  it('situação compara o progresso com o tempo que passou', () => {
    const at = (p, d) => status(p, Q4, d).status;
    expect(at(0.05, '2026-10-05')).toBe('comecando');
    expect(at(0.5, '2026-11-15')).toBe('no_ritmo'); // ~50% do ciclo
    expect(at(0.4, '2026-11-15')).toBe('atencao');
    expect(at(0.2, '2026-11-15')).toBe('em_risco');
    expect(at(1, '2026-10-10')).toBe('concluida');
    expect(status(0.4, Q4, '2026-11-15').projected).toBeCloseTo(0.8, 1);
    expect(finalScore(0.66)).toBe(0.7);
  });
});

describe('objetivos e check-ins', () => {
  let clock, g, cycle;
  const at = (d) => (clock.now = new Date(`${d}T15:00:00Z`));
  const goal = (extra = {}) => g.createGoal({ cycleId: cycle.id, title: 'Lançar o blog', krs: [{ title: 'Visitas', start: 0, target: 300 }, { title: 'Etapas', kind: 'milestones', milestones: ['Domínio', 'Publicar'] }], ...extra });
  beforeEach(() => {
    clock = { now: new Date('2026-11-11T15:00:00Z') };
    g = createGoals(':memory:', { now: () => clock.now });
    cycle = g.createCycle({ quarter: '2026-T4' });
  });

  it('ciclos: datas válidas, mínimo de uma semana e sem sobreposição', () => {
    expect(cycle).toMatchObject({ name: '4º trimestre de 2026', phase: 'ativo', weeks: 14 });
    expect(err(() => g.createCycle({ name: 'X', start: '2026-12-01', end: '2027-01-31' })).details.start).toMatch(/Coincide/);
    expect(err(() => g.createCycle({ name: 'X', start: '2027-01-01', end: '2027-01-03' })).details.end).toMatch(/semana/);
    expect(g.createCycle({ quarter: '2027-T1' }).phase).toBe('futuro');
    expect(g.currentCycleId()).toBe(cycle.id);
  });

  it('objetivo exige título e resultados-chave válidos, com erro por campo', () => {
    const e = err(() => g.createGoal({ cycleId: cycle.id, title: '', krs: [{ title: '', start: 5, target: 5 }, { title: 'M', kind: 'milestones', milestones: [] }] }));
    expect(e.details).toMatchObject({ title: expect.any(String), 'krs.0.title': expect.any(String), 'krs.0.target': expect.stringMatching(/diferente/), 'krs.1.milestones': expect.any(String) });
    expect(err(() => g.createGoal({ cycleId: cycle.id, title: 'Sem KR', krs: [] })).details.krs).toBeTruthy();
    expect(g.createGoal({ cycleId: cycle.id, title: 'Decimais', krs: [{ title: 'Sono', start: '6', target: '7,5', unit: 'h' }] }).krs[0]).toMatchObject({ start: 6, target: 7.5 });
  });

  it('check-in atualiza valores, guarda a foto e substitui o da mesma semana', () => {
    const x = goal();
    const kr = x.krs[0];
    let r = g.checkin(x.id, { values: { [kr.id]: '150' }, confidence: 'media', comment: 'Andou.' }, 'Ana');
    expect(r.krs[0].current).toBe(150);
    expect(r.progress).toBe(0.25);
    expect(r.checkinThisWeek).toBe(true);
    g.updateMilestone(r.krs[1].milestones[0].id, { done: true });
    r = g.checkin(x.id, { values: { [kr.id]: 180 }, confidence: 'alta' });
    expect(r.checkins).toHaveLength(1);
    expect(r.checkins[0]).toMatchObject({ confidence: 'alta', progress: 0.55 });
    at('2026-11-18');
    r = g.checkin(x.id, { confidence: 'alta' });
    expect(r.history.map((p) => p.date)).toEqual(['2026-10-01', '2026-11-11', '2026-11-18']);
  });

  it('check-in recusa confiança ausente, valor inválido e KR de outro objetivo', () => {
    const x = goal();
    const other = goal({ title: 'Outro' });
    const e = err(() => g.checkin(x.id, { values: { [x.krs[0].id]: 'muito', [other.krs[0].id]: 1 } }));
    expect(Object.keys(e.details).sort()).toEqual(['confidence', 'values', `values.${x.krs[0].id}`].sort());
  });

  it('não dá para remover o último resultado-chave nem o último marco', () => {
    const x = g.createGoal({ cycleId: cycle.id, title: 'Um só', krs: [{ title: 'Etapas', kind: 'milestones', milestones: ['Única'] }] });
    expect(err(() => g.removeKr(x.krs[0].id)).code).toBe('last_kr');
    expect(err(() => g.removeMilestone(x.krs[0].milestones[0].id)).code).toBe('last_milestone');
    expect(err(() => g.addMilestone(goal().krs[0].id, { title: 'x' })).code).toBe('wrong_kind');
  });

  it('revisão só na reta final; encerrar exige todas e leva objetivos adiante de onde pararam', () => {
    const next = g.createCycle({ quarter: '2027-T1' });
    const a = goal();
    const b = g.createGoal({ cycleId: cycle.id, title: 'Ler', krs: [{ title: 'Livros', start: 0, target: 6 }] });
    g.checkin(a.id, { values: { [a.krs[0].id]: 120 }, confidence: 'media' });
    g.updateMilestone(a.krs[1].milestones[0].id, { done: true });
    expect(err(() => g.review(a.id, { learned: 'x', decision: 'levar' })).code).toBe('too_early');
    at('2026-12-20');
    expect(err(() => g.review(a.id, { decision: 'talvez' })).details).toMatchObject({ learned: expect.any(String), decision: expect.any(String) });
    expect(g.review(a.id, { worked: 'Publicar toda semana.', decision: 'levar' }).review).toMatchObject({ decision: 'levar', score: 0.5 });
    expect(err(() => g.closeCycle(cycle.id, {})).code).toBe('cycle_running');
    at('2027-01-03');
    expect(err(() => g.closeCycle(cycle.id, {})).code).toBe('reviews_pending');
    g.review(b.id, { learned: 'Ler antes de dormir.', decision: 'concluir' });
    expect(err(() => g.closeCycle(cycle.id, {})).details.nextCycleId).toBeTruthy();
    expect(g.closeCycle(cycle.id, { nextCycleId: next.id })).toMatchObject({ carried: 1, cycle: { phase: 'encerrado' } });
    const copy = g.cycle(next.id).goals[0];
    expect(copy).toMatchObject({ title: 'Lançar o blog', carriedFrom: a.id });
    expect(copy.krs.map((k) => (k.kind === 'number' ? [k.start, k.target] : k.milestones.map((m) => m.title)))).toEqual([[120, 300], ['Publicar']]);
    expect(err(() => g.updateGoal(a.id, { title: 'mudar' })).code).toBe('cycle_closed');
  });

  it('arquivar tira do quadro; apagar exige arquivar e digitar o título; CSV por KR', () => {
    const x = goal({ title: '=HYPERLINK("x")' });
    expect(g.csvRows(cycle.id)).toHaveLength(2);
    expect(err(() => g.removeGoal(x.id, x.title)).code).toBe('not_archived');
    g.archive(x.id);
    expect(g.cycle(cycle.id).goals).toEqual([]);
    expect(g.archived(cycle.id)).toHaveLength(1);
    expect(err(() => g.removeGoal(x.id, 'errado')).details.confirm).toBeTruthy();
    expect(g.removeGoal(x.id, x.title).ok).toBe(true);
  });
});
