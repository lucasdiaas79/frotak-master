# SmartFlow documental · contexto da missão

Arquivo de retomada. Quem pegar o trabalho (pessoa ou IA) começa por aqui, depois lê o
[plano](PLANO.md). Atualizar este arquivo a cada passo concluído.

## A missão

Pedido do dono do produto, com as palavras dele:

> "temos uma demanda enorme, que foi dividida em todas essas tarefas pelo meu p.o, eu acho que dá
> umas 50 tarefas, e voce, é quem vai implementar tudo uma a uma. Precisammos garantir que todas
> as tarefas sejam entregues por completa. E, no final, eu preciso que voce envie o link do
> relatorio QA comprovando o teste completo do que foi solicitado, com gravações de telas, prints,
> testes e2e, não temos margem para erro, e também não temos pressa."

Em 2026-12-31: "faça os commits numa branch apartada, pra garantir que a gente não perca nada,
nessa branch também faça o arquivo de contexto (...) prossiga até o final, até finalizar todas as
missões, e por fim, envie o link do relatório completo com tudo que foi feito e tudo que foi
solicitado".

- São 46 demandas, cujo texto original está em [backlog-po.md](backlog-po.md).
- Entregar uma demanda é cumprir os três critérios a seguir:
  - todos os critérios de aceite estão cobertos por teste (SQL, unidade e E2E com vídeo e prints);
  - a demanda está publicada na VPS com o módulo desligado;
  - a linha dela está na [matriz de QA](qa/MATRIZ.md).
- A entrega final é o link do relatório de QA, com tudo o que foi pedido e tudo o que foi feito.

## Situação em 2027-01-01

- A tabela oficial do piso mínimo da ANTT está carregada (D84): versão `ANTT-SUROC-22-2026`, da
  Portaria SUROC nº 22/2026 sobre o Anexo II da Resolução 5.867/2020, em vigor desde 30/09/2026,
  com retorno vazio de 92% do CCD. São 272 coeficientes gerados por `scripts/smartflow-piso` a
  partir do texto oficial, sem nenhum número digitado, e conferidos por um segundo leitor.
- Ela entrou pela migration `202701010001`, no ar na versão `20270101-125307-b7b0850`, com o
  `smartflow_docs` ainda desligado em todos os clientes reais.
- A próxima tabela semestral da ANTT sai até 20/01/2027. O roteiro para carregá-la está em
  `scripts/smartflow-piso/README.md`.
- Na virada do ano, um passo da Onda 7 que usava 2027 como "data no futuro" deixou de valer. Ele
  foi corrigido (`b7b0850`), e a regressão das Ondas 0 a 8 passou de novo em 2027-01-01: 71
  cenários e 2318 verificações.
- O relatório de QA foi atualizado com tudo isso (mesmo link abaixo): 350 prints, 115 vídeos e 468
  arquivos.

## Situação em 2026-12-31

- As Ondas 0 a 8 estão concluídas e no ar na VPS (versão `20261231-215022-777dc46`, a última com a correção do App Motorista), com o
  `smartflow_docs` desligado em todos os clientes reais.
- 44 das 46 demandas estão entregues e testadas.
- A 45 (homologação real) e a 46 (ligar o primeiro cliente) dependem do dono e da empresa piloto
  (tabela "Depende do dono ou da empresa piloto" abaixo).
- O relatório de QA está em https://claude.ai/artifact/T8bXMLzXCxMhbJVHXCHrFh. É privado do dono
  até ele compartilhar. Ele reúne 71 cenários E2E, 2318 verificações, 350 prints e 115 vídeos.
- Os arquivos do relatório ficam em `smartflow-qa/relatorio/`, fora do Git.
- A branch está no GitHub desde 2026-12-31; a `main` não foi tocada.
- No App Motorista, abrir um documento nas telas antigas (`DocsScreen.tsx` e `TripScreen.tsx`)
  tirava o motorista do app. Isso foi corrigido depois da Onda 8, com o E2E da Onda 7 ampliado
  (observações da Onda 7 na [matriz](qa/MATRIZ.md)).

## Branch e commits

- Todo o trabalho do SmartFlow vai na branch **`feat/smartflow-documental`**, que também fica
  guardada no GitHub. A `main` local parou em `9a82e88`, o fim da Onda 5.
- A `main` do GitHub só recebe o trabalho quando o dono pedir.
- Os commits seguem os Conventional Commits:
  - sem linha de coautoria;
  - assunto e corpo sem acento;
  - corpo em um parágrafo.
- Nunca usar force push, amend ou rebase de commit já enviado, porque o repositório é ligado ao
  Lovable.
- Nunca entram no commit: o `video-erro.mp4` da raiz, arquivos de segredo (`.env`, `.env.deploy`,
  `kong.json`, chave do `smartflow.env`) e as evidências de QA.

## Missões (ondas)

| Onda | Missão | Demandas | Situação |
|---|---|---|---|
| 0 | Preparação: módulo, permissões, banco descartável, simuladores, roteiro E2E | — | ✅ |
| 1 | Base documental: estrutura de documentos, microstatus, coluna Documentação, abas por frota | 01–04 | ✅ publicada |
| 2 | Configuração fiscal, Focus NF e ANTT por cliente, prontidão | 05–07 | ✅ publicada |
| 3 | NF-e: receber, vincular, aprovar, reprovar | 08–10 | ✅ publicada |
| 4 | CT-e: conferência, emissão, aviso, consulta, rejeição, arquivos, cancelamento, carta | 11–19 | ✅ publicada |
| 5 | CIOT: ANTT, piso, declaração, consulta, retificação, cancelamento, encerramento, contingência, manual | 20–29 | ✅ publicada (`83d44b7`) |
| 6 | MDF-e: mapeamento, conferência, emissão, aviso, consulta, rejeição, arquivos, cancelamento, encerramento | 30–36 | ✅ publicada (`5cb07bc`) |
| 7 | Liberação da viagem: pacote documental, App Motorista, regra de liberação, conciliação manual | 37–40 | ✅ publicada (`c946761`) |
| 8 | Frete em grupo, tiro longo, timeline completa, monitoramento, homologação ponta a ponta, ativação controlada, relatório final | 41–46 | ✅ publicada (`20c916e`); 45 e 46 dependem do dono |

### Onda 6 · passo a passo

| Passo | Situação |
|---|---|
| Migration `202612310001_smartflow_mdfe.sql` e teste `supabase/tests/smartflow_mdfe.sql` | ✅ passa no banco descartável |
| Domínio: `mdfeMapping.ts`, `mdfeFocus.ts`, `mdfe.ts` e os campos novos do rascunho em `draftCatalog.ts` | ✅ |
| Servidor e navegador: `mdfeServer.ts`, `supabaseMdfeServer.ts`, `focusNfeHttp.ts`, `mdfe.ts`, `supabaseSmartflowMdfe.ts`, `mdfeRows.ts`, `container.ts` | ✅ |
| Rotas: `/api/smartflow/mdfe/{emit,consult,cancel,close}`, aviso da Focus separado entre CT-e e MDF-e, MDF-e no agendador | ✅ `02d64f6` |
| Tela: seção MDF-e, conferência, cancelamento, encerramento, aviso ao arquivar o frete | ✅ `02d64f6` |
| Testes de unidade (`test-smartflow-mdfe-module.ts` e `test-smartflow-mdfe-server-module.ts`) | ✅ 43 testes novos, 280 de 280 no total |
| E2E: simulador do MDF-e da Focus, `fixtures/onda-6.sql`, `scenarios/onda-6.mjs` | ✅ 11 de 11, 360 verificações (`b0e6d98`) |
| Decisões D66 em diante, plano, matriz | ✅ D66 a D73, plano e matriz |
| Regressão das Ondas 0 a 5 | ✅ todas passam; dois testes da Onda 1 ajustados ao D71 |
| `verify-all --build` | ✅ 19 de 19 |
| Publicação na VPS com o módulo desligado | ✅ 2026-12-31, versão `20261231-125147-5cb07bc` (`onda-6/vps.txt`) |

### Onda 7 · passo a passo

| Passo | Situação |
|---|---|
| Migration `202612310002_smartflow_release.sql` e teste `supabase/tests/smartflow_release.sql` | ✅ passa no banco descartável recriado do zero |
| Testes SQL das Ondas 5 e 6 que levam o caminhão direto para a Descarga: liberar a viagem por exceção, que é o caminho oficial fora do escopo deles | ✅ |
| TMS: domínio `release.ts`, `releaseRows.ts`, `supabaseSmartflowRelease.ts`, `application/release.ts`, porta, mensagens de erro, eventos da timeline, seção "Liberação da viagem" e diálogos | ✅ `08dcef3` |
| fleet-core e link do terceiro: texto do bloqueio quando a etapa não pode avançar; movimentação manual aceita o CT-e do SmartFlow | ✅ `08dcef3`, `373fe26` |
| App Motorista: pacote na etapa CT-e / MDF-e, abrir, confirmar e avançar; pacote desatualizado não confirma | ✅ `08dcef3`, `525a323` |
| Testes de unidade (17 novos, 297 no total) e E2E (`scenarios/onda-7.mjs`, sem fixture própria: o setup grava os PDFs e liga o App Motorista) | ✅ E2E 7 de 7, 303 verificações (`c946761`) |
| Decisões D74 a D77, plano e matriz | ✅ |
| Regressão das Ondas 0 a 6 | ✅ Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11, Onda 6 11 de 11 |
| `verify-all --build`, commit do E2E, publicação na VPS com o módulo desligado | ✅ 19 de 19; `c946761`; versão `20261231-153630-c946761` (`onda-7/vps.txt`) |

O computador desligou sozinho duas vezes em 2026-12-31 (14:09 e 14:57, evento 41 do Windows,
sem tela azul) no meio da regressão, e o Docker voltou vazio. Se a regressão parar com
"failed to connect to the docker API", abrir o Docker Desktop, subir o `serve.mjs` de novo e rodar
a onda que faltou: o setup de cada onda recria o banco descartável.

### Onda 8 · passo a passo

| Passo | Situação |
|---|---|
| Decisões D78 a D83 (grupo, tiro longo, histórico, monitoramento e alertas, ativação conferida, fluxo antigo na ativação) | ✅ |
| Migration `202612310003_smartflow_operations.sql` e teste `supabase/tests/smartflow_operations.sql` | ✅ §1 a §13 passam no banco descartável |
| TMS: sequência do tiro longo no painel, histórico com filtro e rótulos, fluxo antigo no painel, alertas no agendador | ✅ `324c546` |
| Central: aba Fiscal com Ativação e Monitoramento; o interruptor comum recusa ligar o SmartFlow; agente com as rotas novas | ✅ `324c546` |
| Testes de unidade (TMS e Central) e E2E `scenarios/onda-8.mjs` (grupo, tiro longo, histórico, monitoramento, ativação, ponta a ponta, celular e escuro) | ✅ TMS 305 de 305, Central 11 de 11, agente 25 de 25; E2E 8 de 8, 313 verificações (`20c916e`) |
| Regressão das Ondas 0 a 7, `verify-all --build`, commits, publicação com o módulo desligado | ✅ regressão das Ondas 0 a 7 sem falha; `verify-all --build` 22 de 22; commits `324c546` e `20c916e`; versão `20261231-184641-20c916e` no ar com o módulo desligado (`onda-8/vps.txt`) |
| Relatório final de QA, com o link | ✅ https://claude.ai/artifact/T8bXMLzXCxMhbJVHXCHrFh (465 arquivos, Ondas 0 a 8) |
| Homologação real (45) e ativação do primeiro cliente (46) | ⛔ dependem do dono e da empresa piloto |

## Onde estão as coisas

| O quê | Onde |
|---|---|
| Repositório | `C:\Users\vinic\Desktop\codes\frotak\frotak-master` (a pasta antiga `Desktop\frotak` não existe mais) |
| Código do TMS | `frotak-tms/src/modules/smartflow-docs/{domain,application,infrastructure,api,ui}` |
| Código do Central | `frotak-central/src/modules/smartflow-fiscal` |
| Banco | `supabase/migrations/2026122800*` a `202701010001`, testes em `supabase/tests/smartflow_*.sql` |
| Tabela oficial do piso | `scripts/smartflow-piso/` (texto da ANTT em `fontes/`, versões em `versoes/`, gerador e README); evidências em `smartflow-qa/piso-oficial/` |
| Roteiro E2E | `scripts/smartflow-e2e/` (`stack.sh`, `serve.mjs`, `run.mjs`, simuladores, `fixtures/`, `scenarios/`) |
| Evidências (fora do Git) | `C:\Users\vinic\Desktop\codes\frotak\smartflow-qa\onda-N\` (vídeos, prints, saídas) |
| Decisões | [DECISOES.md](DECISOES.md), D1 a D65 até a Onda 5, D66 a D73 na Onda 6, D74 a D77 na Onda 7, D78 a D83 na Onda 8, D84 depois dela (tabela oficial do piso) |
| Relatório de QA | arquivos em `smartflow-qa/relatorio/` (fora do Git); link na seção "Situação em 2026-12-31" |
| Pesquisa | [Focus NF](pesquisa/focus-nfe.md), [ANTT/CIOT](pesquisa/antt-ciot.md), [MDF-e](pesquisa/mdfe-regras.md) |

## Comandos

```bash
# testes de unidade do TMS (a partir de frotak-tms); arquivo novo entra no script test:modules
npm run -s test:modules
node --experimental-strip-types --import ./scripts/alias-loader.mjs --test scripts/test-smartflow-XXX.ts

# lint e tipos (a partir de frotak-tms)
node ./node_modules/prettier/bin/prettier.cjs --write <arquivos>
node ./node_modules/eslint/bin/eslint.js --fix --rule 'prettier/prettier: ["error", {"endOfLine": "auto"}]' <arquivos>
npx tsc --noEmit -p .

# banco descartável frotak-sf (a partir da raiz)
export SUPABASE_CLI="C:/Users/vinic/Desktop/codes/frotak/smartflow-qa/tools/node_modules/.bin/supabase.cmd"  # CLI 2.x (a 3.x recusa o config.toml)
bash scripts/smartflow-e2e/stack.sh reset      # recria com todas as migrations
bash scripts/smartflow-e2e/stack.sh sql ARQ    # aplica um arquivo
bash scripts/smartflow-e2e/stack.sh test-sql   # roda supabase/tests sem recriar o banco (usa os dados que estiverem lá)

# E2E (a partir da raiz): subir o servidor, esperar "[serve] pronto", rodar a onda
node scripts/smartflow-e2e/serve.mjs --build
node scripts/smartflow-e2e/run.mjs onda-N

# verificação completa (sobrescreve frotak-tms/.output: parar o serve.mjs antes)
node scripts/verify-all.mjs --build
# o build do verify-all aponta para os endereços de produção e derruba os logins do E2E:
# depois dele, subir o serve.mjs com --build de novo antes de rodar uma onda

# publicação (depois do commit; usa git archive HEAD)
powershell -ExecutionPolicy Bypass -File scripts/deploy-vps.ps1 -SkipVerify -AllowDirty
```

## Regras que não podem ser quebradas

- O módulo `smartflow_docs` fica **desligado em todos os clientes reais**. Ligar ou desligar só
  com o dono pedindo.
- Migration aplicada não se edita. Isso vale para `202612280001`, `0002`, `202612290001` a
  `0003`, `202612300001`, `0002`, `202612310001` a `0003` e `202701010001` (esta é gerada: muda
  só pelo gerador, numa migration nova).
- O banco local `frota-master` nunca é resetado. Só o `frotak-sf` é descartável.
- O cliente `teste` é do dono: não serve para teste de falha. A homologação vai no cliente
  `homologacao`.
- Não usar as contas do operador nem a do Samuel, e não cadastrar segundo fator nelas.
- Senhas, tokens e certificados nunca vão para o repositório, os documentos ou a memória.
- Não editar código por `node -e` ou heredoc com barra invertida.
- Não mexer no AppArmor nem no kernel das VPS sem aprovação.
- A `SMARTFLOW_SECRETS_KEY` não é trocada.
- Visual do TMS: componentes de `src/components/frotak` e `src/components/ui`, verdes
  `#44AD60`/`#237B3B`, cards de 25px, botões em pílula, claro, escuro e celular.
- Clean architecture no TMS:
  - `domain` é puro;
  - `application` não importa supabase, infraestrutura nem tela;
  - `ui` não importa supabase nem infraestrutura.

## Depende do dono ou da empresa piloto

| Item | Para quê |
|---|---|
| Empresa piloto com token de homologação da Focus NF e certificado A1 | CT-e e MDF-e reais (45) |
| Acesso à homologação da ANTT, cadastro do certificado, liberação do IP da VPS de serviço, gerador oficial do identificador | CIOT real (45) |
| Cliente `homologacao` no Central (precisa de conta da plataforma com segundo fator) | testes no servidor (U3) |
| Aprovação da correção definitiva do WireGuard com o kernel 7.3.0-23 | estabilidade das VPS |
| Escolha do primeiro cliente a ligar | ativação controlada (46) |

## Como retomar

1. Fazer `git switch feat/smartflow-documental` e `git status`.
2. Ler a tabela "Onda N · passo a passo" acima e pegar o primeiro ⬜.
3. Seguir o roteiro "Como cada onda é entregue" do [plano](PLANO.md).
4. Ao fim de cada passo:
   - atualizar a tabela;
   - fazer o commit na branch e enviar ao GitHub (`git push`).
