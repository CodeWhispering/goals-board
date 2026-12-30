/**
 * Ciclos e objetivos de exemplo para a demonstração e os testes de interface.
 * Tudo é relativo à data de hoje e gerado com semente fixa (o resultado é sempre igual
 * para o mesmo dia). Os check-ins passados são gravados direto no banco, porque pela
 * API só dá para fazer check-in na semana atual.
 */
import { addDays, elapsed, quarterOf, quarterRange, weekStart } from '../server/shared/progress.js';

function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shift = (code, n) => {
  const [y, q] = code.split('-T').map(Number);
  const k = y * 4 + (q - 1) + n;
  return `${Math.floor(k / 4)}-T${(k % 4) + 1}`;
};

const COMMENTS = {
  alta: ['Semana boa, segui o plano.', 'Tudo no ritmo.', 'Adiantei um pouco o que era da semana que vem.'],
  media: ['Semana corrida, fiz menos do que queria.', 'Andou, mas devagar.', 'Preciso reservar horário fixo para isso.'],
  baixa: ['Travou: outras prioridades tomaram a semana.', 'Não avancei. Vou rever o plano.', 'Do jeito que está, não fecha no prazo.'],
};

/** Grava a história de um objetivo: um check-in por semana, seguindo o ritmo `pace`. */
function history(goals, goal, cycle, until, pace, rnd) {
  const db = goals.db;
  const setKr = db.prepare('UPDATE krs SET current_value = ? WHERE id = ?');
  const setMs = db.prepare('UPDATE milestones SET done_at = ? WHERE id = ?');
  const ins = db.prepare('INSERT INTO checkins (goal_id, date, week, confidence, comment, author, snapshot, progress, created_at) VALUES (?,?,?,?,?,?,?,?,?)');
  const krs = goals.detail(goal.id).krs;
  const apply = (date, fraction) => {
    for (const kr of krs) {
      const f = Math.min(1, fraction * kr.pace);
      if (kr.kind === 'number') {
        const raw = kr.start + (kr.target - kr.start) * f;
        const step = Math.abs(kr.target - kr.start) >= 20 ? 1 : 0.1;
        setKr.run(Number((Math.round(raw / step) * step).toFixed(1)), kr.id);
      } else {
        kr.milestones.forEach((m, i) => setMs.run((i + 1) / kr.milestones.length <= f + 0.01 ? (m.done ? m.doneAt : date) : null, m.id));
        kr.milestones = goals.detail(goal.id).krs.find((k) => k.id === kr.id).milestones;
      }
    }
  };
  krs.forEach((kr, i) => (kr.pace = pace[i] ?? pace.at(-1)));
  // check-ins às quartas; às vezes a pessoa pula uma semana
  for (let d = addDays(weekStart(cycle.start), 2); d <= until; d = addDays(d, 7)) {
    if (d < cycle.start) continue;
    if (rnd() < 0.12 && d !== addDays(weekStart(until), 2)) continue;
    const e = elapsed(cycle, d);
    apply(d, e * (0.92 + rnd() * 0.16));
    const now = goals.detail(goal.id);
    const conf = now.projected >= 0.95 || now.status === 'comecando' ? 'alta' : now.projected >= 0.7 ? 'media' : 'baixa';
    const list = COMMENTS[conf];
    const snapshot = now.krs.map((k) => ({ krId: k.id, title: k.title, value: k.kind === 'number' ? k.current : null, progress: k.progress }));
    ins.run(goal.id, d, weekStart(d), conf, rnd() < 0.7 ? list[Math.floor(rnd() * list.length)] : '', 'Ana', JSON.stringify(snapshot), now.progress, `${d}T21:00:00.000Z`);
  }
}

export function seed(goals, today = goals.today()) {
  const rnd = prng(20261216);
  const code = quarterOf(today);
  const prev = goals.createCycle({ quarter: shift(code, -1) });
  const cur = goals.createCycle({ quarter: code });
  goals.createCycle({ quarter: shift(code, 1) });
  const range = quarterRange(code);
  // alguns objetivos já tiveram check-in nesta semana; os outros ainda estão esperando
  const lastWeek = addDays(weekStart(today), -1);
  const thisWeek = today >= addDays(weekStart(today), 2) ? today : lastWeek;

  // ---------- ciclo anterior: já revisado e encerrado
  const pg = [
    goals.createGoal({ cycleId: prev.id, title: 'Criar o hábito de estudar inglês', owner: 'Ana', krs: [{ title: 'Horas de estudo', start: 0, target: 30, unit: 'h' }, { title: 'Aulas de conversação', start: 0, target: 12, unit: 'aulas' }] }),
    goals.createGoal({ cycleId: prev.id, title: 'Arrumar a casa nova', owner: 'Ana e Léo', krs: [{ title: 'Cômodos prontos', kind: 'milestones', milestones: ['Cozinha', 'Quarto', 'Escritório', 'Sala'] }] }),
  ];
  const prevCycle = { start: prev.start, end: prev.end };
  history(goals, pg[0], prevCycle, prev.end, [0.75, 0.55], rnd);
  history(goals, pg[1], prevCycle, prev.end, [1.1], rnd);
  const rev = goals.db.prepare('UPDATE goals SET review = ? WHERE id = ?');
  const r0 = goals.detail(pg[0].id);
  rev.run(JSON.stringify({ worked: 'Estudar logo depois do almoço funcionou melhor do que à noite.', learned: 'Conversação precisa de horário marcado; sozinho eu adio.', decision: 'levar', score: Math.round(r0.progress * 10) / 10, date: addDays(prev.end, 2) }), pg[0].id);
  rev.run(JSON.stringify({ worked: 'Fazer um cômodo por vez, do começo ao fim.', learned: '', decision: 'concluir', score: 1, date: addDays(prev.end, 2) }), pg[1].id);
  goals.db.prepare('UPDATE cycles SET closed_at = ? WHERE id = ?').run(`${addDays(prev.end, 3)}T12:00:00.000Z`, prev.id);

  // ---------- ciclo atual
  const g = [
    {
      def: { title: 'Aprender inglês para conversar sem travar', owner: 'Ana', description: 'Continuação do ciclo anterior: agora com foco em fala.', krs: [{ title: 'Horas de aula', start: 0, target: 40, unit: 'h' }, { title: 'Chegar ao nível B1 do curso', kind: 'milestones', milestones: [{ title: 'Terminar o módulo A2' }, { title: 'Fazer a prova de nível' }, { title: 'Conversa de 10 minutos sem travar' }] }] },
      pace: [1.0, 0.95],
      carried: r0.id,
    },
    { def: { title: 'Organizar as finanças da casa', owner: 'Ana e Léo', krs: [{ title: 'Reserva de emergência (% da meta)', start: 20, target: 60, unit: '%' }, { title: 'Gasto com delivery por mês', start: 600, target: 300, unit: 'R$' }] }, pace: [0.5, 0.35], upToToday: true },
    { def: { title: 'Lançar o blog de receitas', owner: 'Léo', krs: [{ title: 'Etapas do lançamento', kind: 'milestones', milestones: [{ title: 'Escolher nome e domínio' }, { title: 'Escrever 10 receitas' }, { title: 'Publicar o site' }, { title: 'Divulgar para amigos e família', due: range.end }] }, { title: 'Visitas por semana', start: 0, target: 300, unit: 'visitas' }] }, pace: [1.2, 1.1] },
    { def: { title: 'Cuidar mais do corpo', owner: 'Léo', krs: [{ title: 'Treinos no trimestre', start: 0, target: 36, unit: 'treinos' }, { title: 'Média de sono por noite', start: 6, target: 7.5, unit: 'h' }] }, pace: [0.9, 0.85] },
    { def: { title: 'Ler seis livros', owner: 'Ana', krs: [{ title: 'Livros terminados', start: 0, target: 6, unit: 'livros' }] }, pace: [1.35], upToToday: true },
  ];
  const ids = {};
  for (const x of g) {
    const created = goals.createGoal({ cycleId: cur.id, ...x.def });
    ids[x.def.title] = created.id;
    if (x.carried) goals.db.prepare('UPDATE goals SET carried_from = ? WHERE id = ?').run(x.carried, created.id);
    if (today >= range.start) history(goals, created, range, x.upToToday ? thisWeek : lastWeek, x.pace, rnd);
  }
  return { current: cur.id, previous: prev.id, ids };
}
