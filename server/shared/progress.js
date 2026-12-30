/**
 * Regras de progresso e projeção das metas (funções puras, sem banco).
 *
 * Resultado-chave numérico: progresso = (atual − início) / (alvo − início), entre 0 e 1.
 * Funciona nos dois sentidos: "subir de 40 para 80" e "baixar de 40 para 20".
 * Resultado-chave por marcos: progresso = marcos feitos / total de marcos.
 * Meta: média do progresso dos resultados-chave.
 *
 * Projeção: no ritmo atual, onde a meta termina? Compara o progresso com a fração do
 * ciclo que já passou. Antes de 15% do ciclo é cedo demais para julgar.
 */

const DAY = 86_400_000;
export const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
const t = (d) => Date.parse(`${d}T00:00:00Z`);
export const addDays = (d, n) => new Date(t(d) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((t(b) - t(a)) / DAY);
export const clamp01 = (x) => Math.min(1, Math.max(0, x));

/** Data de hoje (AAAA-MM-DD) no fuso informado. */
export function todayIn(timeZone, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Início e fim de um trimestre "2027-T1". */
export function quarterRange(code) {
  const m = /^(\d{4})-T([1-4])$/.exec(String(code));
  if (!m) return null;
  const y = Number(m[1]);
  const q = Number(m[2]);
  const start = `${y}-${String((q - 1) * 3 + 1).padStart(2, '0')}-01`;
  const next = q === 4 ? `${y + 1}-01-01` : `${y}-${String(q * 3 + 1).padStart(2, '0')}-01`;
  return { name: `${q}º trimestre de ${y}`, start, end: addDays(next, -1) };
}
export const quarterOf = (date) => `${date.slice(0, 4)}-T${Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1}`;

export function krProgress(kr) {
  if (kr.kind === 'milestones') {
    const total = kr.milestones?.length ?? 0;
    return total ? kr.milestones.filter((m) => m.done).length / total : 0;
  }
  const span = kr.target - kr.start;
  if (span === 0) return kr.current === kr.target ? 1 : 0;
  return clamp01((kr.current - kr.start) / span);
}

export const goalProgress = (krs) => (krs.length ? krs.reduce((s, kr) => s + krProgress(kr), 0) / krs.length : 0);

/** Fração do ciclo já passada em `today` (0 antes de começar, 1 depois do fim). */
export function elapsed(cycle, today) {
  const total = daysBetween(cycle.start, cycle.end) + 1;
  return clamp01((daysBetween(cycle.start, today) + 1) / total);
}

/**
 * Situação da meta: concluida | comecando | no_ritmo | atencao | em_risco.
 * `expected` é onde a meta deveria estar hoje num ritmo linear; `projected` é onde
 * ela termina se o ritmo atual se mantiver (limitado a 2 = 200%).
 */
export function status(progress, cycle, today) {
  const e = elapsed(cycle, today);
  const projected = e > 0 ? Math.min(2, progress / e) : 0;
  let s;
  if (progress >= 1) s = 'concluida';
  else if (e < 0.15) s = 'comecando';
  else if (projected >= 0.95) s = 'no_ritmo';
  else if (projected >= 0.7) s = 'atencao';
  else s = 'em_risco';
  return { status: s, expected: e, projected };
}

/** Segunda-feira da semana (para "um check-in por semana"). */
export function weekStart(date) {
  const dow = new Date(t(date)).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}

/** Nota final de 0 a 1 em passos de 0,1, como se costuma dar em revisões de OKR. */
export const finalScore = (progress) => Math.round(clamp01(progress) * 10) / 10;
