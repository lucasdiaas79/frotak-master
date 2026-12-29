# SmartFlow documental · plano de execução

Backlog original: [backlog-po.md](backlog-po.md). Decisões: [DECISOES.md](DECISOES.md).
Pesquisa: [Focus NF](pesquisa/focus-nfe.md) e [ANTT/CIOT](pesquisa/antt-ciot.md).
Matriz de QA: [qa/MATRIZ.md](qa/MATRIZ.md).

## Como cada onda é entregue

1. Ler a demanda no backlog e as decisões que valem para ela.
2. Banco: migration nova (nunca editar migration aplicada), com guarda do módulo e teste SQL em
   `supabase/tests/`.
3. Regras no `domain`, com teste em `frotak-tms/scripts/test-smartflow-*-module.ts`.
4. Servidor e telas, seguindo `frotak-tms/AGENTS.md` (componentes FrotaK, guia visual).
5. E2E com gravação de tela e prints de cada critério de aceite.
6. `node scripts/verify-all.mjs --build`, revisão do diff e commit (Conventional Commits).
7. Publicação na VPS com o módulo desligado (decisão U1) e conferência no ar.
8. Atualizar este plano e a matriz de QA: situação, commit e evidências.

Situação: ⬜ não iniciada · 🟨 em andamento · ✅ concluída e verificada · ⛔ bloqueada
(com o motivo).

## Ondas

| Onda | Conteúdo | Demandas |
|---|---|---|
| 0 | Preparação: módulo, permissões, ambiente de teste, simuladores, matriz de QA | — |
| 1 | Base documental | 04, 03, 01, 02 (e a base de 43 e 44) |
| 2 | Configuração e prontidão: dados fiscais dos cadastros, Focus NF, ANTT, checklist | 05, 06, 07 |
| 3 | NF-e | 08, 09, 10 |
| 4 | CT-e | 12, 13, 14, 15, 16, 17, 11, 18, 19 |
| 5 | CIOT (direto e registrado à mão) | 20, 21, 22, 23, 24, 25, 26, 27, 28, 29 |
| 6 | MDF-e | 31, 32, 33, 34, 30, 35, 36 |
| 7 | Liberação da viagem | 37, 38, 39, 40 |
| 8 | Qualidade e produção, relatório de QA | 41, 42, 43, 44, 45, 46 |

A ordem dentro da onda segue as dependências: mapeador antes da tela, emissão antes do webhook.

## Demandas

| # | Demanda | Onda | Depende de | Situação | Commit / evidência |
|---|---|---|---|---|---|
| 01 | Segregar Kanban de Frota Própria | 1 | — | ✅ | `0b0d3e5`, `1786557` · `onda-1/kanban-por-tipo-de-frota`, `classificacao-e-reclassificacao` (D3, D23) |
| 02 | “Aguardando CT-e/MDF-e” vira “Documentação” | 1 | 03, 04 | ✅ | `0b0d3e5`, `1786557` · `onda-1/coluna-documentacao` (D22); o passo 4, liberar o avanço, é a demanda 39 (D14) |
| 03 | Microstatus documentais | 1 | 04 | ✅ | `0b0d3e5`, `1786557` · `onda-1/microstatus-nfe-pela-tela`, `documentos-fiscais-e-erros` (D20, D27) |
| 04 | Estrutura central de documentos | 1 | — | ✅ | `0b0d3e5`, `1786557` · `onda-1/documentos-fiscais-e-erros` (D6, D25) |
| 05 | Configuração fiscal e Focus NF por cliente | 2 | 0 | ⬜ | |
| 06 | Configuração ANTT para CIOT direto | 2 | 0 | ⬜ | |
| 07 | Prontidão documental | 2 | 04, 05, 06 | ⬜ | |
| 08 | Receber e vincular NF-e | 3 | 03, 04 | ⬜ | |
| 09 | Aprovar ou reprovar NF-e | 3 | 08 | ⬜ | hoje a reprovação deixa o frete em `NOTA_APROVADA_AG_CTE` (observação da Onda 1 na matriz) |
| 10 | Reaproveitamento e override | 3 | 07, 09 | ⬜ | |
| 11 | Tela de conferência do CT-e | 4 | 10, 12 | ⬜ | |
| 12 | Mapear Frotak → CT-e Focus NF | 4 | 05, 07, 10 | ⬜ | |
| 13 | Emitir CT-e | 4 | 12 | ⬜ | |
| 14 | Webhook de CT-e | 4 | 13 | ⬜ | |
| 15 | Consulta e recuperação de CT-e | 4 | 13 | ⬜ | |
| 16 | Rejeição e nova tentativa de CT-e | 4 | 14, 15 | ⬜ | |
| 17 | Armazenar e visualizar CT-e | 4 | 14, 15 | ⬜ | |
| 18 | Cancelar CT-e | 4 | 17 | ⬜ | |
| 19 | Carta de correção de CT-e | 4 | 17 | ⬜ | |
| 20 | Situação do transportador e frota (ANTT) | 5 | 06 | ⬜ | |
| 21 | Piso mínimo ANTT | 5 | 07 | ⬜ | |
| 22 | Mapear operação → declaração ANTT | 5 | 10, 20, 21 | ⬜ | |
| 23 | Declarar operação e gerar CIOT | 5 | 22 | ⬜ | |
| 24 | Retorno e AvisoTransportador | 5 | 23 | ⬜ | |
| 25 | Consultar CIOT gerado | 5 | 23 | ⬜ | |
| 26 | Retificar CIOT | 5 | 24 | ⬜ | |
| 27 | Cancelar CIOT | 5 | 24 | ⬜ | |
| 28 | Encerrar CIOT | 5 | 24 | ⬜ | |
| 29 | Contingência ANTT | 5 | 23 | ⬜ | |
| 30 | Tela de conferência do MDF-e | 6 | 31 | ⬜ | |
| 31 | Mapear Frotak → MDF-e Focus NF | 6 | 10, 17, 24 | ⬜ | |
| 32 | Emitir MDF-e | 6 | 31 | ⬜ | |
| 33 | Webhook, consulta e rejeição de MDF-e | 6 | 32 | ⬜ | |
| 34 | Armazenar e visualizar MDF-e | 6 | 33 | ⬜ | |
| 35 | Cancelar MDF-e | 6 | 34 | ⬜ | |
| 36 | Encerrar MDF-e | 6 | 34 | ⬜ | |
| 37 | Pacote documental da viagem | 7 | 17, 24, 34 | ⬜ | |
| 38 | App Motorista: entrega e confirmação | 7 | 37 | ⬜ | |
| 39 | Regra de liberação da viagem | 7 | 03, 17, 24, 34 | ⬜ | |
| 40 | Conciliação manual | 7 | 03, 43 | ⬜ | |
| 41 | Frete em grupo | 8 | 01–40 | ⬜ | |
| 42 | Tiro longo | 8 | 01–40 | ⬜ | |
| 43 | Timeline documental completa | 1 → 8 | 04 | 🟨 | base na Onda 1 (`0b0d3e5`): eventos imutáveis, autor, antes e depois; cancelamento, correção e encerramento chegam nas Ondas 4 a 6 |
| 44 | Logs e monitoramento das integrações | 2 → 8 | 05, 06 | 🟨 | base na Onda 1 (`0b0d3e5`): tentativa com correlation id, erro de negócio separado do técnico; registro de cada chamada, métricas e alertas da Onda 2 em diante |
| 45 | Homologação ponta a ponta | 8 | 01–44 | ⬜ | |
| 46 | Ativação controlada em produção | 8 | 45 | ⬜ | |

## Onda 0 · preparação

| Item | Situação |
|---|---|
| Módulo `smartflow_docs` no banco, no Central e no TMS, desligado em todos | ✅ `202612280001`, `supabase/tests/smartflow_module.sql` |
| Permissões do SmartFlow no catálogo de permissões | ✅ 10 permissões, padrão por cargo ao ligar o módulo |
| Banco local descartável com todas as migrations e dados de teste | ✅ `scripts/smartflow-e2e/stack.sh` e `seed-base.sql` |
| Simulador da Focus NF (CT-e, MDF-e, webhooks, erros) | ⬜ passa para a Onda 2, junto do código que o usa (teste de conexão), e cresce nas Ondas 4 e 6 |
| Simulador da ANTT (DCS PEF v1.1, TLS mútuo, erros, fora do ar) | ⬜ passa para a Onda 2, junto do código que o usa, e cresce na Onda 5 |
| Roteiro E2E com gravação de tela | ✅ `serve.mjs` (VPS local) e `run.mjs` (vídeo, prints, verificações); prova em `smartflow-qa/onda-0` |
| Matriz de QA | 🟨 recebe as linhas de cada onda |
| Publicação na VPS | ✅ junto da Onda 1, versão `20261228-221004-1786557` |

## Onda 1 · base documental

| Item | Situação |
|---|---|
| Banco: estado documental do frete, documentos fiscais, tentativas de integração e eventos imutáveis; tipo de frota com trava no primeiro envio (D3) e Documentação começando na entrada da coluna (D27) | ✅ `202612280002`, `supabase/tests/smartflow_documents_base.sql` (§1 a §13, §3b, §11b) |
| Quadro: abas Frota própria e Terceiros (D23), coluna Documentação (D22), microstatus no card, na tabela e no detalhe (D20), documentos e timeline no detalhe (D25), reclassificação com motivo | ✅ `frotak-tms/src/modules/smartflow-docs` e `fleet-core` |
| Testes de unidade | ✅ 117 de 117, com os 22 de `test-smartflow-docs-module.ts` |
| E2E com vídeo e prints (desktop, celular de 390px, tema escuro) | ✅ 7 cenários, 236 verificações, `smartflow-qa/onda-1` |
| `verify-all --build` | ✅ 19 de 19 |
| Commits | ✅ `0b0d3e5` (código), `1786557` (E2E) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-28, versão `20261228-221004-1786557`: migrations em todos os bancos, nenhum cliente ligado, tabelas novas vazias (`onda-1/vps.txt`) |

## Depende do cliente

| Item | Para quê | Situação |
|---|---|---|
| Empresa piloto (transportadora com mais de três veículos) | homologação real e ativação (45, 46) | aguardando |
| Token de homologação da Focus NF da empresa piloto, com certificado A1 cadastrado na Focus | CT-e e MDF-e reais em homologação | aguardando |
| Certificado A1 (e-CNPJ) da empresa piloto e senha | TLS mútuo com a ANTT | aguardando |
| Acesso à homologação da ANTT (`pef@antt.gov.br`): host, contexto e cadastro do certificado | CIOT real em homologação | aguardando |
| Cliente `homologacao` criado pelo Central | testes no servidor | a criar |
