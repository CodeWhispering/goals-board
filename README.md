![Quadro de Metas](.github/banner.png)

# Quadro de Metas

[![Testes](https://github.com/CodeWhispering/goals-board/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/goals-board/actions/workflows/testes.yml)

Objetivos e resultados-chave (o formato conhecido como OKR) organizados por ciclo, normalmente um trimestre. Cada semana você faz um check-in, e o quadro compara o progresso com o tempo que já passou para dizer se a meta está no ritmo, pede atenção ou está em risco. No fim do ciclo vem a revisão: o que funcionou, o que fica de aprendizado e quais objetivos seguem para o próximo ciclo. Front-end em JavaScript puro com Vite; API em Node.js com SQLite (`node:sqlite`), sem dependências em produção.

![Quadro do ciclo](screenshots/desktop.png)

## O que ele faz

- **Ciclos**: o trimestre é criado com um clique (ex.: `2027-T1`), ou você escolhe as datas. Um ciclo tem pelo menos uma semana e no máximo um ano, e dois ciclos não podem se sobrepor.
- **Objetivos com resultados-chave de dois tipos**:
  - **numérico**, do ponto de partida até o alvo, nos dois sentidos: "subir de 0 para 40 h" ou "baixar o delivery de R$ 600 para R$ 300";
  - **por marcos**: uma lista de etapas, com prazo opcional. Marco atrasado aparece em destaque.
- **Check-in semanal**: você atualiza os números, marca os marcos, diz sua confiança (alta, média ou baixa) e deixa um comentário. Um segundo check-in na mesma semana substitui o primeiro, para o histórico ficar com um ponto por semana. O nome de quem fez fica registrado.
- **Ritmo e projeção**:
  - o progresso é comparado com a fração do ciclo que já passou;
  - a barra de cada objetivo tem uma marca de "onde deveria estar hoje";
  - a situação sai da projeção linear: **no ritmo** (≥ 95% do alvo), **atenção** (≥ 70%), **em risco**, **concluído**, ou **começando** nos primeiros 15% do ciclo;
  - cada situação tem ícone e texto, não depende só da cor.
- **Gráfico de evolução** (SVG, com descrição para leitor de tela): a linha real dos check-ins, o ritmo ideal tracejado, a marca de hoje e a projeção até o fim do ciclo.
- **Revisão de fim de ciclo**:
  - abre nas duas últimas semanas;
  - a nota final vai de 0 a 1, calculada a partir do progresso;
  - campos "o que funcionou" e "o que fica de aprendizado";
  - para cada objetivo você decide entre encerrar ou levar para o próximo ciclo.
- **Encerrar o ciclo**:
  - só é possível depois do fim e com todos os objetivos revisados;
  - os objetivos levados adiante são copiados para o ciclo seguinte: os números partem do valor alcançado e só vão os marcos que ficaram por fazer;
  - um ciclo encerrado fica só para consulta.
- **Arquivar, restaurar e apagar**: para apagar de vez, o objetivo precisa estar arquivado e você digita o título para confirmar. Há também **exportação CSV** por ciclo, com uma linha por resultado-chave.

| Detalhes e evolução | Check-in | Celular |
|---|---|---|
| ![Detalhes](screenshots/detalhe.png) | ![Check-in](screenshots/checkin.png) | ![Celular](screenshots/mobile.png) |

## Como rodar

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto com os dados de demonstração.

Requer **Node.js 22.13 ou mais novo** (por causa do `node:sqlite`). Funciona no Windows, macOS e Linux.

```bash
npm install
npm run dev        # API na porta 3047 + Vite com recarregamento
```

Produção:

```bash
npm run build
npm start          # API e painel em http://127.0.0.1:3047
```

Demonstração com dados inventados: três ciclos (o anterior já revisado e encerrado, o atual com cinco objetivos e check-ins semanais, e o próximo vazio). O banco fica em memória e é apagado ao sair.

```bash
npm run build
npm run demo
```

## Configuração

Copie `.env.example` para `.env` se quiser mudar algo:

| Variável | Padrão | Para quê |
|---|---|---|
| `PORT` | `3047` | Porta da API |
| `HOST` | `127.0.0.1` | Endereço de escuta |
| `FUSO` | `America/Sao_Paulo` | Fuso IANA usado para saber o dia e a semana atuais |
| `API_KEY` | vazio | Se definida (16+ caracteres), toda chamada precisa do cabeçalho `X-Api-Key`. Obrigatória se `HOST` não for local |
| `DATABASE_FILE` | `data/metas.db` | Arquivo do banco SQLite |
| `CORS_ORIGINS` | vazio | Origens permitidas, separadas por vírgula |

## API

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/config` | Hoje, fuso, limites e ciclo atual |
| GET / POST | `/api/ciclos` | Lista / cria (`{ "quarter": "2027-T1" }` ou `{ name, start, end }`) |
| GET / PATCH | `/api/ciclos/:id` | Ciclo com objetivos, situação e contagens / edita |
| POST | `/api/ciclos/:id/encerrar` | Encerra (`{ "nextCycleId": 3 }` se houver objetivos levados) |
| POST | `/api/ciclos/:id/ordem` | Reordena objetivos |
| GET | `/api/ciclos/:id/arquivados` · `/exportar.csv` | Arquivados / CSV |
| POST | `/api/objetivos` | Cria com `krs: [...]` |
| GET / PATCH / DELETE | `/api/objetivos/:id` | Detalhes com check-ins / edita / apaga (arquivado, `{ "confirm": "título" }`) |
| POST | `/api/objetivos/:id/arquivar` · `/restaurar` | Arquiva ou restaura |
| POST | `/api/objetivos/:id/checkin` | `{ "values": { "krId": 12 }, "confidence": "alta", "comment": "..." }` |
| PUT | `/api/objetivos/:id/revisao` | `{ "worked", "learned", "decision": "concluir" \| "levar" }` |
| POST · PATCH · DELETE | `/api/objetivos/:id/krs` · `/api/krs/:id` | Resultados-chave |
| POST · PATCH · DELETE | `/api/krs/:id/marcos` · `/api/marcos/:id` | Marcos (`{ "done": true }`) |

O cabeçalho opcional `X-Pessoa` (nome com `encodeURIComponent`) assina o check-in. Os erros vêm como `{ "error": { "code", "message", "details" } }`, e a validação devolve `422` com uma mensagem por campo (ex.: `krs.0.target`). Mexer num ciclo encerrado devolve `409 cycle_closed`.

## Estrutura

```
server/
  shared/progress.js  progresso, situação, projeção e trimestres (funções puras)
  goals.js            ciclos, objetivos, resultados-chave, marcos, check-ins e revisão
  app.js              rotas HTTP
  index.js            leitura do .env e inicialização
src/
  main.js             quadro, gaveta de detalhes, gráfico, formulários
  style.css
scripts/
  exemplos.mjs        dados de exemplo da demonstração (semente fixa)
  demo.mjs · dev.js
tests/                regras, API e interface (jsdom)
```

## Testes

```bash
npm test
```

São 18 testes:

- **regras**: progresso nos dois sentidos, marcos, trimestres, situação e projeção;
- **domínio**: validação por campo, check-in que substitui o da mesma semana, limites, revisão fora de hora, encerramento com objetivos levados adiante e ciclo encerrado sem edição;
- **API**: autenticação, check-in assinado e CSV;
- **interface** (jsdom contra um servidor real): check-in com erro e com sucesso, marcos, novo objetivo com dois tipos de resultado-chave e ciclo só para consulta.

## Licença

MIT
