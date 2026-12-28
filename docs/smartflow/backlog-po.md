# SmartFlow — Frota Própria e Terceiros · backlog do P.O.

Texto recebido em 2026-12-28, transcrito sem mudanças de conteúdo e organizado pela numeração
das demandas. Projeto: **Desenvolvimento / FrotaK TMS**. Responsável pelo projeto: Samuel.
Responsável pelas demandas: Vini.

## Projeto

Implementar o SmartFlow para Frota Própria e Terceiros, da preparação e conferência da
documentação à emissão, à liberação da viagem e à ativação em produção. O projeto reúne 46
demandas em três blocos técnicos: Integrações, Backend e Frontend.

**Critério de avanço.** Antes de mover uma demanda para Em andamento, confira em Vínculos e
dependências se todos os pré-requisitos estão concluídos e se os respectivos critérios de aceite
foram verificados. Sem pré-requisito pendente, as frentes independentes podem avançar em paralelo.
Quando houver bloqueio operacional, registre a causa no campo Bloqueio da tarefa.

**Sequência de desenvolvimento.**

1. Preparar a base documental, a configuração de Focus NF e ANTT e o fluxo de recebimento e
   aprovação de NF-e.
2. Desenvolver CT-e e CIOT em paralelo quando seus próprios pré-requisitos estiverem concluídos.
3. Iniciar o MDF-e com os dados de CT-e e CIOT disponíveis. Concluir autorização, armazenamento e
   eventos de encerramento.
4. Montar o pacote documental, disponibilizá-lo ao motorista e validar os critérios de liberação
   da viagem.
5. Homologar o fluxo completo (45), incluindo falhas, duplicidade e encerramento. A ativação em
   produção (46) depende da homologação aprovada.

**Referência das etapas originais.**

| Etapa | Demandas | Tema |
|---|---|---|
| A | 01–07 | Fundação |
| B | 08–10 | NF-e e reaproveitamento |
| C | 11–19 | CT-e / Focus NF |
| D | 20–29 | CIOT / ANTT |
| E | 30–36 | MDF-e / Focus NF |
| F | 37–40 | Liberação da viagem |
| G | 41–46 | Qualidade e produção |

## Blocos

- **SmartFlow · Frontend** (5 demandas): Kanban de Frota Própria, etapa Documentação, telas de
  conferência de CT-e e MDF-e e confirmação de documentos no App Motorista. As telas devem
  consumir os dados e contratos definidos nas demandas vinculadas. Demandas: 01, 02, 11, 30, 38.
- **SmartFlow · Integrações** (22 demandas): configuração e comunicação com Focus NF e ANTT,
  incluindo emissão, retorno, eventos, contingência e monitoramento. Consulte as dependências de
  cada demanda antes de iniciar o trabalho ou avançar a etapa. Demandas: 05, 06, 12, 13, 14, 15,
  18, 19, 20, 22, 23, 25, 26, 27, 28, 29, 31, 32, 33, 35, 36, 44.
- **SmartFlow · Backend** (19 demandas): 03, 04, 07, 08, 09, 10, 16, 17, 21, 24, 34, 37, 39, 40,
  41, 42, 43, 45, 46.

---

## A · Fundação

### 01 — [SMARTFLOW] Segregar Kanban de Frota Própria · Frontend

**Produto / Tela:** Central de Fretes / SmartFlow

Como operador da expedição, quero acessar um Kanban exclusivo para operações de frota própria,
para que o fluxo não seja misturado com operações executadas por terceiros.

**Fluxo esperado**
1. O usuário acessa a Central de Fretes.
2. Seleciona Frota Própria no menu superior.
3. O sistema exibe somente fretes classificados como frota própria.
4. Mantém Pipeline, Tabela, busca e filtros.

**Regras de negócio e restrições**
- Um frete deve possuir classificação de tipo de frota.
- Frota própria utiliza motorista + cavalo + implemento próprios.
- Alterar o tipo da operação não pode ocorrer por simples arraste do card.

**Critérios de aceite**
- Fretes próprios aparecem somente no Kanban Frota Própria.
- Fretes terceiros não aparecem nessa visão.
- Filtros e busca continuam funcionando.
- A classificação permanece vinculada ao histórico do frete.

### 02 — [SMARTFLOW] Evoluir “Aguardando CT-e/MDF-e” para “Documentação” · Frontend

**Produto / Tela:** SmartFlow / Pipeline

Como operador da expedição, quero uma macroetapa denominada Documentação, para que todos os
processos fiscais e regulatórios da viagem sejam controlados em uma única coluna.

**Fluxo esperado**
1. O frete conclui o carregamento.
2. Entra na coluna Documentação.
3. O sistema acompanha suas microetapas documentais.
4. Após conclusão dos documentos obrigatórios, libera o avanço.

**Regras de negócio e restrições**
- Substituir a coluna atual “Aguardando CT-e/MDF-e”.
- Não criar colunas separadas para CT-e, CIOT ou MDF-e.
- O card deverá exibir o microstatus atual.

**Critérios de aceite**
- Coluna Documentação substitui a coluna anterior.
- Cards existentes continuam corretamente posicionados.
- Microstatus é exibido no card/detalhe.
- O histórico anterior é preservado.

### 03 — [SMARTFLOW] Criar microstatus documentais · Backend

**Produto / Tela:** SmartFlow / Documentação

Como operador, quero visualizar em qual ponto documental o frete está, para que seja possível
identificar rapidamente pendências e bloqueios.

**Fluxo esperado**
1. O frete entra em Documentação.
2. O sistema atribui o microstatus correspondente.
3. Cada ação documental atualiza automaticamente o status.
4. O card permanece na mesma macroetapa.

**Regras de negócio e restrições** — microstatus mínimos:
NF-e recebida; NF-e em conferência; NF-e reprovada; NF-e aprovada; CT-e pendente; CT-e
processando; CT-e autorizado; CT-e rejeitado; CIOT pendente; CIOT gerado; CIOT rejeitado; MDF-e
pendente; MDF-e processando; MDF-e autorizado; MDF-e rejeitado; Documentação concluída;
Aguardando confirmação do motorista.

**Critérios de aceite**
- Cada ação atualiza o microstatus correto.
- Erros não movem o card para a próxima macroetapa.
- Histórico registra as mudanças.
- O operador consegue identificar a pendência sem abrir integrações externas.

### 04 — [DOCUMENTAÇÃO] Criar estrutura central de documentos da operação · Backend

**Produto / Tela:** Backend / Detalhe do Frete

Como sistema Frotak, quero relacionar CT-e, CIOT e MDF-e ao registro central do frete, para que
o ciclo documental seja rastreável sem duplicação de dados.

**Fluxo esperado**
1. O frete é criado.
2. Documentos são gerados posteriormente.
3. Cada documento fica relacionado à operação.
4. Status, identificadores e eventos permanecem disponíveis no detalhe.

**Regras de negócio e restrições** — registrar pelo menos: tipo do documento; referência interna;
status; chave/número; protocolo; fornecedor de integração; data de emissão; XML/PDF ou referência
segura; mensagens de erro; eventos posteriores; timestamps.

**Critérios de aceite**
- Documentos ficam associados ao frete correto.
- Uma falha de integração não apaga histórico anterior.
- Eventos ficam auditáveis.
- Não duplicar dados comuns da operação desnecessariamente.

### 05 — [INTEGRAÇÕES] Configuração fiscal e Focus NF por cliente · Integrações

**Produto / Tela:** Configurações / Master

Como administrador, quero configurar a empresa emitente e sua integração Focus NF, para que CT-e
e MDF-e sejam emitidos no ambiente correto.

**Fluxo esperado**
1. Administrador seleciona o cliente.
2. Configura dados fiscais necessários.
3. Define homologação ou produção.
4. Sistema valida a configuração antes de liberar emissão.

**Regras de negócio e restrições**
- Credenciais nunca devem ser expostas no frontend.
- Separar homologação de produção.
- Configuração deve ser tenant-aware.
- Deve existir teste de conectividade/configuração.

**Critérios de aceite**
- Cliente pode ser configurado independentemente.
- Homologação não utiliza credenciais de produção.
- Credenciais não aparecem em logs públicos/frontend.
- Falta de configuração bloqueia emissão com mensagem clara.

### 06 — [INTEGRAÇÕES] Configuração ANTT para CIOT direto · Integrações

**Produto / Tela:** Configurações / Master

Como administrador, quero configurar a integração direta da ETC com os Web Services da ANTT, para
que a Frotak possa registrar CIOT sem intervenção externa.

**Fluxo esperado**
1. Configurar empresa autorizada.
2. Vincular certificado ICP-Brasil e parâmetros necessários.
3. Validar comunicação com ambiente ANTT.
4. Liberar CIOT para empresas elegíveis.

**Regras de negócio e restrições**
- Comunicação HTTPS/TLS.
- Autenticação por certificado digital.
- Certificados devem ficar protegidos no backend.
- Configuração individual por tenant/empresa.
- Bloquear geração direta quando a operação não for elegível.

**Critérios de aceite**
- Certificado válido permite comunicação.
- Certificado inválido/expirado gera erro operacional claro.
- Nenhum segredo é exposto ao frontend.
- Empresa sem configuração válida não consegue emitir.

### 07 — [CADASTROS] Validação de prontidão documental da operação · Backend

**Produto / Tela:** SmartFlow / Documentação

Como operador, quero saber quais informações estão faltando antes de emitir documentos, para que
eu corrija o cadastro sem receber rejeições desnecessárias.

**Fluxo esperado**
1. NF-e é aprovada.
2. Sistema analisa operação, emitente, partes, motorista, veículo e implemento.
3. Exibe checklist de pendências.
4. Permite acessar/corrigir os dados.
5. Libera emissão após regularização.

**Regras de negócio e restrições**
- Não pedir novamente dados que já existam.
- Diferenciar dado ausente de dado inválido.
- Não alterar cadastro mestre silenciosamente através da emissão.

**Critérios de aceite**
- Checklist aponta o campo faltante.
- Dados completos aparecem como válidos.
- Emissão não é enviada se houver pendência impeditiva.
- Correção atualiza a validação imediatamente.

---

## B · NF-e e reaproveitamento

### 08 — [SMARTFLOW] Receber e vincular NF-e ao frete · Backend

**Produto / Tela:** Carregamento / Detalhe do Frete

Como operador, quero anexar/vincular a NF-e recebida após o carregamento, para que ela dê início
ao processo documental.

**Fluxo esperado**
1. Caminhão é carregado.
2. NF-e/XML é incluído.
3. Documento fica relacionado ao frete.
4. Card passa para conferência documental.

**Regras de negócio e restrições**
- Suportar XML e demais formatos definidos pelo produto.
- Preservar arquivo original.
- Relacionar NF-e ao frete correto.
- Permitir múltiplos documentos quando necessário.

**Critérios de aceite**
- Arquivo é armazenado e vinculado.
- NF-e passa a aparecer no detalhe.
- Microstatus muda para conferência.
- Falha no upload não altera o status indevidamente.

### 09 — [SMARTFLOW] Aprovar ou reprovar NF-e · Backend

**Produto / Tela:** Documentação

Como operador da expedição, quero aprovar ou reprovar a NF-e, para que somente informações
conferidas alimentem os documentos seguintes.

**Fluxo esperado**
1. Operador abre a NF-e.
2. Seleciona Aprovar ou Reprovar.
3. Reprovação exige motivo.
4. Aprovação libera preparação do CT-e.

**Regras de negócio e restrições**
- Reprovação não pode liberar CT-e.
- Reenvio deve manter histórico da versão anterior.
- Registrar usuário e horário.

**Critérios de aceite**
- NF-e aprovada libera próxima microetapa.
- NF-e reprovada exige correção/reenvio.
- Histórico identifica quem realizou a ação.

### 10 — [DOCUMENTAÇÃO] Reaproveitamento automático e override de dados · Backend

**Produto / Tela:** CT-e / CIOT / MDF-e

Como operador, quero receber os documentos pré-preenchidos, para que eu não precise redigitar
informações da operação.

**Fluxo esperado**
1. Sistema carrega dados da operação e cadastros.
2. Preenche os campos documentais aplicáveis.
3. Operador pode editar.
4. Alteração fica restrita ao documento/operação.

**Regras de negócio e restrições** — estados: AUTO; MANUAL; OVERRIDE. Override não altera
cadastro mestre automaticamente.

**Critérios de aceite**
- Dados existentes aparecem preenchidos.
- Campo editado é identificado como override.
- Cadastro mestre permanece intacto.
- Origem do dado permanece auditável.

---

## C · CT-e / Focus NF

### 11 — [CT-e] Criar tela de conferência do CT-e · Frontend

**Produto / Tela:** Documentação / CT-e

Como operador, quero conferir os dados antes da emissão, para que erros sejam corrigidos antes do
envio à SEFAZ.

**Fluxo esperado**
1. NF-e aprovada.
2. Sistema monta prévia do CT-e.
3. Exibe dados preenchidos e pendências.
4. Operador confere.
5. Seleciona Emitir CT-e.

**Regras de negócio e restrições**
- Destacar campos obrigatórios ausentes.
- Separar dados da operação de campos exclusivamente fiscais.
- Aplicar permissões para edição.

**Critérios de aceite**
- Prévia utiliza dados reais.
- Pendências impedem emissão.
- Alterações ficam registradas.
- Usuário visualiza claramente o que será enviado.

### 12 — [CT-e] Mapear Frotak → payload Focus NF · Integrações

**Produto / Tela:** Backend / Integração Focus NF

Como sistema Frotak, quero converter os dados internos para o modelo de CT-e da Focus NF, para que
o documento seja aceito para processamento.

**Fluxo esperado**
1. Backend carrega operação.
2. Resolve dados cadastrais e fiscais.
3. Monta o payload.
4. Valida estrutura.
5. Disponibiliza para emissão.

**Regras de negócio e restrições**
- Implementar modal rodoviário aplicável.
- Mapear somente dados válidos e necessários.
- Manter mapeamento desacoplado da interface.
- Referência do documento deve ser única/idempotente.

**Critérios de aceite**
- Payload válido é reproduzível.
- Campo Frotak possui origem identificável no payload.
- Ausência de campo obrigatório retorna pendência compreensível.

### 13 — [CT-e] Emitir CT-e pela Focus NF · Integrações

**Produto / Tela:** Documentação / CT-e

Como operador, quero emitir o CT-e dentro da Frotak, para que não seja necessário acessar outro
sistema.

**Fluxo esperado**
1. Usuário confirma emissão.
2. Backend envia para Focus NF.
3. Focus realiza pré-validação.
4. Sistema registra retorno.
5. Se aceito, status passa para processando.

**Regras de negócio e restrições**
- Evitar emissão duplicada.
- Tratar erro síncrono de pré-validação.
- Emissão aceita entra em processamento assíncrono.

**Critérios de aceite**
- Uma ação gera no máximo um documento para a mesma referência.
- Erros são exibidos ao operador.
- Status “processando” aparece imediatamente após aceite.

### 14 — [CT-e] Receber webhook de autorização/rejeição · Integrações

**Produto / Tela:** Backend / Webhooks

Como sistema Frotak, quero receber atualizações da Focus NF, para que o SmartFlow seja atualizado
automaticamente.

**Fluxo esperado**
1. Focus envia evento.
2. Endpoint autentica a origem.
3. Evento é processado.
4. Documento e SmartFlow são atualizados.
5. Histórico é gravado.

**Regras de negócio e restrições**
- Endpoint autenticado.
- Processamento idempotente.
- Evento duplicado não pode duplicar ações.
- Registrar payload técnico de forma segura.

**Critérios de aceite**
- Autorização atualiza CT-e automaticamente.
- Rejeição atualiza microstatus e mensagem.
- Evento repetido não causa duplicidade.

### 15 — [CT-e] Consulta de status e recuperação de webhook · Integrações

**Produto / Tela:** Backend / Documentação

Como sistema Frotak, quero consultar o status de um CT-e, para que uma falha de webhook não deixe
a operação travada.

**Fluxo esperado**
1. Documento permanece processando além do esperado.
2. Sistema ou operador solicita consulta.
3. Focus retorna status atual.
4. Frotak sincroniza o documento.

**Regras de negócio e restrições**
- Consulta não gera nova emissão.
- Prever retry controlado.
- Evitar polling agressivo.

**Critérios de aceite**
- Status perdido pode ser recuperado.
- Documento não é duplicado.
- Última sincronização fica registrada.

### 16 — [CT-e] Tratamento de rejeição e nova tentativa · Backend

**Produto / Tela:** Documentação / CT-e

Como operador, quero entender e corrigir uma rejeição, para que seja possível emitir novamente sem
perder o histórico.

**Fluxo esperado**
1. CT-e retorna rejeitado.
2. Sistema apresenta código/mensagem.
3. Operador corrige dados permitidos.
4. Solicita novo processamento.

**Regras de negócio e restrições**
- Manter tentativas anteriores.
- Não ocultar mensagem original.
- Alterações precisam ser auditadas.

**Critérios de aceite**
- Rejeição é visível e compreensível.
- Nova tentativa utiliza dados corrigidos.
- Histórico anterior permanece disponível.

### 17 — [CT-e] Armazenar e visualizar CT-e autorizado · Backend

**Produto / Tela:** Detalhe do Frete / Documentos

Como usuário, quero acessar o CT-e autorizado, para que chave, XML e DACTE estejam centralizados
na operação.

**Fluxo esperado**
1. CT-e é autorizado.
2. Sistema persiste dados retornados.
3. Documento aparece no detalhe.
4. Usuário pode visualizar/baixar os arquivos disponíveis.

**Regras de negócio e restrições** — registrar: chave; protocolo; status; XML; DACTE; timestamps.

**Critérios de aceite**
- CT-e autorizado aparece no frete correto.
- XML e DACTE ficam acessíveis.
- Chave e protocolo são exibidos.

### 18 — [CT-e] Cancelar CT-e · Integrações

**Produto / Tela:** Documentação / CT-e

Como usuário autorizado, quero cancelar um CT-e elegível, para que operações emitidas
incorretamente sejam tratadas dentro da Frotak.

**Fluxo esperado**
1. Usuário seleciona Cancelar.
2. Informa justificativa.
3. Sistema valida estado do documento.
4. Envia cancelamento à Focus NF.
5. Atualiza status e histórico.

**Regras de negócio e restrições**
- Somente documentos autorizados e elegíveis.
- Exigir justificativa válida.
- Cancelamento definitivo deve exigir confirmação.

**Critérios de aceite**
- Cancelamento autorizado atualiza o documento.
- Erro é exibido sem perder o CT-e original.
- XML/evento de cancelamento é preservado.

### 19 — [CT-e] Carta de Correção de CT-e · Integrações

**Produto / Tela:** Documentação / CT-e

Como usuário autorizado, quero registrar Carta de Correção em campos permitidos, para que
correções legais não exijam operação externa.

**Fluxo esperado**
1. Usuário seleciona Carta de Correção.
2. Define campo/grupo/item e novo valor.
3. Sistema valida a solicitação.
4. Envia à Focus NF.
5. Persiste evento e retorno.

**Regras de negócio e restrições**
- Respeitar campos que legalmente não podem ser corrigidos.
- Manter sequência das cartas.
- Preservar histórico completo.

**Critérios de aceite**
- CC-e autorizada aparece vinculada ao CT-e.
- Campo não corrigível é bloqueado.
- XML/evento e número da correção ficam registrados.

---

## D · CIOT / ANTT

### 20 — [CIOT] Consultar situação do transportador e frota · Integrações

**Produto / Tela:** Documentação / Validação ANTT

Como sistema Frotak, quero validar o transportador e os veículos na ANTT, para que operações
inválidas sejam identificadas antes da declaração.

**Fluxo esperado**
1. Sistema identifica ETC e composição.
2. Consulta situação do transportador.
3. Consulta frota quando necessário.
4. Registra resultado.
5. Libera ou bloqueia CIOT.

**Regras de negócio e restrições**
- Utilizar serviços previstos no DCS vigente.
- Não substituir cadastros locais pelos dados externos sem ação explícita.
- Informar divergências ao operador.

**Critérios de aceite**
- Transportador irregular gera alerta/bloqueio conforme regra.
- Veículo incompatível é identificado.
- Retorno ANTT é auditável.

### 21 — [CIOT] Calculadora e validação do piso mínimo ANTT · Backend

**Produto / Tela:** SmartFlow / Documentação

Como operador, quero conhecer o piso mínimo aplicável, para que o valor informado seja validado
antes do CIOT.

**Fluxo esperado**
1. Sistema obtém dados da carga, composição e trajeto.
2. Calcula/valida parâmetros aplicáveis.
3. Compara valor declarado com o piso.
4. Exibe conformidade ou pendência.

**Regras de negócio e restrições**
- Coeficientes/regras não devem ficar hardcoded sem versionamento.
- Registrar versão/regra utilizada no cálculo.
- Permitir recalcular quando dados da operação mudarem.

**Critérios de aceite**
- Resultado indica piso e valor declarado.
- Alteração de distância/composição recalcula.
- Operação impeditiva não avança ao CIOT.

### 22 — [CIOT] Mapear operação para Declaração de Transporte ANTT · Integrações

**Produto / Tela:** Backend / CIOT

Como sistema Frotak, quero montar a declaração de operação exigida pela ANTT, para que o CIOT seja
gerado utilizando os dados do frete.

**Fluxo esperado**
1. Carregar contratante/transportador.
2. Carregar origem/destino e distância.
3. Carregar carga e valores.
4. Carregar veículos e datas.
5. Montar JSON conforme DCS vigente.

**Regras de negócio e restrições**
- Utilizar o DCS vigente.
- Validar obrigatoriedade conforme tipo da operação.
- Não duplicar preenchimento já existente na Frotak.

**Critérios de aceite**
- Payload atende ao esquema vigente.
- Campos faltantes aparecem como pendências.
- Origem de cada dado é rastreável.

### 23 — [CIOT] Declarar operação e gerar CIOT · Integrações

**Produto / Tela:** Documentação / CIOT

Como operador, quero gerar o CIOT dentro da Frotak, para que a operação seja registrada antes da
viagem.

**Fluxo esperado**
1. Operação passa nas validações.
2. Backend envia declaração à ANTT.
3. Recebe protocolo/retorno.
4. Recupera o CIOT correspondente.
5. Atualiza o SmartFlow.

**Regras de negócio e restrições**
- Impedir geração duplicada para a mesma operação.
- Registrar códigos e mensagens retornadas.
- Geração deve ocorrer antes do início da operação.

**Critérios de aceite**
- CIOT válido fica vinculado ao frete.
- Código verificador/protocolo são persistidos quando retornados.
- Erros não liberam o fluxo.

### 24 — [CIOT] Persistir retorno e AvisoTransportador · Backend

**Produto / Tela:** Detalhe do Frete / CIOT

Como sistema Frotak, quero armazenar todo retorno relevante da ANTT, para que o registro
regulatório possa ser comprovado e utilizado no restante do fluxo.

**Fluxo esperado**
1. ANTT retorna processamento.
2. Sistema persiste CIOT, código verificador, protocolo e mensagens.
3. Se houver AvisoTransportador, registra e apresenta.
4. Dados ficam disponíveis para MDF-e e motorista.

**Regras de negócio e restrições**
- Não ignorar AvisoTransportador.
- Manter retorno original auditável.

**Critérios de aceite**
- CIOT aparece no detalhe.
- Avisos obrigatórios ficam visíveis.
- Dados podem alimentar MDF-e.

### 25 — [CIOT] Consultar CIOT gerado e sincronizar situação · Integrações

**Produto / Tela:** Backend / CIOT

Como sistema Frotak, quero consultar um CIOT já declarado, para que inconsistências de comunicação
possam ser recuperadas.

**Fluxo esperado**
1. Operação fica sem retorno conclusivo.
2. Sistema consulta ANTT.
3. Atualiza situação e identificadores.
4. Registra sincronização.

**Regras de negócio e restrições**
- Consulta não pode gerar novo CIOT.
- Sincronização deve ser idempotente.

**Critérios de aceite**
- CIOT existente pode ser recuperado.
- Não há duplicação de operação.
- Último status fica registrado.

### 26 — [CIOT] Retificar CIOT quando permitido · Integrações

**Produto / Tela:** Documentação / CIOT

Como usuário autorizado, quero retificar uma operação quando a regulamentação permitir, para que
dados incorretos possam ser corrigidos pelo procedimento adequado.

**Fluxo esperado**
1. Usuário solicita alteração.
2. Sistema identifica tipo da operação.
3. Verifica se retificação é permitida.
4. Envia serviço correspondente.
5. Persiste retorno.

**Regras de negócio e restrições**
- Não oferecer retificação em cenários proibidos.
- Carga lotação deve respeitar a vedação vigente.
- Quando necessário, orientar cancelamento/nova operação.

**Critérios de aceite**
- Apenas operações elegíveis exibem a ação.
- Retificação autorizada atualiza dados.
- Histórico anterior é preservado.

### 27 — [CIOT] Cancelar CIOT · Integrações

**Produto / Tela:** Documentação / CIOT

Como usuário autorizado, quero cancelar o registro de uma operação que não será realizada, para
que a situação regulatória permaneça correta.

**Fluxo esperado**
1. Usuário solicita cancelamento.
2. Informa motivo.
3. Sistema valida elegibilidade/prazo.
4. Envia cancelamento à ANTT.
5. Atualiza operação.

**Regras de negócio e restrições**
- Cancelamento somente quando permitido.
- Motivo obrigatório.
- Registrar retorno e protocolo.

**Critérios de aceite**
- CIOT cancelado fica identificado.
- Operação inelegível não permite cancelamento.
- Histórico é preservado.

### 28 — [CIOT] Encerrar CIOT ao término da operação · Integrações

**Produto / Tela:** Rota Finalizada / CIOT

Como sistema/operador, quero encerrar o CIOT quando a viagem for concluída, para que a operação
seja finalizada corretamente na ANTT.

**Fluxo esperado**
1. Descarga é concluída.
2. Operação chega em Rota finalizada.
3. Sistema reúne dados necessários.
4. Envia encerramento.
5. Persiste retorno.

**Regras de negócio e restrições**
- Respeitar prazos e regras do tipo de operação.
- Não encerrar antes da conclusão real.
- Falha deve permanecer visível até regularização.

**Critérios de aceite**
- CIOT encerrado recebe status correspondente.
- Retorno fica auditável.
- Falha não encerra o frete silenciosamente.

### 29 — [CIOT] Contingência e indisponibilidade ANTT · Integrações

**Produto / Tela:** Documentação / CIOT

Como operador, quero tratamento claro quando o serviço ANTT estiver indisponível, para que
indisponibilidade externa não gere registros inconsistentes.

**Fluxo esperado**
1. ANTT fica indisponível.
2. Sistema identifica falha técnica.
3. Exibe status de indisponibilidade.
4. Executa contingência somente quando permitida.
5. Posteriormente sincroniza a operação.

**Regras de negócio e restrições**
- Não tratar rejeição de negócio como indisponibilidade.
- Contingência somente conforme DCS/regulamentação vigente.
- Justificativa obrigatória quando exigida.

**Critérios de aceite**
- Falha técnica e rejeição possuem mensagens distintas.
- Nenhum CIOT duplicado é criado após recuperação.
- Contingência fica registrada.

---

## E · MDF-e / Focus NF

### 30 — [MDF-e] Criar tela de conferência e pré-preenchimento · Frontend

**Produto / Tela:** Documentação / MDF-e

Como operador, quero receber o MDF-e praticamente preenchido, para que eu apenas confira
informações específicas antes da emissão.

**Fluxo esperado**
1. CT-e e CIOT estão disponíveis.
2. Sistema carrega composição e operação.
3. Preenche MDF-e.
4. Exibe pendências restantes.
5. Operador confirma emissão.

**Regras de negócio e restrições**
- Reutilizar CT-e, CIOT, motorista, cavalo e implemento.
- Não pedir novamente dados existentes.

**Critérios de aceite**
- CT-e e CIOT aparecem vinculados automaticamente.
- Composição é carregada do frete.
- Pendências ficam claras.

### 31 — [MDF-e] Mapear Frotak → payload Focus NF · Integrações

**Produto / Tela:** Backend / MDF-e

Como sistema Frotak, quero converter a operação para o modelo MDF-e da Focus NF, para que o
manifesto possa ser autorizado pela SEFAZ.

**Fluxo esperado**
1. Carregar dados da viagem.
2. Resolver CT-e/CIOT.
3. Resolver composição.
4. Montar payload.
5. Validar estrutura.

**Regras de negócio e restrições**
- Referência única.
- Mapeamento desacoplado da interface.
- Campos obrigatórios dependentes do modal devem ser validados.

**Critérios de aceite**
- Payload possui documentos e composição corretos.
- Pendência impede envio inválido.
- Dados são rastreáveis até a origem.

### 32 — [MDF-e] Emitir MDF-e via Focus NF · Integrações

**Produto / Tela:** Documentação / MDF-e

Como operador, quero emitir o MDF-e dentro da Frotak, para que o pacote documental da viagem seja
concluído.

**Fluxo esperado**
1. Operador confirma.
2. Sistema envia à Focus NF.
3. Pré-validação é processada.
4. Documento entra em processamento.
5. SmartFlow aguarda resultado.

**Regras de negócio e restrições**
- Evitar duplicidade.
- Tratar pré-validação síncrona.
- Processamento posterior deve atualizar automaticamente.

**Critérios de aceite**
- MDF-e válido é enviado uma única vez por referência.
- Microstatus “processando” aparece.
- Erro síncrono fica visível.

### 33 — [MDF-e] Webhook, consulta e tratamento de rejeição · Integrações

**Produto / Tela:** Backend / MDF-e

Como sistema Frotak, quero acompanhar automaticamente o resultado do MDF-e, para que o SmartFlow
avance sem acompanhamento manual externo.

**Fluxo esperado**
1. Focus envia webhook ou Frotak consulta.
2. Documento é autorizado ou rejeitado.
3. Sistema atualiza status.
4. Rejeição permite correção/nova tentativa.

**Regras de negócio e restrições**
- Webhook idempotente.
- Consulta como fallback.
- Manter histórico de tentativas.

**Critérios de aceite**
- Autorização é refletida automaticamente.
- Rejeição exibe código/mensagem.
- Consulta recupera webhook perdido.

### 34 — [MDF-e] Armazenar e visualizar MDF-e autorizado · Backend

**Produto / Tela:** Detalhe do Frete / Documentos

Como usuário, quero acessar o MDF-e autorizado, para que XML, DAMDFE e dados de autorização fiquem
centralizados.

**Fluxo esperado**
1. MDF-e autorizado.
2. Persistir retorno.
3. Exibir documento no frete.
4. Disponibilizar arquivos.

**Regras de negócio e restrições** — armazenar: chave; protocolo; XML; DAMDFE; status;
timestamps.

**Critérios de aceite**
- Documento aparece na operação correta.
- XML e DAMDFE são acessíveis.
- Chave/protocolo são exibidos.

### 35 — [MDF-e] Cancelar MDF-e · Integrações

**Produto / Tela:** Documentação / MDF-e

Como usuário autorizado, quero cancelar MDF-e elegível, para que uma operação que não seguirá
viagem seja tratada corretamente.

**Fluxo esperado**
1. Selecionar Cancelar.
2. Informar justificativa.
3. Validar situação.
4. Enviar evento à Focus NF.
5. Atualizar documento.

**Regras de negócio e restrições**
- Apenas MDF-e autorizado e elegível.
- Cancelamento é diferente de encerramento.
- Exigir confirmação.

**Critérios de aceite**
- Documento cancelado muda de status.
- Evento/XML fica preservado.
- Operação não avança como viagem liberada.

### 36 — [MDF-e] Encerrar MDF-e · Integrações

**Produto / Tela:** Rota Finalizada / MDF-e

Como operador, quero encerrar o MDF-e após o término da viagem, para que a operação fiscal seja
formalmente concluída.

**Fluxo esperado**
1. Viagem é concluída.
2. Sistema solicita/confirma município e UF de encerramento.
3. Envia evento à Focus NF.
4. Persiste retorno.
5. Marca MDF-e como encerrado.

**Regras de negócio e restrições**
- Encerramento ocorre após operação concluída.
- Não confundir encerramento com cancelamento.
- Erro precisa permanecer pendente.

**Critérios de aceite**
- Evento autorizado atualiza MDF-e.
- XML de encerramento fica armazenado.
- Falha é exibida ao operador.

---

## F · Liberação da viagem

### 37 — [SMARTFLOW] Criar pacote documental da viagem · Backend

**Produto / Tela:** Documentação / App Motorista

Como operador, quero agrupar os documentos liberados da viagem, para que o motorista receba tudo de
forma centralizada.

**Fluxo esperado**
1. CT-e, CIOT e MDF-e obrigatórios ficam concluídos.
2. Sistema monta pacote documental.
3. Exibe ao operador.
4. Envia ao motorista.

**Regras de negócio e restrições** — pacote pode conter: DACTE; DAMDFE; CIOT/dados obrigatórios;
avisos; demais anexos da operação.

**Critérios de aceite**
- Apenas documentos da viagem correta são incluídos.
- Pacote é acessível no detalhe do frete.
- Envio fica registrado.

### 38 — [APP MOTORISTA] Entrega e confirmação dos documentos · Frontend

**Produto / Tela:** App Motorista

Como motorista, quero acessar os documentos da viagem, para que possa iniciar a operação com a
documentação necessária.

**Fluxo esperado**
1. Pacote é liberado.
2. Motorista recebe acesso.
3. Visualiza documentos.
4. Sistema registra recebimento/confirmação conforme regra.

**Regras de negócio e restrições**
- Somente documentos da operação ativa.
- Acesso deve respeitar autenticação/permissão.
- Registrar timestamp.

**Critérios de aceite**
- Motorista consegue visualizar arquivos.
- Expedição consegue saber que foram disponibilizados.
- Confirmação atualiza SmartFlow quando exigida.

### 39 — [SMARTFLOW] Regra de liberação da viagem · Backend

**Produto / Tela:** Documentação / Pipeline

Como sistema Frotak, quero impedir a saída com pendências impeditivas, para que somente operações
documentalmente aptas avancem para Descarga.

**Fluxo esperado**
1. Sistema avalia documentos exigidos.
2. Verifica status de cada um.
3. Verifica demais bloqueios.
4. Libera ou mantém card em Documentação.

**Regras de negócio e restrições**
- CT-e rejeitado: bloqueia.
- CIOT obrigatório ausente/rejeitado: bloqueia.
- MDF-e rejeitado/ausente quando obrigatório: bloqueia.
- Exceção somente por procedimento autorizado e auditado.

**Critérios de aceite**
- Card não avança indevidamente.
- Usuário visualiza exatamente o motivo.
- Exceção exige permissão e motivo.

### 40 — [SMARTFLOW] Conciliação manual para ocorrências documentais · Backend

**Produto / Tela:** SmartFlow / Conciliação Manual

Como operador autorizado, quero corrigir o estado do processo quando a realidade operacional
divergir do sistema, para que exceções não destruam a rastreabilidade.

**Fluxo esperado**
1. Usuário abre conciliação.
2. Seleciona microetapa.
3. Informa fonte, data/hora e motivo.
4. Anexa documentos quando necessário.
5. Sistema registra evento.

**Regras de negócio e restrições**
- Não alterar autorização fiscal/regulatória inexistente.
- Conciliação não pode “fabricar” CT-e/CIOT/MDF-e autorizado.
- Registrar usuário e valores anteriores.

**Critérios de aceite**
- Alteração fica auditada.
- Documentos oficiais continuam dependendo das integrações.
- Histórico mostra estado anterior e novo.

---

## G · Qualidade e produção

### 41 — [SMARTFLOW] Documentação para Frete em Grupo · Backend

**Produto / Tela:** Central de Fretes / Grupo

Como operador, quero que cada caminhão gerado em grupo tenha sua documentação própria, para que
operações criadas em lote não compartilhem documentos indevidamente.

**Fluxo esperado**
1. Criar frete em grupo.
2. Sistema gera um frete por caminhão.
3. Cada frete segue seu próprio ciclo documental.
4. Status são independentes.

**Regras de negócio e restrições**
- Dados comerciais podem ser comuns.
- CT-e, CIOT e MDF-e pertencem à operação individual correspondente.

**Critérios de aceite**
- Documento do caminhão A não aparece no B.
- Falha em um frete não bloqueia os demais.
- Histórico é individual.

### 42 — [SMARTFLOW] Documentação para Tiro Longo · Backend

**Produto / Tela:** Central de Fretes / Tiro Longo

Como operador, quero controlar a documentação por trecho, para que uma rota sequencial não misture
documentos de operações diferentes.

**Fluxo esperado**
1. Criar sequência de trechos.
2. Trator/motorista permanecem vinculados.
3. Cada trecho usa seus próprios dados comerciais/carga.
4. Documentação é gerada conforme cada operação.

**Regras de negócio e restrições**
- Não reutilizar automaticamente CT-e/CIOT/MDF-e de outro trecho.
- Preservar sequência operacional.

**Critérios de aceite**
- Cada trecho identifica seus documentos.
- Operador visualiza sequência corretamente.
- Nenhum arquivo é relacionado ao trecho errado.

### 43 — [AUDITORIA] Timeline documental completa · Backend

**Produto / Tela:** Detalhe do Frete / Histórico

Como gestor, quero visualizar todos os eventos documentais da viagem, para que seja possível
auditar o processo.

**Fluxo esperado**
1. Cada ação/integração gera evento.
2. Timeline ordena os eventos.
3. Usuário autorizado consulta histórico.

**Regras de negócio e restrições** — registrar: usuário/sistema; ação; documento; status
anterior/novo; timestamp; integração; mensagem relevante.

**Critérios de aceite**
- Emissão, rejeição, cancelamento, correção e encerramento são visíveis.
- Histórico não pode ser alterado pelo operador comum.

### 44 — [OBSERVABILIDADE] Logs e monitoramento das integrações · Integrações

**Produto / Tela:** Backend / Administração

Como time técnico, quero monitorar Focus NF e ANTT, para que falhas externas sejam diagnosticadas
rapidamente.

**Fluxo esperado**
1. Toda chamada gera registro técnico.
2. Métricas agregam sucesso, falha e latência.
3. Falhas críticas geram alerta.
4. Suporte consegue localizar operação pelo identificador interno.

**Regras de negócio e restrições**
- Não registrar segredos/certificados.
- Correlation ID por operação/requisição.
- Separar erro de negócio de erro técnico.

**Critérios de aceite**
- Chamadas podem ser rastreadas ponta a ponta.
- Tokens/certificados não aparecem nos logs.
- Falha pode ser relacionada ao frete afetado.

### 45 — [QA] Homologação ponta a ponta · Backend

**Produto / Tela:** SmartFlow / Integrações

Como time de produto/desenvolvimento, quero validar todo o fluxo em homologação, para que a entrada
em produção não dependa de testes isolados.

**Fluxo esperado** — testar ao menos: frete criado; NF-e aprovada; CT-e autorizado; CIOT gerado;
MDF-e autorizado; pacote enviado ao motorista; descarga concluída; CIOT/MDF-e encerrados. Também
testar cenários de erro.

**Regras de negócio e restrições** — cenários obrigatórios: sucesso completo; CT-e rejeitado;
CIOT rejeitado; MDF-e rejeitado; webhook perdido; cancelamento; CC-e; indisponibilidade ANTT;
duplicidade de requisição.

**Critérios de aceite**
- Caminho feliz completo homologado.
- Erros não corrompem a operação.
- Nenhuma emissão duplicada.
- Evidências de testes armazenadas.

### 46 — [DEPLOY] Ativação controlada em produção · Backend

**Produto / Tela:** Plataforma Frotak

Como administrador da plataforma, quero ativar o novo fluxo por cliente, para que a implantação
seja gradual e reversível.

**Fluxo esperado**
1. Cliente é configurado.
2. Integrações são verificadas.
3. Feature é habilitada.
4. Primeiras operações são monitoradas.
5. Expansão ocorre após validação.

**Regras de negócio e restrições**
- Utilizar feature flag/configuração por tenant.
- Não ativar cliente sem credenciais/certificado válidos.
- Manter rollback operacional.
- Monitorar primeiras emissões.

**Critérios de aceite**
- Ativação de um cliente não afeta outro.
- É possível desabilitar o novo fluxo sem perda documental.
- Logs e monitoramento estão ativos antes da liberação.
