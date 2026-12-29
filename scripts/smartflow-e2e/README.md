# SmartFlow · ambiente de teste

Tudo aqui roda na máquina de desenvolvimento, com dados fictícios. O plano está em
[docs/smartflow/PLANO.md](../../docs/smartflow/PLANO.md) e a matriz de QA em
[docs/smartflow/qa/MATRIZ.md](../../docs/smartflow/qa/MATRIZ.md).

## Banco local descartável

Projeto Supabase `frotak-sf`, nas portas 575xx. Ele não usa o `frota-master`, que nunca deve
ser resetado.

```bash
export SUPABASE_CLI=/caminho/do/supabase   # 2.115 ou mais novo
bash scripts/smartflow-e2e/stack.sh init    # cria ../smartflow-qa/stack, fora do Git
bash scripts/smartflow-e2e/stack.sh start
bash scripts/smartflow-e2e/stack.sh reset   # todas as migrations + seed-base.sql
bash scripts/smartflow-e2e/stack.sh test-sql
```

| Serviço | Endereço |
|---|---|
| API (Kong, Auth, REST, Storage) | http://127.0.0.1:57521 |
| Postgres | 127.0.0.1:57522, conteiner `supabase_db_frotak-sf` |
| E-mails de teste (Inbucket) | http://127.0.0.1:57524 |

As chaves `anon` e `service_role` são as de demonstração que o `supabase start` mostra. Elas só
valem nesta pilha.

## Carga de teste

[seed-base.sql](seed-base.sql) cria o cliente **Transportes Serra Fiscal** (`sf-teste`) pelo
provisionamento oficial, com TMS, `fleet_core`, `driver_app` e `smartflow_docs` ligados.

| Usuário | Cargo |
|---|---|
| plataforma@smartflow.test | equipe FrotaK (`super_admin`) |
| dono@smartflow.test | OWNER |
| gestor@smartflow.test | MANAGER |
| operador@smartflow.test | DISPATCHER |
| leitura@smartflow.test | VIEWER |

Todos usam a senha `SmartFlow#2026`, que só existe neste banco descartável.

A frota tem três cavalos próprios (SFA1A11, SFB2B22, SFC3C33) e um de terceiro (TRC4D44), dois
implementos próprios e um de terceiro, dois motoristas próprios e um terceiro, além de dois
remetentes, dois destinatários e dois produtos.

## Telas como na VPS

[serve.mjs](serve.mjs) sobe o TMS e o App Motorista em build de produção, no modo banco por
cliente, com um agente falso que responde o `GET /resolve` igual ao `frotak_agent.py` e um proxy
igual ao Caddy (`/app-motorista*` vai para o App Motorista, o resto para o TMS). O cliente de
teste abre em http://sf-teste.localhost:57580; um endereço que não é de cliente mostra "Empresa
não encontrada", como na VPS.

```bash
node scripts/smartflow-e2e/serve.mjs --build   # sem --build, usa o último build
```

| Porta | O quê |
|---|---|
| 57580 | proxy (endereço do cliente) |
| 57590 | agente falso |
| 57531 | Central (Master), http://127.0.0.1:57531 |
| 57532 | TMS |
| 57533 | App Motorista |
| 57591 | simulador da Focus NF (HTTP) |
| 57592 | simulador da ANTT (HTTPS com TLS mútuo), https://localhost:57592/pefServices |

O Central roda no modo banco único, direto na pilha local, com a chave de cifra só deste ambiente
(`SMARTFLOW_SECRETS_KEY` em [config.mjs](config.mjs)) e a Focus NF apontada para o simulador
(`SMARTFLOW_FOCUS_URL_HOMOLOGACAO` e `_PRODUCAO`). O caminho pelo agente da VPS é coberto pelos
testes de `deploy/db/agent/test_agent.py` e conferido no cliente `homologacao` da VPS. O login do
Central pede o segundo fator: no primeiro acesso depois do reset, o cenário lê a chave mostrada na
tela, gera o código TOTP e guarda a chave em `../smartflow-qa/mfa-local.json` (só vale neste banco).

### Simuladores

[simulators.mjs](simulators.mjs) responde como as APIs reais, para o Central conversar com eles
como conversaria com as de verdade. Cada chamada fica em `../smartflow-qa/logs/simulador-*.jsonl`,
sem o token inteiro.

| Simulador | Comportamento |
|---|---|
| Focus NF | `GET /hml/v2/{cte,mdfe}/<ref>` e `/prd/...` com Basic. Tokens aceitos: homologação `token-hml-valido` e `token-hml-sem-mdfe` (422 `permissao_negada` no MDF-e), produção `token-prd-valido`. Token errado ou do outro ambiente: 401 em HTML. O resto: 404 `nao_encontrado` |
| ANTT | `POST /pefServices/<Servico>` com TLS mútuo. Só aceita certificado da AC de teste "AC SmartFlow Teste ICP". RNTRC `012345678`: ETC ativa; `087654321`: TAC; outro: código 216. Frota do RNTRC: SFA1A11, SFB2B22, SFC3C33, SFD4D44, SFR1E11, SFR2E22 |

### Certificados de teste

[certs.mjs](certs.mjs) gera, a cada subida, ACs e certificados A1 de teste em
`../smartflow-qa/certs` (fora do Git), com a senha `Senha#A1-2026`. A AC de teste tem
`O=ICP-Brasil` e só vale aqui.

| Arquivo | Para quê |
|---|---|
| `a1-valido.pfx` | e-CNPJ do cliente de teste (11.222.333/0001-81), AC aceita pelo simulador |
| `a1-vencido.pfx` | o mesmo CNPJ, vencido |
| `a1-outro-cnpj.pfx` | e-CNPJ de outra empresa (11.444.777/0001-61) |
| `a1-nao-cadastrado.pfx` | CNPJ certo, de uma AC que o simulador não aceita (regra C1) |
| `a1-sem-icp.pfx` | CNPJ certo, de uma AC fora da ICP-Brasil |

## Cenários com vídeo

[run.mjs](run.mjs) roda os cenários de uma onda (`scenarios/<onda>.mjs`) no Chrome instalado,
gravando um vídeo por cenário, com a legenda do passo na tela, além de prints e o resultado de
cada verificação.

```bash
cd ../smartflow-qa/tools && npm install playwright-core@1.63.0 && npx playwright-core install ffmpeg
node scripts/smartflow-e2e/run.mjs onda-0            # todos os cenários da onda
node scripts/smartflow-e2e/run.mjs onda-1 kanban     # só um cenário
```

A saída fica em `../smartflow-qa/<onda>/<cenário>/` (`video.mp4`, `NN-nome.png`,
`result.json`) e o resumo em `../smartflow-qa/<onda>/summary.json`. O vídeo sai em MP4 (H.264)
pelo `ffmpeg` do sistema. `SMARTFLOW_HEADED=1` abre o navegador na tela, e `SMARTFLOW_SLOWMO`
muda a pausa entre ações (padrão 120 ms).

Uma onda pode ter `setup()`: ele roda uma vez antes dos cenários. A Onda 1 recria o banco
(`stack.sh reset`, por isso o `SUPABASE_CLI` vale aqui também), aplica
[fixtures/onda-1.sql](fixtures/onda-1.sql) e espera 31 s, porque o TMS guarda o endereço do banco do
cliente por 30 s e o reset troca o id do cliente. Os cenários da Onda 1 rodam em ordem e cada um
parte do que o anterior deixou; o `prepare()` religa o módulo antes de cada cenário, caso o
anterior tenha parado com ele desligado. `SMARTFLOW_SKIP_SETUP=1` pula o setup para ajustar um
cenário; a evidência final roda sempre com o setup.

As notas fiscais do fixture vão para o armazenamento local no setup (`uploadObject` e `samplePdf`
do [lib.mjs](lib.mjs)), no mesmo caminho que a tela usaria, para o detalhe abrir a nota.

O fixture da Onda 1 cria fretes em cada situação documental, alguns com o módulo desligado (para
provar a carga inicial) e outros já com ele ligado. CT-e, CIOT e MDF-e são simulados e aparecem na
timeline como "Integração Simulador Focus NF" e "Integração Simulador ANTT".

A Onda 2 roda o setup da Onda 1 e depois [fixtures/onda-2.sql](fixtures/onda-2.sql): um usuário do
Master só de consulta (`consulta@smartflow.test`, papel `support`) e dois dados antigos errados para
o checklist (cidade "Curitba" na Construtora Pilar e CPF com dígito errado no Felipe Nunes). Os
cenários do Central configuram o cliente pela tela, em ordem; os do TMS usam essa configuração. Um
cenário do TMS rodado sozinho recebe uma configuração equivalente direto no banco, avisada no log.
As ajudas comuns (espera, avisos, login com segundo fator, detalhe do frete) ficam em
[scenarios/shared.mjs](scenarios/shared.mjs).

## Testes SQL

`stack.sh test-sql` roda cada arquivo de `supabase/tests` que termina em `rollback`, então nada
fica gravado. Situação em 2026-12-28: 10 passam. `financial_foundation_phase1.sql` falha por um
motivo alheio ao SmartFlow: espera o plano de contas completo (8 grupos de DRE) de um banco já em
uso, e um banco novo tem 3. A migration do SmartFlow não toca no plano de contas.
