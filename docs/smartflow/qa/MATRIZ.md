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
| 02 | Passo 4 do fluxo: liberar o avanço depois dos documentos obrigatórios | demanda 39 (D14, D76): unit "quadro de fretes: o bloqueio da liberacao vira texto para a expedicao"; sql `smartflow_release.sql` §2, §5, §6; e2e `onda-7/tms-liberacao-bloqueio` | unit, sql, e2e-sim | ✅ 2026-12-31 (Onda 7) | `../onda-7/tms-liberacao-bloqueio/01-arrastar-bloqueado.png` |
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

## Onda 2 · configuração fiscal e prontidão (demandas 05, 06 e 07, parte de 44)

Rodada final de 2026-12-29, no código dos commits `41c7e79` e `d673386`:

- Central, `npm run test:smartflow-fiscal`: 22 de 22. TMS, `npm run test:modules`: 138 de 138, com
  os 21 de `test-smartflow-readiness-module.ts` (`onda-2/unit.txt`).
- `stack.sh test-sql`: 12 de 13 arquivos, com `smartflow_fiscal_readiness.sql` inteiro (§1 a §10,
  mais §7b). A falha continua a de `financial_foundation_phase1.sql`, alheia ao SmartFlow
  (`onda-2/sql.txt`).
- Agente dos bancos, `test_agent.py`: 17 de 17, com as rotas do SmartFlow (`onda-2/agent.txt`).
- E2E: 8 de 8 cenários, 224 verificações e nenhuma falha, numa rodada só com o banco recriado
  (`onda-2/summary.json`; cada pasta tem vídeo, prints e `result.json` com cada verificação).
- `node scripts/verify-all.mjs --build`: 21 de 21 passos (`onda-2/verify-all.txt`).

A Focus NF e a ANTT são simuladas (`scripts/smartflow-e2e/simulators.mjs`): a Focus responde como a
API v2 (404 `nao_encontrado` com token certo, 401 em HTML com token errado, 422 sem permissão de
MDF-e) e a ANTT exige TLS mútuo e responde como o DCS PEF v1.1. Os certificados de teste são
gerados a cada rodada (AC raiz ICP-Brasil de teste, e-CNPJ do cliente, de outro CNPJ, vencido e de
AC fora da ICP-Brasil). O teste com a Focus e a ANTT reais fica para quando a empresa piloto mandar
token, certificado e o acesso à homologação (ver "Depende do cliente" no PLANO).

O Central entra com e-mail, senha e o segundo fator: o roteiro lê o segredo do autenticador na
primeira entrada e gera o código (RFC 6238), como um aplicativo autenticador.

Nos testes de unidade, `test-smartflow-fiscal-module.ts` (Central) e
`test-smartflow-readiness-module.ts` (TMS); nas evidências, os caminhos partem de `onda-2/`.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 05 | As credenciais nunca aparecem no frontend: o token não volta para a tela, o campo esvazia depois de gravar e nenhuma resposta do Central traz token, certificado, chave, senha ou envelope | unit "token da Focus: gravado cifrado, sem aparecer na auditoria; teste sem emitir", "retrato do banco (smartflow_admin_fiscal) para a tela"; sql §4, §6; e2e `central-focus` (17 respostas das funções do servidor lidas, tela lida em texto, HTML e campos) | unit, sql, e2e-sim | ✅ 2026-12-29 | `central-focus/result.json`, `05-focus-final.png` |
| 05 | Homologação e produção separadas: um token por ambiente, cada ambiente com seu teste; o token de homologação é recusado em produção | unit "ambiente: producao exige confirmacao; ativar exige o que falta"; sql §6; e2e `central-focus` (o simulador só aceitou cada token no seu ambiente) | unit, sql, e2e-sim | ✅ 2026-12-29 | `central-focus/03-focus-confirma-producao.png`, `04-focus-producao-testada.png` |
| 05 | Homologação nunca usa a credencial de produção; trocar de ambiente desativa até testar, e produção pede confirmação | sql §6; e2e `central-focus` | sql, e2e-sim | ✅ 2026-12-29 | `central-focus/03-focus-confirma-producao.png`, `result.json` |
| 05 | Configuração por cliente: gravada no banco do próprio cliente, cifrada com a chave do servidor e presa ao cliente (o envelope copiado para outro cliente não abre) | unit "segredo cifrado no formato que o banco aceita e preso ao cliente e a chave"; sql §5, §6; agente: rotas `smartflow` por cliente (`test_agent.py`) | unit, sql | ✅ 2026-12-29 | `unit.txt`, `sql.txt`, `agent.txt` |
| 05 | Teste de conectividade sem emitir: só consultas de uma referência que não existe; token recusado e CNPJ sem MDF-e com mensagem clara | unit "Focus: so 404 nao_encontrado (ou 200) prova o token", "teste da Focus: token recusado para na primeira rota; CNPJ sem MDF-e diz qual", "HttpFocusProbe: Basic com o token; 401 em HTML vira status sem corpo"; e2e `central-focus` | unit, e2e-sim | ✅ 2026-12-29 | `central-focus/01-focus-token-recusado.png`, `02-focus-ativa-homologacao.png` |
| 05 | Só ativa com teste aprovado no ambiente escolhido; um token novo apaga o teste anterior | unit "o que falta para ativar, igual a smartflow_integration_ready"; sql §6; e2e `central-focus` | unit, sql, e2e-sim | ✅ 2026-12-29 | `central-focus/02-focus-ativa-homologacao.png` |
| 05 | Credenciais fora dos logs e da auditoria | unit "token da Focus: gravado cifrado, sem aparecer na auditoria; teste sem emitir"; e2e `central-focus` (logs do Central, do TMS e dos simuladores; auditoria do banco) | unit, e2e-sim | ✅ 2026-12-29 | `central-focus/result.json` |
| 05 | Sem configuração, a emissão fica bloqueada com mensagem clara | unit (TMS) "integracao Focus: falta, teste falho, sem teste, inativa e ativa", "sem emitente nada sai, e a mensagem de bloqueio diz o que falta"; sql §8; e2e `central-emitente` (o que falta para ativar) | unit, sql, e2e-sim | ✅ 2026-12-29 | `central-emitente/02-aba-fiscal-sem-emitente.png` |
| 05, 06 | Empresa emitente: o próprio cliente ou uma filial (mesma raiz de CNPJ), com município do IBGE; dado errado recusado campo a campo e nada gravado | unit "empresa emitente: as mesmas regras de smartflow_admin_save_emitter", "CNPJ numerico e alfanumerico, RNTRC e chave de nome iguais ao banco"; sql §1, §2, §5; e2e `central-emitente` | unit, sql, e2e-sim | ✅ 2026-12-29 | `central-emitente/03-emitente-dados-errados.png`, `04-emitente-busca-ibge.png`, `05-emitente-salvo.png` |
| 05, 06 (D32) | Trocar o CNPJ do emitente pede teste novo da Focus e da ANTT; trocar o RNTRC, só da ANTT; a tela avisa | unit "emitente salvo: avisa quais testes o banco apagou com o CNPJ ou o RNTRC novo"; sql §7b; e2e `central-antt` | unit, sql, e2e-sim | ✅ 2026-12-29 | `central-antt/04-antt-tac-ipef.png` |
| 05, 06 | Equipe do Master só de consulta vê a situação, sem gravar, testar nem ativar | unit "empresa emitente: papel de consulta nao grava; invalida nao audita; valida audita antes"; e2e `central-consulta` | unit, e2e-sim | ✅ 2026-12-29 | `central-consulta/02-central-consulta.png` |
| 06 | HTTPS com TLS mútuo e certificado A1 ICP-Brasil (e-CNPJ do cliente) | unit "A1: le validade, ICP-Brasil, autenticacao de cliente e o CNPJ do otherName", "HttpsAnttProbe: TLS mutuo aceito, certificado de AC desconhecida recusado"; e2e `central-antt` (toda chamada chegou ao simulador com o e-CNPJ no TLS) | unit, e2e-sim | ✅ 2026-12-29 | `central-antt/03-antt-ativa.png`, `result.json` |
| 06 | Certificado protegido no backend: conferido no servidor, cifrado (AES-256-GCM) no banco do cliente, senha não guardada | unit "certificado A1: emitente antes, conferencias e nenhum segredo na auditoria"; sql §7; e2e `central-antt` | unit, sql, e2e-sim | ✅ 2026-12-29 | `central-antt/result.json` |
| 06 | Uma configuração por cliente e por ambiente, com endereço https da ANTT | unit "endereco da ANTT: https completo; vazio volta ao do DCS", "endereco da ANTT pela tela: invalido recusa; o do DCS grava vazio"; sql §7 | unit, sql | ✅ 2026-12-29 | `unit.txt`, `sql.txt` |
| 06 | Certificado inválido ou vencido dá erro operacional claro e nada é gravado (senha errada, vencido, outro CNPJ, fora da ICP-Brasil) | unit "teste da ANTT: TAC vai para IPEF; certificado recusado, vencido e rejeicao com codigo"; e2e `central-antt` | unit, e2e-sim | ✅ 2026-12-29 | `central-antt/01-antt-certificados-recusados.png` |
| 06 | Certificado que a ANTT não cadastrou: a conexão segura cai e a mensagem diz o que fazer | e2e `central-antt` (regra C1, `tls_reset`) | e2e-sim | ✅ 2026-12-29 | `central-antt/02-antt-certificado-nao-cadastrado.png` |
| 06 | Certificado válido comunica: situação do transportador e frota própria consultadas, nada declarado | unit "teste da ANTT: situacao e frota, elegibilidade gravada, nada declarado"; e2e `central-antt` (RNTRC de 8 dígitos com zero na frente) | unit, e2e-sim | ✅ 2026-12-29 | `central-antt/03-antt-ativa.png` |
| 06 | Geração direta bloqueada quando a empresa não é elegível: TAC (ou ETC equiparada) vai para a IPEF, registro manual (U2) | unit "CIOT direto so para ETC com RNTRC ativo que a ANTT nao equipara ao TAC", "rota do CIOT: terceiro pela IPEF, sem ANTT ou sem elegibilidade a mao"; e2e `central-antt`, `tms-terceiro-tempo-real` | unit, e2e-sim | ✅ 2026-12-29 | `central-antt/04-antt-tac-ipef.png`, `tms-terceiro-tempo-real/01-terceiro-inicial.png` |
| 06 | Nenhum segredo chega ao frontend, à auditoria ou aos logs | e2e `central-antt` (18 respostas das funções do servidor, tela, auditoria e logs) | e2e-sim | ✅ 2026-12-29 | `central-antt/result.json`, `05-antt-final.png` |
| 06 | Empresa sem configuração válida não emite | unit (TMS) "rota do CIOT: terceiro pela IPEF, sem ANTT ou sem elegibilidade a mao", "sem emitente nada sai, e a mensagem de bloqueio diz o que falta"; sql §8 | unit, sql | ✅ 2026-12-29 | `unit.txt`, `sql.txt` |
| 07 | Após a NF-e aprovada, o frete mostra o que falta para CT-e, CIOT e MDF-e, em ordem (CT-e e CIOT antes do MDF-e) | unit "frete completo: tudo valido e o CT-e liberado depois da NF-e aprovada", "NF-e pendente ou reprovada segura CT-e e MDF-e"; sql §8; e2e `tms-checklist` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-checklist/01-checklist-inicial.png` |
| 07 | Dado ausente e dado inválido aparecem separados, com o motivo, o campo e o cadastro; avisos não bloqueiam | unit "dado ausente e diferente de dado invalido, e aponta o campo e o cadastro", "municipio: sem cidade falta, nome fora do IBGE e UF trocada sao invalidos", "avisos nao bloqueiam: IE ausente, RENAVAM errado e pagador diferente do tomador"; e2e `tms-checklist` | unit, e2e-sim | ✅ 2026-12-29 | `tms-checklist/01-checklist-inicial.png` |
| 07 | Acesso para corrigir: o botão Corrigir abre o cadastro certo; dado errado é recusado com mensagem clara (CEP curto, CPF com dígito errado, município fora do IBGE) | unit "validacao de campo: vazio so falha se obrigatorio, digito e faixa conferidos", "catalogo de campos: as mesmas chaves que smartflow_correct_cadastro aceita", "correcao: confere antes, manda so o patch, e traduz a recusa do banco"; sql §10; e2e `tms-checklist` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-checklist/02-corrigir-remetente-cep.png`, `03-corrigir-destinatario.png` |
| 07 | Corrigido o cadastro, a emissão é liberada na hora (CT-e e CIOT liberados; o MDF-e espera os dois) | e2e `tms-checklist` | e2e-sim | ✅ 2026-12-29 | `tms-checklist/04-cte-liberado.png`, `05-checklist-corrigido.png` |
| 07 | A correção fica no histórico documental do frete, com autor, antes e depois | unit "timeline: correcao e inclusao de cadastro"; sql §10; e2e `tms-checklist` (5 correções no banco e na timeline) | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-checklist/06-timeline-correcoes.png` |
| 07 | Quem só consulta vê o checklist, sem o botão Corrigir | e2e `tms-checklist` (perfil Leitura) | e2e-sim | ✅ 2026-12-29 | `tms-checklist/07-checklist-leitura.png`, `video-leitura.mp4` |
| 07 | Veículo de terceiro pede o proprietário (CPF ou CNPJ, RNTRC, UF e tipo) para o MDF-e; o mesmo proprietário serve ao cavalo e à carreta | unit "veiculo de terceiro exige proprietario completo no MDF-e"; e2e `tms-terceiro-tempo-real` | unit, e2e-sim | ✅ 2026-12-29 | `tms-terceiro-tempo-real/04-novo-proprietario.png`, `05-terceiro-proprietarios.png` |
| 07 | Correção feita em outra tela (Clientes) aparece no checklist aberto, sem recarregar | sql §9; e2e `tms-terceiro-tempo-real` (gestor e operador em janelas separadas) | sql, e2e-sim | ✅ 2026-12-29 | `tms-terceiro-tempo-real/02-clientes-corrige-destinatario.png`, `03-terceiro-tempo-real.png`, `video-gestor.mp4`, `video-operador.mp4` |
| 07 | CIOT direto exige eixos na faixa da ANTT e CEP de origem e destino | unit "CIOT direto exige eixos na faixa da ANTT e CEP de origem e destino"; e2e `tms-checklist` | unit, e2e-sim | ✅ 2026-12-29 | `tms-checklist/01-checklist-inicial.png` |
| 44 (parte) | Tokens e certificados fora dos logs; cada teste de conexão registrado na auditoria, sem segredo | e2e `central-focus`, `central-antt` | e2e-sim | ✅ 2026-12-29 | `central-focus/result.json`, `central-antt/result.json` |
| 44 | Registro técnico de cada chamada de emissão, métricas e alertas | chega com a emissão (Ondas 4 a 6) | — | ⬜ Ondas 4 a 6 | — |
| D2 | Desligado, o TMS não mostra o checklist nem os botões de dados fiscais; o Central avisa e guarda a configuração | e2e `modulo-desligado` | e2e-sim | ✅ 2026-12-29 | `modulo-desligado/01-tms-modulo-desligado.png`, `02-central-modulo-desligado.png` |
| Visual | Aba Fiscal do Central no celular (tema escuro, padrão do Master) e no claro; checklist e correção do TMS no celular, tema escuro, sem rolagem lateral | e2e `telas-celular-tema` | e2e-sim | ✅ 2026-12-29 | `telas-celular-tema/01` a `04` e os três vídeos |
| Base | O resto do banco, do Central e do TMS continua igual | `stack.sh test-sql` (12 de 13, ver acima); `verify-all --build` | sql, unit | ✅ 2026-12-29 | `sql.txt`, `verify-all.txt` |
| U1 | Onda 2 publicada com o módulo desligado: as 2 migrations no Central e nos 6 clientes, 5571 municípios em cada banco, nenhum cliente ligado, nenhum emitente, proprietário, integração fiscal ou correção gravados; chave de cifra de 32 bytes, a mesma no Master e no TMS, só para o root | `deploy-vps.ps1` (versões `20261229-151648-6370b24` e `20261229-153147-96184cf`) e conferência só de leitura | vps (produção, sem ligar nada) | ✅ 2026-12-29 | `vps.txt` |
| 05 | A Focus real recusa o token falso: 401 em JSON (`permissao_negada`), que o Central lê como token recusado | curl da VPS de serviço; unit "Focus: so 404 nao_encontrado (ou 200) prova o token" | vps, unit | ✅ 2026-12-29 | `vps.txt` |
| 06 | ANTT real: a homologação não abre conexão sem liberação do servidor e o Central diz o que pedir à ANTT; a produção derruba o TLS com certificado não cadastrado, como o simulador | adaptador do Central contra os dois endereços; unit "HttpsAnttProbe: TLS mutuo aceito, certificado de AC desconhecida recusado" | vps, unit | ✅ 2026-12-29 | `vps.txt` |
| U3 | Cliente `homologacao` no Central para testes no servidor | precisa de uma conta da plataforma com o segundo fator | vps | ⬜ a criar | — |

### Observações do QA da Onda 2

- Na tela de Clientes do TMS, o CEP e o bairro do formulário de hoje só ajudam a achar o endereço
  no mapa e não são gravados. Os dados fiscais (logradouro, número, bairro, CEP e município do IBGE)
  são gravados pelo botão "Dados fiscais", que só aparece com o SmartFlow ligado. Quem preenche o
  CEP no formulário de hoje e depois vê "CEP falta" no checklist pode estranhar. Proposta para o
  P.O.: com o módulo ligado, o formulário passa a gravar o CEP e o bairro nas colunas fiscais.
- O modo do Central com um banco por cliente (o agente dos bancos) é coberto pelos testes do agente
  e pela conferência na VPS; o E2E roda com o Central e o TMS no mesmo banco.
- O módulo continua desligado em todos os clientes reais. A configuração da Focus NF e da ANTT pode
  ficar gravada com o módulo desligado; ela só passa a valer quando o módulo é ligado.

## Onda 3 · NF-e e dados dos documentos (demandas 08, 09 e 10)

Rodada final de 2026-12-29, no código dos commits `e3a4d88` e `520a14f`:

- TMS, `npm run test:modules`: 155 de 155, com os 17 de `test-smartflow-nfe-module.ts`
  (`onda-3/unit.txt`).
- `stack.sh test-sql`: 13 de 14 arquivos, com `smartflow_nfe_review.sql` inteiro (§1 a §14). A
  falha continua a de `financial_foundation_phase1.sql`, alheia ao SmartFlow (`onda-3/sql.txt`).
- E2E: 7 de 7 cenários, 199 verificações e nenhuma falha (`onda-3/summary.json`, `run.txt`).
- Regressão, do zero: Onda 1 7 de 7 e Onda 2 8 de 8 (`regressao-onda-1.txt`,
  `regressao-onda-2.txt`).
- `node scripts/verify-all.mjs --build`: 20 de 20 passos (`verify-all.txt`).

As NF-e de teste são XML no leiaute 4.00 com a chave e o dígito verificador certos
(`scripts/smartflow-e2e/nfe-fixture.mjs`), PDF e foto, todos fictícios. O reenvio do motorista
entra pelo App Motorista de verdade, com um login criado só no banco descartável. Nas evidências,
os caminhos partem de `onda-3/`; nos testes de unidade, `test-smartflow-nfe-module.ts`; no SQL,
`smartflow_nfe_review.sql`.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 08 | Suporta XML e os outros formatos (PDF do DANFE e foto); formato de fora é recusado antes do envio | unit "arquivo: XML, PDF e foto, limites de 5 MB e 20 MB, nome seguro"; e2e `tms-nfe-xml`, `tms-nfe-pdf-chave`, `tms-nfe-motorista` | unit, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/02-nfe-formato-recusado.png`, `04-nfe-4521-em-conferencia.png`; `tms-nfe-pdf-chave/01-nfe-pdf-sem-chave.png`; `tms-nfe-motorista/04-central-nota-do-app.png` |
| 08 | Arquivo é armazenado e vinculado; o original é preservado (o XML aberto pela tela é igual, byte a byte, ao enviado; hash SHA-256 gravado) | sql §3; e2e `tms-nfe-xml`, `tms-nfe-pdf-chave` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/04-nfe-4521-em-conferencia.png`, `result.json` |
| 08 (D37) | O banco lê o XML: emitente, destinatário, valor, peso, chave e protocolo; XML com DOCTYPE, malformado, de NF-e não autorizada ou com chave trocada é recusado | unit "XML: encoding da declaracao, BOM e conferencia rapida antes do envio"; sql §1; e2e `tms-nfe-xml` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/03-nfe-xml-recusado.png`, `04-nfe-4521-em-conferencia.png` |
| 08 | Relaciona a NF-e ao frete correto: a mesma NF-e não entra duas vezes no frete nem num outro frete em andamento (a tela diz a placa) | sql §4; e2e `tms-nfe-xml`, `tms-nfe-pdf-chave` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/05-nfe-repetida.png`; `tms-nfe-pdf-chave/04-nfe-outro-frete.png` |
| 08 | Permite múltiplos documentos: duas NF-e em uso no mesmo frete | sql §7; e2e `tms-nfe-xml` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/06-nfe-4522-avisos.png`, `13-nfe-final.png` |
| 08 | NF-e passa a aparecer no detalhe (número, formato, partes, chave, avisos e quem enviou) | e2e `tms-nfe-xml`, `tms-nfe-motorista` | e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/04-nfe-4521-em-conferencia.png`; `tms-nfe-motorista/04-central-nota-do-app.png` |
| 08 | Microstatus muda para conferência, sem recarregar a tela | sql §3; e2e `tms-nfe-xml`, `tms-nfe-pdf-chave`, `tms-nfe-motorista` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/04-nfe-4521-em-conferencia.png` |
| 08 | Falha no upload não altera o status: formato recusado, XML inválido, NF-e repetida e NF-e de outro frete deixam etapa, microstatus e banco como estavam, e o arquivo recusado é apagado do armazenamento | unit "anexar: confere antes de enviar e apaga o arquivo se o banco recusar"; sql §3, §4; e2e `tms-nfe-xml`, `tms-nfe-pdf-chave` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/02` a `05`; `tms-nfe-pdf-chave/04-nfe-outro-frete.png` |
| 08 (D38) | PDF ou foto sem chave não pode ser aprovado; a chave digitada passa pelo dígito verificador, aceita CNPJ alfanumérico e vai para o histórico | unit "chave: digito, modelo, CNPJ alfanumerico e partes"; sql §1, §5; e2e `tms-nfe-pdf-chave`, `tms-nfe-motorista` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-pdf-chave/01-nfe-pdf-sem-chave.png`, `02-nfe-chave-errada.png`, `03-nfe-chave-informada.png` |
| 08 (D41) | Remover do frete pede motivo, guarda a NF-e nas versões anteriores e libera a chave | unit "reprovar e remover pedem motivo; rascunho so grava campo editavel"; sql §10; e2e `tms-nfe-pdf-chave` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-pdf-chave/05-nfe-removida.png`, `06-nfe-chave-liberada.png` |
| 09 | NF-e aprovada libera a próxima microetapa: com todas as NF-e em uso aprovadas, "CT-e pendente" e o envio do CT-e/MDF-e na etapa | sql §7; e2e `tms-nfe-xml`, `tms-nfe-motorista` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/08-nfe-todas-aprovadas.png`; `tms-nfe-motorista/05-central-nota-do-app-aprovada.png` |
| 09 | Com uma NF-e ainda em conferência, o frete não avança | sql §7; e2e `tms-nfe-xml` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/result.json` ("o frete continua em conferência") |
| 09 (D39) | Avisos (destinatário diferente, homologação, sem protocolo, transportadora diferente) precisam ser confirmados para aprovar; a confirmação fica gravada | unit "botoes da NF-e por situacao, perfil e trava do CT-e"; sql §6; e2e `tms-nfe-xml` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/06-nfe-4522-avisos.png`, `07-nfe-aprovar-com-avisos.png` |
| 09 | Reprovação exige motivo (de 8 a 500 caracteres) | unit "reprovar e remover pedem motivo; rascunho so grava campo editavel"; sql §8; e2e `tms-nfe-xml` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/09-nfe-motivo-curto.png` |
| 09 | Reprovação não libera o CT-e: o frete volta para "Aguardando nota", o envio do CT-e/MDF-e some e o card continua em Documentação | sql §8; e2e `tms-nfe-xml`, `tms-nfe-motorista` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/10-nfe-4522-reprovada.png`, `11-card-nfe-reprovada.png` |
| 09 | NF-e reprovada exige correção ou reenvio: o App Motorista mostra "Nota reprovada" e pede a foto de novo | sql §8; e2e `tms-nfe-motorista` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-motorista/02-app-nota-reprovada.png`, `video-app-motorista.mp4` |
| 09 | Reenvio mantém o histórico da versão anterior (pela tela e pelo app) | sql §8; e2e `tms-nfe-xml`, `tms-nfe-motorista` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/12-nfe-historico-versoes.png`; `tms-nfe-motorista/04-central-nota-do-app.png` |
| 09 | Registra usuário e horário; o histórico identifica quem aprovou, reprovou, informou a chave ou removeu | unit "timeline: reprovacao com motivo, avisos confirmados, remocao, chave e rascunho"; sql §6, §8; e2e `tms-nfe-xml`, `tms-nfe-pdf-chave` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-xml/10-nfe-4522-reprovada.png`, `12-nfe-historico-versoes.png` |
| 09 (D42) | O envio pelo App Motorista não pula a conferência: o frete fica em "Nota em conferência" até a aprovação; o arraste do quadro também não pula; sem o módulo, nada muda | sql §13; e2e `tms-nfe-motorista` | sql, e2e-sim | ✅ 2026-12-29 | `tms-nfe-motorista/03-app-nota-enviada.png`, `04-central-nota-do-app.png`, `07-app-aguardando-cte.png`, os dois vídeos |
| 09 (D41) | Com o CT-e ou o MDF-e enviado, as NF-e travam (sem anexar, reprovar ou remover) | unit "botoes da NF-e por situacao, perfil e trava do CT-e"; sql §9; e2e `tms-trava-documentos-enviados` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-trava-documentos-enviados/01-trava-nfe.png` |
| 10 | Dados existentes aparecem preenchidos: CT-e, CIOT e MDF-e montados da operação, dos cadastros, da empresa emitente e das NF-e aprovadas, com a origem de cada campo | unit "CT-e: automaticos do frete, dos cadastros e das NF-e aprovadas, com a origem", "CIOT e MDF-e: datas, eixos, reboques, proprietario de terceiro e documentos ja emitidos"; sql §12; e2e `tms-rascunho` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-rascunho/01-rascunho-cte-inicial.png`, `06-rascunho-mdfe.png`, `07-rascunho-ciot.png` |
| 10 | Estado MANUAL: o dado que falta é digitado e o que depende dele é recalculado (o CFOP sai do município de fim) | unit "override e manual: valem so no rascunho, recalculam o que depende e acusam o automatico novo"; sql §11; e2e `tms-rascunho` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-rascunho/02-rascunho-manual-cfop.png` |
| 10 | Campo editado é identificado como override ("Alterado", com o valor automático ao lado) | unit "pedido de gravacao: igual ao automatico volta ao automatico; diferente vira troca"; sql §11; e2e `tms-rascunho` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-rascunho/04-rascunho-override.png` |
| 10 | Cadastro mestre permanece intacto: o valor do frete e o nome do cliente não mudam | sql §11; e2e `tms-rascunho` | sql, e2e-sim | ✅ 2026-12-29 | `tms-rascunho/result.json` ("o valor do frete continua", "o cadastro continua") |
| 10 | Origem do dado permanece auditável: cada troca e cada volta ao automático no histórico, com antes, depois, automático e autor | unit "timeline: reprovacao com motivo, avisos confirmados, remocao, chave e rascunho"; sql §11; e2e `tms-rascunho` (5 eventos no banco) | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-rascunho/04-rascunho-override.png`, `result.json` |
| 10 | Valor inválido é recusado (CNPJ com dígito errado); "Voltar ao automático" desfaz a troca | unit "entrada digitada: numero pt-BR, alíquota, documentos, placa, data, lista de UF"; e2e `tms-rascunho` | unit, e2e-sim | ✅ 2026-12-29 | `tms-rascunho/05-rascunho-cnpj-invalido.png` |
| 10 | Outra pessoa com o frete aberto vê a troca sem recarregar | e2e `tms-rascunho` (gestor e operador em janelas separadas) | e2e-sim | ✅ 2026-12-29 | `tms-rascunho/03-rascunho-gestor-tempo-real.png`, `video-gestor.mp4`, `video-operador.mp4` |
| 10 | CIOT do frete com terceiro fica fora do rascunho (registro manual pela IPEF, D35) | unit "disponibilidade: dispensado, CIOT a mao (terceiro sem ANTT) e travado depois do envio"; e2e `tms-nfe-motorista` | unit, e2e-sim | ✅ 2026-12-29 | `tms-nfe-motorista/06-terceiro-ciot-manual.png` |
| 10 | Documento enviado trava os dados (CT-e e MDF-e autorizados) | unit "disponibilidade: dispensado, CIOT a mao (terceiro sem ANTT) e travado depois do envio"; e2e `tms-trava-documentos-enviados` | unit, e2e-sim | ✅ 2026-12-29 | `tms-trava-documentos-enviados/02-trava-cte.png` |
| 08 a 10 | Perfil de leitura vê as NF-e e os dados, sem anexar, aprovar, reprovar ou alterar; o banco recusa também | sql §2, §11; e2e `permissoes-e-modulo` | sql, e2e-sim | ✅ 2026-12-29 | `permissoes-e-modulo/01-leitura-nfe.png`, `02-leitura-rascunho.png` |
| D2 | Com o módulo desligado, as seções somem e a conferência de hoje volta, com a NF-e anexada pelo SmartFlow no frete | sql §2, §13; e2e `permissoes-e-modulo` | sql, e2e-sim | ✅ 2026-12-29 | `permissoes-e-modulo/03-modulo-desligado.png` |
| Visual | Notas fiscais e dados dos documentos no celular de 390px, tema escuro, sem rolagem lateral, com a edição de um campo | e2e `telas-celular-tema` | e2e-sim | ✅ 2026-12-29 | `telas-celular-tema/01` a `03` |
| Base | O resto do banco e do TMS continua igual; as Ondas 1 e 2 passam de novo | `stack.sh test-sql` (13 de 14, ver acima); regressão E2E; `verify-all --build` | sql, e2e-sim, unit | ✅ 2026-12-29 | `sql.txt`, `regressao-onda-1.txt`, `regressao-onda-2.txt`, `verify-all.txt` |
| U1 | Onda 3 publicada com o módulo desligado: migration no Central e nos 6 clientes, nenhum cliente ligado, nenhuma NF-e do SmartFlow nem rascunho gravados, trava da etapa instalada | `deploy-vps.ps1` (versão `20261229-184507-520a14f`) e conferência só de leitura | vps (produção, sem ligar nada) | ✅ 2026-12-29 | `vps.txt` |

### Observações do QA da Onda 3

- No fluxo de hoje (sem o SmartFlow), o envio da nota pelo App Motorista leva o caminhão direto a
  "Aguardando CT-e", sem conferência. Com o SmartFlow ligado, a trava do banco segura em "Nota em
  conferência" (D42). Sem o módulo, nada mudou.
- O botão "Informar que a nota foi enviada por e-mail" do App Motorista registra uma nota sem
  arquivo. Com o SmartFlow, ela aparece como NF-e em conferência sem arquivo para abrir; o
  conferente anexa o XML recebido por e-mail como nova versão. A Onda 7 (liberação da viagem, com o
  app) revê esse caminho.
- A assinatura digital do XML não é conferida (D37); a autorização vale pelo protocolo e pela chave.

## Onda 4 · CT-e pela Focus NF (demandas 11 a 19, parte de 43 e 44)

Rodada final de 2026-12-29, no código dos commits `12b469a` e `737607a`:

- TMS, `npm run test:modules`: 195 de 195, com os 40 de `test-smartflow-cte-module.ts`,
  `test-smartflow-cte-server-module.ts` e `test-smartflow-cte-browser-module.ts`
  (`onda-4/unit.txt`).
- `stack.sh test-sql`: 14 arquivos OK e 2 pulados (não terminam em rollback), com `smartflow_cte.sql` inteiro (§1 a §13). A única falha continua a de
  `financial_foundation_phase1.sql`, alheia ao SmartFlow (`onda-4/sql.txt`).
- Agente dos bancos: 19 de 19 (`onda-4/agent.txt`).
- E2E: 10 de 10 cenários, 282 verificações e nenhuma falha (`onda-4/summary.json`, `run.txt`),
  com a Focus simulada (`focus-cte.mjs`) e o agendador local no lugar do agente da VPS.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 11 | Prévia utiliza dados reais: operação, cadastros, empresa emitente e NF-e aprovada (chave, município de fim, valor, CFOP) | unit "payload da Focus: CT-e rodoviario com partes, valores, ICMS, carga e NF-e"; e2e `tms-cte-conferencia` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-conferencia/04-conferencia-pronta.png` |
| 11 | Pendências impedem emissão: o botão desliga, o rodapé conta as pendências e "Preencher" leva ao campo do rascunho, aberto e com o cursor | unit "conferencia: campo que falta vira pendencia com o atalho para o rascunho", "regras cruzadas: CFOP pela UF, ICMS = base x aliquota, valores"; e2e `tms-cte-conferencia` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-conferencia/02-conferencia-com-pendencia.png`, `03-preencher-leva-ao-campo.png` |
| 11 | Destaca campos obrigatórios ausentes e separa os dados da operação dos fiscais, com a origem de cada campo (automático, digitado, alterado) | unit "origem de cada campo e separacao operacao x fiscal", "conferencia: secoes do rascunho com o nome, nao o identificador"; e2e `tms-cte-conferencia` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-conferencia/02-conferencia-com-pendencia.png`, `04-conferencia-pronta.png` |
| 11 | Alterações ficam registradas: a troca do CFOP no histórico do frete, com quem mudou | sql (rascunho, Onda 3 §11); e2e `tms-cte-conferencia` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-conferencia/result.json` |
| 11 | O usuário vê claramente o que será enviado: ambiente de homologação, o que mudou no frete e avisos do cadastro que não seguram | e2e `tms-cte-conferencia` | e2e-sim | ✅ 2026-12-29 | `tms-cte-conferencia/02-conferencia-com-pendencia.png` |
| 11 (D45) | Sem NF-e aprovada o CT-e não sai: sem botão, com o motivo, e o servidor recusa com a lista de pendências | unit "pendencias de ordem e integracao seguram a emissao"; sql §3; e2e `tms-cte-conferencia` (SFB2B22) | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-conferencia/05-cte-sem-nfe.png` |
| 12 | Payload válido é reproduzível: a impressão não muda com a hora e muda com outro dado ou outro ambiente; o servidor recusa se a conferência mudou | unit "impressao: igual com outra hora, muda com outro dado ou outro ambiente", "emissao: barra sessao, permissao, pendencia, conferencia mudada e Focus fora do ar" | unit | ✅ 2026-12-29 | `unit.txt` |
| 12 | Cada campo do FrotaK tem origem identificável no payload, gravada com o envio | unit "origem de cada campo e separacao operacao x fiscal"; e2e `tms-cte-emissao` (`metadata.origens`) | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/result.json` |
| 12 | Ausência de campo obrigatório retorna pendência compreensível (tela e servidor: "Chaves das NF-e", "NF-e aprovada") | unit "conferencia: campo que falta vira pendencia com o atalho para o rascunho"; e2e `tms-cte-conferencia` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-conferencia/result.json` |
| 12 | Modal rodoviário, só dados válidos e necessários (ICMS por situação, tomador outros, IBS/CBS só se informado), mapeamento no `domain`, referência única | unit "ICMS por situacao: reducao, ST, Simples Nacional e isenta", "tomador outros: endereco obrigatorio, campos _tomador e indicador da IE", "IBS e CBS: so com a situacao informada, com base, aliquotas e valores"; sql §4 | unit, sql | ✅ 2026-12-29 | `unit.txt`, `sql.txt` |
| 13 | Uma ação gera no máximo um documento para a mesma referência: duplo clique, dois pedidos ao mesmo tempo (um recusado com "em processamento") e reenvio do autorizado (recusado) | sql §4; unit "emissao: referencia que ja existe na Focus (409) consulta e guarda XML e DACTE"; e2e `tms-cte-emissao`, `tms-cte-denegado` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/01-cte-processando.png`, `tms-cte-denegado/result.json` |
| 13 | Erros são exibidos ao operador: recusa na pré-validação vira rejeição com os erros; sem resposta, aviso e cartão explicam | unit "emissao: aceito, recusado na validacao, nao enviado, incerto e conflito", "emissao: recusa da Focus vira rejeicao com os erros; timeout fica em processamento"; e2e `tms-cte-focus-fora-do-ar` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-focus-fora-do-ar/01-cte-sem-resposta.png`, `02-cte-nao-chegou.png` |
| 13 | Status "processando" aparece logo depois do aceite, com o microstatus "CT-e processando" | sql §4; e2e `tms-cte-emissao` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/01-cte-processando.png` |
| 14 | Autorização atualiza o CT-e sozinha (aviso da Focus, sem recarregar a tela); o frete segue para o CIOT | unit "consulta e aviso: autorizado, rejeitado, denegado, cancelado e cancelamento recusado"; sql §6; e2e `tms-cte-emissao` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/02-cte-autorizado.png` |
| 14 | Rejeição atualiza microstatus ("CT-e rejeitado") e mensagem (209, "IE do emitente inválida") | sql §5; e2e `tms-cte-rejeicao` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-rejeicao/01-cte-rejeitado.png` |
| 14 | Evento repetido não causa duplicidade: o mesmo aviso de novo é confirmado como repetido, sem consulta nem histórico novos | unit "aviso: segredo errado barra; desconhecido confirma; repetido nao consulta"; sql §6; e2e `tms-cte-aviso-consulta` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-aviso-consulta/result.json` |
| 14 (D48) | Endpoint autenticado: sem segredo, segredo errado e segredo de outro cliente recebem 401; aviso sem a referência acha o CT-e pela chave; CT-e de outro sistema é confirmado e ignorado | unit "aviso: segredo errado barra; desconhecido confirma; repetido nao consulta"; e2e `tms-cte-aviso-consulta`, `tms-cte-rejeicao` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-aviso-consulta/result.json`, `tms-cte-rejeicao/result.json` |
| 14, 44 | Payload técnico registrado de forma segura: cada chamada com o que foi e voltou, sem o token da Focus nem o segredo do aviso | e2e `tms-cte-aviso-consulta` (busca no histórico técnico do banco) | e2e-sim | ✅ 2026-12-29 | `tms-cte-aviso-consulta/02-tentativas-focus.png` |
| 15 | Status perdido pode ser recuperado: sem aviso e sem resposta, a consulta automática acha o CT-e autorizado | unit "fila: so copia arquivos quando ja autorizado, consulta os demais e reagenda falhas"; e2e `tms-cte-focus-fora-do-ar` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-focus-fora-do-ar/03-cte-autorizado-pela-consulta.png` |
| 15 | Documento não é duplicado: consulta não emite, e o envio que não chegou volta a pendente na mesma referência | sql §11; e2e `tms-cte-aviso-consulta`, `tms-cte-focus-fora-do-ar` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-focus-fora-do-ar/02-cte-nao-chegou.png` |
| 15 | Última sincronização fica registrada: hora e origem (aviso, consulta automática, pedida na tela) no cartão e no banco | e2e `tms-cte-emissao`, `tms-cte-aviso-consulta`, `tms-cte-focus-fora-do-ar` | e2e-sim | ✅ 2026-12-29 | `tms-cte-aviso-consulta/01-consulta-feita.png` |
| 15 (D47, D50) | Retry controlado, sem polling agressivo: "Consultar agora" uma vez a cada 15 segundos (tela e servidor 429); agendador só com documento vencido, com espera crescente | unit "consulta: respeita 15 segundos, Focus fora nao muda nada e 404 volta para pendente", "aviso: Focus fora na confirmacao reagenda a consulta"; agente `test_agent.py`; e2e `tms-cte-aviso-consulta` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-aviso-consulta/01-consulta-feita.png`, `agent.txt` |
| 16 | Rejeição é visível e compreensível: código, mensagem da SEFAZ e o que fazer, também a rejeição antiga (539) na conferência do reenvio | e2e `tms-cte-rejeicao`, `tms-cte-focus-fora-do-ar` | e2e-sim | ✅ 2026-12-29 | `tms-cte-rejeicao/01-cte-rejeitado.png`, `02-conferencia-reenvio.png` |
| 16 | Nova tentativa utiliza dados corrigidos (a observação alterada vai no segundo envio), com a mesma referência e um só documento | sql §5; e2e `tms-cte-rejeicao` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-rejeicao/02-conferencia-reenvio.png`, `result.json` |
| 16 | Histórico anterior permanece disponível: as duas emissões, a consulta que trouxe a rejeição com a mensagem original e a linha do tempo | e2e `tms-cte-rejeicao` | e2e-sim | ✅ 2026-12-29 | `tms-cte-rejeicao/03-rejeicao-historico.png` |
| 16 (D46) | Uso denegado não reenvia o mesmo número; "Emitir novo CT-e" cria outro documento, com outra referência, e o denegado fica em "CT-e anteriores" com chave e motivo | sql §10; e2e `tms-cte-denegado` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-denegado/01-cte-denegado.png`, `02-cte-novo-e-anterior.png` |
| 17 | CT-e autorizado aparece no frete correto | sql §6, §7; e2e `tms-cte-emissao` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/02-cte-autorizado.png` |
| 17 (D49) | XML e DACTE ficam acessíveis: copiados para o armazenamento do cliente, com hash, e abertos por link assinado | unit "fila: falha ao guardar o arquivo fica registrada para tentar de novo", "focus http: arquivo so da Focus, token so no endereco dela e redirecionamento conferido", "arquivo da Focus: caminho relativo parte da raiz do servidor, mesmo com base com caminho"; e2e `tms-cte-emissao` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/03-xml-do-cte.png` |
| 17 | Chave, número, protocolo, datas e situação são exibidos | e2e `tms-cte-emissao` | e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/02-cte-autorizado.png`, `04-historico-cte.png` |
| 18 | Cancelamento autorizado atualiza o documento: situação, motivo e data | unit "cancelamento: cancelado, recusado pela SEFAZ (200), recusado pela Focus e falha tecnica"; sql §9; e2e `tms-cte-cancelamento` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-cancelamento/03-cte-cancelado.png` |
| 18 | Erro é exibido sem perder o CT-e original: recusa da SEFAZ (220) e cancelamento sem resposta deixam o CT-e autorizado | unit "cancelamento: justificativa, sucesso com XML, recusa da SEFAZ e falha tecnica"; e2e `tms-cte-cancelamento` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-cancelamento/02-cancelamento-recusado.png` |
| 18 | XML e evento do cancelamento preservados; XML e DACTE originais continuam no frete | sql §9; e2e `tms-cte-cancelamento` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-cancelamento/03-cte-cancelado.png` |
| 18 | Só CT-e autorizado; justificativa de 15 a 255 caracteres; confirmação do definitivo | sql §9; e2e `tms-cte-cancelamento` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-cancelamento/01-cancelamento-janela.png` |
| 19 | CC-e autorizada aparece vinculada ao CT-e, com número, campo, valor e XML | unit "carta de correcao: autorizada com o numero, recusada com os erros e falha tecnica"; sql §8; e2e `tms-cte-carta-correcao` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-carta-correcao/02-carta-autorizada.png` |
| 19 | Campo não corrigível é bloqueado: fora da lista da tela e recusado pelo servidor; valor inválido recusado antes do envio | unit "carta de correcao: campos e tamanhos iguais aos do banco, valores conferidos", "carta de correcao: campo bloqueado, valor invalido, autorizada com XML e rejeitada"; sql §8; e2e `tms-cte-carta-correcao` | unit, sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-carta-correcao/01-campos-da-carta.png` |
| 19 | XML, evento e número da correção registrados; sequência mantida (nº 1, recusada, nº 2); recusa registrada com a mensagem | sql §8; e2e `tms-cte-carta-correcao` | sql, e2e-sim | ✅ 2026-12-29 | `tms-cte-carta-correcao/03-carta-recusada.png`, `04-cartas.png` |
| 11, 13, 18, 19 (D53) | Permissões na tela e no servidor: operador emite e consulta, sem cancelar nem corrigir; leitura acompanha e baixa, sem emitir nem consultar; sem sessão, recusado | unit "acoes: emitir, reenviar, consultar, cancelar e corrigir por situacao e perfil"; sql §2; e2e `permissoes-e-modulo` | unit, sql, e2e-sim | ✅ 2026-12-29 | `permissoes-e-modulo/01-operador.png`, `02-leitura.png` |
| D2 | Com o módulo desligado, a seção do CT-e some e o servidor recusa (`MODULE_DISABLED`); o que já está na Focus continua chegando | sql §1, §13; e2e `permissoes-e-modulo` | sql, e2e-sim | ✅ 2026-12-29 | `permissoes-e-modulo/03-modulo-desligado.png` |
| Visual | Seção do CT-e, tentativas, anteriores e conferência no celular de 390px e no tema escuro, sem rolagem lateral | e2e `telas-celular-tema` | e2e-sim | ✅ 2026-12-29 | `telas-celular-tema/01` a `04` |
| 43 (parte) | Linha do tempo do CT-e: envio, aviso, consulta, autorização, arquivos, rejeição, denegação, cancelamento e carta de correção, cada um com título e descrição | unit "linha do tempo: cada evento do CT-e tem titulo e descricao em portugues"; e2e `tms-cte-emissao`, `tms-cte-cancelamento` | unit, e2e-sim | ✅ 2026-12-29 | `tms-cte-emissao/04-historico-cte.png` |
| Base | O resto do banco e do TMS continua igual; as Ondas 0 a 3 passam de novo | `stack.sh test-sql`; regressão E2E; `verify-all --build` | sql, e2e-sim, unit | ✅ 2026-12-29 (Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7) | `sql.txt`, `regressao-onda-0.txt` a `regressao-onda-3.txt`, `verify-all.txt` |
| U1 | Onda 4 publicada com o módulo desligado | `deploy-vps.ps1` e conferência só de leitura | vps (produção, sem ligar nada) | ✅ 2026-12-30 (`20261230-063902-dc8c838`) | `vps.txt` |

### Observações do QA da Onda 4

- Sem o token de homologação da empresa piloto, a Focus real ainda não foi chamada para o CT-e. O
  simulador segue a API v2 documentada; o que só a homologação real confirma está no plano.
- O CT-e usa o município da NF-e aprovada. A cidade errada no cadastro do destinatário aparece como
  aviso na conferência, sem segurar o envio, e continua no checklist de prontidão para ser
  corrigida.
- Escolher no rascunho o mesmo valor do automático devolve o campo ao automático (D43): na
  conferência, a pendência some e o campo volta a "Automático".
- A regressão achou dois cenários antigos com checagens que já não valem. Eles foram ajustados, sem mudar o produto:
  - O cenário `ambiente-tms` da Onda 0 é anterior às abas da demanda 01. Com o SmartFlow ligado no
    seed, ele agora abre a aba Terceiros para achar o TRC4D44. A Onda 0 não tinha entrado nas
    regressões das Ondas 1 a 3.
  - O cenário `documentos-fiscais-e-erros` da Onda 1 simulava o reenvio do CT-e rejeitado como um
    documento novo, que substituía o anterior. Pela D46, o reenvio usa o mesmo documento e a mesma
    referência, e o banco recusa um segundo CT-e aberto no frete. A simulação faz o mesmo agora: o
    frete fica com um CT-e, e os dois envios e a rejeição continuam no histórico. O MDF-e segue o
    modelo de substituição até a Onda 6.
- Antes da publicação, todos os bancos de cliente da VPS tinham zero documentos fiscais, então o
  índice de um CT-e aberto por frete entra sem conflito (`vps-antes.txt`).

## Onda 5 · CIOT pela ANTT (demandas 20 a 29, U2, parte de 43 e 44)

Rodada final de 2026-12-30, no código dos commits `bde09ec` e `83d44b7`:

- TMS, `npm run test:modules`: 237 de 237, com os 42 de `test-smartflow-ciot-module.ts`
  (`onda-5/unit.txt`).
- `stack.sh test-sql`: 15 arquivos OK e 2 pulados (não terminam em rollback); a única falha continua a de `financial_foundation_phase1.sql`, alheia ao SmartFlow, com `smartflow_ciot.sql` inteiro (§1 a §17) (`onda-5/sql.txt`).
- E2E: 11 de 11 cenários, 369 verificações e nenhuma falha (`onda-5/summary.json`,
  `run.txt`), com a ANTT simulada em HTTPS com TLS mútuo (`antt-ciot.mjs`), o certificado A1 de
  teste do cliente, o gerador de identificador simulado (D55) e o agendador local no lugar do
  agente da VPS.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 20 | Transportador irregular gera bloqueio: carreta fora da frota do RNTRC (regra B15) aparece com a placa e o motivo, e a declaração não sai (tela e servidor) | unit "ANTT: transportador, frota e o veredito da validacao (B14, B15)", "servidor: validacao bloqueada, recusada e sem resposta da ANTT"; sql §4; e2e `tms-ciot-validacao` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-validacao/02-validacao-bloqueada.png`, `03-declaracao-bloqueada.png` |
| 20 | Veículo incompatível é identificado: cada placa do conjunto (cavalo e carretas) é conferida na frota do RNTRC | unit "servidor: validacao liberada confere transportador e as placas do conjunto (20)"; e2e `tms-ciot-validacao` | unit, e2e-sim | ✅ 2026-12-30 | `tms-ciot-validacao/04-validacao-liberada.png` |
| 20 | Retorno ANTT auditável: cada consulta fica em `freight_antt_validations` (só inclusão) e nas chamadas à ANTT, com o que foi e voltou; nenhum cadastro local muda | sql §4; e2e `tms-ciot-validacao` (impressão do cadastro antes e depois) | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-validacao/result.json` |
| 20 (D56) | A validação liberada vale 12 horas, no mesmo ambiente e com as mesmas placas, e é reaproveitada na declaração | unit "validacao: vale 12 horas, no mesmo ambiente e com as mesmas placas (D56)", "servidor: a declaracao reaproveita a validacao de 12 horas e o identificador (D55, D56)"; e2e `tms-ciot-declaracao` | unit, e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/result.json` |
| 21 | Resultado indica piso e valor declarado, com tabela, versão, eixos e distância | unit "piso: tabelas A e C, retorno vazio com o fator da versao e frete abaixo do piso"; e2e `tms-ciot-piso` | unit, e2e-sim | ✅ 2026-12-30 | `tms-ciot-piso/01-piso-conforme.png` |
| 21 | Alteração de distância ou composição recalcula (distância 410 → 2000 km; alto desempenho troca para a tabela C) | e2e `tms-ciot-piso` | e2e-sim | ✅ 2026-12-30 | `tms-ciot-piso/02-piso-abaixo.png`, `03-piso-tabela-c.png` |
| 21 | Operação impeditiva não avança ao CIOT: abaixo do piso o botão desliga e o servidor recusa | unit "conferencia: rota manual, piso abaixo e piso que pede confirmacao"; sql §5; e2e `tms-ciot-piso` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-piso/02-piso-abaixo.png` |
| 21 (D57) | Coeficientes versionados, com a versão gravada no CIOT; produção só com tabela oficial; sem coeficiente, o operador confirma e a confirmação fica no histórico | unit "piso: a versao que vale hoje, e producao so com tabela oficial", "piso: sem tabela, sem regra e carga fracionada; a confirmacao fica gravada"; e2e `tms-ciot-piso` | unit, e2e-sim | ✅ 2026-12-30 | `tms-ciot-piso/04-piso-sem-tabela-confirmacao.png` |
| 21 (D84) | Tabela oficial vigente da ANTT por migration, gerada do texto publicado (Portaria SUROC nº 22/2026 sobre o Anexo II da Resolução 5.867/2020): 272 coeficientes das tabelas A a D, nenhum digitado, SHA-256 do texto conferido, tabela D repetida idêntica, valores de outra fonte conferidos e células vazias sem linha | `node --test scripts/smartflow-piso/anexo.test.mjs` (7 de 7, no `verify-all`); `gerar-migration.mjs --conferir`; segundo leitor independente (272 de 272 iguais) e CC da tabela A igual ao da Resolução 6.084 (78 de 78) | unit, conferência | ✅ 2027-01-01 | `piso-oficial/gerador-testes.txt`, `gerador-conferir.txt`, `conferencia-independente.txt` |
| 21 (D84) | No banco: versão oficial com vigência desde 30/09/2026, fator do retorno vazio 0,92, contagem por tabela, valores de conferência, impressão digital igual à do gerador, só leitura para o usuário; a migration para se a tabela gravada divergir e pode rodar de novo sem efeito | `smartflow_piso_oficial.sql` §1 a §7; `smartflow_ciot.sql` §9 (contexto do rascunho com as tabelas A e C da oficial); trava provada mudando um CCD em 0,0001 | sql | ✅ 2027-01-01 | `piso-oficial/test-sql.txt`, `banco-local.txt`, `trava-divergente.txt`, `reaplicar.txt` |
| 21 (D84) | Na tela, sem a tabela de teste, o piso sai da tabela oficial: R$ 3.475,30 (410 km × 6,8548 + 664,83, granel sólido, 5 eixos) e, com retorno vazio, R$ 6.060,93 (+ 0,92 × 6,8548 × 410), com a versão, a fonte e "fator 0,92" à vista | e2e `tms-ciot-piso` (passos "Tabela oficial da ANTT" e "Retorno vazio") | e2e-sim | ✅ 2027-01-01 | `tms-ciot-piso/05-piso-tabela-oficial.png`, `06-piso-oficial-retorno-vazio.png`, `video.mp4` |
| 22 (D54) | Payload atende ao esquema vigente: nomes, ordem e tipos do DCS PEF v1.1, regras de datas, valores, eixos, placas e carga fracionada | unit "conferencia: a declaracao no formato do DCS, com placas, origem dos dados e piso", "conferencia: identificador, data e contingencia entram so no envio, na ordem do DCS", "regras do DCS: datas, valores, eixos, placas e carga fracionada" | unit | ✅ 2026-12-30 | `unit.txt` |
| 22 | Campos faltantes aparecem como pendências, e "Preencher" leva ao campo do rascunho | e2e `tms-ciot-declaracao` (CEP de destino) | e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/01-conferencia-com-pendencia.png`, `02-preencher-leva-ao-campo.png` |
| 22 | Origem de cada dado rastreável (automático, digitado, alterado), gravada com o envio | e2e `tms-ciot-declaracao` | e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/03-conferencia-pronta.png` |
| 23 | CIOT válido fica vinculado ao frete, com o JSON enviado | sql §6; e2e `tms-ciot-declaracao` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/04-ciot-gerado.png` |
| 23 (D58) | Geração duplicada impedida: dois cliques geram um CIOT e uma declaração na ANTT; o servidor recusa o frete que já tem CIOT, antes de validar ou reservar número | unit "servidor: declaracao recusa conferencia mudada, pendencia, piso sem confirmacao e validacao bloqueada"; sql §6; e2e `tms-ciot-declaracao` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/result.json` |
| 23 | Antes do início da operação: início da viagem antes de hoje vira pendência (regra B6) | unit "regras do DCS: datas, valores, eixos, placas e carga fracionada" | unit | ✅ 2026-12-30 | `unit.txt` |
| 23, 24 | Código verificador e protocolo persistidos; erros não liberam o fluxo (rejeição grava o código e a mensagem e o frete continua sem CIOT) | sql §6, §11; e2e `tms-ciot-declaracao`, `tms-ciot-rejeicao-contingencia` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/04-ciot-gerado.png`, `tms-ciot-rejeicao-contingencia/01-ciot-rejeitado.png` |
| 24 (D59) | CIOT aparece no detalhe, com o aviso ao transportador destacado e no histórico; o retorno original fica nas chamadas à ANTT | sql §9; e2e `tms-ciot-declaracao` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/04-ciot-gerado.png` |
| 24 | Dados alimentam o MDF-e: o código entra no rascunho do MDF-e | sql §9; e2e `tms-ciot-declaracao` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/05-mdfe-com-ciot.png` |
| 25 (D60) | CIOT existente pode ser recuperado: a ANTT registra sem responder e a consulta automática acha o CIOT com o mesmo identificador | unit "servidor: 219 vira consulta, rejeicao grava o erro e falha tecnica fica aguardando"; sql §7, §9; e2e `tms-ciot-consulta` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-consulta/01-ciot-sem-resposta.png`, `02-ciot-recuperado.png` |
| 25 | Sem duplicação de operação: consulta nunca declara, uma só declaração na ANTT | unit "servidor: consulta com intervalo de 15 segundos, nao encontrado e ANTT fora (25, D60)"; e2e `tms-ciot-consulta` | unit, e2e-sim | ✅ 2026-12-30 | `tms-ciot-consulta/result.json` |
| 25 | Último status registrado: hora e origem da última consulta; "Consultar agora" a cada 15 segundos (tela e servidor 429) | sql §9; e2e `tms-ciot-consulta` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-consulta/03-consultar-agora.png` |
| 26 (D61) | Só operações elegíveis exibem a ação: lotação sem botão e recusada no servidor (320) | unit "servidor: retificacao envia so o que mudou e 320 recusa carga lotacao (26, D61)"; sql §13; e2e `tms-ciot-retificacao` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-retificacao/result.json` |
| 26 | Retificação autorizada atualiza dados, com o antes e o depois | sql §13; e2e `tms-ciot-retificacao` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-retificacao/01-retificacao-janela.png`, `02-retificada.png` |
| 26 | Histórico anterior preservado; a recusa fica registrada e os dados continuam os de antes | e2e `tms-ciot-retificacao` | e2e-sim | ✅ 2026-12-30 | `tms-ciot-retificacao/03-retificacao-recusada.png` |
| 27 (D62) | Cancelado fica identificado, com motivo, data e histórico; o frete pode declarar um novo | unit "servidor: cancelamento com motivo, recusa mantem o CIOT e 222 vira cancelado (27, D62)"; sql §10, §11; e2e `tms-ciot-cancelamento` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-cancelamento/03-ciot-cancelado.png` |
| 27 | Operação inelegível não cancela: fora do prazo a ANTT recusa e o CIOT continua; com o MDF-e aberto não há botão e o servidor recusa | sql §10; e2e `tms-ciot-cancelamento` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-cancelamento/02-cancelamento-recusado.png`, `04-cancelamento-mdfe-aberto.png` |
| 27 | Motivo obrigatório (15 a 255), prazo à vista e confirmação do definitivo | e2e `tms-ciot-cancelamento` | e2e-sim | ✅ 2026-12-30 | `tms-ciot-cancelamento/01-cancelamento-janela.png` |
| 28 (D63) | Não encerra antes da conclusão real (tela e servidor); o fim da viagem agenda o encerramento | sql §12; e2e `tms-ciot-encerramento` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-encerramento/01-encerramento-agendado.png` |
| 28 | Falha permanece visível até regularizar: ANTT fora e recusa aparecem no cartão e o CIOT continua gerado | unit "servidor: encerramento com peso da lotacao, 251 e certificado vencido (28, D63)"; e2e `tms-ciot-encerramento` | unit, e2e-sim | ✅ 2026-12-30 | `tms-ciot-encerramento/02-encerramento-falhou.png`, `03-encerramento-recusado.png` |
| 28 | Encerrado recebe o status, com o retorno auditável; arquivar o frete avisa e o FrotaK encerra sozinho | sql §12, §15; e2e `tms-ciot-encerramento` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-encerramento/05-ciot-encerrado.png`, `06-arquivar-com-ciot.png` |
| 29 (D64) | Falha técnica e rejeição com mensagens distintas; rejeição não oferece contingência | unit "servidor: contingencia so depois de falha tecnica, com o mesmo identificador (29, D64)"; sql §7, §8; e2e `tms-ciot-rejeicao-contingencia` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-rejeicao-contingencia/01-ciot-rejeitado.png`, `02-antt-fora-contingencia-oferecida.png` |
| 29 | Contingência registrada, com justificativa e quem declarou; o identificador aparece como provisório | sql §8; e2e `tms-ciot-rejeicao-contingencia` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-rejeicao-contingencia/03-contingencia-janela.png`, `04-ciot-contingencia.png` |
| 29 | Nenhum CIOT duplicado após a recuperação: o agendador transmite com o mesmo identificador quando a ANTT volta | unit "servidor: agendador encerra, transmite a contingencia e consulta; falha reagenda"; sql §9; e2e `tms-ciot-rejeicao-contingencia` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-rejeicao-contingencia/05-contingencia-transmitida.png` |
| U2 (D65) | CIOT de terceiro registrado à mão: código, instituição, responsável e comprovante obrigatórios; comprovante aberto por link assinado | unit "registro a mao: codigo, comprovante, IPEF, troca e o arquivo que nao fica solto (U2)"; sql §14; e2e `tms-ciot-manual` | unit, sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-manual/02-registro-incompleto.png`, `03-ciot-registrado.png` |
| U2 | Troca pede o motivo e a permissão de cancelar; o anterior fica cancelado no histórico; encerrar é marcado à mão, sem chamar a ANTT | sql §14; e2e `tms-ciot-manual` | sql, e2e-sim | ✅ 2026-12-30 | `tms-ciot-manual/05-ciot-trocado.png`, `08-ipef-encerrado.png` |
| 20, 22, 26, 27, 28 | Permissões na tela e no servidor: operador declara, consulta e encerra, sem cancelar nem retificar; leitura só acompanha; sem sessão, recusado | sql §2; e2e `permissoes-e-modulo` | sql, e2e-sim | ✅ 2026-12-30 | `permissoes-e-modulo/01-operador.png`, `02-leitura.png` |
| D2 | Com o módulo desligado a seção some e o servidor recusa; o que está na ANTT continua chegando | sql §1, §17; e2e `permissoes-e-modulo` | sql, e2e-sim | ✅ 2026-12-30 | `permissoes-e-modulo/03-modulo-desligado.png` |
| Visual | Seção do CIOT, chamadas e conferência no celular de 390px e no tema escuro, sem rolagem lateral; datas da viagem como dia, sem fuso | e2e `telas-celular-tema`, `tms-ciot-declaracao` | e2e-sim | ✅ 2026-12-30 | `telas-celular-tema/01` a `04` |
| 43 (parte) | Linha do tempo do CIOT: validação, declaração, aviso, indisponibilidade, contingência, consulta pedida, retificação, cancelamento e encerramento | unit "linha do tempo: validacao, aviso, consulta, encerramento e retificacao do CIOT"; e2e (todos os cenários) | unit, e2e-sim | ✅ 2026-12-30 | `tms-ciot-declaracao/result.json` |
| 44 (parte) | Cada chamada à ANTT com correlação, HTTP, tempo, resultado e o que foi e voltou, sem a conta bancária nem o certificado | e2e `tms-ciot-declaracao`, `telas-celular-tema` | e2e-sim | ✅ 2026-12-30 | `telas-celular-tema/01-celular-ciot.png` |
| Base | O resto do banco e do TMS continua igual; as Ondas 0 a 4 passam de novo | `stack.sh test-sql`; regressão E2E; `verify-all --build` | sql, e2e-sim, unit | ✅ 2026-12-30 (Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10; `verify-all --build` 20 de 20) | `sql.txt`, `regressao-onda-0.txt` a `regressao-onda-4.txt`, `verify-all.txt` |
| U1 | Onda 5 publicada com o módulo desligado | `deploy-vps.ps1` e conferência só de leitura | vps (produção, sem ligar nada) | ✅ 2026-12-30 (`20261230-122000-83d44b7`) | `vps.txt` |

### Observações do QA da Onda 5

- Sem o acesso à homologação da ANTT, o certificado A1 e o gerador oficial do identificador
  (DLL), a ANTT real ainda não foi chamada. O simulador segue o DCS PEF v1.1 (TLS mútuo, nomes e
  códigos de retorno); o FrotaK recusa declarar na ANTT com o identificador simulado (D55).
- A tabela usada nos testes é inventada (`TESTE-E2E`) e aparece marcada como "tabela de teste".
  A tabela oficial do piso entrou em 2027-01-01 pela migration `202701010001` (D84), gerada do
  texto da Portaria SUROC nº 22/2026; o cenário `tms-ciot-piso` confere as duas na tela. A Onda 5
  passou em 11 de 11 cenários e 387 verificações com os passos novos (`logs/run-onda5-piso-2.log`).
- A revisão dos prints achou e corrigiu, antes da publicação: datas da viagem mostradas um dia
  antes (data sem hora lida como meia-noite UTC), código da ANTT repetido nas chamadas ("324:
  324"), motivo da validação bloqueada em dobro, identificador da contingência agrupado como se
  fosse CIOT, aviso do encerramento sem dizer que era o encerramento e CNPJ do responsável sem
  máscara.
- Fora do SmartFlow: a janela "Encerrar frete" da Gestão de Frota mostra um aviso técnico
  ("freight_id", "current_freight_id"), anterior ao SmartFlow (commit `9d70aaa`). Fica para o
  dono do fluxo decidir o texto.

## Onda 6 · MDF-e pela Focus NF (demandas 30 a 36, parte de 43 e 44)

Rodada final de 2026-12-31, no código dos commits `dc342a2`, `02d64f6`, `bf0a1b7` e `b0e6d98`:

- TMS, `npm run test:modules`: 280 de 280, com os 43 de `test-smartflow-mdfe-module.ts` e
  `test-smartflow-mdfe-server-module.ts` (`onda-6/unit.txt`).
- `stack.sh test-sql`: `smartflow_mdfe.sql` inteiro (§1 a §12); a única falha continua a de
  `financial_foundation_phase1.sql`, alheia ao SmartFlow (`onda-6/sql.txt`).
- E2E: 11 de 11 cenários, 360 verificações e nenhuma falha (`onda-6/summary.json`, `run.txt`), com a Focus simulada no contrato do MDF-e
  (`focus-mdfe.mjs`: emissão, SEFAZ depois do 202, rejeição, 611 de outro sistema, limite 429,
  envio que não chegou, aviso perdido, cancelamento, encerramento e arquivos) e o agendador local
  no lugar do agente da VPS.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 30 | CT-e e CIOT aparecem vinculados automaticamente: a conferência traz a chave do CT-e autorizado e o código do CIOT gerado, com a fonte de cada um | unit "conferencia: frete pronto vira payload com CT-e, CIOT, composicao, carga, seguro e pagamento"; sql §2; e2e `tms-mdfe-ordem-conferencia` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-ordem-conferencia/04-conferencia-com-pendencias.png` |
| 30 | Ordem dos documentos: sem CT-e autorizado o MDF-e espera o CT-e; sem CIOT, espera o CIOT; o servidor recusa (409) | unit "conferencia: sem CT-e autorizado a prontidao avisa a ordem e a regra nao repete"; sql §2; e2e `tms-mdfe-ordem-conferencia` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-ordem-conferencia/01-mdfe-aguarda-cte.png`, `02-mdfe-aguarda-ciot.png` |
| 30 | Composição carregada do frete: cavalo, carreta e motorista com tara, capacidade, rodado, carroceria, UF e CPF dos cadastros | unit "conferencia: cada dado mostra a origem (cadastro, CT-e, CIOT, digitado) e nada e pedido de novo"; e2e `tms-mdfe-ordem-conferencia`, `tms-mdfe-terceiro` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-ordem-conferencia/07-conferencia-pronta.png` |
| 30 | Não pede de novo o que já existe: CEP e município da NF-e, seguro e banco do último MDF-e autorizado (D67), averbação sempre da viagem | unit "conferencia: seguro e banco vem do ultimo MDF-e autorizado; a averbacao nunca", "conferencia: o banco vem do ultimo MDF-e com pagamento quando o ultimo e de carga propria (D67)"; e2e `tms-mdfe-rejeicao`, `tms-mdfe-terceiro` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-rejeicao/01-conferencia-reaproveita-seguro.png` |
| 30 | Pendências claras: cada falta com o nome do campo, rodapé com a contagem e "Preencher" levando ao campo do rascunho | unit "conferencia: falta de seguro, NCM e averbacao seguram o envio e levam ao campo"; e2e `tms-mdfe-ordem-conferencia` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-ordem-conferencia/04-conferencia-com-pendencias.png`, `05-preencher-leva-ao-campo.png` |
| 31 | Payload com documentos e composição corretos: emitente 1 com o CT-e, emitente 2 com as NF-e na carga própria (D66), UF de início e fim, município do IBGE, CIOT com o responsável, seguro, pagamento 04 (D68), lotação com NCM e CEPs, condutor e carretas; sem o campo `modal` | unit "conferencia: frete pronto vira payload...", "conferencia: CT-e dispensado vira MDF-e de carga propria (emitente 2) com as NF-e"; e2e `tms-mdfe-emissao-aviso`, `tms-mdfe-carga-propria` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-emissao-aviso/result.json`, `tms-mdfe-carga-propria/02-carga-propria-autorizada.png` |
| 31 (D69) | Veículo e motorista de terceiro: proprietário TAC com RNTRC, IE "ISENTO" sem inscrição, a emitente como contratante e o CIOT da IPEF com o CPF ou CNPJ de quem gerou | unit "regras: veiculo de terceiro leva proprietario, tipo do transportador, IE ISENTO e a emitente como contratante", "conferencia: CIOT registrado a mao leva o CPF ou CNPJ de quem gerou"; e2e `tms-mdfe-terceiro` | unit, e2e-sim | ✅ 2026-12-31 (confirmar na homologação real) | `tms-mdfe-terceiro/01-conferencia-terceiro.png`, `03-terceiro-autorizado.png` |
| 31 | Pendência impede envio inválido: regras do percurso, carretas, valor, CIOT em contingência (D70) e placa com MDF-e aberto (611, D71) seguram o botão; o servidor recusa | unit "regras: UF do percurso repetida, mais de 3 carretas e valor zerado seguram o envio", "conferencia: CIOT em contingencia (sem 12 digitos) segura o MDF-e com o motivo", "regras: placa com MDF-e aberto em outro frete na mesma UF de fim antecipa a 611", "emissao: pendencia segura o envio e volta a lista; dado mudado pede nova conferencia"; sql §7; e2e `tms-mdfe-placa-aberta` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-placa-aberta/01-placa-aberta.png` |
| 31 | Dados rastreáveis até a origem: automático, digitado ou alterado, com a fonte, gravados no MDF-e enviado | unit "conferencia: cada dado mostra a origem..."; e2e `tms-mdfe-ordem-conferencia`, `tms-mdfe-emissao-aviso` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-ordem-conferencia/06-rascunho-mdfe-preenchido.png` |
| 31 | Referência única e mapeamento fora da tela: a mesma referência em toda tentativa (D71), mapeador no `domain` | unit "emissao: recusa da Focus vira rejeitado com o motivo e o reenvio usa a mesma referencia"; sql §3, §4; e2e `tms-mdfe-rejeicao` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-rejeicao/03-reenvio.png` |
| 32 | Enviado uma única vez por referência: dois cliques geram um MDF-e e uma emissão na Focus; segundo envio recusado (409) | unit "emissao: cadastra o aviso de MDF-e uma vez, envia o conferido com a referencia e fica processando"; sql §3; e2e `tms-mdfe-emissao-aviso` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-emissao-aviso/result.json` |
| 32 | Microstatus "MDF-e processando" aparece no frete e no painel enquanto a SEFAZ não responde | sql §3; e2e `tms-mdfe-focus-fora` | sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-focus-fora/02-sem-resposta.png` |
| 32 | Erro síncrono visível: limite 429, recusa da validação e falta de resposta com aviso na tela | unit "focus: emissao aceita, recusada na validacao, sem permissao, conflito e sem resposta", "emissao: sem resposta da Focus fica processando com aviso; conflito consulta e guarda os arquivos"; e2e `tms-mdfe-focus-fora` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-focus-fora/01-limite.png`, `02-sem-resposta.png` |
| 33 | Autorização refletida sozinha: o aviso da Focus autoriza e a tela atualiza sem recarregar; o frete passa para a confirmação do motorista | unit "aviso: segredo do cliente, referencia valida, documento de outro sistema ignorado e repeticao uma vez so"; sql §5, §6; e2e `tms-mdfe-emissao-aviso` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-emissao-aviso/01-mdfe-autorizado.png` |
| 33 | Aviso idempotente: o mesmo aviso entregue de novo não repete a ação | sql §6; e2e `tms-mdfe-emissao-aviso` | sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-emissao-aviso/result.json` |
| 33 | Rejeição exibe código e mensagem (580), o cadastro é corrigido e o reenvio usa a mesma referência | unit "focus: consulta autorizada traz chave, numero, protocolo e arquivos; rejeicao traz codigo e mensagem"; sql §4; e2e `tms-mdfe-rejeicao`, `tms-mdfe-placa-aberta` (611) | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-rejeicao/02-mdfe-rejeitado.png`, `tms-mdfe-placa-aberta/02-rejeicao-611.png` |
| 33 | Consulta recupera o aviso perdido; envio que não chegou (404) volta a pendente; "Consultar agora" a cada 15 segundos (tela e servidor 429) | unit "consulta: recupera o aviso perdido, espera 15 segundos e avisa a Focus fora do ar", "acoes: consultar agora espera 15 segundos depois da consulta pedida na tela"; e2e `tms-mdfe-focus-fora` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-focus-fora/03-envio-nao-chegou.png`, `04-consulta-recupera.png` |
| 33 | Histórico de tentativas: emissão, consultas, cancelamento e encerramento com HTTP, tempo e resultado | unit "retrato: le documentos, encerramento, prazo e tentativas de get_smartflow_mdfe"; e2e `tms-mdfe-rejeicao`, `tms-mdfe-permissoes` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-permissoes/01-leitura.png` |
| 34 | Documento na operação correta: o MDF-e fica no frete que o emitiu, com o anterior nos MDF-e anteriores | sql §5, §11; e2e `tms-mdfe-emissao-aviso`, `tms-mdfe-cancelamento` | sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-cancelamento/04-novo-mdfe.png` |
| 34 | XML e DAMDFE acessíveis: copiados da Focus para o armazenamento do cliente e abertos por link assinado | unit "arquivos: so pede o que falta em cada situacao final"; e2e `tms-mdfe-emissao-aviso` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-emissao-aviso/01-mdfe-autorizado.png` |
| 34 | Chave e protocolo exibidos, com número, série, data da autorização, prazo do cancelamento, placa e UF de fim | unit "textos: resumo do encerramento, cartao, nome e aviso ao arquivar o frete"; e2e `tms-mdfe-emissao-aviso` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-emissao-aviso/01-mdfe-autorizado.png` |
| 35 (D72) | Apenas autorizado e elegível: só o gestor cancela (operador 403), em 24 horas da autorização; depois disso sem botão e o servidor recusa | unit "acoes: rejeitado reenvia; autorizado cancela nas 24 horas e encerra so com a viagem concluida", "cancelamento: justificativa de 15 a 255, perfil proprio, XML guardado e recusa com o motivo"; sql §8; e2e `tms-mdfe-cancelamento` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-cancelamento/05-prazo-vencido.png` |
| 35 | Exige confirmação: justificativa de 15 a 255 caracteres e a confirmação do cancelamento definitivo; cancelar é diferente de encerrar | e2e `tms-mdfe-cancelamento` | e2e-sim | ✅ 2026-12-31 | `tms-mdfe-cancelamento/01-cancelar.png` |
| 35 | Cancelado muda de status; recusa da SEFAZ mantém o MDF-e autorizado com o motivo | unit "focus: cancelamento homologado, recusado, ja encerrado e sem resposta"; sql §8, §11; e2e `tms-mdfe-cancelamento` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-cancelamento/02-cancelamento-recusado.png`, `03-mdfe-cancelado.png` |
| 35 | Evento e XML preservados: XML do cancelamento guardado, cancelado nos MDF-e anteriores com o motivo, eventos na linha do tempo | e2e `tms-mdfe-cancelamento` | e2e-sim | ✅ 2026-12-31 | `tms-mdfe-cancelamento/03-mdfe-cancelado.png` |
| 35 | A operação não avança como viagem liberada: o frete volta a "MDF-e pendente" e um novo MDF-e substitui o cancelado; o bloqueio da saída para a Descarga é a demanda 39 (Onda 7) | unit "acoes: cancelado permite um novo MDF-e; encerrado nao"; sql §11; e2e `tms-mdfe-cancelamento` | unit, sql, e2e-sim | ✅ 2026-12-31 (bloqueio da saída na Onda 7) | `tms-mdfe-cancelamento/04-novo-mdfe.png` |
| 36 (D73) | Encerramento só depois da operação: em viagem sem botão e o servidor recusa (409); com a entrega finalizada, município do IBGE e data entre a autorização e hoje | unit "encerramento: municipio do IBGE, data entre a autorizacao e hoje, padrao hoje", "encerramento: confere municipio e data, envia data, UF e nome e guarda o XML do evento"; sql §9; e2e `tms-mdfe-encerramento` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-encerramento/01-encerramento-pendente.png`, `02-encerrar.png` |
| 36 | Evento autorizado atualiza o MDF-e para encerrado; XML do encerramento guardado | unit "focus: encerramento com data, UF e nome do municipio; 135, ja encerrado, recusa e erro"; sql §9; e2e `tms-mdfe-encerramento` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-encerramento/05-mdfe-encerrado.png` |
| 36 | Falha exibida e pendente: recusa 614 fica com o motivo; falha técnica fica em erro e o FrotaK tenta de novo sozinho | unit "encerramento: recusa da SEFAZ fica pendente com o motivo; falha tecnica tenta de novo", "agendador: encerra o frete concluido no descarregamento, tenta de novo o erro e respeita a recusa do banco"; e2e `tms-mdfe-encerramento` | unit, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-encerramento/03-encerramento-recusado.png`, `04-encerramento-sem-resposta.png` |
| 36 | Frete arquivado com o MDF-e aberto: aviso na janela "Encerrar frete" e encerramento agendado (5 minutos) no município de descarregamento | sql §10; e2e `tms-mdfe-arquivar` | sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-arquivar/01-arquivar-com-mdfe.png` |
| 30, 33, 35, 36 | Permissões na tela e no servidor: leitura acompanha sem agir (e vê as chamadas, porque o cargo tem a auditoria); operador emite e encerra sem cancelar; sem sessão, recusado | sql §1; e2e `tms-mdfe-permissoes`, `tms-mdfe-cancelamento` | sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-permissoes/01-leitura.png` |
| D2 | Com o módulo desligado a seção some e o servidor recusa; o que está na Focus continua chegando | sql §12; e2e `tms-mdfe-permissoes` | sql, e2e-sim | ✅ 2026-12-31 | `tms-mdfe-permissoes/02-modulo-desligado.png` |
| Visual | Seção do MDF-e e conferência no celular de 390px e no tema escuro, sem rolagem lateral | e2e `tms-mdfe-terceiro`, `tms-mdfe-permissoes` | e2e-sim | ✅ 2026-12-31 | `tms-mdfe-terceiro/02-celular-conferencia.png`, `tms-mdfe-permissoes/03-escuro-mdfe.png`, `04-celular-mdfe.png` |
| 43 (parte) | Linha do tempo do MDF-e: envio, aviso, consulta, rejeição, arquivos, cancelamento pedido e recusado, encerramento pendente, agendado, pedido, recusado e feito | e2e `tms-mdfe-emissao-aviso`, `tms-mdfe-cancelamento`, `tms-mdfe-encerramento` | e2e-sim | ✅ 2026-12-31 | `tms-mdfe-emissao-aviso/02-linha-do-tempo.png` |
| 44 (parte) | Cada chamada à Focus com correlação, HTTP, tempo, resultado e o que foi e voltou | e2e `tms-mdfe-rejeicao`, `tms-mdfe-permissoes` | e2e-sim | ✅ 2026-12-31 | `tms-mdfe-permissoes/01-leitura.png` |
| Base | O resto do banco e do TMS continua igual; as Ondas 0 a 5 passam de novo | `stack.sh test-sql`; regressão E2E; `verify-all --build` | sql, e2e-sim, unit | ✅ 2026-12-31 (Onda 0 2 de 2, Onda 1 7 de 7 com dois testes ajustados ao D71, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11; `verify-all --build` 19 de 19) | `sql.txt`, `regressao-onda-0.txt` a `regressao-onda-5.txt`, `verify-all.txt` |
| U1 | Onda 6 publicada com o módulo desligado | `deploy-vps.ps1` e conferência só de leitura | vps (produção, sem ligar nada) | ✅ 2026-12-31 (`20261231-125147-5cb07bc`) | `vps.txt` |

### Observações do QA da Onda 6

- Sem o token de homologação da Focus NF da empresa piloto, o MDF-e real ainda não foi emitido.
  O simulador segue a documentação do MDF-e da Focus (rotas, situações, códigos da SEFAZ e
  arquivos). Confirmar na homologação real: o veículo de terceiro (D69), o tipo do emitente pelo
  CT-e (D66) e o pagamento com o componente 04 (D68).
- A revisão dos testes achou e corrigiu, antes da publicação: o banco do pagamento ficava pendente
  quando o último MDF-e autorizado era de carga própria (sem pagamento); agora vem do último que
  tem pagamento (D67). O CEP do descarregamento sai da NF-e quando o cadastro do destinatário não
  tem, e a conferência mostra essa fonte.
- O roteiro E2E esperava o CEP como pendência, um espaço depois de "Número:" no cartão e a
  consulta adiantada antes da SEFAZ do simulador responder; eram erros do teste, corrigidos sem
  mudar o produto.

## Onda 7 · liberação da viagem (demandas 37 a 40, parte de 43 e 44)

Rodada final de 2026-12-31, no código dos commits `08dcef3`, `373fe26`, `525a323` e
`c946761`:

- TMS, `npm run test:modules`: 297 de 297, com os 17 de `test-smartflow-release-module.ts`
  (`onda-7/unit.txt`).
- `stack.sh test-sql`: `smartflow_release.sql` inteiro (§1 a §10), e os testes do CIOT e do MDF-e
  passando pela exceção antes da Descarga; a única falha continua a de
  `financial_foundation_phase1.sql`, alheia ao SmartFlow (`onda-7/sql.txt`).
- E2E: 7 de 7 cenários, 303 verificações e nenhuma falha (`onda-7/summary.json`, `run.txt`), com o
  TMS, o App Motorista e o link do terceiro abertos ao mesmo tempo, cada um com o seu vídeo.

Os caminhos das evidências partem de `onda-7/`. Os critérios de aceite escritos no backlog
aparecem em negrito; as outras linhas são as regras de negócio e as decisões de cada demanda.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 37 | O pacote só sai com a NF-e aprovada e o CT-e, o CIOT e o MDF-e exigidos concluídos, com o DACTE e o DAMDFE guardados; antes disso a tela diz o que falta | unit "packageView: sem documentos, pronto, enviado, visto, confirmado e desatualizado"; sql §2, §3; e2e `tms-pacote-envio` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-pacote-envio/01-pacote-aguarda-mdfe.png` |
| 37 | **Apenas documentos da viagem correta são incluídos**: só os vigentes do próprio frete, na ordem DACTE, DAMDFE, CIOT (com o aviso da ANTT), NF-e aprovadas e anexos da operação; canhoto, comprovante e recibo ficam de fora | sql §3; e2e `tms-pacote-envio` | sql, e2e-sim | ✅ 2026-12-31 | `tms-pacote-envio/02-pacote-pronto.png` |
| 37 | **Pacote acessível no detalhe do frete**: seção "Liberação da viagem" com cada item abrindo o PDF por link assinado; o CIOT da IPEF mostra a instituição | e2e `tms-pacote-envio`, `tms-entrega-sem-app` | e2e-sim | ✅ 2026-12-31 | `tms-pacote-envio/04-pacote-enviado-v1.png`, `tms-entrega-sem-app/01-terceiro-pacote-pronto.png` |
| 37 | **Envio fica registrado**: versão, quem enviou, quando, canal (App Motorista ou expedição) e itens; evento na timeline; o frete passa para "CT-e enviado, aguardando motorista" | unit "enviar pacote: observacao longa nao chega ao banco e erro do banco vira texto", "timeline: eventos do pacote, da liberacao e da conciliacao"; sql §3; e2e `tms-pacote-envio`, `tms-entrega-sem-app` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-pacote-envio/03-pacote-enviar.png`, `04-pacote-enviado-v1.png` |
| 37 (D74) | Documento que entra, sai ou troca de arquivo deixa o pacote desatualizado; reenviar sem mudança é recusado; a versão nova substitui a anterior, que fica guardada | unit "packageView: ..."; sql §3, §4; e2e `tms-pacote-envio`, `app-motorista-pacote` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-pacote-envio/05-pacote-desatualizado.png`, `06-pacote-v2-e-anterior.png` |
| 38 | **Motorista consegue visualizar arquivos**: o App Motorista mostra o pacote na etapa CT-e / MDF-e, com a observação e o aviso da ANTT, e abre o DACTE e o DAMDFE em PDF sem sair do app | sql §4; e2e `app-motorista-pacote` | sql, e2e-sim | ✅ 2026-12-31 | `app-motorista-pacote/01-app-pacote-v2.png`, `02-app-documentos-abertos.png` |
| 38 | Somente documentos da operação ativa, com autenticação: outro motorista não lê o pacote nem os arquivos (a leitura do armazenamento é por pasta do frete) | sql §4; e2e `permissoes-e-desligado` | sql, e2e-sim | ✅ 2026-12-31 | `permissoes-e-desligado/03-app-aguardando-pacote.png` |
| 38 | **Expedição consegue saber que foram disponibilizados**: "Pacote visto", quantos arquivos o motorista abriu e o horário de cada abertura (timestamp) | unit "packageView: ..."; sql §4; e2e `app-motorista-pacote` | unit, sql, e2e-sim | ✅ 2026-12-31 | `app-motorista-pacote/03-tms-pacote-visto.png` |
| 38 | **Confirmação atualiza o SmartFlow quando exigida**: grava o horário e a versão, leva a viagem para Em rota e libera pela regra, com a origem App Motorista | sql §4; e2e `app-motorista-pacote` | sql, e2e-sim | ✅ 2026-12-31 | `app-motorista-pacote/06-app-em-rota.png`, `07-tms-viagem-liberada.png` |
| 38 (D75) | Pacote desatualizado não aceita confirmação: o app avisa no topo, desliga o botão e o banco recusa (`SMARTFLOW_PACKAGE_OUTDATED`); a versão nova chega sozinha (consulta a cada 10 segundos) | unit "mensagens da Onda 7 e o bloqueio da liberacao"; sql §4; e2e `app-motorista-pacote` | unit, sql, e2e-sim | ✅ 2026-12-31 | `app-motorista-pacote/04-app-pacote-desatualizado.png`, `05-app-pacote-v3.png` |
| 38 (D16) | Sem o App Motorista: a expedição registra a entrega com o canal, a data (nunca no futuro) e como o motorista confirmou; vale como confirmação e não se registra duas vezes | unit "deliveryProblem e overrideProblem conferem antes de chamar o banco", "registrar entrega e excecao conferem antes e mandam o que o banco espera"; sql §7; e2e `tms-entrega-sem-app` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-entrega-sem-app/03-registrar-entrega.png`, `04-entrega-registrada.png` |
| 39 | **Card não avança indevidamente**: o gatilho do veículo segura Em rota para entrega, Chegou ao destinatário e Descarga concluída vindos do quadro, do App Motorista, do link do terceiro e da troca de status | sql §2, §5, §6; e2e `tms-liberacao-bloqueio`, `app-motorista-pacote`, `tms-entrega-sem-app` | sql, e2e-sim | ✅ 2026-12-31 | `tms-liberacao-bloqueio/01-arrastar-bloqueado.png`, `tms-entrega-sem-app/02-link-terceiro-recusado.png` |
| 39 | **Usuário visualiza exatamente o motivo**: cada pendência com a sua mensagem; o quadro avisa "Viagem não liberada pelo SmartFlow. ..."; o App Motorista e o link do terceiro mostram o mesmo motivo | unit "quadro de fretes: o bloqueio da liberacao vira texto para a expedicao", "releaseView: bloqueada, pronta, liberada e liberada por excecao"; e2e `tms-liberacao-bloqueio`, `app-motorista-pacote`, `tms-entrega-sem-app` | unit, e2e-sim | ✅ 2026-12-31 | `tms-liberacao-bloqueio/01-arrastar-bloqueado.png`, `tms-entrega-sem-app/02-link-terceiro-recusado.png` |
| 39 | Regras: CT-e, CIOT ou MDF-e ausente, em processamento ou rejeitado bloqueia; MDF-e encerrado bloqueia; NF-e pendente, em conferência ou reprovada bloqueia; pacote não enviado, desatualizado ou sem confirmação bloqueia; CIOT em contingência é só aviso | unit "releaseView: ..."; sql §2, §4, §6 | unit, sql | ✅ 2026-12-31 | `sql.txt`, `unit.txt` |
| 39 | **Exceção exige permissão e motivo**: só dona e administrador, com motivo de 15 a 500 caracteres e a ciência; operador e gestor não veem o botão e o banco recusa | unit "deliveryProblem e overrideProblem conferem antes de chamar o banco", "tripActions: enviar, reenviar, registrar entrega, excecao e conciliacao"; sql §6; e2e `tms-liberacao-bloqueio` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-liberacao-bloqueio/02-operador-sem-excecao.png`, `03-dona-autoriza-excecao.png` |
| 39 (D76) | A exceção vale 4 horas, uma vez, e só para as pendências daquele momento; a saída fica "liberada com exceção", com quem autorizou e a origem na timeline | unit "excecao cobre so as pendencias da autorizacao"; sql §6; e2e `tms-liberacao-bloqueio` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-liberacao-bloqueio/04-excecao-autorizada.png`, `05-liberada-com-excecao.png` |
| 39 | Voltar da Descarga para uma etapa da viagem tira a liberação, e a nova saída passa de novo pela regra | sql §5; e2e `tms-liberacao-bloqueio` | sql, e2e-sim | ✅ 2026-12-31 | `tms-liberacao-bloqueio/06-bloqueada-de-novo.png` |
| 39 (D14) | Movimentação manual com o SmartFlow ligado: o CT-e emitido ou dispensado pelo SmartFlow vale como o anexo do CT-e | unit "movimentacao manual com o SmartFlow: o CT-e emitido ou dispensado vale como o anexo"; e2e `tms-entrega-sem-app` | unit, e2e-sim | ✅ 2026-12-31 | `tms-entrega-sem-app/05-terceiro-liberado.png` |
| 40 | Usuário abre a conciliação, escolhe a microetapa e informa a fonte, a data e a hora (nunca no futuro nem antes do frete) e o motivo; a tela só oferece as microetapas possíveis | unit "reconcileProblem: fonte, data, motivo, mudanca real e anexo para dispensar documento oficial"; sql §8; e2e `tms-conciliacao` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-conciliacao/01-conciliar-dispensa-mdfe.png` |
| 40 | Anexa documentos quando necessário: dispensar CT-e, CIOT ou MDF-e pede o comprovante, guardado na pasta do frete; o anexo some se o banco recusar | unit "conciliacao: sobe o anexo, chama o banco e apaga o anexo se o banco recusar", "reconciliationChange e o caminho do anexo da conciliacao"; sql §8; e2e `tms-conciliacao` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tms-conciliacao/02-conciliacao-registrada.png` |
| 40 | **Alteração fica auditada** e **o histórico mostra o estado anterior e o novo**, com a fonte, o motivo, quem registrou e quando; o registro não pode ser alterado nem apagado | sql §8; e2e `tms-conciliacao` | sql, e2e-sim | ✅ 2026-12-31 | `tms-conciliacao/02-conciliacao-registrada.png`, `03-motorista-confirmou-por-telefone.png` |
| 40 | **Documentos oficiais continuam dependendo das integrações**: conciliar CT-e, CIOT, MDF-e ou NF-e é recusado pelo banco; a divergência pede uma consulta à integração e o status não muda | sql §8; e2e `tms-conciliacao` | sql, e2e-sim | ✅ 2026-12-31 | `tms-conciliacao/04-conciliar-consulta-cte.png`, `05-divergencia-consultada.png` |
| 40 | A confirmação do motorista por telefone entra como conciliação e vale para a liberação | sql §8; e2e `tms-conciliacao` | sql, e2e-sim | ✅ 2026-12-31 | `tms-conciliacao/03-motorista-confirmou-por-telefone.png` |
| 37 a 40 | Permissões na tela e no banco: leitura acompanha sem agir; operador envia, registra a entrega e não autoriza exceção nem concilia; gestor concilia e não autoriza exceção | sql §1, §6, §8; e2e `permissoes-e-desligado`, `tms-liberacao-bloqueio` | sql, e2e-sim | ✅ 2026-12-31 | `permissoes-e-desligado/01-leitura-sem-acoes.png`, `02-operador-acoes.png` |
| D2 | Com o módulo desligado: a seção some, o App Motorista volta ao fluxo antigo, a regra não age e as funções recusam | sql §1; e2e `permissoes-e-desligado` | sql, e2e-sim | ✅ 2026-12-31 | `permissoes-e-desligado/04-tms-desligado.png`, `05-app-desligado.png` |
| Visual | Liberação, pacote, exceção e conciliações no celular de 390px e no tema escuro, sem rolagem lateral; App Motorista no tema escuro | e2e `celular-e-tema-escuro` | e2e-sim | ✅ 2026-12-31 | `celular-e-tema-escuro/01-celular-liberacao.png` a `05-app-escuro-pacote.png` |
| 43 (parte) | Linha do tempo: pacote enviado, substituído, visto, entregue; motorista confirmou; viagem liberada, exceção autorizada, liberada com exceção; conciliação registrada | unit "timeline: eventos do pacote, da liberacao e da conciliacao"; e2e `tms-pacote-envio`, `app-motorista-pacote`, `tms-liberacao-bloqueio`, `tms-entrega-sem-app` | unit, e2e-sim | ✅ 2026-12-31 | `tms-liberacao-bloqueio/05-liberada-com-excecao.png` |
| Base | O resto do banco e do TMS continua igual; as Ondas 0 a 6 passam de novo com a regra de liberação | `stack.sh test-sql`; regressão E2E; `verify-all --build` | sql, e2e-sim, unit | ✅ 2026-12-31 (Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11, Onda 6 11 de 11; os cenários das Ondas 1, 5 e 6 que levam o caminhão para a Descarga passam pela exceção, D76; `verify-all --build` 19 de 19) | `sql.txt`, `regressao-onda-0.txt` a `regressao-onda-6.txt`, `verify-all.txt` |
| U1 | Onda 7 publicada com o módulo desligado | `deploy-vps.ps1` e conferência só de leitura | vps (produção, sem ligar nada) | ✅ 2026-12-31 (`20261231-153630-c946761`) | `vps.txt` |

### Observações do QA da Onda 7

- A revisão das telas gravadas achou e corrigiu dois defeitos antes da publicação:
  - o app aceitava confirmar a versão 2 já desatualizada e mostrava "Recebido" enquanto a viagem
    continuava segurada. Agora o banco recusa (`SMARTFLOW_PACKAGE_OUTDATED`), e o app avisa no
    topo do pacote e desliga o botão (D75);
  - ao abrir um documento no App Motorista o próprio app saía para o PDF, porque `window.open`
    com `noopener` sempre devolve vazio. Agora a aba nova abre sem vínculo com o app.
- O mesmo defeito do `noopener` existia nas telas antigas do App Motorista, fora do SmartFlow
  (`DocsScreen.tsx` e `TripScreen.tsx`, na abertura de documentos do motorista). Foi corrigido
  depois da Onda 8, a pedido do dono, em 2026-12-31:
  - as três telas usam agora a mesma função, `frotak-motorista/src/lib/openDocument.ts`;
  - o cenário `permissoes-e-desligado` ganhou um passo: com o SmartFlow desligado, a Ana abre o
    CT-e na tela antiga e o arquivo na aba Docs, e continua no app;
  - no código antigo, esse passo falha: a tela do app vira o PDF
    (`smartflow-qa/onda-7-prova-codigo-antigo`);
  - com a correção, a Onda 7 passa em 7 de 7 cenários, com 309 verificações, e a Onda 8 em 8 de 8;
  - lint e build do App Motorista passam.
- Com o SmartFlow ligado, fretes que já estão em Documentação com o CT-e do fluxo antigo ficam
  segurados pela regra até o pacote sair ou a exceção ser autorizada. Isso precisa entrar no
  roteiro da ativação controlada (demanda 46).

## Onda 8 · grupo, tiro longo, histórico, monitoramento e ativação (demandas 41 a 46)

Rodada final de 2026-12-31, no código dos commits `324c546` e `20c916e`:

- TMS, `npm run test:modules`: 305 de 305 (`onda-8/tms-modulos.txt`). Central,
  `test:smartflow-operations`: 11 de 11. Agente da VPS: 25 de 25 (`onda-8/agente.txt`).
- `stack.sh test-sql`: `smartflow_operations.sql` inteiro (§1 a §13) e os outros testes do SmartFlow passando no banco recriado do zero e também com os dados que o E2E deixa (`sql-com-dados-do-e2e.txt`); a única falha continua a de `financial_foundation_phase1.sql`, alheia ao SmartFlow (`onda-8/sql.txt`).
- E2E: 8 de 8 cenários, 313 verificações e nenhuma falha (`onda-8/summary.json`,
  `execucao-onda-8.txt`), com o TMS, o Central, o usuário de consulta e o App Motorista abertos ao
  mesmo tempo, cada um com o seu vídeo. Os fretes da onda nascem pela tela (grupo, tiro longo e
  frete individual); a queda da Focus NF é de verdade para o TMS (o simulador responde 503 a tudo).

Os caminhos das evidências partem de `onda-8/`. Os critérios de aceite escritos no backlog
aparecem em negrito; as outras linhas são as regras de negócio e as decisões de cada demanda.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| 41 | A criação em grupo pela tela faz um frete para cada caminhão, cada um com o seu SmartFlow e os mesmos dados comerciais | sql §5; e2e `grupo-isolamento` | sql, e2e-sim | ✅ 2026-12-31 | `grupo-isolamento/01-criar-frete-em-grupo.png` |
| 41 | **Documento de um caminhão não aparece no outro**: a NF-e aprovada no GRP1G11 é recusada no GRP2G22 com a placa do outro caminhão; a chave fica em um frete só | sql §5; e2e `grupo-isolamento` | sql, e2e-sim | ✅ 2026-12-31 | `grupo-isolamento/02-grp1-nfe-aprovada.png`, `03-grp2-nfe-repetida.png` |
| 41 | **Rejeição em um caminhão não afeta o outro**: a NF-e 8102 reprovada no GRP2G22, a do GRP1G11 continua aprovada, cada frete com o seu microstatus; a 8103 entra no lugar e é aprovada | e2e `grupo-isolamento` | e2e-sim | ✅ 2026-12-31 | `grupo-isolamento/04-grp2-nfe-reprovada.png`, `05-grp2-nfe-aprovada.png` |
| 41 | **Cada frete tem o seu histórico**, sem evento do outro (banco e tela) | e2e `grupo-isolamento` | e2e-sim | ✅ 2026-12-31 | `grupo-isolamento/06-grp2-historico.png` |
| 41 (D78) | O frete do documento não muda depois de gravado e a referência é única no cliente | sql §5; e2e `grupo-isolamento` | sql, e2e-sim | ✅ 2026-12-31 | `grupo-isolamento/result.json` |
| 42 | O tiro longo criado pela tela vira um frete por trecho, no mesmo ciclo, com o trecho 1 em andamento e os outros na fila | sql §6; e2e `tiro-longo-sequencia` | sql, e2e-sim | ✅ 2026-12-31 | `tiro-longo-sequencia/01-criar-tiro-longo.png` |
| 42 | **O painel mostra em que trecho a viagem está**: "Tiro longo · trecho 1 de 3", cada trecho com a rota, a situação e os documentos | unit "tiro longo: trecho atual, rota e documentos de cada trecho (42)"; sql §6; e2e `tiro-longo-sequencia` | unit, sql, e2e-sim | ✅ 2026-12-31 | `tiro-longo-sequencia/02-tiro-longo-trecho-1.png` |
| 42 | **Os documentos de cada trecho ficam separados**: a NF-e do trecho 1 aparece só nele, sem recarregar | sql §6; e2e `tiro-longo-sequencia` | sql, e2e-sim | ✅ 2026-12-31 | `tiro-longo-sequencia/03-tiro-longo-nfe-no-trecho-1.png` |
| 42 | **O trecho seguinte começa do zero**: concluído o trecho 1, o trecho 2 vira o frete do caminhão, sem documento, e o painel mostra "1 de 3 trechos concluídos" | sql §6; e2e `tiro-longo-sequencia` | sql, e2e-sim | ✅ 2026-12-31 | `tiro-longo-sequencia/04-tiro-longo-trecho-2.png` |
| 43 | **O histórico filtra por documento** (NF-e, CT-e, CIOT, MDF-e e Frete), com a contagem de cada um igual à do banco | unit "timeline: filtro por documento com contagem (D80)"; e2e `historico-auditoria` | unit, e2e-sim | ✅ 2026-12-31 | `historico-auditoria/01-historico-todos.png`, `03-historico-frete.png` |
| 43 | Cada evento mostra o documento, o antes e o depois, a integração e quem fez | e2e `historico-auditoria` | e2e-sim | ✅ 2026-12-31 | `historico-auditoria/02-historico-cte.png` |
| 43 | A correlação do evento é a mesma da chamada à Focus NF, e o suporte acha o frete por ela no Central | e2e `historico-auditoria` | e2e-sim | ✅ 2026-12-31 | `historico-auditoria/04-central-correlacao-do-historico.png` |
| 43 | **Ninguém altera ou apaga o histórico**, nem o dono nem o acesso direto ao banco | sql (Onda 1 §9); e2e `historico-auditoria` | sql, e2e-sim | ✅ 2026-12-31 | `historico-auditoria/result.json` |
| 44 | **Métricas por fornecedor e operação**: chamadas, sucesso, recusa, erro técnico e tempo (mediana, p95, máximo) em 24 horas ou 7 dias, sem corpo de resposta nem segredo | sql §9; e2e `monitoramento-central` | sql, e2e-sim | ✅ 2026-12-31 | `monitoramento-central/01-monitoramento-focus-fora.png` |
| 44 | **Alerta quando a integração falha**: com a Focus fora do ar, o CT-e fica em processamento sem emitir de novo e três erros técnicos seguidos abrem um alerta só, com o fornecedor, a placa e o último erro | sql §7; e2e `focus-fora-alerta` | sql, e2e-sim | ✅ 2026-12-31 | `focus-fora-alerta/02-cte-sem-resposta.png`, `monitoramento-central/01-monitoramento-focus-fora.png` |
| 44 | **O dono é avisado**: notificação no TMS (sino e lista) com a placa, o motivo e o link para a Central de Fretes | sql §7; e2e `focus-fora-alerta` | sql, e2e-sim | ✅ 2026-12-31 | `focus-fora-alerta/03-notificacao-alerta.png` |
| 44 | **Falhas ligadas ao frete**: as falhas recentes mostram HTTP, referência e correlação, e "Rastrear" traz o frete, os documentos e as chamadas; a busca também acha pela placa e pela referência | sql §10; e2e `monitoramento-central` | sql, e2e-sim | ✅ 2026-12-31 | `monitoramento-central/02-rastrear-correlacao.png` |
| 44 | A Focus volta: a consulta mostra que o envio não chegou, o envio de novo autoriza o mesmo CT-e e o alerta fecha sozinho | sql §7; e2e `monitoramento-central` | sql, e2e-sim | ✅ 2026-12-31 | `monitoramento-central/05-cte-envio-nao-chegou.png` a `07-alerta-fechado-sozinho.png` |
| 44 | Documento parado em processamento abre alerta; encerrar à mão fica na auditoria do Central e a varredura não reabre o mesmo problema | sql §8, §11; e2e `monitoramento-central` | sql, e2e-sim | ✅ 2026-12-31 | `monitoramento-central/08-alerta-documento-parado.png`, `09-alerta-encerrado-a-mao.png` |
| 44 | O usuário de consulta do Central vê o monitoramento, mas não encerra alerta nem liga ou desliga | unit "ligar: só operador, com o TMS, sem pendência; auditoria antes de mudar"; e2e `monitoramento-central` | unit, e2e-sim | ✅ 2026-12-31 | `monitoramento-central/04-consulta-sem-acoes.png` |
| 45 | Ponta a ponta no ambiente simulado: NF-e, CT-e (depois da queda), CIOT na ANTT, MDF-e, pacote, confirmação no App Motorista e viagem liberada pela regra; o Central rastreia tudo | e2e `focus-fora-alerta`, `monitoramento-central`, `ponta-a-ponta` | e2e-sim | ✅ 2026-12-31 | `ponta-a-ponta/01-ciot-conferencia.png` a `11-monitoramento-depois.png` |
| 45 | **Homologação real com a empresa piloto** (Focus NF e ANTT de homologação, certificado A1 dela) | — | homologação real | ⛔ depende do token da Focus, do certificado A1, do acesso à ANTT com o IP liberado e do gerador oficial do CIOT | — |
| 46 | **A ativação é só pelo Central, conferida**: o interruptor comum do módulo fica bloqueado e manda para a aba Fiscal | unit "painel de módulos: o SmartFlow não liga por lá, mas desliga"; e2e `ativacao-controlada` | unit, e2e-sim | ✅ 2026-12-31 | `ativacao-controlada/05-modulos-ativacao-na-aba-fiscal.png` |
| 46 | **Desligar é o caminho de volta**: nada é apagado, cada frete acompanhado recebe o aviso na timeline (autor "Equipe FrotaK") e o Central registra quem desligou | sql §12; e2e `ativacao-controlada` | sql, e2e-sim | ✅ 2026-12-31 | `ativacao-controlada/03-desligar-confirmacao.png`, `04-desligado.png`, `11-detalhe-fluxo-antigo.png` |
| 46 | Sem a Focus NF ativa o SmartFlow não liga (tela e banco) | sql §2; e2e `ativacao-controlada` | sql, e2e-sim | ✅ 2026-12-31 | `ativacao-controlada/06-ativacao-bloqueada-focus.png` |
| 46 | Antes de ligar, a tela lista os fretes em andamento que terminam no fluxo antigo; o trecho de tiro longo na fila não entra | sql §3; e2e `ativacao-controlada` | sql, e2e-sim | ✅ 2026-12-31 | `ativacao-controlada/07-ativacao-pronta.png`, `08-ligar-confirmacao.png` |
| 46 | Ligar marca só os fretes em andamento sem documento do SmartFlow, com o evento na timeline e a auditoria no Central | sql §3, §12; e2e `ativacao-controlada` | sql, e2e-sim | ✅ 2026-12-31 | `ativacao-controlada/09-ligado-com-fluxo-antigo.png` |
| 46 | O frete no fluxo antigo mostra o selo e o aviso; o banco recusa CT-e pelo SmartFlow nele; o tiro longo mostra o trecho seguinte já no SmartFlow | sql §4; e2e `ativacao-controlada` | sql, e2e-sim | ✅ 2026-12-31 | `ativacao-controlada/10-quadro-fluxo-antigo.png`, `11-detalhe-fluxo-antigo.png`, `12-tiro-longo-fluxo-antigo.png` |
| 46 | **Ativação do primeiro cliente em produção** | — | produção | ⛔ depende do dono escolher o cliente e da homologação real (45) | — |
| Visual | Histórico filtrado, tiro longo e fluxo antigo no celular de 390px e no tema escuro, sem rolagem lateral; Central (ativação e monitoramento) no celular e no tema escuro | e2e `celular-e-tema-escuro` | e2e-sim | ✅ 2026-12-31 | `celular-e-tema-escuro/01-celular-historico.png` a `07-central-escuro-monitoramento.png` |
| Base | O resto do banco, do TMS e do Central continua igual; as Ondas 0 a 7 passam de novo | `stack.sh test-sql`; regressão E2E; `verify-all --build` | sql, e2e-sim, unit | ✅ 2026-12-31 (Onda 0 2 de 2, Onda 1 7 de 7, Onda 2 8 de 8, Onda 3 7 de 7, Onda 4 10 de 10, Onda 5 11 de 11, Onda 6 11 de 11, Onda 7 7 de 7; `verify-all --build` 22 de 22) | `sql.txt`, `regressao/`, `verify-all.txt` |
| U1 | Onda 8 publicada com o módulo desligado | `deploy-vps.ps1` e conferência só de leitura | vps (produção, sem ligar nada) | ✅ 2026-12-31 (`20261231-184641-20c916e`) | `vps.txt` |

### Observações do QA da Onda 8

- A revisão dos testes achou e corrigiu, antes da publicação:
  - o encerramento à mão de um alerta de varredura seria reaberto na rodada seguinte, avisando o
    dono de novo a cada 5 minutos. Agora a varredura respeita o encerramento (D81);
  - a timeline do cliente mostraria o e-mail de quem da equipe FrotaK desligou o SmartFlow. Agora
    mostra "Equipe FrotaK"; o e-mail fica só na auditoria do Central (D82);
  - o painel do trecho de tiro longo no fluxo antigo escondia a sequência. Agora mostra, com os
    trechos seguintes no SmartFlow (D83);
  - a aba Fiscal repetia a contagem do fluxo antigo com "frete(s)". Agora o resumo diz que os
    fretes novos seguem o SmartFlow e a contagem fica só na linha da ativação.
- O frete criado pela tela sem prazo de pagamento pede "À vista ou a prazo" no CIOT e no MDF-e
  (pendência com "Preencher"). É o comportamento esperado: o roteiro escolhe "À vista".
- Para o frete novo chegar à documentação, o operador arrasta o card para "Aguardando CT-e/MDF-e"
  com a conciliação manual (ou o motorista avança pelo App Motorista). Só depois disso o CT-e, o
  CIOT e o MDF-e aparecem no detalhe (D27).
