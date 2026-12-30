// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnTestServer } from './helpers/spawn-server.js';

const nodeFetch = globalThis.fetch;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const text = (el) => (typeof el === 'string' ? $(el) : el)?.textContent.replace(/\s+/g, ' ').trim();
const until = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    try {
      const v = fn();
      if (v) return v;
    } catch {}
    if (Date.now() > end) throw new Error('tempo esgotado');
    await new Promise((r) => setTimeout(r, 20));
  }
};
const goal = (title) => $$('.goal').find((li) => text($('.goal__title', li)) === title);
const submit = (form) => form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
let server;

beforeAll(async () => {
  server = await spawnTestServer(path.resolve(__dirname, 'helpers/test-server.mjs'));
  globalThis.fetch = (u, o) => nodeFetch(server.base + u, o);
  document.documentElement.innerHTML = readFileSync(path.resolve(__dirname, '../index.html'), 'utf8').replace(/<script[\s\S]*?<\/script>/, '');
  await import('../src/main.js');
  await until(() => document.body.dataset.state === 'pronto');
});
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 200));
  globalThis.fetch = nodeFetch;
  await server?.stop();
});

describe('interface', () => {
  it('abre no ciclo atual com indicadores e cinco objetivos', () => {
    expect($('#cycle').selectedOptions[0].textContent).toMatch(/em andamento$/);
    expect($$('#cycle option')).toHaveLength(3);
    expect($$('.kpi dt').map(text)).toEqual(['Progresso médio', '● No ritmo', '▲ Atenção', '■ Em risco', '✓ Concluído']);
    expect($$('.goal')).toHaveLength(5);
    expect(text($('.chip', goal('Ler seis livros')))).toBe('✓Concluído');
    expect($('.track', goal('Organizar as finanças da casa')).getAttribute('aria-label')).toMatch(/^Progresso \d+%; o esperado para hoje é \d+%\.$/);
    expect(text($('.krs li', goal('Organizar as finanças da casa')))).toMatch(/Reserva de emergência \(% da meta\) ?\d+% de 60%/);
  });

  it('check-in: erro sem confiança; depois registra e atualiza o cartão', async () => {
    $('.goal__foot .btn', goal('Cuidar mais do corpo')).click();
    const form = await until(() => $('#drawer-body form.checkin'));
    form.elements['values.' + $$('[name^="values."]', form)[0].name.split('.')[1]].value = '30';
    $$('input[name=confidence]', form).forEach((r) => (r.checked = false));
    submit(form);
    await until(() => text($('.conf-pick .field__err', form)));
    form.elements.confidence.value = 'alta';
    form.querySelector('input[name=confidence][value=alta]').checked = true;
    form.elements.comment.value = 'Recuperei os treinos.';
    submit(form);
    await until(() => text('#toast').startsWith('Check-in registrado'));
    await until(() => text($('.timeline li')).includes('Recuperei os treinos.'));
    expect(text($('.krs__val', goal('Cuidar mais do corpo')))).toBe('30 de 36 treinos');
    expect(text($('.goal__foot .btn', goal('Cuidar mais do corpo')))).toBe('Check-in feito · refazer');
    $('#drawer-close').click();
  });

  it('detalhes: gráfico com descrição, marcos e histórico', async () => {
    $('.linklike', goal('Lançar o blog de receitas')).click();
    await until(() => !$('#drawer').hidden && $('.chart'));
    expect($('.chart').getAttribute('aria-label')).toMatch(/^Evolução: .+\. Esperado hoje: \d+%\.$/);
    const boxes = $$('.ms input[type=checkbox]');
    const open = boxes.find((b) => !b.checked);
    open.checked = true;
    open.dispatchEvent(new Event('change'));
    await until(() => text($('.krs__val', goal('Lançar o blog de receitas'))) === '4 de 4 marcos');
    $('#drawer-close').click();
  });

  it('novo objetivo com um KR numérico e outro de marcos', async () => {
    $('#new-goal').click();
    const form = await until(() => $('#drawer-body form'));
    submit(form);
    await until(() => form.elements.title.getAttribute('aria-invalid') === 'true');
    form.elements.title.value = 'Tirar a habilitação';
    form.elements['krs.0.title'].value = 'Aulas práticas';
    form.elements['krs.0.target'].value = '20';
    form.elements['krs.0.unit'].value = 'aulas';
    $$('button', form).find((b) => text(b) === '+ Outro resultado-chave').click();
    const r = $('.kr-row[data-i="1"]', form);
    r.querySelector('input[value=milestones]').checked = true;
    r.querySelector('input[value=milestones]').dispatchEvent(new Event('change', { bubbles: true }));
    expect(r.querySelector('[data-kind=milestones]').hidden).toBe(false);
    r.querySelector('[name="krs.1.title"]').value = 'Provas';
    r.querySelector('[name="krs.1.milestones"]').value = 'Teórica\nPrática';
    submit(form);
    await until(() => goal('Tirar a habilitação'));
    expect($$('.krs__val', goal('Tirar a habilitação')).map(text)).toEqual(['0 de 20 aulas', '0 de 2 marcos']);
  });

  it('ciclo encerrado fica só para consulta', async () => {
    const opt = $$('#cycle option').find((o) => o.textContent.endsWith('encerrado'));
    $('#cycle').value = opt.value;
    $('#cycle').dispatchEvent(new Event('change'));
    await until(() => text('#banner').startsWith('Ciclo encerrado'));
    expect($('#new-goal').hidden).toBe(true);
    expect($$('.goal')).toHaveLength(2);
    expect($$('.goal__foot .btn')).toHaveLength(0);
    expect(text($('.tag--ok', goal('Arrumar a casa nova')))).toBe('revisado · nota 1');
  });
});
