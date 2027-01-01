# SmartFlow documental · decisões

Cada decisão tem data, motivo e onde ela aparece no código. Quando uma decisão mudar, a antiga
fica riscada com a data da mudança.

## Decisões do usuário (2026-12-28)

- **U1. Publicação por onda.** Cada onda vai para a VPS assim que passa nos testes, com o módulo
  desligado em todos os clientes.
- **U2. CIOT de terceiro registrado à mão.** Em frete com TAC, ETC equiparada (até três veículos)
  ou CTC, a ANTT não aceita CIOT direto da transportadora: ele sai por uma instituição de pagamento
  (IPEF). O operador informa o CIOT da IPEF e anexa o comprovante; a FrotaK valida o formato, usa
  no MDF-e e audita. O CIOT direto na ANTT fica para a frota própria elegível.
- **U3. Cliente de homologação.** A homologação real e os testes de tela no servidor rodam num
  cliente novo, `homologacao`, criado pelo Central, sem dado real.
- **U4. Simuladores primeiro.** O usuário vai providenciar a empresa piloto (transportadora com
  mais de três veículos), o token de homologação da Focus NF e o certificado A1 com acesso à
  homologação da ANTT. Até lá, os testes rodam em simuladores fiéis à documentação oficial.

## Decisões de arquitetura

- **D1. Módulo próprio `smartflow_docs`, opcional e desligado.** O módulo `cte_issuance` já está
  ligado na JO Transportes, na Central de Transportes e na demonstração (consulta de 2026-12-28);
  usá-lo ligaria o fluxo novo nesses clientes. `smartflow_docs` entra em `OPT_IN_MODULES` e no
  catálogo do Central, e começa desligado em todos, como o App Motorista.
- **D2. Desligado = TMS de hoje.** Sem o módulo, nenhuma tela, regra ou bloqueio novo aparece. O
  banco recusa as funções novas com `MODULE_DISABLED:smartflow_docs`. Desligar depois do uso não
  apaga nada: documentos, eventos e arquivos continuam no histórico do frete.
- **D3. Classificação do frete (`fleet_type`).** Frota própria só quando cavalo, motorista e todos
  os implementos são próprios; qualquer item de terceiro faz o frete ser `terceiro`. A
  classificação é gravada no frete e no histórico quando o frete nasce. Trocar exige ação com
  permissão e motivo, registrada na timeline; arrastar card nunca troca. A coluna `ownership` de
  hoje continua com o mesmo significado, para a rentabilidade por frota não mudar. Enquanto nada
  foi enviado, a classificação automática acompanha os cadastros; no primeiro envio de CT-e, CIOT
  ou MDF-e (mesmo que depois rejeitado) e no encerramento do frete ela trava, e o painel diz por
  quê. Depois disso só a reclassificação troca, e o diálogo avisa que os documentos já enviados não
  mudam (`fleet_type_locked`, `FLEET_TYPE_LOCK_HINT`).
- **D4. Documentação por cima das etapas atuais.** A macroetapa Documentação junta "carregado,
  aguardando NF-e", "NF-e em conferência", "NF-e aprovada" e "aguardando confirmação do
  motorista". As etapas internas (`freight_stage`) continuam as mesmas, e o microstatus é uma
  camada nova; o app do motorista, o link do terceiro e os relatórios seguem funcionando.
- **D5. Microstatus derivado dos documentos.** O microstatus sai de uma função determinística sobre
  o estado dos documentos do frete, com precedência fixa (rejeição antes de processamento, que
  vem antes de pendência). Ele fica gravado no frete para o Kanban ler rápido, e cada mudança vira
  evento na timeline.
- **D6. Documentos, tentativas e eventos.** Três tabelas: o documento (estado atual, chave,
  protocolo, arquivos), as tentativas de envio (o que foi enviado e o que voltou, uma linha por
  tentativa) e os eventos (somente inclusão; gatilho bloqueia alteração e exclusão). Dado comum
  da operação fica no frete e nos cadastros; o documento guarda só o que foi enviado, para provar
  o que saiu.
- **D7. Integrações no servidor do TMS.** As chamadas à Focus NF e à ANTT rodam em rotas
  `/api/smartflow/*` do TMS, com a conexão do próprio cliente. Tokens e certificado ficam em
  `workspace_integration_credentials` (só `service_role`); a configuração sem segredo fica em
  `workspace_integrations` e é editada pelo Central. O navegador nunca recebe segredo.
- **D8. Referência única e sem duplicidade.** Cada documento tem uma referência determinística (só
  letras e números). Uma trava por frete e tipo de documento no banco impede dois envios ao mesmo
  tempo. Resposta 409 da Focus vira consulta, nunca nova emissão.
- **D9. Webhook é aviso; consulta é a verdade.** O webhook da Focus chega com um segredo próprio do
  cliente no cabeçalho, comparado em tempo constante. Antes de aplicar, o servidor consulta o
  documento na Focus e usa a resposta oficial. Cada evento tem chave única, então aviso repetido
  não repete ação.
- **D10. Consulta de recuperação.** O agente da VPS chama `/api/smartflow/sync` a cada minuto,
  mas só documentos vencidos são consultados, com espera crescente de 1 a 30 minutos. O operador
  tem o botão "Consultar agora", com limite de frequência.
- **D11. Arquivos no armazenamento do cliente.** XML, DACTE e DAMDFE são copiados para o bucket
  privado do cliente, com hash, e abertos por link assinado de curta duração.
- **D12. CIOT direto pelo DCS PEF v1.1.** REST com JSON e TLS mútuo com o certificado A1 do CNPJ
  da ETC. Elegível: ETC com mais de três veículos no RNTRC, sem TAC subcontratado, frete de frota
  própria. Fora disso, U2.
- **D13. Piso mínimo versionado.** Coeficientes da ANTT em tabela com vigência e norma de origem;
  cada cálculo guarda a versão usada e pode ser refeito. A ANTT valida de novo no envio.
- **D14. Liberação garantida no banco.** Toda função que leva o frete para Descarga (movimentação
  manual, app do motorista, link do terceiro, troca de status) passa pela mesma verificação, ativa
  só com o módulo. Exceção exige permissão, motivo e fica na timeline.
- **D15. Conciliação não cria documento oficial.** A conciliação ajusta a microetapa com fonte,
  data e hora, motivo e anexo. Ela nunca grava CT-e, CIOT ou MDF-e autorizado; esses estados só
  vêm das integrações ou do registro identificado de U2.
- **D16. Pacote do motorista.** Só documentos do frete ativo do motorista. Envio e confirmação
  registram horário. O motorista vê no App Motorista (módulo `driver_app`). Sem o app, a expedição
  registra a entrega com fonte e motivo.
- **D17. Simuladores no contrato oficial.** Simuladores locais da Focus NF e da ANTT seguem as
  rotas, códigos e formatos documentados e cobrem todos os cenários da demanda 45 (rejeições,
  webhook perdido, duplicidade, ANTT fora do ar). Quando houver credenciais, o mesmo roteiro roda
  na homologação real. O relatório de QA diz o que rodou onde.
- **D18. Evidências fora do Git.** Vídeos, prints e logs de teste ficam em
  `C:\Users\vinic\Desktop\frotak\smartflow-qa\`. O relatório final é publicado como página com
  link.
- **D19. Clean architecture.** Módulo `frotak-tms/src/modules/smartflow-docs/` em camadas
  (`domain` puro, `application` com portas, `infrastructure` com adaptadores, `api` com as rotas,
  `ui` com as telas). Mapeadores e regras ficam no `domain`, testáveis sem banco.

## Decisões da Onda 1 (2026-12-28)

- **D20. O card mostra a próxima pendência; o que já saiu aparece por documento.** O microstatus
  do frete é o que falta fazer agora, como o TMS de hoje faz ("Aguardando CTE" depois da nota
  aprovada). Os 17 status do backlog (demanda 03) aparecem assim:

  | Status do backlog | Onde aparece |
  |---|---|
  | NF-e recebida, NF-e em conferência, NF-e reprovada | microstatus do frete (card, tabela, detalhe) |
  | CT-e pendente, CT-e processando, CT-e rejeitado | microstatus do frete |
  | CIOT pendente, CIOT rejeitado | microstatus do frete |
  | MDF-e pendente, MDF-e processando, MDF-e rejeitado | microstatus do frete |
  | Aguardando confirmação do motorista, Documentação concluída | microstatus do frete |
  | NF-e aprovada, CT-e autorizado, CIOT gerado, MDF-e autorizado | status do documento: ponto da frente no card ("NF-e: Aprovada"), cartão da frente no detalhe e evento na timeline; o microstatus passa para a pendência seguinte |

  Dois microstatus a mais: "Aguardando NF-e" (carregado, sem nota) e "CIOT processando" (enviado
  à ANTT, sem resposta). Código: `private.smartflow_compute_doc_state` e
  `domain/microstatus.ts`. O selo do card cabe numa linha da coluna do desktop (até 22 letras,
  conferido no teste); por isso "Aguardando confirmação do motorista" vira "Confirmação pendente"
  no card, com a bolinha do motorista em destaque, e o detalhe e a tabela mostram o texto completo.
- **D21. Acesso lido por espaço de trabalho.** `get_smartflow_access(workspace)` devolve se o
  módulo está ligado e as permissões do usuário naquele espaço. A tela esconde o que o perfil não
  pode (Reclassificar, documentos e timeline); o banco confere de novo em cada função. A tela
  revalida a cada minuto e na volta do foco, como o menu do app.
- **D22. Perfil de quadro "documentation".** Com o módulo ligado, a coluna "Aguardando
  CT-e/MDF-e" vira "Documentação" e recebe também "carregado, aguardando nota" e "nota em
  conferência" (D4). Continuam cinco colunas, sem coluna de CT-e, CIOT ou MDF-e. A conciliação
  manual usa o mesmo perfil para dizer em que coluna cada microetapa cai. Código:
  `fleet-core/domain/freightWorkflow.ts` (`freightMacroStagesFor`).
- **D23. Duas visões, no endereço e lembradas.** Frota própria e Terceiros são abas no topo da
  Central de Fretes, com `?frota=propria|terceiros` no endereço e a última escolha guardada no
  navegador. Busca e filtros contam as duas visões: quando o resultado está na outra, um aviso diz
  quantos e leva até lá. Veículo sem frete cai na visão pela composição (cavalo, motorista e
  implementos).
- **D24. Ordem da timeline até o microssegundo.** Eventos gravam `clock_timestamp()`, então a nota
  aprovada vem antes do microstatus que ela causou, mesmo na mesma transação. A tela ordena pelo
  instante com microssegundos (`eventInstant`), porque `Date.parse` corta em milissegundos.
- **D25. Identificadores no detalhe (demanda 04).** Cada frente mostra número e série, chave em
  blocos de quatro, protocolo, datas de emissão, autorização, encerramento e cancelamento,
  arquivos guardados, fornecedor e ambiente, número de tentativas, referência interna e o último
  erro com o código. O documento aponta o frete e não copia veículo, motorista, remetente ou valor.
  "Emitido em" só aparece para o CT-e, CIOT ou MDF-e que chegou a valer (autorizado ou gerado,
  mesmo que depois encerrado ou cancelado); em processamento, contingência, rejeitado ou denegado
  a data é a do envio ("Enviado em"), e pendente não mostra data. A NF-e já chega emitida pelo
  remetente (`issuedAtLabel`; o teste cobre toda situação aceita pelo banco).
- **D26. CT-e anexado à mão não conta como emitido.** Pela D15, o PDF de CT-e/MDF-e anexado no
  fluxo de hoje não vira CT-e autorizado no SmartFlow. Com o módulo ligado, o frete fica em "CT-e
  pendente" até a emissão pela Focus NF (Onda 4). Como o módulo segue desligado nos clientes
  reais (U1), isso só aparece no cliente de homologação.
- **D27. O microstatus nasce na entrada da coluna Documentação.** Segue o fluxo da demanda 03 ("o
  frete entra em Documentação; o sistema atribui o microstatus"). O frete nasce só classificado
  (evento "Frete classificado"). A Documentação começa quando a etapa do veículo chega a
  "carregado, aguardando nota" ou além, ou quando chega o primeiro documento fiscal: o banco
  grava `doc_started_at`, o evento "Documentação iniciada" e o primeiro microstatus, nessa ordem.
  Antes disso o card e a tabela mostram a situação operacional, a busca ignora o microstatus e o
  detalhe mostra "Aguardando carregamento". Se o frete voltar para Carregamento, o início
  continua registrado e a tela volta a esconder o microstatus. Código:
  `private.smartflow_doc_stage_started`, gatilho `vehicles_smartflow_stage`,
  `macroStageReachedDocumentation` e `docPanelView`; o teste do fluxo confere que banco e tela
  usam as mesmas etapas.

## Decisões da Onda 2 (2026-12-29)

- **D28. A configuração fiscal mora na ficha do cliente, no Central.** A aba Fiscal de
  `/clientes/<slug>` reúne a empresa emitente, a Focus NF e a ANTT. Só a equipe FrotaK com papel
  `super_admin` ou `operations` grava, testa e ativa; `support` e `read_only` só consultam, sem
  campo de token ou certificado. Tudo fica no banco do cliente (`smartflow_fiscal_settings` e
  `workspace_integrations`, por espaço de trabalho), gravado pelas funções
  `smartflow_admin_*`, que só a service role chama: no banco único direto, nas VPS pelo agente
  (`/clients/<slug>/smartflow`). O TMS lê a empresa emitente e a situação das integrações, nunca a
  credencial. A configuração vale com o módulo desligado e passa a ser usada quando ele liga.
- **D29. Segredo cifrado no servidor do Central, preso ao cliente.** Token da Focus e certificado
  A1 (certificado, cadeia e chave em PEM) são cifrados com AES-256-GCM pela chave
  `SMARTFLOW_SECRETS_KEY` do servidor do Central (32 bytes, fora do Git e do banco). O envelope
  `{v, alg, kid, iv, tag, data}` usa como dado adicional `<cliente>:<fornecedor>:<chave>`: um
  envelope copiado para outro cliente ou outro campo não abre. O banco confere o formato do
  envelope e recusa texto aberto. A senha do PFX só abre o arquivo na hora e não é guardada. Nada
  disso volta para a tela, entra na auditoria ou aparece em log; a auditoria guarda só o que mudou,
  a impressão digital, a validade e o CNPJ do certificado.
- **D30. Homologação e produção separadas.** Cada ambiente tem seu token (`token_homologacao`,
  `token_producao`) e seu teste. A integração emite só no ambiente escolhido e só fica ativa com
  teste aprovado nele. Trocar para produção pede confirmação; ao trocar, sem teste aprovado no
  ambiente novo, a integração volta para inativa. Trocar o token, o certificado ou o endereço apaga
  o teste daquele ambiente (o certificado apaga os dois).
- **D31. Teste da Focus sem efeito.** O teste consulta uma referência que não existe, no CT-e e no
  MDF-e. 404 `nao_encontrado` prova o token e o documento liberado; 401 é token recusado; 422
  `permissao_negada` diz qual documento falta habilitar na Focus. Nada é emitido nem cobrado.
- **D32. Certificado conferido no servidor; o teste da ANTT decide o CIOT direto.** O Central só
  grava o A1 que abre com a senha, está na validade, é da ICP-Brasil, permite autenticação de
  cliente e traz o e-CNPJ (`otherName` 2.16.76.1.3.3, ou o CN terminado em `:<CNPJ>`) com a mesma
  raiz da empresa emitente (o da matriz serve à filial). O teste abre TLS mútuo e consulta a situação
  do transportador e a frota própria, sem declarar nada. `ok` quer dizer que a ANTT respondeu e
  reconheceu a empresa; `eligible`, que ela pode gerar CIOT direto (RNTRC ativo, ETC, não
  equiparada a TAC). Sem elegibilidade a integração não ativa e o CIOT vai por IPEF, registrado à
  mão (U2). Certificado recusado na negociação TLS vira a mensagem da regra C1. Trocar o CNPJ ou o
  RNTRC da empresa emitente apaga o teste da ANTT (e o CNPJ, também o da Focus): o banco desativa
  a integração e o Central avisa que é preciso testar de novo.
- **D33. Campos fiscais nos cadastros de hoje.** Clientes, motoristas, veículos e carretas ganham
  colunas opcionais (endereço completo, CEP, código do IBGE, inscrição estadual, CPF, tara,
  capacidade, rodado, carroceria, UF de licenciamento, eixos, proprietário), e o proprietário do
  veículo de terceiro ganha a tabela `fleet_owners`. O banco confere o formato ao gravar (CEP com 8
  dígitos, município existente, códigos da tabela); o dígito verificador e a coerência são
  conferidos pelo checklist, porque o cadastro antigo pode ter dado errado e não pode travar o
  cadastro de hoje. Os municípios vêm da tabela do IBGE (`ibge_municipalities`, 5.571); cidade sem
  código é procurada pelo nome sem acento e pela UF.
- **D34. Uma regra de prontidão, uma correção explícita.** `get_smartflow_readiness` monta o
  retrato do frete (frete, partes, frota, emitente, integrações, sem segredo) e
  `evaluateReadiness` no `domain` do TMS decide o que falta, o que é inválido e o que só avisa, por
  documento. A tela e o servidor que vai emitir (Ondas 4 a 6) usam a mesma regra. O botão Corrigir
  abre o cadastro mestre certo; `smartflow_correct_cadastro` grava só o que mudou, confere de novo e
  registra "Cadastro corrigido" na timeline do frete, com antes e depois. O checklist se atualiza
  em tempo real com a mudança do cadastro e do emitente; a situação das integrações é relida na
  volta do foco e no botão "Conferir de novo".
- **D35. Rota do CIOT no checklist.** Frete com terceiro vai pela IPEF; frota própria vai direto só
  com a ANTT ativa e a empresa elegível; nos outros casos, registro manual, com o motivo. Só a rota
  direta pede os dados do CIOT (CEP de origem e destino, eixos); no registro manual o CIOT não
  depende do cadastro.
- **D36. Servidor real que não abre conexão.** Na conferência da VPS (2026-12-29), a homologação da
  ANTT resolveu o DNS mas não abriu a porta 443: ela só atende servidores liberados. O teste separa
  "não abriu conexão" (`unreachable`) de "conectou e não respondeu a tempo" (`timeout`). No
  primeiro caso, a mensagem pede para confirmar com a ANTT o endereço do ambiente e a liberação do
  servidor do FrotaK, em vez de "tente de novo". A liberação do endereço de saída da VPS de serviço
  entra no pedido de acesso à ANTT, junto do cadastro do certificado. Na Focus, o 401 real vem em
  JSON com o código `permissao_negada`, o mesmo do 422; vale o status.

## Decisões da Onda 3 (2026-12-29)

- **D37. NF-e por XML, PDF ou foto; quem lê o XML é o banco.** A tela aceita o XML da NF-e
  autorizada (recomendado), o PDF do DANFE e a foto, e guarda o arquivo original no armazenamento do
  frete. O XML é lido no banco (`smartflow_parse_nfe_xml`), sem DTD nem entidades: XML com DOCTYPE,
  malformado, sem a NF-e, com a chave diferente da identificação, com o protocolo de outra nota ou
  com NF-e não autorizada (cStat diferente de 100 e 150) é recusado. O hash SHA-256 do XML fica
  gravado. A FrotaK não confere a assinatura digital: a autorização vale pelo protocolo e pela
  chave, e o CT-e será conferido pela SEFAZ na emissão (Onda 4).
- **D38. A chave é obrigatória para aprovar.** A chave de acesso passa pelo dígito verificador
  (módulo 11) e aceita o CNPJ alfanumérico (letra vale o código ASCII menos 48). No PDF e na foto, a
  chave é digitada no envio ou depois ("Informar chave"); número e série saem da própria chave, e a
  chave digitada vai para o histórico.
- **D39. Erros bloqueiam, avisos pedem confirmação.** A conferência do banco
  (`smartflow_nfe_checks`) separa erro (falta a chave) de aviso: XML sem protocolo, NF-e de
  homologação, remetente, destinatário ou transportadora diferentes do frete e "sem ocorrência de
  transporte". Com aviso, aprovar exige marcar a confirmação; os avisos confirmados ficam gravados
  na NF-e e no evento da aprovação.
- **D40. Reprovar exige motivo; o reenvio guarda a versão anterior.** O motivo tem de 8 a 500
  caracteres. A NF-e reprovada deixa o anexo do frete como `rejeitado`, e o App Motorista pede outra
  nota. O reenvio (pela tela ou pelo app) substitui a reprovada (`replaces_document_id`); ela fica
  em "Versões anteriores", só para consulta. Quem decidiu e quando ficam em `reviewed_by` e
  `reviewed_at`; a decisão confere a situação que a tela viu, para uma tela velha não decidir por
  cima de outra.
- **D41. Várias NF-e por frete, sem repetir.** O frete aceita mais de uma NF-e. A mesma chave não
  entra duas vezes no frete nem num outro frete em andamento (a tela diz a placa). Remover do frete
  pede motivo, guarda a NF-e como cancelada e libera a chave. Com o CT-e ou o MDF-e enviado, as NF-e
  travam: não se anexa, reprova nem remove; para mudar, cancela-se o documento antes.
- **D42. A etapa do caminhão acompanha a NF-e.** Todas as NF-e em uso aprovadas levam o caminhão a
  "Nota aprovada, aguardando CT-e"; alguma em conferência, a "Nota em conferência"; reprovada ou
  nenhuma, a "Aguardando nota", em que o App Motorista mostra "Enviar nota". O app e o arraste do
  quadro ainda pulam a conferência no fluxo de hoje; com o SmartFlow ligado, o gatilho
  `vehicles_smartflow_hold_note` segura o pulo em "Nota em conferência" (ou "Aguardando nota", sem
  NF-e válida). Sem o módulo, nada muda. No detalhe do frete, os botões antigos de aprovar e
  reprovar a nota dão lugar à seção Notas fiscais; o envio do CT-e/MDF-e só aparece com todas
  aprovadas. A origem gravada pelo app é `motorista_app` ("App do motorista" na tela).
- **D43. Dados do documento por frete; o cadastro não muda.** Cada campo do CT-e, do CIOT e do
  MDF-e tem um valor automático, calculado na tela a partir da operação, dos cadastros, da empresa
  emitente e das NF-e aprovadas (`draftCatalog`, com a origem de cada um). O operador digita o que
  falta (MANUAL) ou troca o automático (OVERRIDE). O banco grava só a troca, em
  `freight_document_drafts`, com o valor automático da hora, quem e quando, e registra
  `rascunho.campo_alterado` ou `rascunho.campo_restaurado` no histórico do frete. Salvar o mesmo
  valor do automático, ou "Voltar ao automático", apaga a troca. O cadastro mestre e o frete nunca
  mudam por aqui. Se o automático muda depois da troca, a tela avisa. Campo da empresa emitente só
  muda no Central; documento enviado trava os dados. A emissão (Ondas 4 a 6) usa esses valores.

## Decisões da Onda 4 (2026-12-29)

- **D44. A conferência é o JSON que sai.** A mesma função (`buildCteConference`) monta a
  conferência na tela e de novo no servidor do TMS, a partir da operação, dos cadastros, da empresa
  emitente, das NF-e aprovadas e do rascunho (D43). A tela mostra os dados da operação separados
  dos fiscais, com a origem de cada campo, o ambiente e o que mudou no frete. Pendência (ordem dos
  documentos, emitente, integração, campo obrigatório, CFOP fora da UF, ICMS diferente de base ×
  alíquota, valor a receber maior que o total) segura o envio, e "Preencher" leva ao campo do
  rascunho. Dado do cadastro que o CT-e não usa (o CT-e usa o município da NF-e) vira aviso, sem
  segurar. O servidor confere a impressão do que o operador viu (hash do JSON sem a data de
  emissão, com o ambiente); se algo mudou, recusa (`SMARTFLOW_CTE_CHANGED`) e a conferência volta
  com o que vale agora. O JSON enviado fica em `sent_payload` e a origem de cada campo em
  `metadata.origens`.
- **D45. A regra da NF-e é uma só.** `get_smartflow_cte` devolve `nfeReady`, `active` e `required`
  com a mesma regra de `smartflow_cte_begin`: a tela só oferece o envio quando o banco aceitaria.
- **D46. Mesma referência para reenviar; documento novo depois de denegado ou cancelado.** CT-e
  rejeitado ou que não chegou à Focus volta a "processando" no mesmo documento e com a mesma
  referência; as tentativas anteriores e a mensagem original ficam no histórico. Denegado ou
  cancelado é final: "Emitir novo CT-e" cria outro documento, com outra referência, que aponta o
  anterior (`replaces_document_id`); o anterior fica em "CT-e anteriores". A trava por frete
  (D8, `pg_advisory_xact_lock`) faz de dois envios ao mesmo tempo um só: o segundo recebe
  `SMARTFLOW_CTE_IN_PROGRESS`. A confirmar na homologação real: a Focus aceitar o reenvio da mesma
  referência depois de `erro_autorizacao`.
- **D47. Resposta incerta nunca reenvia.** Sem resposta da Focus (503, rede, tempo esgotado) o CT-e
  fica "processando" e a primeira consulta automática sai em 15 segundos; depois a espera cresce
  (1, 2, 4, 8, 16 e 30 minutos), o que refina D10. Consulta que não acha a referência (404) deixa o
  CT-e "pendente", com a falha técnica à vista: os dados não precisam mudar, basta conferir e
  enviar de novo. O agente da VPS só chama `/api/smartflow/sync` do cliente que tem documento
  vencido (uma consulta ao banco), uma chamada por vez por cliente, com o token do agendador.
- **D48. Aviso da Focus por cliente, com segredo derivado.** Na primeira emissão de cada CNPJ e
  ambiente, o servidor cadastra o aviso na Focus (`POST /v2/hooks`) com a URL pública do cliente
  (`/api/smartflow/focus/webhook/<id do cliente>`, lida do `x-forwarded-host` do Caddy) e o
  segredo no cabeçalho `X-Frotak-Focus-Token`. O segredo é o HMAC-SHA256 da chave do servidor com
  o id do cliente: não fica gravado e o de um cliente não vale para outro. Comparação em tempo
  constante; aviso sem a referência acha o CT-e pela chave; aviso de CT-e de outro sistema no mesmo
  CNPJ é confirmado e ignorado; aviso repetido (mesmo conteúdo) é confirmado sem consultar de novo.
  Falha ao cadastrar o aviso não segura a emissão: a consulta automática resolve.
- **D49. Arquivos só da Focus, conferidos.** O caminho que a Focus devolve é resolvido contra a
  raiz do servidor dela. O download só vai à mesma origem da API (com o token) ou a endereços
  https da Focus ou do S3 (sem o token); os redirecionamentos são seguidos à mão, até três, cada um
  conferido. O XML tem de ser XML e o DACTE começar com `%PDF`, com limite de tamanho. Falha na cópia
  não muda a situação do CT-e: o cartão avisa e o agendador tenta de novo. Os arquivos ficam em
  `<cliente>/<frete>/cte/<documento>/` no armazenamento privado, com SHA-256, e abrem por link
  assinado de 10 minutos.
- **D50. "Consultar agora" sem excesso.** No máximo uma consulta pedida na tela a cada 15 segundos
  por documento: o botão some e o servidor responde 429. A consulta nunca emite. "Nada mudou" quer
  dizer que a situação do CT-e continuou a mesma; a hora e a origem da última consulta ficam no
  cartão.
- **D51. Cancelamento.** Só de CT-e autorizado e sem MDF-e autorizado; justificativa de 15 a 255
  caracteres e confirmação de que é definitivo. Recusa da SEFAZ (a Focus responde 200 com
  `erro_cancelamento`) deixa o CT-e autorizado, com o motivo no cartão. Sem resposta, a tela avisa
  e a consulta confirma. Cancelado, o motivo, a data e o XML do cancelamento ficam no documento; o
  XML e o DACTE originais continuam no frete, e o frete pode emitir um novo CT-e.
- **D52. Carta de correção só nos campos permitidos.** A lista é fechada e igual no TMS e no banco:
  observações, produto predominante, outras características da carga, natureza da operação e
  endereço e telefone do remetente e do destinatário. Valores, impostos, quantidades, partes,
  datas, CFOP, municípios e emitente não aparecem para escolher, e o servidor recusa
  (`SMARTFLOW_CCE_FIELD_BLOCKED`). Uma carta por vez e até 20 autorizadas por CT-e; o número vem da
  SEFAZ e o XML fica guardado. A recusa fica registrada com a mensagem. Limite conhecido: tempo
  esgotado na carta fica como recusado, com "Confira a situação do CT-e antes de pedir de novo".
- **D53. Permissões conferidas no servidor.** Emitir, reenviar e consultar pedem
  `smartflow.documents.issue` (operador, gestor e dono); cancelar, `smartflow.documents.cancel`, e
  corrigir, `smartflow.documents.correct` (gestor e dono). Leitura acompanha o CT-e e baixa os
  arquivos. O servidor confere de novo com a sessão do usuário (`smartflow_action_actor`): sem
  permissão, 403; com o módulo desligado, `MODULE_DISABLED`. O token da Focus e o segredo do aviso
  nunca vão para a tela, para o histórico técnico ou para os logs.

## Decisões da Onda 5 (2026-12-30)

- **D54. Declaração no formato do DCS PEF v1.1.** O mapeador (`domain/ciotMapping.ts`) monta o
  JSON da `DeclaracaoOperacaoTransporte` com os nomes, a ordem e os tipos do exemplo do DCS: texto
  em tudo, menos `TipoOperacao`, `TipoPagamento` e `DistanciaPercorrida`, que vão como número. As
  respostas são lidas sem diferenciar maiúsculas, com `Codigo` e `Mensagem` em texto ou em lista;
  sucesso é todo código em 110 ou 111. Cada código conhecido tem mensagem em português.
- **D55. Identificador da operação só do gerador oficial.** O DCS exige o gerador da ANTT (DLL ou
  executável, regra B4), que ainda não foi entregue. O banco reserva o número seguinte por cliente
  e ano (`smartflow_ciot_sequences`). Até o gerador chegar, só existe o simulado
  (`SMARTFLOW_ANTT_ID_GENERATOR=simulador`), recusado para qualquer endereço da ANTT: o FrotaK
  nunca declara na ANTT com identificador inventado. Sem gerador, a declaração para com
  `SMARTFLOW_CIOT_ID_GENERATOR_MISSING`. Depois de falha técnica o reenvio usa o mesmo
  identificador (a ANTT pode ter registrado); depois de rejeição de negócio, um novo.
- **D56. Validação do transportador e da frota vale 12 horas.** Cada consulta
  (`ConsultarSituacaoTransportador` e `ConsultarFrotaTransportador`) fica em
  `freight_antt_validations`, só inclusão. A declaração reaproveita a validação liberada de até
  12 horas, no mesmo ambiente e com as mesmas placas; senão, valida de novo antes de declarar.
  Validação bloqueada mostra o motivo e segura a declaração.
- **D57. Piso mínimo versionado, oficial só por migration.** O cálculo fica no TMS
  (`domain/piso.ts`, Resolução ANTT 5.867/2020): piso = distância × CCD + CC, tabela A (lotação) ou
  C (alto desempenho), pelo tipo de carga e pelos eixos do conjunto; retorno vazio soma o fator da
  própria versão. Só vale para a carga lotação (regra B80). Abaixo do piso, a declaração não sai;
  sem tabela ou sem regra, o operador confirma e a confirmação fica gravada. Produção só usa
  tabela oficial; a de teste aparece marcada. Esta onda não grava coeficiente nenhum: a tabela
  oficial entra por migration própria, gerada do texto publicado.
- **D58. Sai o que o operador conferiu, e um CIOT aberto por frete.** A impressão da conferência
  deixa de fora o que só entra no envio (identificador, data da declaração e contingência) e muda
  com o ambiente; o servidor recusa a conferência mudada (`SMARTFLOW_CIOT_CHANGED`). O servidor
  recusa logo o frete que já tem CIOT gerado ou encerrado (`SMARTFLOW_CIOT_ALREADY_GENERATED`) ou em
  andamento (`SMARTFLOW_CIOT_IN_PROGRESS`), antes de validar na ANTT ou reservar número; o banco
  confere de novo com trava por frete. A conta bancária vai mascarada no histórico técnico.
- **D59. Retorno da ANTT gravado no frete.** CIOT, código verificador, protocolo, identificador e o
  `AvisoTransportador` ficam no documento. O aviso aparece destacado no cartão, para repassar ao
  transportador, e fica no histórico. Código 219 (identificador já usado) vira consulta do CIOT
  gerado, sem declarar de novo.
- **D60. Consulta nunca declara.** `ConsultarCIOTGerado` pelo agendador, com espera crescente, e
  "Consultar agora" no máximo a cada 15 segundos por documento (servidor 429). Envio sem resposta
  fica "processando", com a falha técnica à vista ("A ANTT não respondeu ao envio"), até a consulta
  achar o CIOT. Só a consulta pedida pelo operador ganha linha própria no histórico; a automática
  atualiza a hora e a origem da última consulta no cartão.
- **D61. Retificação só do que mudou.** Valor do frete, peso e natureza da carga, com o antes e o
  depois em `freight_ciot_rectifications`. A ANTT não retifica carga lotação (320): a tela não
  oferece e o servidor recusa.
- **D62. Cancelamento com prazo e motivo.** Até 24 horas a partir do início do dia da viagem
  (regra B35), com motivo, permissão de cancelar e sem MDF-e aberto. Recusa da ANTT mantém o CIOT
  gerado, com o motivo no cartão; 222 (já cancelada) vira cancelado.
- **D63. Encerramento agendado pela viagem.** Quando o caminhão chega em Rota finalizada ou o
  frete é concluído, o encerramento fica agendado para 5 minutos depois e o agendador envia, com o
  peso da carga lotação. Falha reagenda; recusa fica no cartão; 251 (já encerrada) vira encerrado;
  certificado vencido segura o envio com o motivo. "Encerrar agora" envia na hora. Arquivar o
  frete com CIOT ainda aberto mostra o aviso antes de confirmar.
- **D64. Contingência só depois de falha técnica.** A declaração em contingência só aparece se a
  última chamada à ANTT deste frete foi falha técnica nos últimos 30 minutos; rejeição de negócio
  nunca abre contingência. Pede justificativa, usa o mesmo identificador e é transmitida pelo
  agendador até 168 horas; vencido o prazo, o cartão manda regularizar na ANTT. A frente fica
  "contingência", que vale como pronta para o MDF-e e o motorista, com aviso.
- **D65. CIOT registrado à mão (U2).** CIOT de terceiro (gerado pela instituição de pagamento,
  IPEF) ou gerado fora do FrotaK: código, verificador, instituição, responsável e comprovante na
  pasta `ciot` do frete, aberto por link assinado. Registrar pede a permissão de emitir; trocar ou
  cancelar um registro pede também a de cancelar, e o anterior fica cancelado com o motivo. O
  encerramento é marcado à mão, sem chamar a ANTT.

## Decisões da Onda 6 (2026-12-31)

- **D66. Tipo do emitente pelo CT-e do frete.** Frete com CT-e emite o MDF-e como prestador de
  serviço (emitente 1), com as chaves dos CT-e autorizados (regra F14); frete com o CT-e dispensado
  emite como carga própria (emitente 2), com as chaves das NF-e aprovadas. O MDF-e da
  transportadora é sempre lotação (um CT-e por frete): vão o NCM do item principal e os CEPs de
  carregamento e descarregamento (F55). Na carga própria com mais de uma NF-e, não vão. O produto
  predominante vai sempre que existe. O campo `modal` não é enviado (a API v2 da Focus só faz o
  rodoviário e recusa o campo).
- **D67. Seguro e banco se repetem; a averbação não.** Responsável, seguradora, CNPJ e apólice do
  seguro, e onde o frete é pago (banco e agência, IPEF ou Pix), vêm do último MDF-e autorizado do
  cliente, com a fonte "Último MDF-e autorizado (nº N)". A averbação é de cada viagem: nunca vem
  sozinha, o operador digita a que a seguradora informou. O pagamento vem do último MDF-e
  autorizado que tem pagamento: a carga própria sai sem ele (D66) e não apaga o banco do frete
  com CT-e seguinte (achado do E2E, 2026-12-31; `mdfeHistory.lastPayment`).
- **D68. Pagamento pelo CT-e.** Um componente só, 04 (frete), com o valor da prestação do CT-e
  autorizado; sem ele, o valor do frete. À vista ou a prazo pelo prazo de pagamento do frete, com o
  vencimento no carregamento mais o prazo. O vencimento antes da emissão segura o envio. Carga
  própria não leva pagamento.
- **D69. Veículo de terceiro (conferir na homologação).** Com proprietário no cadastro vão o
  documento, o nome, o RNTRC, a UF e o tipo (TAC agregado, TAC independente ou outros); o tipo do
  transportador sai do documento (CPF = TAC, CNPJ = ETC) e a empresa emitente entra como segunda
  contratante (F65). Inscrição estadual vazia vai como "ISENTO". O proprietário não pode ser a
  própria emitente. As três regras ficam marcadas para conferir na homologação com a Focus.
- **D70. CIOT só com o código da ANTT.** O MDF-e leva o CIOT de 12 números com o CPF ou o CNPJ de
  quem gerou: a empresa emitente no CIOT da ANTT; quem registrou no CIOT à mão (U2). CIOT em
  contingência, sem o código, segura o envio com o motivo.
- **D71. Um MDF-e aberto por frete, a mesma referência em toda tentativa.** O banco abre o envio
  com trava por frete, só depois da NF-e aprovada, do CT-e autorizado e do CIOT valendo. Rejeição
  ou envio que não saiu reaproveita o mesmo documento e a mesma referência (a Focus responde 409 se
  já recebeu, e o servidor consulta); só depois do cancelamento nasce outro, que aponta o
  anterior. Depois do encerramento não sai outro. A conferência avisa e o banco recusa a placa com
  outro MDF-e aberto no cliente para a mesma UF de fim (rejeição 611); MDF-e aberto em outro
  sistema vem da SEFAZ como rejeição 611, com a chave.
- **D72. Cancelamento em 24 horas.** Justificativa de 15 a 255 caracteres, permissão de cancelar,
  MDF-e autorizado e não encerrado, até 24 horas depois da autorização (K04). Recusa da SEFAZ (220)
  deixa o MDF-e autorizado com o motivo; falha técnica tenta de novo. Passado o prazo, o botão some
  com o motivo e o servidor recusa. O XML do cancelamento fica no armazenamento.
- **D73. Encerramento depois da viagem.** Só com o caminhão em Rota finalizada, o frete concluído
  ou cancelado. Rota finalizada deixa o encerramento pendente no município de descarregamento
  declarado, para o operador confirmar município, UF e data (nunca no futuro nem antes da
  autorização). Frete concluído com o MDF-e aberto agenda o encerramento para 5 minutos depois, no
  município declarado. Recusa (614) fica pendente com o motivo; falha técnica tenta de novo até
  12 vezes, com espera crescente; "já encerrado" (609) vira encerrado. O XML do encerramento fica
  no armazenamento. O aviso da Focus usa o mesmo endereço do CT-e e é separado pela referência
  (MDFE/CTE) ou pelo modelo da chave (58).

## Decisões da Onda 7 (2026-12-31)

- **D74. Pacote documental montado pelo banco, em versões.** O pacote leva só os documentos
  vigentes do próprio frete, nesta ordem: DACTE, DAMDFE, CIOT (com o aviso da ANTT ao
  transportador), as NF-e aprovadas e os demais anexos da operação (ticket de balança, por
  exemplo; canhoto, comprovante e recibo ficam de fora). O pacote só sai com a NF-e aprovada e o
  CT-e, o CIOT e o MDF-e exigidos concluídos, com o DACTE e o DAMDFE guardados. Cada envio vira uma
  versão com a impressão dos itens (chave e arquivo de cada um): enviar de novo sem mudança é
  recusado; entrar, sair ou trocar um arquivo deixa o pacote desatualizado e o reenvio substitui a
  versão anterior, que fica guardada. O canal é escolhido pelo banco: App Motorista quando o
  módulo `driver_app` está ligado e o motorista tem login ativo; senão, entrega pela expedição. O
  envio leva o frete de "Nota aprovada, aguardando CT-e" para "CT-e enviado, aguardando motorista"
  (origem Sistema) e pede uma confirmação nova.
- **D75. Confirmação do motorista na versão vigente.** No App Motorista, "Confirmar recebimento"
  grava a confirmação da versão que o motorista vê e só depois pede a saída para a entrega; versão
  substituída é recusada com o aviso para conferir a nova. Pacote desatualizado (um documento
  entrou, saiu ou trocou de arquivo depois do envio) também não aceita confirmação: o app avisa que
  a expedição está atualizando os documentos e desliga o botão até chegar a versão nova; o banco
  recusa a confirmação com `SMARTFLOW_PACKAGE_OUTDATED`. A primeira abertura de cada arquivo fica
  registrada (a timeline guarda só a primeira do pacote). O motorista só lê o pacote e os arquivos
  da pasta do frete ativo dele. Sem o app, a expedição registra a entrega (D16) com o canal, a data
  (nunca antes do envio nem no futuro) e como o motorista confirmou, com 10 a 500 caracteres; a
  entrega vale como confirmação e não se registra duas vezes. O app consulta o pacote a cada 10
  segundos e ao voltar para a tela.
- **D76. Regra de liberação no gatilho do veículo.** A saída para a Descarga (Em rota para
  entrega, Chegou ao destinatário, Descarga concluída) é decidida por um gatilho antes da troca de
  etapa do veículo, então vale para o quadro, o App Motorista, o link do terceiro e a troca de
  status (D14). Segura a viagem: NF-e pendente, em conferência ou reprovada; CT-e, CIOT ou MDF-e
  pendente, em processamento ou rejeitado; MDF-e já encerrado; pacote não enviado ou
  desatualizado; motorista sem confirmar. Cada pendência tem a mensagem exata, que chega ao quadro
  ("Viagem não liberada pelo SmartFlow. ..."), ao App Motorista e ao link do terceiro. CIOT em
  contingência é aviso, não segura. A exceção é só de dono e administrador, com motivo de 15 a 500
  caracteres e a ciência; vale 4 horas, uma vez, e cobre só as pendências daquele momento
  (pendência nova continua segurando). A volta da Descarga para uma etapa da viagem tira a
  liberação; a liberação e a exceção ficam na timeline com a origem e quem autorizou. Com o módulo
  desligado o gatilho não age. Os cenários das Ondas 1 a 6 que levam o caminhão para a Descarga
  testam outra coisa e passam pela exceção quando ainda há pendência.
- **D77. Conciliação manual só do que não é documento oficial.** Quatro microetapas: o motorista
  confirmou (ou a confirmação não vale), a exigência de um documento (exigir ou dispensar) e a
  divergência num documento oficial. Cada uma pede a fonte, a data e a hora (nunca no futuro nem
  antes do frete) e um motivo de 15 a 500 caracteres, e guarda o antes, o depois e quem registrou,
  sem poder ser alterada ou apagada. Dispensar CT-e, CIOT ou MDF-e pede o comprovante anexado e é
  recusado com um documento do tipo em processamento. Na divergência o FrotaK pede uma consulta
  agora à integração e registra o fato: o status só muda pela resposta da SEFAZ ou da ANTT (D15).
  Conciliar CT-e, CIOT, MDF-e ou NF-e diretamente é recusado pelo banco. Concilia quem tem
  `smartflow.reconcile` (dono, administrador e gestor).

## Decisões da Onda 8 (2026-12-31)

- **D78. Frete em grupo: um frete por caminhão, nada em comum além dos dados comerciais.** A
  criação em grupo já faz um frete para cada caminhão, e a base do SmartFlow prende cada documento
  ao seu frete: o frete do documento não muda depois de gravado, a referência é única no cliente, a
  mesma NF-e não entra em dois fretes em andamento (D41), o pacote e a liberação são do frete. A
  Onda 8 não cria uma entidade de grupo; prova o isolamento com teste no banco e pela tela (criação
  em grupo, documento num caminhão, rejeição num e autorização no outro, históricos separados).
- **D79. Tiro longo: cada trecho é um frete, e a sequência aparece no painel.** Os trechos do mesmo
  ciclo de viagem (`trip_cycle_id`, em ordem de `trip_sequence`) têm cada um a sua NF-e, o seu
  CT-e, o seu CIOT e o seu MDF-e; nada passa de um trecho para o outro, nem a liberação, o pacote ou
  a confirmação do motorista. Ao concluir um trecho, o encerramento do MDF-e dele é agendado (D73)
  e o próximo começa em Disponível, do zero. O painel do frete mostra "Tiro longo · trecho N de M",
  com cada trecho, a sua situação e os seus documentos (`get_smartflow_trip_sequence`).
- **D80. Histórico para auditoria.** Cada linha mostra o documento, a integração (Focus NF ou ANTT)
  quando veio dela, o antes e o depois quando o status mudou, a mensagem, quem fez e a hora; a lista
  filtra por documento (NF-e, CT-e, CIOT, MDF-e, viagem). Todo evento que o banco grava tem texto
  próprio na tela, conferido por teste contra as migrations. Ninguém altera ou apaga o histórico,
  nem o dono (gatilho desde a Onda 1).
- **D81. Monitoramento e alertas das integrações.** As tentativas (D6) já guardam fornecedor,
  operação, correlação, HTTP, tempo e resultado, sem segredo. O Central ganha, na aba Fiscal do
  cliente, o monitoramento: por fornecedor e operação, total, sucesso, erro de negócio, erro
  técnico e latência (mediana, p95 e máxima) nas últimas 24 horas ou 7 dias; as últimas falhas com
  o frete e o documento; e a busca pela correlação, pela referência, pela chave ou pela placa. Os
  alertas ficam em `smartflow_alerts`, um aberto por motivo, e avisam o dono e os administradores
  do cliente (notificação com push) na primeira vez: três erros técnicos seguidos do mesmo
  fornecedor em 15 minutos (resolve sozinho no próximo sucesso), documento em processamento há
  mais de 30 minutos (resolve quando sai), encerramento do MDF-e ou do CIOT que desistiu depois das
  tentativas e CIOT em contingência há mais de 2 horas. A equipe FrotaK vê e encerra os alertas no
  Central.
- **D82. Ativação só pelo Central, conferida.** Ligar o `smartflow_docs` deixa de ser um
  interruptor comum: a aba Fiscal do cliente mostra o que falta e só ativa com a empresa emitente
  gravada, a Focus NF ativa (teste aprovado no ambiente escolhido), o certificado A1 válido quando
  a ANTT estiver configurada e pelo menos um dono ou administrador ativo para receber os alertas. A
  ANTT inativa é aviso (CIOT pela IPEF, U2), assim como o certificado vencendo em 30 dias e o
  ambiente de homologação. O interruptor comum de módulos recusa ligar o SmartFlow e indica a aba
  Fiscal; desligar continua livre, sem apagar nada (o que está na Focus e na ANTT continua
  chegando, D2). Ligar e desligar ficam na auditoria do Central e na timeline dos fretes afetados.
- **D83. Fretes em andamento na ativação terminam no fluxo antigo.** Quem estava ativo quando o
  SmartFlow foi ligado (`lifecycle_status = 'active'`) é marcado como fluxo antigo, um a um, com o
  evento na timeline: a regra de liberação (D76) e a conferência da NF-e (D42) não seguram esse
  frete, o App Motorista mostra a tela antiga e o banco recusa abrir CT-e, CIOT ou MDF-e pelo
  SmartFlow nele, para não emitir um segundo documento por cima do que já saiu. Os fretes novos, e
  os trechos de tiro longo que ainda não começaram, seguem o SmartFlow.

### Ajustes da Onda 8 durante a implementação e os testes

- **D81, encerrar à mão vale.** Quando a equipe FrotaK encerra um alerta, a varredura não reabre o
  mesmo problema: documento parado e CIOT em contingência só voltam se o documento entrar em
  processamento (ou contingência) de novo depois do encerramento; encerramento parado só volta se o
  documento mudar depois disso. Os três erros técnicos seguidos contam a partir do encerramento
  manual. Sem isso, o dono receberia o mesmo aviso a cada 5 minutos. No ar, o agente da VPS roda a
  varredura a cada 5 minutos; no ambiente de teste, o agendador do `serve.mjs` faz o mesmo.
- **D81, a busca traz o contexto inteiro.** Buscar pela correlação, pela referência, pela chave,
  pelo CIOT ou pela placa traz o frete, os documentos e todas as chamadas daquele frete (não só a
  da correlação buscada): o suporte vê o que veio antes e depois.
- **D82, a Focus NF precisa estar ativa.** O teste aprovado não basta: com a integração desativada
  na aba Fiscal, a ativação mostra a pendência `FOCUS_INATIVA` e o banco recusa ligar. As
  pendências são `EMITENTE`, `FOCUS`, `FOCUS_INATIVA`, `CERTIFICADO` e `ALERTAS`; os avisos,
  `HOMOLOGACAO`, `CERTIFICADO_VENCENDO` e `ANTT`.
- **D82, desligar também fica na timeline.** Cada frete em andamento acompanhado pelo SmartFlow
  recebe "SmartFlow desligado", e o aviso diz quantos fretes foram avisados.
- **D82, quem liga e desliga, para o cliente.** A timeline do cliente mostra "Equipe FrotaK" como
  autor de ligar e desligar; o e-mail de quem fez fica só na auditoria do Central.
- **D83, só quem ainda não tem documento do SmartFlow.** Um frete em andamento que já tem CT-e,
  CIOT ou MDF-e de uma ativação anterior continua no SmartFlow. O trecho de tiro longo no fluxo
  antigo continua mostrando a sequência no painel, com os trechos seguintes já no SmartFlow.

## Decisões depois da Onda 8 (2027-01-01)

- **D84. Tabela oficial do piso gerada do texto da ANTT, com conferência dupla.** A versão
  `ANTT-SUROC-22-2026` entra pela migration `202701010001_smartflow_piso_oficial.sql`: Anexo II
  da Resolução 5.867/2020 (redação da Resolução 6.084/2026) com os coeficientes da Portaria SUROC
  nº 22/2026, em vigor desde 30/09/2026, diesel S10 de R$ 7,33 e retorno vazio de 92% do CCD (art.
  5º, § 6º). A lista de atos da SUROC no ANTTlegis, conferida em 2027-01-01, não tem portaria de
  piso depois da nº 22 (a nº 23, de 08/12/2026, trata de autorizações internacionais). Nenhum
  número é digitado: `scripts/smartflow-piso` lê o texto guardado em `fontes/` (o SHA-256 confere),
  trava qualquer desvio de formato, confere valores vindos de outra fonte e gera a migration; o
  teste do `verify-all` gera de novo e compara com o arquivo guardado. A migration grava as
  tabelas A a D (272 coeficientes; a D aparece duas vezes no texto, idêntica) e confere no banco a
  contagem e a impressão digital dos valores, parando se uma versão com o mesmo id tiver outros
  números. Célula vazia no anexo é composição que a ANTT não usa para aquele tipo de carga: fica
  sem linha, e o TMS pede a confirmação do operador. Cada tabela nova fecha a vigência da anterior
  na véspera. A ANTT publica a tabela semestral até 20/01 e 20/07 e reajusta quando o diesel varia
  mais de 5%: a próxima sai até 20/01/2027 e entra pelo mesmo gerador (roteiro no README da pasta).
- **D84, o E2E segue com a tabela de teste.** A tabela `TESTE-E2E` passa a começar no dia do teste
  para ficar à frente da oficial na homologação (vale a de início mais recente). O cenário
  `tms-ciot-piso` tira a de teste da vigência por um momento e confere na tela o piso com a tabela
  oficial, com e sem retorno vazio, e depois a devolve. O fator do retorno vazio aparece no padrão
  brasileiro ("fator 0,92").
