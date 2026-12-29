# ANTT · CIOT direto pela ETC (pesquisa de 2026-12-28)

## Documento técnico

O "DCS vigente" citado no backlog é o **Documento de Contrato de Serviço — Pagamento Eletrônico
de Frete, Serviços PEF, versão 1.1 (13/05/2026, SUTEC/SUROC ANTT)**, já com a Medida Provisória
nº 1.343/2026 (piso mínimo de frete). Cópia em
[`../referencias/antt-dcs-pef-v1.1.pdf`](../referencias/antt-dcs-pef-v1.1.pdf) (texto extraído em
`antt-dcs-pef-v1.1.txt`; sha256 do PDF
`ab9bd2ef264ffcc2fd50ba531c7db8d65dc43c7140dc04bf0add9cff212326ca`). A ANTT não publica o
documento em endereço aberto; esta cópia veio do repositório público `rumbleh/laravel-ciot-antt`
(licença MIT), que o distribui junto do código. Contato da ANTT no documento: `pef@antt.gov.br`.

## O que o DCS define

- Web service **síncrono, REST com JSON**, métodos POST ou GET.
- **TLS 1.2 com autenticação mútua**: certificado ICP-Brasil A1 ou A3 do CNPJ titular, com
  `otherName` OID 2.16.76.1.3.3 e uso estendido "Autenticação Cliente". O certificado precisa
  estar **cadastrado previamente** na ANTT (regra C1: rejeita certificado que não pertence a um
  transportador do RNTRC). Não há usuário e senha.
- Endereços (página 66): homologação `https://appservices-hml.antt.gov.br/pefServices`;
  produção `https://appservices.antt.gov.br/pefServices`. O próprio DCS avisa: "No momento da
  implementação será necessário solicitar à ANTT o host e contexto".
- Homologação: todas as funções de produção, sem validade; mesmas exigências de certificado. O uso
  em produção depende de aprovação prévia depois da homologação.
- Sucesso: códigos 110 ("Dados inseridos com sucesso!") e 111 ("Consulta realizada com sucesso!").
  Rejeição devolve código e mensagem. Regras de negócio B1 a B122 e de certificado C1.
- Oito serviços:
  1. `ConsultarSituacaoTransportador` — RNTRC ativo, categoria (TAC, ETC, CTC), equiparado a TAC.
  2. `ConsultarFrotaTransportador` — situação de cada placa na frota do transportador.
  3. `DeclaracaoOperacaoTransporte` — registra a operação e devolve CIOT, código verificador,
     protocolo e, quando houver, `AvisoTransportador`.
  4. `CancelamentoOperacaoTransporte` — só operação ainda não realizada.
  5. `RetificacaoOperacaoTransporte` — até a data limite; carga lotação não retifica.
  6. `EncerramentoOperacaoTransporte` — operação executada e concluída.
  7. `ConsultarExcecao` — transportador na lista de exceções.
  8. `ConsultarCIOTGerado` — código da operação com dígito verificador.
- Campos de piso mínimo na declaração: `CodigoTipoCarga`, `DistanciaPercorrida`, `NumeroEixos`,
  `IndAltoDesempenho`, `IndRetornoVazio`, `ComposicaoVeicular`.

O detalhe de cada campo e regra será lido do DCS na Onda 5 (demandas 20 a 29), e os nomes JSON
seguem o documento, sem adivinhação.

## Regime atual (normas de 2026)

Fontes secundárias: boletim NDVC de 05/05/2026
(<https://ndvc.com.br/2026/05/05/portaria-suroc-no-6-2026-o-novo-regime-operacional-do-ciot-e-seus-impactos-para-as-transportadoras/>),
SETCESP de 27/04/2026 (<https://setcesp.org.br/noticias/antt-novas-regras-para-o-ciot/>), BrainCargo
(<https://braincargo.com.br/blog/como-emitir-ciot-na-antt/>) e o FAQ da ANTT
(<https://www.gov.br/antt/pt-br/assuntos/cargas/ciot-para-todos-1/perguntas-frequentes>, lido
só em parte). **Conferir no texto oficial da Portaria SUROC nº 6/2026 antes de fechar as regras de
prazo.**

- MP nº 1.343/2026, Resolução ANTT nº 6.078/2026 e Portaria SUROC nº 6/2026: vigência em
  24/05/2026. O CIOT passa a valer para praticamente todo transporte rodoviário remunerado de
  cargas. A Resolução 6.078/2026 vincula o CIOT ao MDF-e.
- **Quem gera direto na ANTT:** a ETC que executa a operação sem subcontratar TAC ou equiparado,
  com mais de três veículos no RNTRC. Com TAC, ETC equiparada (até três veículos) ou CTC, o CIOT
  sai por uma instituição de pagamento (IPEF).
- Tipos de operação: 1 carga lotação, 2 carga fracionada, 3 TAC-agregado.
- Piso mínimo (carga lotação): a ANTT bloqueia a geração quando o valor é menor que o piso
  (Resolução 5.867/2020, tabelas A a D, atualização semestral).
- Cancelamento: até 24 horas em relação ao início (conferir a redação exata).
- Retificação: carga fracionada até o encerramento; TAC-agregado até 30 dias; carga lotação vedada.
- Encerramento: até 5 dias (divergência entre fontes sobre a contagem); encerramento automático
  se não for feito.
- Contingência: só por falha técnica de comunicação ou processamento, com registro do motivo;
  transmissão em até 168 horas.
- Penalidades da MP: R$ 10.500,00 por operação sem CIOT.

## O que depende do cliente

1. Certificado A1 (e-CNPJ) da ETC piloto, com a senha.
2. Pedido à ANTT (`pef@antt.gov.br`): host e contexto do ambiente de homologação e cadastro do
   certificado.
3. Homologação aprovada antes de usar em produção.

## Comportamento confirmado na Onda 2 (D32)

- **TLS mútuo no Node.js:** quando o servidor recusa o certificado do cliente (AC não aceita, ou
  certificado não cadastrado), o Node não recebe alerta TLS: a conexão cai com `ECONNRESET`
  ("Client network socket disconnected before secure TLS connection was established" no TLS 1.2,
  "socket hang up" no TLS 1.3). O Central separa esse caso (`tls_reset`: a conexão TCP abriu e caiu
  na negociação) de rede fora do ar e de servidor sem certificado confiável, e diz ao operador que
  em geral é a regra C1, certificado ainda não cadastrado na ANTT para aquele ambiente.
- **Servidores reais, 2026-12-29** (da VPS de serviço e desta máquina, com o adaptador do Central e
  um certificado de teste):
  - homologação (`appservices-hml.antt.gov.br`): o DNS responde, mas a porta 443 não abre conexão.
    A ANTT só atende quem ela liberou, o que bate com o pedido de acesso por `pef@antt.gov.br`. O
    Central chama esse caso de `unreachable` e diz ao operador para confirmar com a ANTT o endereço
    do ambiente e a liberação do servidor do FrotaK. Junto do certificado da empresa piloto, é
    preciso pedir à ANTT a liberação do endereço de saída da VPS de serviço;
  - produção (`appservices.antt.gov.br`): a porta abre e, com um certificado que a ANTT não
    cadastrou, a conexão cai na negociação TLS (`tls_reset`), como no simulador. Nada chega a ser
    enviado.
- **Teste de conexão sem declarar nada:** `ConsultarSituacaoTransportador` (CNPJ e RNTRC do
  emitente) e `ConsultarFrotaTransportador` com as placas da frota própria, em lotes de 50. A
  resposta traz `RNTRCAtivo`, `TipoTransportador` (TAC, ETC ou CTC) e `EquiparadoTAC`.
- **RNTRC com 9 dígitos:** o RNTRC de 8 dígitos vai com um zero na frente (`012345678`).
- **Campos sem diferenciar maiúsculas:** a leitura aceita `Codigo` e `codigo`, e `Codigo` e
  `Mensagem` em texto ou em lista. Sucesso é todo código em 110 ou 111.
- **Elegibilidade ao CIOT direto:** RNTRC ativo, categoria ETC e não equiparada a TAC pela ANTT. A
  regra "mais de três veículos" vem da própria ANTT (`EquiparadoTAC`), que conhece a frota
  registrada. Placa da frota própria fora do RNTRC é aviso: o CIOT com ela seria recusado (B15),
  mas a empresa continua elegível.
