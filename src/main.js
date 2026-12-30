import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/hanken-grotesk/800.css';
import '@fontsource/gloock/400.css';
import './style.css';
import { $, $$, fill, h, toast } from './dom.js';
import { api, getWho, setKey, setWho, showErrors } from './api.js';

const S = { config: null, cycles: [], cycle: null, open: null };
const STATUS = {
  concluida: { icon: '✓', label: 'Concluído' },
  no_ritmo: { icon: '●', label: 'No ritmo' },
  atencao: { icon: '▲', label: 'Atenção' },
  em_risco: { icon: '■', label: 'Em risco' },
  comecando: { icon: '○', label: 'Começando' },
};
const CONF = { alta: 'Confiança alta', media: 'Confiança média', baixa: 'Confiança baixa' };
const pct = (x) => `${Math.round(x * 100)}%`;
const parse = (d) => new Date(`${d}T12:00:00Z`);
const dateFmt = (d, opts = { day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat('pt-BR', { ...opts, timeZone: 'UTC' }).format(parse(d)).replace('.', '');
const numFmt = (n) => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 }).format(n);
/** Número para um campo editável: vírgula decimal, sem separador de milhar. */
const numInput = (n) => String(n).replace('.', ',');
const days = (a, b) => Math.round((parse(b) - parse(a)) / 86_400_000);
/** Valor com unidade: "35%", "R$ 519", "32 h". */
const withUnit = (n, unit) => (!unit ? numFmt(n) : unit === '%' ? `${numFmt(n)}%` : /^(R\$|US\$|€|\$)$/.test(unit) ? `${unit} ${numFmt(n)}` : `${numFmt(n)} ${unit}`);
const krValue = (kr) => (kr.kind === 'number' ? `${/^(%|R\$|US\$|€|\$)$/.test(kr.unit) ? withUnit(kr.current, kr.unit) : numFmt(kr.current)} de ${withUnit(kr.target, kr.unit)}` : `${kr.milestones.filter((m) => m.done).length} de ${kr.milestones.length} marcos`);
const chip = (s) => h('span', { class: `chip s-${s}` }, h('span', { 'aria-hidden': 'true' }, STATUS[s].icon), STATUS[s].label);
const readOnly = () => S.cycle?.phase === 'encerrado';
const reviewOpen = () => S.cycle && !readOnly() && days(S.config.today, S.cycle.end) <= 13;

// ------------------------------------------------------------------ carregar
async function boot() {
  try {
    S.config = await api('/config');
    $('#who').value = getWho();
    await loadCycles(S.config.currentCycleId);
    document.body.dataset.state = 'pronto';
  } catch (err) {
    if (err.status !== 401) toast(err.message);
  }
}
$('#keybar').addEventListener('submit', (e) => {
  e.preventDefault();
  setKey($('#key').value.trim());
  $('#keybar').hidden = true;
  boot();
});
$('#who').addEventListener('change', (e) => setWho(e.target.value.trim()));

async function loadCycles(selectId = S.cycle?.id) {
  S.cycles = await api('/ciclos');
  const phase = { ativo: 'em andamento', revisao: 'em revisão', futuro: 'próximo', encerrado: 'encerrado' };
  fill(
    $('#cycle'),
    S.cycles.map((c) => h('option', { value: String(c.id), selected: c.id === selectId }, `${c.name} — ${phase[c.phase]}`)),
  );
  if (!S.cycles.length) {
    S.cycle = null;
    return render();
  }
  return loadCycle(selectId ?? S.cycles[0].id);
}
async function loadCycle(id) {
  S.cycle = await api(`/ciclos/${id}`);
  $('#cycle').value = String(S.cycle.id);
  render();
}
$('#cycle').addEventListener('change', (e) => loadCycle(e.target.value).catch((err) => toast(err.message)));
const refresh = async () => {
  await loadCycles(S.cycle?.id);
  if (S.open) await openGoal(S.open, { keepFocus: true });
};

// ------------------------------------------------------------------ ciclo
function render() {
  const c = S.cycle;
  $('#new-goal').hidden = !c || readOnly();
  if (!c) {
    $('#cycle-title').textContent = 'Nenhum ciclo ainda';
    $('#cycle-sub').textContent = 'Crie o primeiro ciclo (um trimestre, por exemplo) para começar.';
    fill($('#kpis'));
    fill($('#goals'));
    $('#empty').hidden = true;
    $('#banner').hidden = true;
    return;
  }
  document.title = `${c.name} · Metas`;
  $('#cycle-title').textContent = c.name;
  const left = days(S.config.today, c.end);
  $('#cycle-sub').textContent = `${dateFmt(c.start, { day: 'numeric', month: 'long' })} a ${dateFmt(c.end, { day: 'numeric', month: 'long', year: 'numeric' })} · ${
    c.phase === 'ativo' ? `semana ${c.week} de ${c.weeks} · ${left === 0 ? 'último dia' : `faltam ${left} dias`}` : c.phase === 'futuro' ? `começa em ${days(S.config.today, c.start)} dias` : c.phase === 'revisao' ? 'terminou, aguardando revisão' : 'encerrado'
  }`;
  $('#timebar').firstElementChild.style.width = pct(c.day / c.totalDays);
  fill(
    $('#kpis'),
    h('div', { class: 'kpi kpi--big' }, h('dt', {}, 'Progresso médio'), h('dd', {}, pct(c.progress))),
    ['no_ritmo', 'atencao', 'em_risco', 'concluida'].map((s) => h('div', { class: `kpi s-${s}` }, h('dt', {}, h('span', { 'aria-hidden': 'true' }, STATUS[s].icon), ' ', STATUS[s].label), h('dd', {}, String(c.counts[s])))),
  );
  const banner = $('#banner');
  banner.hidden = false;
  banner.className = 'banner';
  if (c.phase === 'encerrado') fill(banner, `Ciclo encerrado em ${new Date(c.closedAt).toLocaleDateString('pt-BR')}. Fica aqui só para consulta.`);
  else if (c.phase === 'revisao') {
    const pending = c.goals.filter((g) => !g.review).length;
    banner.classList.add('banner--act');
    fill(banner, pending ? `O ciclo terminou. Falta revisar ${pending} ${pending === 1 ? 'objetivo' : 'objetivos'} antes de encerrar.` : 'Todos os objetivos revisados.', h('button', { type: 'button', class: 'btn', onclick: closeCycleForm }, 'Encerrar ciclo'));
  } else if (reviewOpen() && c.phase === 'ativo') fill(banner, `Reta final: a revisão de cada objetivo já está aberta (o ciclo termina em ${dateFmt(c.end)}).`);
  else if (c.phase === 'futuro') fill(banner, 'Ciclo ainda não começou: dá para planejar os objetivos; os check-ins abrem no primeiro dia.');
  else banner.hidden = true;
  $('#empty').hidden = c.goals.length > 0;
  fill($('#goals'), c.goals.map(card));
}

function card(g) {
  const c = S.cycle;
  const canCheckin = c.phase === 'ativo';
  return h(
    'li',
    { class: `goal s-${g.status}`, dataset: { id: String(g.id) } },
    h(
      'div',
      { class: 'goal__head' },
      h('div', {}, h('h3', { class: 'goal__title' }, h('button', { type: 'button', class: 'linklike', onclick: () => openGoal(g.id) }, g.title)), h('p', { class: 'goal__meta' }, g.owner || 'Sem responsável', g.carriedFrom && h('span', { class: 'tag' }, 'veio do ciclo anterior'), g.review && h('span', { class: 'tag tag--ok' }, `revisado · nota ${numFmt(g.review.score)}`))),
      h('div', { class: 'goal__score' }, chip(g.status), h('strong', {}, pct(g.progress))),
    ),
    h(
      'div',
      { class: 'track', role: 'img', 'aria-label': `Progresso ${pct(g.progress)}; o esperado para hoje é ${pct(g.expected)}.` },
      h('span', { class: 'track__fill', style: `width:${pct(g.progress)}` }),
      c.phase !== 'futuro' && g.status !== 'concluida' && h('span', { class: 'track__mark', style: `left:${pct(g.expected)}`, title: `Esperado hoje: ${pct(g.expected)}` }),
    ),
    h(
      'ul',
      { class: 'krs' },
      g.krs.map((kr) => h('li', {}, h('span', { class: 'krs__title' }, kr.title), h('span', { class: 'krs__val' }, krValue(kr)), h('span', { class: 'mini', 'aria-hidden': 'true' }, h('span', { style: `width:${pct(kr.progress)}` })))),
    ),
    h(
      'div',
      { class: 'goal__foot' },
      h(
        'p',
        { class: 'last' },
        g.lastCheckin
          ? [h('span', { class: `conf c-${g.lastCheckin.confidence}` }, CONF[g.lastCheckin.confidence]), ` · ${dateFmt(g.lastCheckin.date)}`, g.lastCheckin.comment && h('q', {}, g.lastCheckin.comment)]
          : 'Sem check-in ainda',
      ),
      canCheckin && h('button', { type: 'button', class: g.checkinThisWeek ? 'btn btn--ghost btn--sm' : 'btn btn--accent btn--sm', onclick: () => openGoal(g.id, { mode: 'checkin' }) }, g.checkinThisWeek ? 'Check-in feito · refazer' : 'Fazer check-in'),
      (c.phase === 'revisao' || reviewOpen()) && !readOnly() && h('button', { type: 'button', class: g.review ? 'btn btn--ghost btn--sm' : 'btn btn--accent btn--sm', onclick: () => openGoal(g.id, { mode: 'review' }) }, g.review ? 'Revisão feita · editar' : 'Revisar'),
    ),
  );
}

// ------------------------------------------------------------------ gaveta
function openDrawer(title) {
  $('#drawer-title').textContent = title;
  $('#drawer').hidden = false;
}
function closeDrawer() {
  $('#drawer').hidden = true;
  const id = S.open;
  S.open = null;
  if (id) $(`.goal[data-id="${id}"] .linklike`)?.focus();
}
$('#drawer-close').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => e.key === 'Escape' && !$('#drawer').hidden && closeDrawer());

async function openGoal(id, { mode = 'detail', keepFocus = false } = {}) {
  let g;
  try {
    g = await api(`/objetivos/${id}`);
  } catch (err) {
    return toast(err.message);
  }
  S.open = g.id;
  openDrawer(g.title);
  const locked = readOnly();
  const body = $('#drawer-body');
  if (mode === 'checkin') fill(body, checkinForm(g));
  else if (mode === 'review') fill(body, reviewForm(g));
  else
    fill(
      body,
      h('p', { class: 'muted' }, g.owner || 'Sem responsável', g.description && ` — ${g.description}`),
      h('div', { class: 'summary' }, chip(g.status), h('strong', {}, pct(g.progress)), h('span', {}, explain(g))),
      chart(g),
      h('h3', { class: 'sub' }, 'Resultados-chave'),
      h('ul', { class: 'kr-list' }, g.krs.map((kr) => krBlock(g, kr, locked))),
      !locked && g.krs.length < S.config.limits.krs && h('details', { class: 'add' }, h('summary', {}, '+ Resultado-chave'), krForm(g)),
      g.review && reviewView(g),
      h('h3', { class: 'sub' }, 'Check-ins'),
      g.checkins.length
        ? h(
            'ol',
            { class: 'timeline' },
            g.checkins.map((c) =>
              h('li', {}, h('div', { class: 'timeline__head' }, h('time', { datetime: c.date }, dateFmt(c.date)), h('span', { class: `conf c-${c.confidence}` }, CONF[c.confidence]), h('strong', {}, pct(c.progress)), c.author && h('span', { class: 'muted' }, c.author)), c.comment && h('p', {}, c.comment)),
            ),
          )
        : h('p', { class: 'muted' }, 'Nenhum check-in ainda.'),
      !locked && [h('h3', { class: 'sub' }, 'Editar objetivo'), goalEditForm(g), h('div', { class: 'danger' }, h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => archiveGoal(g) }, 'Arquivar objetivo'))],
    );
  if (!keepFocus) (body.querySelector('input:not([type=hidden]), textarea') && mode !== 'detail' ? body.querySelector('input, textarea') : $('#drawer-close')).focus();
  return undefined;
}

function explain(g) {
  if (g.status === 'concluida') return 'Todos os resultados-chave chegaram ao alvo.';
  if (g.status === 'comecando') return 'Ainda é cedo no ciclo para julgar o ritmo.';
  return `Hoje o esperado era ${pct(g.expected)}. No ritmo atual, termina perto de ${pct(Math.min(g.projected, 1.5))}.`;
}

const NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, text) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  if (text !== undefined) el.textContent = text;
  return el;
};

/** Evolução: linha real (check-ins), ritmo ideal (tracejado) e projeção até o fim. */
function chart(g) {
  const c = S.cycle;
  const W = 420;
  const H = 180;
  const L = 34;
  const B = 24;
  const total = days(c.start, c.end);
  const x = (d) => L + (Math.min(Math.max(days(c.start, d), 0), total) / total) * (W - L - 8);
  const y = (p) => 8 + (1 - Math.min(p, 1)) * (H - B - 8);
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `Evolução: ${g.history.slice(1).map((p) => `${dateFmt(p.date)} ${pct(p.progress)}`).join(', ') || 'sem check-ins'}. Esperado hoje: ${pct(g.expected)}.` });
  for (const p of [0, 0.5, 1]) {
    el.append(svg('line', { x1: L, x2: W - 8, y1: y(p), y2: y(p), class: 'chart__grid' }));
    el.append(svg('text', { x: L - 6, y: y(p) + 4, 'text-anchor': 'end', class: 'chart__label' }, pct(p)));
  }
  el.append(svg('line', { x1: x(c.start), y1: y(0), x2: x(c.end), y2: y(1), class: 'chart__ideal' }));
  const today = S.config.today < c.end ? S.config.today : c.end;
  if (c.phase === 'ativo') {
    el.append(svg('line', { x1: x(today), x2: x(today), y1: 8, y2: H - B, class: 'chart__today' }));
    el.append(svg('text', { x: x(today), y: H - 6, 'text-anchor': 'middle', class: 'chart__label chart__label--strong' }, 'hoje'));
  }
  el.append(svg('text', { x: L, y: H - 6, class: 'chart__label' }, dateFmt(c.start)));
  el.append(svg('text', { x: W - 8, y: H - 6, 'text-anchor': 'end', class: 'chart__label' }, dateFmt(c.end)));
  const pts = g.history;
  const last = pts.at(-1);
  if (c.phase === 'ativo' && g.status !== 'concluida' && pts.length > 1) {
    el.append(svg('line', { x1: x(last.date), y1: y(last.progress), x2: x(c.end), y2: y(Math.min(g.projected, 1.1)), class: `chart__proj s-${g.status}` }));
  }
  el.append(svg('polyline', { points: pts.map((p) => `${x(p.date)},${y(p.progress)}`).join(' '), class: `chart__line s-${g.status}` }));
  pts.slice(1).forEach((p) => {
    const dot = svg('circle', { cx: x(p.date), cy: y(p.progress), r: 4, class: `chart__dot s-${g.status}` });
    dot.append(svg('title', {}, `${dateFmt(p.date)}: ${pct(p.progress)}`));
    el.append(dot);
  });
  return h('div', { class: 'chart-wrap' }, el, h('p', { class: 'legend' }, h('span', { class: `lg lg--line s-${g.status}` }), 'progresso', h('span', { class: 'lg lg--ideal' }), 'ritmo ideal', c.phase === 'ativo' && [h('span', { class: `lg lg--proj s-${g.status}` }), 'projeção']));
}

function krBlock(g, kr, locked) {
  const head = h('div', { class: 'kr__head' }, h('strong', {}, kr.title), h('span', { class: 'muted' }, krValue(kr), ` · ${pct(kr.progress)}`));
  const bar = h('span', { class: 'mini mini--wide', 'aria-hidden': 'true' }, h('span', { style: `width:${pct(kr.progress)}` }));
  if (kr.kind === 'number') {
    return h(
      'li',
      { class: 'kr' },
      head,
      bar,
      h('p', { class: 'muted small' }, `De ${withUnit(kr.start, kr.unit)} para ${withUnit(kr.target, kr.unit)}${kr.target < kr.start ? ' (quanto menor, melhor)' : ''}. O valor atual muda no check-in.`),
      !locked && h('details', { class: 'add' }, h('summary', {}, 'Editar'), krEditForm(g, kr)),
    );
  }
  return h(
    'li',
    { class: 'kr' },
    head,
    bar,
    h(
      'ul',
      { class: 'ms' },
      kr.milestones.map((m) =>
        h(
          'li',
          {},
          h(
            'label',
            { class: m.done ? 'is-done' : '' },
            h('input', { type: 'checkbox', checked: m.done, disabled: locked, onchange: (e) => patchMilestone(m, { done: e.target.checked }) }),
            h('span', {}, m.title),
            m.due && h('small', { class: !m.done && m.due < S.config.today ? 'late' : 'muted' }, ` até ${dateFmt(m.due)}`),
          ),
          !locked && kr.milestones.length > 1 && h('button', { type: 'button', class: 'icon icon--sm', 'aria-label': `Remover o marco ${m.title}`, onclick: () => del(`/marcos/${m.id}`) }, '×'),
        ),
      ),
    ),
    !locked &&
      h(
        'form',
        { class: 'inline', novalidate: true, onsubmit: (e) => submit(e, `/krs/${kr.id}/marcos`, 'POST', (f) => ({ title: f.title.value, due: f.due.value })) },
        h('label', {}, h('span', { class: 'sr-only' }, 'Novo marco'), h('input', { name: 'title', placeholder: 'Novo marco', maxlength: String(S.config.limits.title) })),
        h('label', {}, h('span', { class: 'sr-only' }, 'Prazo do marco'), h('input', { name: 'due', type: 'date' })),
        h('button', { class: 'btn btn--ghost btn--sm' }, 'Adicionar'),
      ),
    !locked && g.krs.length > 1 && h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => del(`/krs/${kr.id}`) }, 'Remover resultado-chave'),
  );
}

async function patchMilestone(m, body) {
  try {
    await api(`/marcos/${m.id}`, { method: 'PATCH', body });
    await refresh();
  } catch (err) {
    toast(err.message);
  }
}
async function del(path) {
  try {
    await api(path, { method: 'DELETE' });
    await refresh();
  } catch (err) {
    toast(err.message);
  }
}
/** Envia um formulário; em caso de erro de validação, mostra nos campos. */
async function submit(e, path, method, toBody, after) {
  e.preventDefault();
  const form = e.target;
  try {
    const r = await api(path, { method, body: toBody(form.elements) });
    if (after) await after(r);
    else await refresh();
  } catch (err) {
    showErrors(form, err);
  }
}

// ------------------------------------------------------------------ formulários
const field = (label, input, hint) => h('label', {}, label, input, hint && h('small', {}, hint));

function krEditForm(g, kr) {
  return h(
    'form',
    { class: 'form', novalidate: true, onsubmit: (e) => submit(e, `/krs/${kr.id}`, 'PATCH', (f) => ({ title: f.title.value, start: f.start.value, target: f.target.value, unit: f.unit.value })) },
    field('Resultado-chave', h('input', { name: 'title', value: kr.title, maxlength: String(S.config.limits.title) })),
    h('div', { class: 'grid3' }, field('Ponto de partida', h('input', { name: 'start', inputmode: 'decimal', value: numInput(kr.start) })), field('Alvo', h('input', { name: 'target', inputmode: 'decimal', value: numInput(kr.target) })), field('Unidade', h('input', { name: 'unit', value: kr.unit, maxlength: '20' }))),
    h('button', { class: 'btn btn--sm' }, 'Salvar'),
  );
}

/** Linhas de resultado-chave: usadas no "novo objetivo" (várias) e no "+ resultado-chave" (uma). */
function krFields(i = 0) {
  const row = h(
    'fieldset',
    { class: 'kr-row', dataset: { i: String(i) } },
    h('legend', {}, `Resultado-chave ${i + 1}`),
    h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Tipo' }, h('label', {}, h('input', { type: 'radio', name: `kind-${i}`, value: 'number', checked: true }), 'Número'), h('label', {}, h('input', { type: 'radio', name: `kind-${i}`, value: 'milestones' }), 'Marcos')),
    field('Descrição', h('input', { name: `krs.${i}.title`, maxlength: String(S.config.limits.title), placeholder: 'ex.: Visitas por semana' })),
    h('div', { class: 'grid3', dataset: { kind: 'number' } }, field('Ponto de partida', h('input', { name: `krs.${i}.start`, inputmode: 'decimal', value: '0' })), field('Alvo', h('input', { name: `krs.${i}.target`, inputmode: 'decimal' })), field('Unidade', h('input', { name: `krs.${i}.unit`, maxlength: '20', placeholder: 'h, %, R$…' }))),
    h('div', { dataset: { kind: 'milestones' }, hidden: true }, field('Marcos, um por linha', h('textarea', { name: `krs.${i}.milestones`, rows: '3', placeholder: 'Escolher o domínio\nPublicar o site' }))),
  );
  row.addEventListener('change', (e) => {
    if (!e.target.name?.startsWith('kind-')) return;
    for (const box of $$('[data-kind]', row)) box.hidden = box.dataset.kind !== e.target.value;
  });
  return row;
}
const readKr = (row) => {
  const i = row.dataset.i;
  const v = (n) => row.querySelector(`[name="krs.${i}.${n}"]`).value;
  const kind = row.querySelector(`[name="kind-${i}"]:checked`).value;
  return kind === 'number' ? { kind, title: v('title'), start: v('start'), target: v('target'), unit: v('unit') } : { kind, title: v('title'), milestones: v('milestones').split('\n') };
};
/** Os erros do servidor vêm como "krs.0.title"; no "+ resultado-chave" vêm sem prefixo. */
function prefixErrors(err, i) {
  if (err.details) err.details = Object.fromEntries(Object.entries(err.details).map(([k, m]) => [`krs.${i}.${k}`, m]));
  return err;
}

function krForm(g) {
  const row = krFields(0);
  const form = h('form', { class: 'form', novalidate: true }, row, h('button', { class: 'btn btn--sm' }, 'Adicionar'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(`/objetivos/${g.id}/krs`, { method: 'POST', body: readKr(row) });
      toast('Resultado-chave adicionado.');
      await refresh();
    } catch (err) {
      showErrors(form, prefixErrors(err, 0));
    }
  });
  return form;
}

function goalEditForm(g) {
  return h(
    'form',
    { class: 'form', novalidate: true, onsubmit: (e) => submit(e, `/objetivos/${g.id}`, 'PATCH', (f) => ({ title: f.title.value, owner: f.owner.value, description: f.description.value }), async () => (toast('Objetivo salvo.'), refresh())) },
    field('Objetivo', h('input', { name: 'title', value: g.title, maxlength: String(S.config.limits.title) })),
    field('Responsável', h('input', { name: 'owner', value: g.owner, maxlength: String(S.config.limits.owner) })),
    field('Contexto', h('textarea', { name: 'description', rows: '2', maxlength: String(S.config.limits.description) }, g.description)),
    h('button', { class: 'btn btn--sm' }, 'Salvar'),
  );
}

function newGoal() {
  S.open = null;
  openDrawer('Novo objetivo');
  const rows = h('div', { class: 'kr-rows' }, krFields(0));
  const addRow = h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => rows.children.length < S.config.limits.krs && rows.append(krFields(rows.children.length)) }, '+ Outro resultado-chave');
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    field('Objetivo', h('input', { name: 'title', maxlength: String(S.config.limits.title), placeholder: 'ex.: Lançar o blog de receitas' }), 'Qualitativo e inspirador: aonde você quer chegar.'),
    field('Responsável', h('input', { name: 'owner', value: getWho(), maxlength: String(S.config.limits.owner) })),
    field('Contexto (opcional)', h('textarea', { name: 'description', rows: '2' })),
    h('p', { class: 'hint' }, 'Resultados-chave dizem como você vai saber que chegou: números que se movem ou marcos que se cumprem.'),
    rows,
    addRow,
    h('button', { class: 'btn' }, 'Criar objetivo'),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    try {
      const g = await api('/objetivos', { method: 'POST', body: { cycleId: S.cycle.id, title: f.title.value, owner: f.owner.value, description: f.description.value, krs: $$('.kr-row', form).map(readKr) } });
      toast(`“${g.title}” criado.`);
      closeDrawer();
      await loadCycles(S.cycle.id);
    } catch (err) {
      showErrors(form, err);
    }
  });
  fill($('#drawer-body'), form);
  f0(form);
}
const f0 = (form) => form.querySelector('input').focus();
$('#new-goal').addEventListener('click', newGoal);

function checkinForm(g) {
  const nums = g.krs.filter((k) => k.kind === 'number');
  const ms = g.krs.filter((k) => k.kind === 'milestones');
  const form = h(
    'form',
    { class: 'form checkin', novalidate: true },
    h('p', { class: 'hint' }, g.checkinThisWeek ? 'Já há um check-in nesta semana; este vai substituí-lo.' : `Check-in da semana ${S.cycle.week} de ${S.cycle.weeks}. Atualize os números e diga como está se sentindo.`),
    nums.map((kr) => field(kr.title, h('input', { name: `values.${kr.id}`, inputmode: 'decimal', value: numInput(kr.current) }), `de ${withUnit(kr.start, kr.unit)} para ${withUnit(kr.target, kr.unit)}`)),
    ms.map((kr) =>
      h('fieldset', { class: 'ms-box' }, h('legend', {}, kr.title), kr.milestones.map((m) => h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'ms', value: String(m.id), checked: m.done, dataset: { was: String(m.done) } }), m.title))),
    ),
    h(
      'fieldset',
      { class: 'conf-pick' },
      h('legend', {}, 'Confiança de chegar ao alvo'),
      Object.entries(CONF).map(([k, label]) => h('label', { class: `c-${k}` }, h('input', { type: 'radio', name: 'confidence', value: k, checked: g.lastCheckin?.confidence === k }), label.replace('Confiança ', ''))),
    ),
    field('Comentário', h('textarea', { name: 'comment', rows: '3', placeholder: 'O que andou, o que travou, o que vem agora', maxlength: String(S.config.limits.comment) })),
    h('div', { class: 'row' }, h('button', { class: 'btn btn--accent' }, 'Registrar check-in'), h('button', { type: 'button', class: 'btn btn--ghost', onclick: () => openGoal(g.id) }, 'Ver detalhes')),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    try {
      for (const box of $$('input[name=ms]', form)) {
        if (String(box.checked) !== box.dataset.was) {
          await api(`/marcos/${box.value}`, { method: 'PATCH', body: { done: box.checked } });
          box.dataset.was = String(box.checked);
        }
      }
      const values = Object.fromEntries(nums.map((kr) => [kr.id, f[`values.${kr.id}`].value]));
      const r = await api(`/objetivos/${g.id}/checkin`, { method: 'POST', body: { values, confidence: f.confidence.value, comment: f.comment.value } });
      toast(`Check-in registrado: ${pct(r.progress)} · ${STATUS[r.status].label.toLowerCase()}.`);
      await loadCycles(S.cycle.id);
      await openGoal(g.id);
    } catch (err) {
      showErrors(form, err);
      if (err.details?.confidence) {
        const box = $('.conf-pick', form);
        $$('.field__err', box).forEach((n) => n.remove());
        box.append(h('span', { class: 'field__err' }, err.details.confidence));
      }
    }
  });
  return form;
}

function reviewForm(g) {
  const r = g.review;
  const nextOpen = S.cycles.some((c) => c.phase !== 'encerrado' && c.start > S.cycle.end);
  return h(
    'form',
    { class: 'form', novalidate: true, onsubmit: (e) => submit(e, `/objetivos/${g.id}/revisao`, 'PUT', (f) => ({ worked: f.worked.value, learned: f.learned.value, decision: f.decision.value }), async () => (toast('Revisão salva.'), closeDrawer(), loadCycles(S.cycle.id))) },
    h('div', { class: 'summary' }, chip(g.status), h('strong', {}, pct(g.progress)), h('span', {}, `Nota final: ${numFmt(Math.round(g.progress * 10) / 10)} (de 0 a 1).`)),
    h('ul', { class: 'krs' }, g.krs.map((kr) => h('li', {}, h('span', { class: 'krs__title' }, kr.title), h('span', { class: 'krs__val' }, krValue(kr)), h('span', { class: 'mini', 'aria-hidden': 'true' }, h('span', { style: `width:${pct(kr.progress)}` }))))),
    field('O que funcionou', h('textarea', { name: 'worked', rows: '3' }, r?.worked ?? '')),
    field('O que fica de aprendizado', h('textarea', { name: 'learned', rows: '3' }, r?.learned ?? '')),
    h(
      'fieldset',
      { class: 'decision' },
      h('legend', {}, 'E agora?'),
      h('label', {}, h('input', { type: 'radio', name: 'decision', value: 'concluir', checked: r?.decision === 'concluir' }), 'Encerrar este objetivo aqui'),
      h('label', {}, h('input', { type: 'radio', name: 'decision', value: 'levar', checked: r?.decision === 'levar' }), 'Levar para o próximo ciclo', h('small', {}, nextOpen ? ' (parte de onde parou)' : ' (crie o próximo ciclo antes de encerrar)')),
    ),
    h('button', { class: 'btn' }, 'Salvar revisão'),
  );
}

function reviewView(g) {
  return h(
    'section',
    { class: 'review' },
    h('h3', { class: 'sub' }, `Revisão · nota ${numFmt(g.review.score)}`),
    g.review.worked && h('p', {}, h('strong', {}, 'Funcionou: '), g.review.worked),
    g.review.learned && h('p', {}, h('strong', {}, 'Aprendizado: '), g.review.learned),
    h('p', { class: 'muted' }, g.review.decision === 'levar' ? 'Decisão: levar para o próximo ciclo.' : 'Decisão: encerrar aqui.'),
  );
}

async function archiveGoal(g) {
  try {
    await api(`/objetivos/${g.id}/arquivar`, { method: 'POST' });
    closeDrawer();
    await loadCycles(S.cycle.id);
    toast(`“${g.title}” arquivado.`);
  } catch (err) {
    toast(err.message);
  }
}

// ------------------------------------------------------------------ ciclos: criar e encerrar
function nextQuarter() {
  const last = S.cycles.map((c) => c.end).sort().at(-1) ?? S.config.today;
  const base = S.cycles.length ? parse(last) : parse(S.config.today);
  if (S.cycles.length) base.setUTCDate(base.getUTCDate() + 1);
  return `${base.getUTCFullYear()}-T${Math.floor(base.getUTCMonth() / 3) + 1}`;
}
$('#new-cycle').addEventListener('click', () => {
  S.open = null;
  openDrawer('Novo ciclo');
  const q = nextQuarter();
  const quick = h('button', {
    type: 'button',
    class: 'btn',
    onclick: async () => {
      try {
        const c = await api('/ciclos', { method: 'POST', body: { quarter: q } });
        toast(`“${c.name}” criado.`);
        closeDrawer();
        await loadCycles(c.id);
      } catch (err) {
        toast(err.message);
      }
    },
  }, `Criar ${q.replace('-T', ' · trimestre ')}`);
  const form = h(
    'form',
    { class: 'form', novalidate: true, onsubmit: (e) => submit(e, '/ciclos', 'POST', (f) => ({ name: f.name.value, start: f.start.value, end: f.end.value }), async (c) => (toast(`“${c.name}” criado.`), closeDrawer(), loadCycles(c.id))) },
    field('Nome', h('input', { name: 'name', maxlength: '60', placeholder: 'ex.: Semestre do TCC' })),
    h('div', { class: 'grid2' }, field('Começa em', h('input', { name: 'start', type: 'date' })), field('Termina em', h('input', { name: 'end', type: 'date' }))),
    h('button', { class: 'btn btn--ghost' }, 'Criar ciclo personalizado'),
  );
  fill($('#drawer-body'), h('p', { class: 'hint' }, 'O mais comum é trabalhar por trimestre.'), quick, h('h3', { class: 'sub' }, 'Ou escolha as datas'), form);
  quick.focus();
});

function closeCycleForm() {
  const c = S.cycle;
  S.open = null;
  openDrawer('Encerrar ciclo');
  const carry = c.goals.filter((g) => g.review?.decision === 'levar');
  const pending = c.goals.filter((g) => !g.review);
  const targets = S.cycles.filter((x) => x.phase !== 'encerrado' && x.start > c.end).sort((a, b) => a.start.localeCompare(b.start));
  const form = h(
    'form',
    { class: 'form', novalidate: true },
    pending.length > 0 && h('div', { class: 'warn' }, h('p', {}, 'Ainda falta revisar:'), h('ul', {}, pending.map((g) => h('li', {}, h('button', { type: 'button', class: 'linklike', onclick: () => openGoal(g.id, { mode: 'review' }) }, g.title))))),
    h('p', {}, `${c.goals.length - pending.length} de ${c.goals.length} objetivos revisados. Nota média: ${numFmt(Math.round((c.goals.reduce((s, g) => s + (g.review?.score ?? 0), 0) / Math.max(1, c.goals.length)) * 100) / 100)}.`),
    carry.length > 0 &&
      field(
        `Levar ${carry.length} ${carry.length === 1 ? 'objetivo' : 'objetivos'} para`,
        targets.length ? h('select', { name: 'nextCycleId' }, targets.map((t) => h('option', { value: String(t.id) }, t.name))) : h('select', { name: 'nextCycleId', disabled: true }, h('option', {}, 'crie o próximo ciclo primeiro')),
        'Os números continuam de onde pararam; marcos já feitos ficam para trás.',
      ),
    h('button', { class: 'btn', disabled: pending.length > 0 }, 'Encerrar ciclo'),
  );
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api(`/ciclos/${c.id}/encerrar`, { method: 'POST', body: { nextCycleId: form.elements.nextCycleId?.value } });
      toast(r.carried ? `Ciclo encerrado; ${r.carried} ${r.carried === 1 ? 'objetivo levado' : 'objetivos levados'} adiante.` : 'Ciclo encerrado.');
      closeDrawer();
      await loadCycles(c.id);
    } catch (err) {
      showErrors(form, err);
    }
  });
  fill($('#drawer-body'), form);
}

// ------------------------------------------------------------------ arquivados e CSV
$('#open-archived').addEventListener('click', async () => {
  if (!S.cycle) return;
  const list = await api(`/ciclos/${S.cycle.id}/arquivados`).catch((err) => (toast(err.message), null));
  if (!list) return;
  S.open = null;
  openDrawer('Arquivados');
  const locked = readOnly();
  fill(
    $('#drawer-body'),
    list.length
      ? h(
          'ul',
          { class: 'archived' },
          list.map((g) =>
            h(
              'li',
              {},
              h('span', {}, h('strong', {}, g.title), h('small', { class: 'muted' }, ` · ${new Date(g.archivedAt).toLocaleDateString('pt-BR')}`)),
              !locked && [
                h('button', { type: 'button', class: 'btn btn--sm', onclick: async () => (await api(`/objetivos/${g.id}/restaurar`, { method: 'POST' }), toast(`“${g.title}” voltou.`), closeDrawer(), loadCycles(S.cycle.id)) }, 'Restaurar'),
                h('button', { type: 'button', class: 'btn btn--ghost btn--sm', onclick: () => askDelete(g) }, 'Apagar'),
              ],
            ),
          ),
        )
      : h('p', { class: 'muted' }, 'Nenhum objetivo arquivado neste ciclo.'),
  );
});
function askDelete(g) {
  openDrawer('Apagar de vez');
  const form = h(
    'form',
    { class: 'form', novalidate: true, onsubmit: (e) => submit(e, `/objetivos/${g.id}`, 'DELETE', (f) => ({ confirm: f.confirm.value }), async () => (toast(`“${g.title}” apagado.`), $('#open-archived').click())) },
    h('p', {}, 'Isso apaga ', h('strong', {}, g.title), ', os resultados-chave e todos os check-ins. Não dá para desfazer.'),
    field(`Digite “${g.title}” para confirmar`, h('input', { name: 'confirm', autocomplete: 'off' })),
    h('button', { class: 'btn btn--danger' }, 'Apagar objetivo'),
  );
  fill($('#drawer-body'), form);
  f0(form);
}
$('#export').addEventListener('click', async (e) => {
  e.preventDefault();
  if (!S.cycle) return;
  try {
    const res = await api(`/ciclos/${S.cycle.id}/exportar.csv`, { raw: true });
    const url = URL.createObjectURL(await res.blob());
    const a = h('a', { href: url, download: `metas-${S.cycle.name.replace(/\W+/g, '-').toLowerCase()}.csv` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (err) {
    toast(err.message);
  }
});

boot();
