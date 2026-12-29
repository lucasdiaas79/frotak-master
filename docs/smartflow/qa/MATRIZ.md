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
