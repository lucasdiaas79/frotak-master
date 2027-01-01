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
| 05 | Configuração fiscal e Focus NF por cliente | 2 | 0 | ✅ | `41c7e79`, `d673386`, `96184cf` · `onda-2/central-emitente`, `central-focus`, `central-consulta` (D28 a D31) |
| 06 | Configuração ANTT para CIOT direto | 2 | 0 | ✅ | `41c7e79`, `d673386`, `96184cf` · `onda-2/central-antt` (D29, D30, D32) |
| 07 | Prontidão documental | 2 | 04, 05, 06 | ✅ | `41c7e79`, `d673386` · `onda-2/tms-checklist`, `tms-terceiro-tempo-real` (D33 a D35) |
| 08 | Receber e vincular NF-e | 3 | 03, 04 | ✅ | `e3a4d88`, `520a14f` · `onda-3/tms-nfe-xml`, `tms-nfe-pdf-chave`, `tms-nfe-motorista` (D37, D38, D41, D42) |
| 09 | Aprovar ou reprovar NF-e | 3 | 08 | ✅ | `e3a4d88`, `520a14f` · `onda-3/tms-nfe-xml`, `tms-nfe-motorista`, `tms-trava-documentos-enviados` (D39, D40, D42); a reprovação agora volta o frete para `AGUARDANDO_NOTA` e segura o CT-e |
| 10 | Reaproveitamento e override | 3 | 07, 09 | ✅ | `e3a4d88`, `520a14f` · `onda-3/tms-rascunho`, `permissoes-e-modulo` (D43) |
| 11 | Tela de conferência do CT-e | 4 | 10, 12 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-conferencia`, `permissoes-e-modulo`, `telas-celular-tema` (D44, D45) |
| 12 | Mapear Frotak → CT-e Focus NF | 4 | 05, 07, 10 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-conferencia`, `tms-cte-emissao` (D44) |
| 13 | Emitir CT-e | 4 | 12 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-emissao`, `tms-cte-denegado`, `tms-cte-focus-fora-do-ar` (D46, D47) |
| 14 | Webhook de CT-e | 4 | 13 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-emissao`, `tms-cte-aviso-consulta`, `tms-cte-rejeicao` (D48) |
| 15 | Consulta e recuperação de CT-e | 4 | 13 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-aviso-consulta`, `tms-cte-focus-fora-do-ar` (D47, D50) |
| 16 | Rejeição e nova tentativa de CT-e | 4 | 14, 15 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-rejeicao`, `tms-cte-denegado` (D46) |
| 17 | Armazenar e visualizar CT-e | 4 | 14, 15 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-emissao` (D49) |
| 18 | Cancelar CT-e | 4 | 17 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-cancelamento` (D51) |
| 19 | Carta de correção de CT-e | 4 | 17 | ✅ | `12b469a`, `737607a` · `onda-4/tms-cte-carta-correcao` (D52) |
| 20 | Situação do transportador e frota (ANTT) | 5 | 06 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-validacao`, `permissoes-e-modulo` (D56) |
| 21 | Piso mínimo ANTT | 5 | 07 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-piso` (D57); tabela oficial da Portaria SUROC nº 22/2026 por migration gerada do texto da ANTT: `9f6df05`, `bd350e2` (D84) |
| 22 | Mapear operação → declaração ANTT | 5 | 10, 20, 21 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-declaracao` (D54, D58) |
| 23 | Declarar operação e gerar CIOT | 5 | 22 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-declaracao`, `tms-ciot-rejeicao-contingencia` (D55, D58) |
| 24 | Retorno e AvisoTransportador | 5 | 23 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-declaracao` (D59) |
| 25 | Consultar CIOT gerado | 5 | 23 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-consulta` (D60) |
| 26 | Retificar CIOT | 5 | 24 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-retificacao` (D61) |
| 27 | Cancelar CIOT | 5 | 24 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-cancelamento`, `tms-ciot-manual` (D62, D65) |
| 28 | Encerrar CIOT | 5 | 24 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-encerramento`, `tms-ciot-manual` (D63, D65) |
| 29 | Contingência ANTT | 5 | 23 | ✅ | `bde09ec`, `83d44b7` · `onda-5/tms-ciot-rejeicao-contingencia` (D64) |
| 30 | Tela de conferência do MDF-e | 6 | 31 | ✅ | `dc342a2`, `02d64f6`, `bf0a1b7`, `b0e6d98` · `onda-6/tms-mdfe-ordem-conferencia`, `tms-mdfe-terceiro` (D66, D67, D69) |
| 31 | Mapear Frotak → MDF-e Focus NF | 6 | 10, 17, 24 | ✅ | `dc342a2`, `02d64f6`, `bf0a1b7`, `b0e6d98` · `onda-6/tms-mdfe-emissao-aviso`, `tms-mdfe-carga-propria`, `tms-mdfe-placa-aberta` (D66, D68, D69, D70) |
| 32 | Emitir MDF-e | 6 | 31 | ✅ | `dc342a2`, `02d64f6`, `bf0a1b7`, `b0e6d98` · `onda-6/tms-mdfe-emissao-aviso`, `tms-mdfe-focus-fora` (D71) |
| 33 | Webhook, consulta e rejeição de MDF-e | 6 | 32 | ✅ | `dc342a2`, `02d64f6`, `bf0a1b7`, `b0e6d98` · `onda-6/tms-mdfe-emissao-aviso`, `tms-mdfe-rejeicao`, `tms-mdfe-focus-fora`, `tms-mdfe-placa-aberta` (D71) |
| 34 | Armazenar e visualizar MDF-e | 6 | 33 | ✅ | `dc342a2`, `02d64f6`, `bf0a1b7`, `b0e6d98` · `onda-6/tms-mdfe-emissao-aviso` |
| 35 | Cancelar MDF-e | 6 | 34 | ✅ | `dc342a2`, `02d64f6`, `bf0a1b7`, `b0e6d98` · `onda-6/tms-mdfe-cancelamento` (D72) |
| 36 | Encerrar MDF-e | 6 | 34 | ✅ | `dc342a2`, `02d64f6`, `bf0a1b7`, `b0e6d98` · `onda-6/tms-mdfe-encerramento`, `tms-mdfe-arquivar` (D73) |
| 37 | Pacote documental da viagem | 7 | 17, 24, 34 | ✅ | `08dcef3`, `525a323` · `onda-7/tms-pacote-envio`, `tms-entrega-sem-app` (D74) |
| 38 | App Motorista: entrega e confirmação | 7 | 37 | ✅ | `08dcef3`, `525a323` · `onda-7/app-motorista-pacote`, `tms-entrega-sem-app` (D75, D16) |
| 39 | Regra de liberação da viagem | 7 | 03, 17, 24, 34 | ✅ | `08dcef3`, `373fe26` · `onda-7/tms-liberacao-bloqueio`, `app-motorista-pacote`, `tms-entrega-sem-app` (D76, D14) |
| 40 | Conciliação manual | 7 | 03, 43 | ✅ | `08dcef3` · `onda-7/tms-conciliacao` (D77, D15) |
| 41 | Frete em grupo | 8 | 01–40 | ✅ | `324c546`, `20c916e` · `onda-8/grupo-isolamento` (D78) |
| 42 | Tiro longo | 8 | 01–40 | ✅ | `324c546`, `20c916e` · `onda-8/tiro-longo-sequencia` (D79, D83) |
| 43 | Timeline documental completa | 1 → 8 | 04 | ✅ | base na Onda 1 (`0b0d3e5`): eventos imutáveis, autor, antes e depois; na Onda 3 (`e3a4d88`), NF-e anexada, aprovada com os avisos confirmados, reprovada com motivo, removida, chave informada e cada troca nos dados dos documentos; na Onda 4 (`12b469a`), envio, aviso, consulta, autorização, arquivos guardados, rejeição, cancelamento (pedido, recusado, sem resposta) e carta de correção (pedida, autorizada, recusada) do CT-e; na Onda 5 (`bde09ec`), validação na ANTT, declaração, aviso ao transportador, ANTT indisponível, contingência, consulta pedida, retificação, cancelamento e encerramento do CIOT, e o CIOT registrado à mão; na Onda 6 (`dc342a2`), envio, aviso, consulta, rejeição, arquivos, cancelamento e encerramento do MDF-e; na Onda 7 (`08dcef3`), pacote enviado, substituído, visto e entregue, confirmação do motorista, viagem liberada, exceção autorizada e usada, e conciliação manual; na Onda 8 (`324c546`), filtro por documento com contagem, documento, integração, antes e depois e correlação em cada linha, ligar e desligar o SmartFlow (`onda-8/historico-auditoria`, D80) |
| 44 | Logs e monitoramento das integrações | 2 → 8 | 05, 06 | ✅ | base na Onda 1 (`0b0d3e5`): tentativa com correlation id, erro de negócio separado do técnico; na Onda 2 (`41c7e79`), tokens e certificados fora dos logs e da auditoria, e cada teste de conexão auditado; na Onda 4 (`12b469a`), cada chamada do CT-e à Focus (aviso, emissão, consulta, cancelamento, carta) com correlação, HTTP, tempo, resultado e o que foi e voltou, sem token nem segredo; na Onda 5 (`bde09ec`), cada chamada à ANTT (validação, declaração, consulta, retificação, cancelamento, encerramento) com correlação, HTTP, tempo e o que foi e voltou, com a conta bancária mascarada; na Onda 6 (`dc342a2`), cada chamada do MDF-e à Focus com correlação, HTTP, tempo e resultado; na Onda 8 (`324c546`), monitoramento no Central por fornecedor e operação, busca do suporte e alertas para o dono com encerramento automático ou à mão (`onda-8/focus-fora-alerta`, `monitoramento-central`, D81) |
| 45 | Homologação ponta a ponta | 8 | 01–44 | ⛔ | ponta a ponta no ambiente simulado passa (`onda-8/ponta-a-ponta`); a homologação real depende do token da Focus, do certificado A1, do acesso à ANTT com o IP liberado e do gerador oficial do CIOT da empresa piloto |
| 46 | Ativação controlada em produção | 8 | 45 | ⛔ | ativação conferida pelo Central pronta e testada (`324c546` · `onda-8/ativacao-controlada`, D82, D83); ligar o primeiro cliente depende do dono escolher o cliente e da homologação real (45) |

## Onda 0 · preparação

| Item | Situação |
|---|---|
| Módulo `smartflow_docs` no banco, no Central e no TMS, desligado em todos | ✅ `202612280001`, `supabase/tests/smartflow_module.sql` |
| Permissões do SmartFlow no catálogo de permissões | ✅ 10 permissões, padrão por cargo ao ligar o módulo |
| Banco local descartável com todas as migrations e dados de teste | ✅ `scripts/smartflow-e2e/stack.sh` e `seed-base.sql` |
| Simulador da Focus NF (CT-e, MDF-e, webhooks, erros) | ✅ teste de conexão na Onda 2 (`scripts/smartflow-e2e/simulators.mjs`); CT-e na Onda 4 (`focus-cte.mjs`: emissão, SEFAZ depois do 202, rejeição, denegação, sem resposta, aviso, cancelamento, carta e arquivos); MDF-e na Onda 6 (`focus-mdfe.mjs`: emissão, rejeição, 611 de MDF-e de outro sistema, limite, envio que não chegou, aviso perdido, cancelamento, encerramento e arquivos) |
| Simulador da ANTT (DCS PEF v1.1, TLS mútuo, erros, fora do ar) | ✅ TLS mútuo, situação do transportador e frota na Onda 2; declaração, consulta, retificação, cancelamento, encerramento, recusas e ANTT fora do ar na Onda 5 (`antt-ciot.mjs`) |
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

## Onda 2 · configuração fiscal e prontidão

| Item | Situação |
|---|---|
| Banco: municípios do IBGE (5571), dados fiscais nos cadastros, proprietários de veículo, empresa emitente, integrações Focus NF e ANTT gravadas só pelo Central, retrato de prontidão e correção do cadastro com histórico (D33, D34) | ✅ `202612290001`, `202612290002`, `supabase/tests/smartflow_fiscal_readiness.sql` (§1 a §10, §7b) |
| Central: aba Fiscal na ficha do cliente (D28), segredos cifrados com AES-256-GCM presos ao cliente (D29), ambientes separados (D30), teste da Focus sem emitir (D31), certificado A1 e TLS mútuo com a ANTT e elegibilidade ao CIOT direto (D32) | ✅ `frotak-central/src/modules/smartflow-fiscal` |
| TMS: checklist de prontidão no detalhe do frete, correção do cadastro pelo checklist e pelas telas de cadastro, rota do CIOT (D35), tempo real | ✅ `frotak-tms/src/modules/smartflow-docs` |
| Agente dos bancos: rotas do SmartFlow por cliente | ✅ `deploy/db/agent/frotak_agent.py`, 17 testes |
| Chave de cifra no servidor: criada uma vez na instalação ou na primeira publicação, a mesma no Central e no TMS | ✅ `deploy/service/install.sh`, `deploy-app.sh` (`6370b24`) |
| Testes de unidade | ✅ Central 22 de 22; TMS 138 de 138, com os 21 de `test-smartflow-readiness-module.ts` |
| E2E com vídeo e prints (Central com segundo fator, TMS, celular, temas claro e escuro, simuladores) | ✅ 8 cenários, 224 verificações, `smartflow-qa/onda-2` |
| `verify-all --build` | ✅ 21 de 21 |
| Commits | ✅ `41c7e79` (código), `d673386` (E2E), `6370b24` (chave na publicação), `96184cf` (ANTT sem conexão) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-29, versão `96184cf` (`onda-2/vps.txt`) |
| Focus NF e ANTT reais, vistas da VPS | ✅ Focus de homologação recusa token falso com 401; homologação da ANTT não abre conexão sem liberação; produção da ANTT derruba o TLS com certificado não cadastrado (`onda-2/vps.txt`) |
| Cliente `homologacao` no Central (U3) | ⬜ falta criar: precisa de uma conta da plataforma com o segundo fator |

## Onda 3 · NF-e e dados dos documentos

| Item | Situação |
|---|---|
| Banco: leitura do XML sem DTD, chave com dígito verificador e CNPJ alfanumérico, conferência com erros e avisos, aprovar, reprovar e remover com motivo, reenvio com histórico, várias NF-e sem repetir, trava depois do CT-e/MDF-e, etapa do caminhão acompanhando as NF-e e trava contra o pulo da conferência (D37 a D42), rascunho dos documentos com o histórico de cada troca (D43) | ✅ `202612290003`, `supabase/tests/smartflow_nfe_review.sql` (§1 a §14) |
| TMS: seções Notas fiscais e Dados dos documentos no detalhe do frete, diálogos de aprovar, reprovar, remover e informar a chave, aviso da etapa no lugar dos botões antigos da nota, tempo real | ✅ `frotak-tms/src/modules/smartflow-docs` e `fleet-core` |
| Testes de unidade | ✅ 155 de 155, com os 17 de `test-smartflow-nfe-module.ts` |
| E2E com vídeo e prints (XML, PDF, App Motorista de verdade, trava, rascunho com duas pessoas, leitura, módulo desligado, celular e tema escuro) | ✅ 7 cenários, 199 verificações, `smartflow-qa/onda-3` |
| Regressão das Ondas 1 e 2 | ✅ Onda 1 7 de 7, Onda 2 8 de 8, do zero (`onda-3/regressao-onda-1.txt`, `regressao-onda-2.txt`) |
| `verify-all --build` | ✅ 20 de 20 (o ESLint do Central só roda com arquivo do Central alterado) |
| Commits | ✅ `e3a4d88` (código), `520a14f` (E2E) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-29, versão `20261229-184507-520a14f`: migration em todos os bancos, nenhum cliente ligado, nenhuma NF-e ou rascunho gravados (`onda-3/vps.txt`) |

## Onda 4 · CT-e

| Item | Situação |
|---|---|
| Banco: CT-e pela Focus NF com referência única e trava por frete, tentativas com o que foi e voltou, situação aplicada só para frente, fila de consulta com espera crescente, avisos com chave única, arquivos com hash, cancelamento e carta de correção com a lista fechada de campos, leitura para a tela com a mesma regra da NF-e (D44 a D52) | ✅ `202612300001`, `supabase/tests/smartflow_cte.sql` (§1 a §13) |
| Servidor do TMS: rotas `/api/smartflow/cte/{emit,consult,cancel,correction}`, `/api/smartflow/sync` (agendador) e `/api/smartflow/focus/webhook/<cliente>` (aviso); token aberto com a chave do servidor (D29), segredo do aviso derivado (D48), downloads conferidos (D49), permissões conferidas com a sessão (D53) | ✅ `frotak-tms/src/modules/smartflow-docs/{application/cteServer.ts,api,infrastructure}` |
| TMS: seção CT-e no detalhe do frete (situação, chave, protocolo, arquivos, tentativas, anteriores, cartas), conferência com pendências, avisos e origem de cada campo, "Preencher" até o campo do rascunho, cancelamento com confirmação e carta de correção, tempo real | ✅ `frotak-tms/src/modules/smartflow-docs/ui` |
| Agente dos bancos: chama o agendador só para o cliente com CT-e vencido, um por vez | ✅ `deploy/db/agent/frotak_agent.py`, 19 testes |
| Simulador do CT-e da Focus e agendador no ambiente local | ✅ `scripts/smartflow-e2e/focus-cte.mjs`, `serve.mjs` |
| Testes de unidade | ✅ 195 de 195, com os 40 de `test-smartflow-cte-module.ts`, `test-smartflow-cte-server-module.ts` e `test-smartflow-cte-browser-module.ts` |
| E2E com vídeo e prints (conferência, emissão, aviso, consulta, rejeição, Focus fora do ar, denegado com dois pedidos ao mesmo tempo, carta de correção, cancelamento, permissões, módulo desligado, celular e tema escuro) | ✅ 10 cenários, 282 verificações, `smartflow-qa/onda-4` |
| Regressão das Ondas 0 a 3 | ✅ Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7 · `onda-4/regressao-onda-0.txt` a `regressao-onda-3.txt` |
| `verify-all --build` | ✅ |
| Commits | ✅ `12b469a` (código), `737607a` (E2E), `dc8c838` (Ondas 0 e 1 alinhadas à demanda 01 e à D46) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-30, versão `20261230-063902-dc8c838`: migration 202612300001 nos 8 bancos, nenhum cliente ligado, zero CT-e, agente com o ciclo do CT-e, rotas novas recusando sem credencial · `onda-4/vps.txt` |
| Incidente nas VPS antes da publicação, alheio ao SmartFlow | A VPS de Serviço foi desligada e religada às 22:57 UTC de 2026-12-29, no kernel 7.3.0-23 instalado pela atualização automática. Com ele, o perfil AppArmor `wg` derruba o WireGuard: `api.frotak.com` ficou em 502 até o contorno (perfil `wg` em complain até o próximo boot). Falta a correção definitiva, e a VPS DB tem o mesmo kernel instalado. Detalhes em `onda-4/vps.txt` |
| A confirmar na homologação real da Focus (falta o token da empresa piloto) | reenvio da mesma referência depois de `erro_autorizacao`; se os links de arquivo do S3 pedem autenticação; se o aviso traz `ref`; obrigatoriedade do IBS/CBS; nomes dos campos do emitente |

## Onda 5 · CIOT

| Item | Situação |
|---|---|
| Banco: validações da ANTT só por inclusão (D56), piso mínimo versionado sem coeficiente gravado (D57), número reservado por cliente e ano para o identificador (D55), declaração com trava por frete e um CIOT aberto (D58), retorno com verificador, protocolo e aviso (D59), fila de consulta, transmissão da contingência e encerramento (D60, D63, D64), retificações com antes e depois (D61), cancelamento com prazo (D62), registro manual com comprovante (D65), leitura para a tela | ✅ `202612300002`, `supabase/tests/smartflow_ciot.sql` (§1 a §17) |
| Servidor do TMS: rotas `/api/smartflow/ciot/{validate,declare,contingency,consult,cancel,close,rectify}` e o agendador em `/api/smartflow/sync`; certificado A1 aberto com a chave do servidor, TLS mútuo com a ANTT, gerador do identificador oficial ou simulado (D55), frete com CIOT recusado antes de validar ou reservar número (D58), permissões conferidas com a sessão | ✅ `frotak-tms/src/modules/smartflow-docs/{application/ciotServer.ts,api,infrastructure}` |
| TMS: seção CIOT no detalhe do frete (validação, situação, código, aviso, piso, encerramento, cancelamento, retificações, chamadas, anteriores), conferência com pendências e origem de cada campo, contingência com justificativa, registro à mão com comprovante, aviso ao arquivar o frete, tempo real | ✅ `frotak-tms/src/modules/smartflow-docs/ui`, `fleet-core` |
| Agente dos bancos: o agendador já é chamado para qualquer documento vencido, CIOT incluído | ✅ sem mudança (`deploy/db/agent/frotak_agent.py`) |
| Simulador da ANTT (DCS PEF v1.1) com fila de respostas por serviço e certificado A1 de teste do cliente | ✅ `scripts/smartflow-e2e/antt-ciot.mjs`, `certs.mjs`, `fixtures/onda-5.sql` |
| Testes de unidade | ✅ 237 de 237, com os 42 de `test-smartflow-ciot-module.ts` |
| E2E com vídeo e prints (validação, piso, declaração, consulta, rejeição e contingência, retificação, cancelamento, encerramento, CIOT de terceiro, permissões, módulo desligado, celular e tema escuro) | ✅ 11 cenários, 369 verificações, `smartflow-qa/onda-5` |
| Regressão das Ondas 0 a 4 | ✅ Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10 · `onda-5/regressao-onda-0.txt` a `regressao-onda-4.txt` |
| `verify-all --build` | ✅ 20 de 20 (`onda-5/verify-all.txt`) |
| Commits | ✅ `bde09ec` (código), `83d44b7` (E2E) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-30, versão `20261230-122000-83d44b7`: migration 202612300002 nos 8 bancos (modelo, Central e clientes), nenhum cliente ligado, zero CIOT, validação, versão de piso ou documento vencido; rotas novas recusando sem sessão · `onda-5/vps.txt` |
| A confirmar na homologação real da ANTT (faltam o acesso, o certificado A1 e o gerador oficial) | gerador oficial do identificador (DLL ou executável, regra B4); nomes e caixa dos campos nas respostas reais; prazo de cancelamento contado do início do dia da viagem (B35); peso no encerramento da lotação |

## Onda 6 · MDF-e

| Item | Situação |
|---|---|
| Banco: MDF-e só depois da NF-e, do CT-e e do CIOT, um aberto por frete e a mesma referência em toda tentativa (D71), aviso da Focus separado do CT-e, consulta agendada, cancelamento em 24 horas (D72), encerramento depois da viagem e agendado ao arquivar o frete (D73), arquivos guardados, seguro e banco do último MDF-e autorizado (D67), leitura para a tela | ✅ `202612310001`, `supabase/tests/smartflow_mdfe.sql` (§1 a §12) |
| Domínio: mapeador do MDF-e para a Focus (`mdfeMapping.ts`), interpretação das respostas (`mdfeFocus.ts`), ações e textos (`mdfe.ts`), campos novos do rascunho (`draftCatalog.ts`): emitente pelo CT-e (D66), pagamento 04 (D68), veículo de terceiro (D69), CIOT com 12 dígitos (D70), placa aberta (611) | ✅ `frotak-tms/src/modules/smartflow-docs/domain` |
| Servidor do TMS: rotas `/api/smartflow/mdfe/{emit,consult,cancel,close}`, aviso da Focus por cliente, MDF-e no agendador `/api/smartflow/sync`, permissões conferidas com a sessão | ✅ `frotak-tms/src/modules/smartflow-docs/{application/mdfeServer.ts,api,infrastructure}` |
| TMS: seção MDF-e no detalhe do frete (situação, chave, número, protocolo, arquivos, prazo, encerramento, tentativas, anteriores), conferência com pendências, origem e "Preencher", cancelamento, encerramento, aviso ao arquivar o frete, tempo real | ✅ `frotak-tms/src/modules/smartflow-docs/ui`, `fleet-core` |
| Agente dos bancos: o agendador já é chamado para qualquer documento vencido, MDF-e incluído | ✅ sem mudança (`deploy/db/agent/frotak_agent.py`) |
| Simulador do MDF-e da Focus | ✅ `scripts/smartflow-e2e/focus-mdfe.mjs`, `fixtures/onda-6.sql` |
| Testes de unidade | ✅ 280 de 280, com os 43 de `test-smartflow-mdfe-module.ts` e `test-smartflow-mdfe-server-module.ts` |
| E2E com vídeo e prints (ordem e conferência, emissão e aviso, rejeição, Focus fora do ar, placa aberta, carga própria, terceiro, cancelamento, encerramento, arquivar com MDF-e aberto, permissões, módulo desligado, celular e tema escuro) | ✅ 11 cenários, 360 verificações, `smartflow-qa/onda-6` |
| Regressão das Ondas 0 a 5 | ✅ Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11 · dois testes da Onda 1 ajustados à regra de um MDF-e aberto por frete (D71): a nova tentativa reaproveita o documento rejeitado em vez de criar outro · `onda-6/regressao-onda-0.txt` a `regressao-onda-5.txt` |
| `verify-all --build` | ✅ 19 de 19 (`onda-6/verify-all.txt`) |
| Commits | ✅ `dc342a2` (banco, domínio e servidor), `02d64f6` (rotas, telas e testes de unidade), `bf0a1b7` (banco do pagamento, D67), `b0e6d98` (E2E) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-31, versão `20261231-125147-5cb07bc`: migration 202612310001 nos 8 bancos (modelo, Central e clientes), nenhum cliente ligado, zero MDF-e ou documento vencido; rotas `mdfe/{emit,consult,cancel,close}` recusando sem sessão (401) · `onda-6/vps.txt` |
| A confirmar na homologação real da Focus NF (falta o token da empresa piloto) | veículo e motorista de terceiro (D69); tipo do emitente pelo CT-e (D66); componente 04 do pagamento (D68); textos e códigos reais da SEFAZ nas rejeições |

## Onda 7 · liberação da viagem

| Item | Situação |
|---|---|
| Banco: pacote documental montado pelo banco em versões, com a impressão dos itens (D74); canal App Motorista ou expedição; confirmação na versão vigente, recusada em pacote substituído ou desatualizado (D75); entrega registrada pela expedição (D16); regra de liberação no gatilho do veículo para o quadro, o app, o link do terceiro e a troca de status, com a exceção de dona e administrador por 4 horas e uma vez (D76); conciliação manual imutável, sem fabricar documento oficial (D77); leitura para a tela e para o app | ✅ `202612310002`, `supabase/tests/smartflow_release.sql` (§1 a §10) |
| Domínio: pacote, liberação, exceção, entrega, conciliação, mensagens de cada pendência e eventos da timeline (`release.ts`, `errors.ts`, `events.ts`) | ✅ `frotak-tms/src/modules/smartflow-docs/domain` |
| TMS: seção "Liberação da viagem" no detalhe do frete (situação, pendências, pacote com versões e arquivos, envio, entrega, exceção, conciliação manual), bloqueio explicado no quadro de fretes, movimentação manual aceitando o CT-e do SmartFlow, link do terceiro com o motivo | ✅ `frotak-tms/src/modules/smartflow-docs/{application,infrastructure,ui}`, `fleet-core`, `server/lib/driver-link.ts` |
| App Motorista: pacote na etapa CT-e / MDF-e, abrir os PDFs sem sair do app, aviso de pacote desatualizado, confirmar o recebimento e seguir viagem | ✅ `frotak-motorista/src/{components/app,hooks,lib}` |
| Testes SQL das Ondas 5 e 6 que levam o caminhão para a Descarga: passam pela exceção, que é o caminho oficial fora do escopo deles | ✅ `smartflow_ciot.sql`, `smartflow_mdfe.sql` |
| Testes de unidade | ✅ 297 de 297, com os 17 de `test-smartflow-release-module.ts` |
| E2E com vídeo e prints (pacote e versões, App Motorista, pacote desatualizado, bloqueio e exceção, link do terceiro, entrega sem o app, conciliação, permissões, isolamento do motorista, módulo desligado, celular e tema escuro) | ✅ 7 cenários, 309 verificações, `smartflow-qa/onda-7`: 303 na entrega e 6 somadas com a correção das telas antigas do App Motorista |
| Regressão das Ondas 0 a 6 | ✅ Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11, Onda 6 11 de 11 · os cenários das Ondas 1, 5 e 6 que levam o caminhão para a Descarga passam pela exceção (D76, `373fe26`) · `onda-7/regressao-onda-0.txt` a `regressao-onda-6.txt` |
| `verify-all --build` | ✅ 19 de 19 (`onda-7/verify-all.txt`) |
| Commits | `08dcef3` (banco, domínio, telas, app e testes), `373fe26` (movimentação manual e E2E das ondas anteriores), `525a323` (pacote desatualizado e abertura dos PDFs no app), `c946761` (E2E) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-31, versão `20261231-153630-c946761`: migration 202612310002 nos 8 bancos (modelo, Central e clientes), nenhum cliente ligado, o gatilho da liberação e as 8 funções novas presentes, zero documento; rotas do SmartFlow recusando sem sessão (401), TMS, App Motorista e link do terceiro respondendo (200) · `onda-7/vps.txt` |
| Para a ativação (46) | fretes que já estão em Documentação com o CT-e do fluxo antigo ficam segurados até o pacote sair ou a exceção ser autorizada; o roteiro da ativação precisa tratar esses fretes (resolvido na Onda 8 pelo fluxo antigo, D83) |

## Onda 8 · grupo, tiro longo, histórico, monitoramento e ativação

| Item | Situação |
|---|---|
| Banco: ativação conferida (pendências e avisos), ligar com o fluxo antigo para os fretes em andamento sem documento do SmartFlow, desligar sem apagar nada e com o aviso na timeline; fluxo antigo fora da regra de liberação e da conferência da NF-e, com o banco recusando CT-e, CIOT e MDF-e; sequência do tiro longo; alertas por tentativa e por varredura, com o encerramento à mão respeitado; monitoramento e busca do suporte sem segredo | ✅ `202612310003`, `supabase/tests/smartflow_operations.sql` (§1 a §13) |
| TMS: sequência do tiro longo no painel (também no fluxo antigo), histórico com filtro por documento e contagem, documento, integração e correlação em cada linha, selo e aviso do fluxo antigo, alertas no agendador | ✅ `frotak-tms/src/modules/smartflow-docs` |
| Central: aba Fiscal com Ativação (pendências, avisos, fretes que terminam no fluxo antigo, ligar e desligar auditados) e Monitoramento (fornecedor e operação, alertas, falhas recentes, busca); o interruptor comum de módulos não liga o SmartFlow | ✅ `frotak-central/src/modules/smartflow-fiscal`, `entitlements` |
| Agente da VPS: rotas da ativação, do monitoramento, da busca e do encerramento de alerta; varredura dos alertas a cada 5 minutos | ✅ `deploy/db/agent/frotak_agent.py` (25 de 25) |
| Testes de unidade | ✅ TMS 305 de 305; Central `test:smartflow-operations` 11 de 11 |
| E2E com vídeo e prints (grupo, tiro longo, ativação, queda da Focus com alerta, monitoramento no Central, ponta a ponta com App Motorista, histórico, celular e tema escuro) | ✅ 8 cenários, 313 verificações, `smartflow-qa/onda-8` |
| Regressão das Ondas 0 a 7 | ✅ Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11, Onda 6 11 de 11, Onda 7 7 de 7 · `onda-8/regressao/regressao-onda-0.txt` a `regressao-onda-7.txt` |
| `verify-all --build` | ✅ 22 de 22 (`onda-8/verify-all.txt`) |
| Commits | `324c546` (banco, domínio, telas, Central, agente e testes), `20c916e` (E2E) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2026-12-31, versão `20261231-184641-20c916e`: migration 202612310003 nos 8 bancos (modelo, Central e clientes), nenhum cliente ligado, a tabela de alertas e as 8 funções novas presentes, zero alerta, zero frete no fluxo antigo e zero documento; rotas do SmartFlow recusando sem sessão (401), TMS, App Motorista e Central respondendo, agente sem erro · `onda-8/vps.txt` |
| Relatório final de QA (Ondas 0 a 8: demandas, testes, prints e vídeos) | ✅ https://claude.ai/artifact/T8bXMLzXCxMhbJVHXCHrFh |
| Homologação real (45) e ativação do primeiro cliente (46) | ⛔ dependem do dono e da empresa piloto (token da Focus, certificado A1, acesso à ANTT com o IP liberado, gerador oficial do CIOT e a escolha do cliente) |

## Depois da Onda 8 · tabela oficial do piso mínimo (2027-01-01)

| Item | Situação |
|---|---|
| Texto oficial vigente | ✅ Portaria SUROC nº 22, de 28/09/2026 (DOU de 29/09/2026, edição extra), que reajusta o Anexo II da Resolução 5.867/2020 na redação da Resolução 6.084/2026; em vigor desde 30/09/2026, diesel S10 de R$ 7,33. A lista de atos da SUROC no ANTTlegis não tem portaria de piso depois dela (a nº 23 trata de autorizações internacionais) |
| Gerador `scripts/smartflow-piso` (texto guardado com SHA-256, travas de formato, conferências, migration gerada) | ✅ `9f6df05` · testes 7 de 7 no `verify-all` (D84) |
| Migration `202701010001_smartflow_piso_oficial.sql` | ✅ versão `ANTT-SUROC-22-2026`, oficial, retorno vazio 0,92; 272 coeficientes (A 78, B 58, C 78, D 58); confere contagem e impressão digital no banco |
| Conferência independente | ✅ segundo leitor com 272 de 272 iguais; CC da tabela A igual ao da Resolução 6.084 em 78 de 78; CCD 1,9% a 2,6% acima, como a alta do diesel · `piso-oficial/conferencia-independente.txt` |
| SQL | ✅ `smartflow_piso_oficial.sql` e `smartflow_ciot.sql` ampliado; 19 arquivos OK (só `financial_foundation_phase1.sql` falha, fora do SmartFlow); trava da migration provada com um CCD mudado em 0,0001 · `piso-oficial/test-sql.txt`, `trava-divergente.txt` |
| E2E | ✅ `tms-ciot-piso` com a tabela oficial na tela (R$ 3.475,30 e, com retorno vazio, R$ 6.060,93) · `bd350e2`; Onda 5 11 de 11, 387 verificações |
| Regressão depois da virada do ano | ✅ Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11, Onda 6 11 de 11, Onda 7 7 de 7 (com a data futura sem ano fixo, `b7b0850`), Onda 8 8 de 8: 71 cenários e 2318 verificações |
| `verify-all --build` | ✅ 23 de 23 (`piso-oficial/verify-all.txt`) |
| Publicação na VPS com o módulo desligado (U1) | ✅ 2027-01-01, versão `20270101-125307-b7b0850`: migration 202701010001 nos 8 bancos (modelo, Central e clientes); nos 7 que aceitam conexão, a versão oficial com fator 0,92, tabelas A 78, B 58, C 78 e D 58 e a mesma impressão digital do gerador; nenhum cliente ligado e zero documento; rotas do SmartFlow recusando sem sessão (401), TMS, App Motorista e Central respondendo · `piso-oficial/vps.txt` |

## Depende do cliente

| Item | Para quê | Situação |
|---|---|---|
| Empresa piloto (transportadora com mais de três veículos) | homologação real e ativação (45, 46) | aguardando |
| Token de homologação da Focus NF da empresa piloto, com certificado A1 cadastrado na Focus | CT-e e MDF-e reais em homologação | aguardando |
| Certificado A1 (e-CNPJ) da empresa piloto e senha | TLS mútuo com a ANTT | aguardando |
| Acesso à homologação da ANTT (`pef@antt.gov.br`): host, contexto, cadastro do certificado e liberação do endereço de saída da VPS de serviço (a homologação não abre conexão sem isso, conferido em 2026-12-29) | CIOT real em homologação | aguardando |
| Cliente `homologacao` criado pelo Central | testes no servidor | a criar (precisa de uma conta da plataforma com o segundo fator) |
| Gerador oficial do identificador da operação (DLL ou executável da ANTT, regra B4) | CIOT direto real: sem ele a declaração para com `SMARTFLOW_CIOT_ID_GENERATOR_MISSING` (D55) | aguardando, pedir junto com o acesso à homologação |
| Tabela oficial do piso mínimo vigente (Resolução ANTT 5.867/2020 e atualizações) | piso na produção (D57): sem ela a produção pede a confirmação do operador | ✅ carregada em 2027-01-01 (D84); a próxima tabela semestral da ANTT sai até 20/01/2027 e entra pelo mesmo gerador (`scripts/smartflow-piso/README.md`) |
