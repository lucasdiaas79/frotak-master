# SmartFlow documental · matriz de QA

Cada critério de aceite do backlog vira pelo menos um teste. A coluna Ambiente diz onde ele rodou:
`unit` (regra pura), `sql` (banco descartável), `e2e-sim` (telas com simulador),
`e2e-hml` (homologação real da Focus NF ou da ANTT), `vps` (servidor, cliente `homologacao`).

As evidências (vídeo, print, log) ficam em `C:\Users\vinic\Desktop\frotak\smartflow-qa\<onda>\`
e entram no relatório final.

## Onda 0 · preparação

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| Base (D1) | O módulo existe e nasce desligado em todo cliente | `smartflow_module.sql` §1; `master_product_module_entitlements.sql` | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D1) | Sem o módulo ninguém passa, nem o dono (`MODULE_DISABLED:smartflow_docs`) | `smartflow_module.sql` §2 | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D1) | Ligar o módulo aplica as permissões padrão por cargo | `smartflow_module.sql` §3; carga `seed-base.sql` (OWNER 10, ADMIN 10, MANAGER 9, DISPATCHER 5, FINANCIAL 1, VIEWER 2) | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D1) | Operador emite e não cancela nem libera exceção; leitura só lê; dono faz tudo | `smartflow_module.sql` §4 | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D2) | Desligar bloqueia de novo sem apagar permissões | `smartflow_module.sql` §5 | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base | O resto do banco continua igual com a migration nova | `stack.sh test-sql` (10 de 11; `financial_foundation_phase1` falha por motivo alheio, ver README) | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |

## Onda 1 · base documental (demandas 01 a 04, base de 43 e 44)

Rodada final de 2026-12-28, no código dos commits `0b0d3e5` e `1786557`:

- `npm run test:modules`: 117 de 117 (`onda-1/unit.txt`).
- `stack.sh test-sql`: 11 de 12 arquivos, com `smartflow_documents_base.sql` inteiro (§1 a §13, mais
  §3b e §11b). O que falha é `financial_foundation_phase1.sql`: o banco novo tem 3 grupos de DRE e
  o teste pede 8, e nenhuma migration do SmartFlow toca `chart_of_accounts` (`onda-1/sql.txt`).
- E2E: 7 de 7 cenários, 236 verificações e nenhuma falha (`onda-1/summary.json`; cada pasta tem
  vídeo, prints e `result.json` com cada verificação).
- `node scripts/verify-all.mjs --build`: 19 de 19 passos (`onda-1/verify-all.txt`).

Os retornos da Focus NF e da ANTT são simulados e gravados no banco como a integração vai gravar
nas Ondas 4 a 6. A confirmação do motorista também é simulada até o App Motorista (Onda 7).

Nos testes de unidade, `test-smartflow-docs-module.ts` e `test-freight-workflow-module.ts`; nas
evidências, os caminhos partem de `onda-1/`.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 01 | Fretes próprios aparecem somente no Kanban Frota Própria | unit "quadro: o frete ativo segue o banco; sem frete, a composicao"; e2e `kanban-por-tipo-de-frota` | unit, e2e-sim | ✅ 2026-12-28 | `kanban-por-tipo-de-frota/01-frota-propria.png` |
| 01 | Fretes terceiros não aparecem nessa visão | e2e `kanban-por-tipo-de-frota` | e2e-sim | ✅ 2026-12-28 | `kanban-por-tipo-de-frota/02-terceiros.png` |
| 01 | Filtros e busca continuam funcionando; a busca avisa quando o frete está na outra aba | e2e `kanban-por-tipo-de-frota` | e2e-sim | ✅ 2026-12-28 | `kanban-por-tipo-de-frota/03` a `06` |
| 01 | Mantém Pipeline e Tabela; a aba fica no endereço e é lembrada (D23) | unit "tipo de frota: segmentos do Kanban e origem da classificacao"; e2e `kanban-por-tipo-de-frota` | unit, e2e-sim | ✅ 2026-12-28 | `kanban-por-tipo-de-frota/07-tabela-frota-propria.png`, `08-tabela-terceiros.png` |
| 01 | Todo frete tem tipo de frota, gravado quando nasce | sql §2, §3; e2e `classificacao-e-reclassificacao` (frete criado pela tela) | sql, e2e-sim | ✅ 2026-12-28 | `classificacao-e-reclassificacao/02-frete-novo-classificado.png` |
| 01 | Frota própria só com cavalo, motorista e implementos próprios; qualquer item de terceiro faz o frete ser terceiro (D3) | unit "tipo de frota: qualquer item de terceiro torna o frete terceiro (D3)"; sql §3, §5 | unit, sql | ✅ 2026-12-28 | `unit.txt`, `sql.txt` |
| 01 | Arrastar o card não troca o tipo | sql §10; e2e `classificacao-e-reclassificacao` | sql, e2e-sim | ✅ 2026-12-28 | `classificacao-e-reclassificacao/09-arrastar-para-documentacao.png`, `10-arrastar-nao-troca-tipo.png` |
| 01 | A classificação fica vinculada ao histórico do frete | sql §12; e2e `historico-e-permissoes` | sql, e2e-sim | ✅ 2026-12-28 | `historico-e-permissoes/03-encerrado-disponivel.png` |
| 01 (D3) | Reclassificar só com permissão e motivo, na timeline; outras telas abertas atualizam na hora | unit "reclassificacao: confere antes, manda o motivo limpo e traduz o erro do banco", "permissoes: a tela so mostra a acao com modulo ligado e permissao"; sql §10, §11b; e2e `classificacao-e-reclassificacao` | unit, sql, e2e-sim | ✅ 2026-12-28 | `classificacao-e-reclassificacao/03` a `08` |
| 01 (D3) | O primeiro envio de CT-e, CIOT ou MDF-e trava a classificação automática; o painel diz por quê e o diálogo avisa que esses documentos não mudam | unit "tipo de frota: segmentos do Kanban e origem da classificacao"; sql §5, §6, §12; e2e `documentos-fiscais-e-erros`, `celular-e-tema-escuro` | unit, sql, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/01-cte-processando.png`, `celular-e-tema-escuro/05-celular-reclassificar.png` |
| 02 | Coluna Documentação substitui "Aguardando CT-e/MDF-e" (perfil de quadro D22) | unit "perfil Documentação: carregado aguardando nota já entra na coluna Documentação"; e2e `coluna-documentacao` | unit, e2e-sim | ✅ 2026-12-28 | `coluna-documentacao/01-desligado-quadro.png`, `04-ligado-quadro.png` |
| 02 | Sem colunas separadas para CT-e, CIOT ou MDF-e | e2e `coluna-documentacao` | e2e-sim | ✅ 2026-12-28 | `coluna-documentacao/04-ligado-quadro.png` |
| 02 | Cards existentes continuam corretamente posicionados | unit "perfil Documentação: cada destino manual cai em uma coluna só", "quadro clássico continua igual sem o SmartFlow"; e2e `coluna-documentacao` | unit, e2e-sim | ✅ 2026-12-28 | `coluna-documentacao/01-desligado-quadro.png`, `04-ligado-quadro.png` |
| 02 | Microstatus no card e no detalhe | e2e `coluna-documentacao`, `documentos-fiscais-e-erros` | e2e-sim | ✅ 2026-12-28 | `coluna-documentacao/05-ligado-card.png`, `06-ligado-detalhe.png` |
| 02 | Histórico anterior preservado (a nota já enviada entra como NF-e) | sql §2, §9, §13; e2e `coluna-documentacao` | sql, e2e-sim | ✅ 2026-12-28 | `coluna-documentacao/06-ligado-detalhe.png` |
| 02 | Passo 4 do fluxo: liberar o avanço depois dos documentos obrigatórios | demanda 39 (D14) | — | ⬜ Onda 7 | — |
| 03 | Cada ação atualiza o microstatus correto (os 17 do backlog, mais "Aguardando NF-e" e "CIOT processando", D20) | unit "microstatus: catalogo igual ao check da migration 202612280002", "microstatus: todo codigo que o banco calcula tem rotulo, tom e dica"; sql §4, §6, §7; e2e `microstatus-nfe-pela-tela`, `documentos-fiscais-e-erros` | unit, sql, e2e-sim | ✅ 2026-12-28 | `microstatus-nfe-pela-tela/01` a `07`, `documentos-fiscais-e-erros/01` a `11` |
| 03 | Erros não movem o card para a próxima macroetapa | sql §7; e2e `microstatus-nfe-pela-tela`, `documentos-fiscais-e-erros` | sql, e2e-sim | ✅ 2026-12-28 | `microstatus-nfe-pela-tela/04-card-nfe-reprovada.png`, `documentos-fiscais-e-erros/03-card-cte-rejeitado.png` |
| 03 | Histórico registra as mudanças, com antes, depois e autor | sql §8; e2e `microstatus-nfe-pela-tela` | sql, e2e-sim | ✅ 2026-12-28 | `microstatus-nfe-pela-tela/05-nfe-substituida.png`, `06-nfe-aprovada-cte-pendente.png` |
| 03 | O operador identifica a pendência sem abrir integrações externas | e2e `documentos-fiscais-e-erros` (código, motivo da SEFAZ e o que fazer, no painel) | e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/02-cte-rejeitado.png`, `06-mdfe-rejeitado.png` |
| 03 | O selo do card cabe numa linha ("Confirmação pendente"; o texto completo fica no detalhe e na tabela) | unit "microstatus: todo codigo que o banco calcula tem rotulo, tom e dica"; e2e `documentos-fiscais-e-erros` | unit, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/08-card-confirmacao-motorista.png` |
| 03 (D27) | O microstatus nasce quando o frete entra em Documentação; antes, só a classificação | unit "painel: antes da coluna Documentacao espera o carregamento, sem frente em destaque (D27)", "o banco do SmartFlow começa a Documentação nas mesmas etapas da tela (D27)", "o microstatus documental só vale da coluna Documentação em diante"; sql §3b; e2e `classificacao-e-reclassificacao` | unit, sql, e2e-sim | ✅ 2026-12-28 | `classificacao-e-reclassificacao/02-frete-novo-classificado.png`, `11-documentacao-iniciada.png` |
| 04 | Documentos associados ao frete correto | sql §2, §4, §11; e2e `documentos-fiscais-e-erros` (6 documentos no frete certo) | sql, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/04-cte-autorizado-ciot-pendente.png` |
| 04 | Status, identificadores e eventos no detalhe (D25); "Emitido em" só para o documento que chegou a valer, "Enviado em" antes disso | unit "documentos: vale o mais recente nao substituido; cancelado so se nao houver outro", "documentos: so e emitido o que chegou a valer; antes disso a data e do envio", "linhas: documento fiscal e evento"; e2e `documentos-fiscais-e-erros` | unit, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/02-cte-rejeitado.png`, `05-ciot-gerado-mdfe-pendente.png`, `09-documentacao-concluida.png` |
| 04 | Uma falha de integração não apaga o histórico anterior | sql §9; e2e `documentos-fiscais-e-erros` (a rejeição continua depois da autorização) | sql, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/10-timeline.png` |
| 04 | Eventos auditáveis | sql §8, §9, §11 | sql | ✅ 2026-12-28 | `sql.txt` |
| 04 | Sem duplicar dados comuns da operação: o documento aponta o frete | e2e `documentos-fiscais-e-erros` (a tabela não tem veículo, motorista, remetente nem valor) | e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/result.json` |
| 43 (base) | Cada ação ou integração gera evento; a timeline ordena e mostra autor, ação, documento, antes e depois, horário, integração e mensagem | unit "timeline: eventos do frete e da classificacao", "timeline: eventos de cada documento", "timeline: quem fez cada evento", "timeline: mais recente primeiro, com microssegundos"; sql §8; e2e `documentos-fiscais-e-erros` | unit, sql, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/10-timeline.png` |
| 43 (base) | Usuário autorizado consulta o histórico | unit "linhas: acesso so com permissoes conhecidas e modulo ligado de verdade"; sql §11, §11b; e2e `historico-e-permissoes` (perfil Leitura) | unit, sql, e2e-sim | ✅ 2026-12-28 | `historico-e-permissoes/01-leitura-timeline.png` |
| 43 (base) | Histórico não pode ser alterado pelo operador comum (nem pela service role) | sql §9; e2e `historico-e-permissoes` | sql, e2e-sim | ✅ 2026-12-28 | `sql.txt`, `historico-e-permissoes/result.json` |
| 43 | Emissão, rejeição, cancelamento, correção e encerramento visíveis | emissão e rejeição: e2e `documentos-fiscais-e-erros`; cancelamento, carta de correção e encerramento chegam com as demandas 18, 19, 27, 28, 35 e 36 | e2e-sim | 🟨 Ondas 4 a 6 | `documentos-fiscais-e-erros/10-timeline.png` |
| 44 (base) | A falha se liga ao frete afetado, com correlation id | sql §9 (tentativa com correlation id, que não se apaga); e2e `documentos-fiscais-e-erros` | sql, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/result.json` |
| 44 (base) | Erro de negócio separado do técnico | sql §8; e2e `documentos-fiscais-e-erros` (539 de negócio, 999 técnico) | sql, e2e-sim | ✅ 2026-12-28 | `documentos-fiscais-e-erros/02-cte-rejeitado.png`, `06-mdfe-rejeitado.png` |
| 44 | Registro técnico de cada chamada, métricas, alertas, tokens e certificados fora dos logs | chega com as integrações reais | — | ⬜ Onda 2 em diante | — |
| D2 | Desligado, o TMS fica como hoje; desligar não apaga nada e religar recupera o que faltou | unit "acesso: sem workspace ou com o modulo desligado, a tela fica como antes (D2)", "quadro clássico continua igual sem o SmartFlow"; sql §1, §13; e2e `coluna-documentacao` | unit, sql, e2e-sim | ✅ 2026-12-28 | `coluna-documentacao/01-desligado-quadro.png`, `02-desligado-detalhe.png`, `03-desligado-tabela.png` |
| Visual | Celular de 390px sem rolagem lateral e tema escuro | e2e `celular-e-tema-escuro` | e2e-sim | ✅ 2026-12-28 | `celular-e-tema-escuro/01` a `07`, `video-celular.mp4`, `video-escuro.mp4` |
| Base | O resto do banco e do TMS continua igual | `stack.sh test-sql` (11 de 12, ver acima); `verify-all --build` | sql, unit | ✅ 2026-12-28 | `sql.txt`, `verify-all.txt` |
| U1 | Onda 0 e Onda 1 publicadas com o módulo desligado: as 2 migrations no modelo, no Central e nos 6 clientes; nenhum cliente ligado; tabelas novas vazias; Central, TMS e App Motorista no ar | `deploy-vps.ps1` (versão `20261228-221004-1786557`) e conferência só de leitura em cada banco | vps (produção, sem ligar nada) | ✅ 2026-12-28 | `vps.txt` |

### Observações do QA sobre o fluxo atual (fora do SmartFlow)

- Reprovar a NF-e pelo fluxo de hoje deixa o frete em `NOTA_APROVADA_AG_CTE`, etapa que o app do
  motorista usa para reenviar a foto, e a notificação diz "Aguardando CT-e/MDF-e". O SmartFlow
  mostra "NF-e reprovada" no card, na tabela e no detalhe. A demanda 09 (Onda 3) troca esse
  comportamento: reprovação com motivo e sem liberar o CT-e.
- A etapa `AGUARDANDO_NOTA` se chama "Parado esperando carga" na etapa, na tabela e nas
  notificações, e "Carregado, aguardando nota" na conciliação manual. São nomes do fluxo de hoje,
  mantidos pela D4.
- O diálogo "Encerrar frete" mostra termos técnicos (`freight_id`, `current_freight_id`). É texto do
  fluxo de hoje.
