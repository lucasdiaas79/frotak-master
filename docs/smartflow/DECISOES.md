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
  hoje continua com o mesmo significado, para a rentabilidade por frota não mudar.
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
