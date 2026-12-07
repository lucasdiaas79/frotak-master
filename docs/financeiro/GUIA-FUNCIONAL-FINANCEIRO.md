# Guia funcional do Financeiro FrotaK

> Este guia explica, em linguagem simples, **como o Financeiro da FrotaK funciona no dia a dia**: o que cada tela mostra,
> de onde vem cada número, o que acontece sozinho e o que precisa ser feito à mão.
> Ele ensina a lógica com exemplos. Para tabelas, funções e código, veja o [documento técnico](./FINANCEIRO.md).

---

## Sumário

1. [A ideia em uma página](#1-a-ideia-em-uma-página)
2. [As palavras que você precisa conhecer](#2-as-palavras-que-você-precisa-conhecer)
3. [De onde vêm as informações](#3-de-onde-vêm-as-informações)
4. [O que acontece sozinho (automações)](#4-o-que-acontece-sozinho-automações)
5. [A vida de uma conta: do lançamento à baixa](#5-a-vida-de-uma-conta-do-lançamento-à-baixa)
6. [Contas a Receber](#6-contas-a-receber)
7. [Contas a Pagar](#7-contas-a-pagar)
8. [Como o valor do frete é calculado](#8-como-o-valor-do-frete-é-calculado)
9. [Abastecimento: custo e consumo (km/L)](#9-abastecimento-custo-e-consumo-kml)
10. [O caixa da viagem do motorista](#10-o-caixa-da-viagem-do-motorista)
11. [Diárias do motorista](#11-diárias-do-motorista)
12. [Bancos e Caixas](#12-bancos-e-caixas)
13. [Fluxo de Caixa](#13-fluxo-de-caixa)
14. [DRE Gerencial](#14-dre-gerencial)
15. [Rentabilidade](#15-rentabilidade)
16. [Visão Geral (cockpit)](#16-visão-geral-cockpit)
17. [Salários](#17-salários)
18. [Despesas recorrentes](#18-despesas-recorrentes)
19. [Gerenciais (categorias) e Apropriações (setores)](#19-gerenciais-categorias-e-apropriações-setores)
20. [Quem pode fazer o quê](#20-quem-pode-fazer-o-quê)
21. [Um exemplo completo, do frete ao resultado](#21-um-exemplo-completo-do-frete-ao-resultado)
22. [Perguntas frequentes](#22-perguntas-frequentes)
23. [Cuidados e limitações conhecidas](#23-cuidados-e-limitações-conhecidas)

---

## 1. A ideia em uma página

O Financeiro da FrotaK responde a três perguntas da transportadora:

1. **Quanto eu tenho para receber e para pagar, e quando?** → Contas a Receber, Contas a Pagar e Fluxo de Caixa.
2. **Eu tive lucro no mês?** → DRE Gerencial e Visão Geral.
3. **Qual caminhão, frete e cliente dá lucro ou prejuízo?** → Rentabilidade.

O grande diferencial é que **a maior parte dos lançamentos nasce sozinha a partir da operação**:

- Quando um frete termina, o sistema cria a conta a receber do cliente.
- Quando o motorista registra um abastecimento no app, o sistema cria a conta a pagar ao posto.
- Quando o motorista lança um pedágio, uma alimentação ou retira um vale no posto, o sistema cria a conta a pagar.
- Quando a central aprova as diárias do motorista, o sistema cria a conta a pagar das diárias.

O que não vem da operação (aluguel, internet, salários, impostos, parcelas de caminhão etc.) é lançado à mão,
uma vez só ou como despesa recorrente.

Tudo vira uma **conta (título)**. Toda conta tem:
- **quanto** (valor),
- **de quando é** (competência: o mês a que o gasto ou a receita pertence),
- **quando vence** (vencimento),
- **onde ela pesa** (categoria, caminhão, frete, motorista, setor).

Quando o dinheiro entra ou sai de verdade, você dá **baixa** na conta, escolhendo o banco ou caixa. A partir dessas
três informações (conta, vencimento e baixa) o sistema monta todos os relatórios.

```mermaid
flowchart LR
  OP[Operação<br/>fretes, abastecimentos,<br/>despesas, vales, diárias] --> C[Contas a pagar<br/>e a receber]
  MAN[Lançamentos manuais<br/>aluguel, salários,<br/>recorrentes] --> C
  C -->|quando vence| PREV[Fluxo previsto]
  C -->|quando paga/recebe| REAL[Fluxo realizado<br/>e saldo dos bancos]
  C -->|mês de competência| DRE[DRE: lucro do mês]
  C -->|caminhão e frete| RENT[Rentabilidade]
```

---

## 2. As palavras que você precisa conhecer

| Palavra | O que quer dizer na prática |
|---|---|
| **Título / conta** | Um valor a pagar ou a receber. Ex.: "Abastecimento de Diesel - ABC1D23, R$ 2.500". |
| **A Receber** | Dinheiro que vai entrar (normalmente fretes). |
| **A Pagar** | Dinheiro que vai sair (posto, pedágio, salário, aluguel...). |
| **Parcela** | Uma conta pode ser dividida em parcelas, cada uma com seu vencimento. |
| **Competência** | O mês a que aquele valor pertence. Um frete feito em novembro e recebido em dezembro é receita de **novembro**. |
| **Vencimento** | O dia em que se espera pagar ou receber. |
| **Baixa** | O registro de que o dinheiro entrou ou saiu. Na tela aparece como "Pagamento" ou "Recebimento". |
| **Estorno** | Desfazer uma baixa lançada por engano. A baixa não é apagada; é criada uma baixa contrária. |
| **Rascunho** | Conta salva, mas ainda não lançada. Não aparece nos relatórios. Pode ser editada. |
| **Lançado** | Conta oficial. Entra nos relatórios. Não pode mais ser editada, só cancelada (se não tiver baixa). |
| **Categoria (Gerencial)** | A natureza do gasto ou receita, ex.: Combustíveis, Pedágio, Receitas com Fretes. Define em que linha da DRE o valor aparece. |
| **Apropriação / Setor** | O "dono" do custo dentro da empresa: Empresa, Operação, Administrativo, Oficina. |
| **Apropriar a um caminhão ou frete** | Dizer que aquele gasto ou receita pertence a um caminhão ou a um frete. É isso que alimenta a Rentabilidade. |
| **Parceiro** | Cliente ou fornecedor. Um mesmo CNPJ pode ser cliente e fornecedor. |
| **Cliente pagador** | Quem paga o frete. Em CIF é o remetente; em FOB é o destinatário. |
| **Ciclo / tiro longo** | Uma viagem que pode ter vários fretes seguidos, com o mesmo caixa do motorista e o mesmo odômetro inicial e final. |
| **Vale** | Dinheiro que o motorista retira no posto para gastar na viagem. A empresa fica devendo ao posto. |
| **Caixa da viagem** | O dinheiro que está na mão do motorista durante a viagem. |
| **Base "Lançamento"** | Relatório pelo mês de competência (o que foi gerado no mês). |
| **Base "Conciliação"** | Relatório pelo dinheiro que efetivamente entrou e saiu no mês. |

### Situação de uma conta

| Situação | Quando aparece |
|---|---|
| **Rascunho** | Salva, mas não lançada. |
| **Em aberto** | Lançada e sem pagamento, ainda dentro do prazo. |
| **Vencido** | Tem saldo e a data de vencimento já passou. |
| **Parcial** | Parte do valor já foi paga ou recebida. |
| **Quitado** | Totalmente paga ou recebida. |
| **Cancelado** | Cancelada com um motivo (só é possível se ninguém pagou nada dela). |

---

## 3. De onde vêm as informações

### 3.1 O que vem do app do motorista

O motorista só consegue lançar algo se estiver com **um frete ativo** no caminhão. Tudo o que ele lança fica preso
àquele frete e àquela viagem.

| O motorista faz no app | O que ele informa | O que acontece no Financeiro |
|---|---|---|
| **Registra abastecimento** | Posto, odômetro, litros e valor do Diesel e/ou da ARLA, forma de pagamento, foto da bomba e do cupom | Uma **conta a pagar ao posto** para cada combustível (diesel e ARLA separados), ligada ao caminhão e ao frete. |
| **Lança uma despesa** | Tipo (pedágio, alimentação, estacionamento, manutenção, outros), descrição, valor e **se pagou com o dinheiro da viagem** ou se a empresa vai pagar | Uma **conta a pagar**. Se pagou com o dinheiro da viagem, a conta já nasce **paga** pelo "Caixa em poder dos motoristas". |
| **Retira um vale no posto** | Posto e valor | Uma **conta a pagar ao posto** (a empresa deve o vale) e o dinheiro entra no **caixa da viagem**. |
| **Informa as diárias** no fim da viagem | Quantidade de diárias | Fica aguardando a central. Quando aprovada, vira **conta a pagar**. |
| **Finaliza a entrega** | Comprovante (canhoto, recibo...) e **toneladas descarregadas** | Se o frete é por tonelada, o valor do frete é calculado com essas toneladas. |
| **Informa o KM** no início e no fim da viagem | Odômetro | Usado para calcular a média de consumo da viagem. |

### 3.2 O que vem da central (TMS)

| A central faz | Onde | O que acontece no Financeiro |
|---|---|---|
| Cria o frete | Operação | Define valor (fixo ou por tonelada), remetente, destinatário, CIF/FOB e prazo de pagamento. |
| Encerra (arquiva) o frete | Operação | Gera a **conta a receber** do cliente. |
| Aprova ou recusa diárias | Diárias | Aprovou → conta a pagar. |
| Lança uma conta avulsa | A Pagar / A Receber → Novo | Conta manual (ex.: aluguel, conserto, venda de sucata). |
| Cadastra uma despesa recorrente | Recorrências | O sistema cria a conta todo mês sozinho. |
| Cadastra salários | Salários | Gera a conta a pagar do salário do mês. |
| Cadastra bancos, categorias e setores | Bancos e Caixas, Gerenciais, Apropriações | Estrutura usada por todas as contas. |
| Dá baixa nas contas | A Pagar / A Receber | Movimenta o saldo dos bancos e o fluxo de caixa. |
| Pede à Frotak IA para lançar uma despesa | Frotak IA | Despesa de frete lançada pelo operador, vira conta a pagar. |

---

## 4. O que acontece sozinho (automações)

```mermaid
flowchart TD
  A[Frete encerrado] --> R[Conta a RECEBER do cliente pagador<br/>valor do frete menos ICMS<br/>vence em: data de encerramento + prazo]
  B[Abastecimento no app] --> P1[Conta a PAGAR ao posto<br/>categoria Combustíveis ou ARLA<br/>vence em: data + prazo do posto]
  C[Despesa no app] --> P2[Conta a PAGAR<br/>categoria conforme o tipo]
  C -->|paga com dinheiro da viagem| BX[Baixa automática<br/>no Caixa em poder dos motoristas]
  D[Vale no posto] --> P3[Conta a PAGAR ao posto<br/>fora da DRE]
  D --> CX[+ dinheiro no Caixa em poder dos motoristas]
  E[Diária aprovada] --> P4[Conta a PAGAR das diárias<br/>dividida entre os fretes da viagem]
  F[Todo dia de madrugada] --> P5[Contas das despesas recorrentes do mês]
```

### Como o sistema escolhe o vencimento

Ele procura, nesta ordem:
1. O **prazo do próprio frete** (se a central informou ao criar o frete).
2. O **prazo padrão do parceiro** (cliente ou posto). Ex.: "Posto Taiçoca: 15 dias".
3. O **prazo padrão da empresa** (configurado no Financeiro).
4. Se nada foi configurado: **vence no mesmo dia**.

**Exemplo:** o motorista abastece no Posto Taiçoca em 10/12. O posto tem prazo de 15 dias. A conta a pagar vence em 25/12.

### Como o sistema escolhe a categoria

| Lançamento | Categoria (linha da DRE) |
|---|---|
| Frete | Receitas com Fretes |
| Diesel | Combustíveis |
| ARLA | Despesas c/ ARLA |
| Pedágio | Pedágio |
| Alimentação | Diárias da Frota |
| Estacionamento, Outros | Despesas Diversas |
| Manutenção | Manutenção Geral |
| Diária | Diárias da Frota |
| Vale no posto | Vales de Viagem a Pagar (não entra na DRE, é só uma dívida) |

### Quando a automação não consegue

Se faltar algo importante, o sistema **não inventa**. Ele separa o lançamento para revisão e mostra o aviso
**"Lançamentos financeiros precisam de atenção"** no topo do Financeiro. Os motivos mais comuns:

- Frete sem valor.
- Frete sem cliente pagador (remetente/destinatário sem cadastro).
- Abastecimento sem caminhão.
- Tipo de despesa desconhecido.

A operação **nunca trava** por causa do financeiro: o motorista e a central continuam trabalhando, e o sistema tenta de novo
sozinho a cada 5 minutos (até 5 tentativas).

---

## 5. A vida de uma conta: do lançamento à baixa

```mermaid
flowchart LR
  R[Rascunho] -->|Lançar| A[Em aberto]
  A -->|passou o vencimento| V[Vencido]
  A -->|paga uma parte| PA[Parcial]
  V -->|paga uma parte| PA
  PA -->|paga o resto| Q[Quitado]
  A -->|paga tudo| Q
  V -->|paga tudo| Q
  R -->|Cancelar| C[Cancelado]
  A -->|Cancelar| C
  Q -.estorno.-> PA
  PA -.estorno.-> A
```

### 5.1 Lançando uma conta manual

Em **A Pagar** ou **A Receber**, clique em **Novo** e preencha:

| Campo | Para que serve |
|---|---|
| Parceiro | Cliente ou fornecedor. Dá para cadastrar um novo na hora (nome, CPF/CNPJ, prazos padrão). |
| Categoria | Em que linha da DRE vai aparecer (ex.: Aluguéis, Internet, Manutenção Geral). |
| Descrição e número/documento | Para identificar (ex.: "NF 1234 - Oficina do Zé"). |
| Valor | Valor total. |
| Competência | Mês a que pertence. **É isso que decide em que mês a despesa pesa na DRE.** |
| Emissão e data de lançamento | Datas de controle. |
| Situação | **Rascunho** (posso mexer depois) ou **Lançado** (oficial). |
| Parcelas | "Valores iguais, mensal": informe quantas e o 1º vencimento. Ou "Valores e datas personalizados". |
| Tipo de apropriação | Empresa inteira, Setor, Caminhão ou Funcionário (e, se quiser, produto). |
| Recorrência | Marque "Recorrente" para o sistema repetir essa conta todo mês. |

**Como as parcelas iguais são divididas:** R$ 1.000 em 3 vezes → R$ 333,33 + R$ 333,33 + **R$ 333,34**. A última parcela
leva os centavos que sobram. Os vencimentos são mês a mês a partir do primeiro.

**Regras importantes:**
- Só dá para **editar enquanto é rascunho**.
- Uma conta lançada só pode ser **cancelada**, com motivo, e **somente se nada foi pago**.
- Nas parcelas personalizadas, a soma tem que bater com o valor total.

### 5.2 Dando baixa (pagando ou recebendo)

Clique em **Baixar** na conta e informe:

| Campo | Exemplo |
|---|---|
| Banco / caixa | Conta corrente Itaú |
| Data | 20/12 |
| Forma | PIX, Transferência, Boleto, Cartão, Dinheiro, Outro |
| Valor principal | Quanto do valor da conta está sendo pago (pode ser parcial) |
| Juros, Multa, Desconto | Se houver |

**O valor que sai (ou entra) no banco é:** principal + juros + multa − desconto.

**Exemplo:** conta de R$ 1.000 paga com 5 dias de atraso, R$ 20 de multa e R$ 10 de juros.
- Valor principal: R$ 1.000 → a conta fica **Quitada**.
- Sai do banco: **R$ 1.030**.
- Na DRE: R$ 1.000 na categoria da conta + R$ 20 em **Multas Pagas** + R$ 10 em **Juros Pagos**.

Desconto funciona ao contrário:
- Desconto que **você ganhou** ao pagar um fornecedor vira receita de **Descontos Obtidos**.
- Desconto que **você deu** ao receber de um cliente vira despesa de **Descontos Concedidos**.

### 5.3 Pagando várias contas de uma vez (lote)

Em **A Pagar**, selecione várias contas e clique em baixar selecionados. Dê um **nome ao pagamento**
(ex.: "Faturas Posto Taiçoca - novembro"), escolha o banco, data e forma. Cada conta é paga pelo **saldo total**, sem
juros ou desconto. No Fluxo de Caixa, esse pagamento aparece **agrupado com o nome que você deu**, e dá para abrir e
ver cada conta que fez parte dele. Em A Receber também dá para receber várias de uma vez, mas sem nome de lote.

### 5.4 Errei a baixa: estorno

No detalhe da conta, escolha a baixa e **estorne**, informando o motivo. O dinheiro volta para o saldo do banco, a conta volta
a ficar em aberto (ou parcial) e tudo fica registrado no histórico. Nada é apagado.

---

## 6. Contas a Receber

**O que entra aqui:** principalmente os **fretes encerrados**. Também contas manuais (ex.: reembolso, venda de sucata) e
receitas recorrentes.

### Como nasce a conta de um frete
1. A central cria o frete com valor, remetente, destinatário, CIF ou FOB e (opcional) prazo.
2. O motorista faz a viagem. Se o frete é por tonelada, informa as toneladas ao finalizar a entrega.
3. A central **encerra/arquiva** o frete.
4. O sistema cria a conta a receber:
   - **Cliente:** CIF → remetente; FOB → destinatário.
   - **Valor:** valor do frete **menos o ICMS da rota** (seção 8).
   - **Competência:** data de encerramento.
   - **Vencimento:** encerramento + prazo (frete → cliente → empresa → mesmo dia).
   - **Ligada a:** frete, caminhão, produto, cliente, setor Operação.

### O que a tela mostra
- **Em aberto:** quanto ainda falta receber.
- **Vencido:** quanto já passou do prazo, e quantas contas.
- **Recebido no período.**
- **Próximos 7 dias.**
- Lista ordenada pelo vencimento mais próximo, com filtros por situação, origem (frete, manual, recorrente...), cliente,
  categoria, setor, período de vencimento e faixa de valor.

---

## 7. Contas a Pagar

**O que entra aqui:** abastecimentos, despesas de viagem, vales no posto, diárias, salários, adiantamentos, despesas
recorrentes e contas manuais.

### O que a tela mostra
- **Em aberto, Vencido, Pago no período, Próximos 7 dias.**
- **Pressão de pagamentos:** quanto vence em cada faixa: vencido, até 7 dias, de 8 a 15 dias, de 16 a 30 dias e depois de 30 dias.
  Serve para planejar o caixa.
- Mesmos filtros da tela A Receber, com a origem "Abastecimento" disponível.
- Pagamento em lote com nome.

### De onde vem cada tipo de conta a pagar

| Origem | Fornecedor na conta | Observação |
|---|---|---|
| Abastecimento | O posto (pelo nome digitado no app) | Diesel e ARLA viram contas separadas. |
| Despesa de viagem | "Despesas operacionais do motorista" | Se paga com o dinheiro da viagem, já nasce paga. |
| Vale no posto | O posto escolhido | É a dívida com o posto pelo dinheiro que o motorista pegou. |
| Diária | (sem fornecedor; o motorista aparece na descrição) | Só depois que a central aprova. |
| Salário | Funcionário | Valor líquido do mês. |
| Recorrente | O fornecedor da regra | Gerada todo mês. |

---

## 8. Como o valor do frete é calculado

### 8.1 Frete fixo ou por tonelada
- **Fixo:** o valor que a central digitou.
- **Por tonelada:** preço por tonelada × toneladas descarregadas (informadas pelo motorista ao finalizar a entrega).
  - Exemplo: R$ 180/t × 32,5 t = **R$ 5.850,00**.

### 8.2 ICMS automático pela rota
O sistema olha o estado (UF) do remetente e do destinatário:

| Situação | Alíquota |
|---|---|
| Mesmo estado | Alíquota interna do estado (ex.: SP 12%, MG 18%, BA 20,5%, SE 19%, PR 12%, RJ 22%) |
| Sai de SP, RJ, MG, PR, SC ou RS para um estado fora desse grupo | 7% |
| Qualquer outra viagem entre estados | 12% |
| Falta o estado no cadastro | 0% |

### 8.3 Receita que vai para o Financeiro
**Receita = valor do frete − ICMS.**

Exemplo: frete de R$ 10.000 de São Paulo (SP) para Aracaju (SE). SP é do grupo e SE não → 7%.
- ICMS: R$ 700.
- Conta a receber: **R$ 9.300**.
- A observação da conta mostra: valor bruto R$ 10.000, alíquota 7%, desconto R$ 700.

> Por isso a DRE já mostra a receita do frete **líquida do ICMS**.

---

## 9. Abastecimento: custo e consumo (km/L)

### 9.1 O custo
Cada abastecimento vira uma conta a pagar ao posto no valor informado pelo motorista, ligada ao caminhão e ao frete.
O diesel cai em **Combustíveis** e a ARLA em **Despesas c/ ARLA**. O abastecimento **não sai do caixa da viagem**: é a empresa
que paga o posto (normalmente no fechamento da fatura).

### 9.2 A média de consumo (tela Abastecimentos)

**Visão geral (por caminhão):** usa só os abastecimentos de **diesel**, em ordem de odômetro.

1. O primeiro abastecimento é só o ponto de partida.
2. A cada abastecimento seguinte: km rodados = odômetro atual − odômetro anterior; litros = litros deste abastecimento.
3. **Km/L = soma dos km ÷ soma dos litros.**
4. Se o odômetro voltou ou repetiu, aquele trecho é ignorado.

Exemplo:

| Abastecimento | Odômetro | Litros | Km do trecho |
|---|---|---|---|
| 1º | 100.000 | 400 | (início) |
| 2º | 101.200 | 500 | 1.200 |
| 3º | 102.700 | 600 | 1.500 |

Km/L = (1.200 + 1.500) ÷ (500 + 600) = 2.700 ÷ 1.100 = **2,45 km/L**.

A tela também mostra, por caminhão: postos usados, número de abastecimentos, litros de diesel, litros de ARLA e valor gasto,
com filtros de placa, combustível, posto e período.

**Visão por frete (viagem/tiro longo):**
- Km rodados = KM final da viagem − KM inicial (informados pelo motorista).
- Litros = todo o diesel abastecido na viagem.
- **Km/L = km rodados ÷ litros.**

Exemplo: saiu com 200.000 km, voltou com 203.600 km e abasteceu 1.500 litros → 3.600 ÷ 1.500 = **2,40 km/L**.

### 9.3 Operação com embarcador (tanque cheio a tanque cheio)
Para clientes com o módulo de controle de combustível, o motorista marca se encheu o tanque. A média é calculada **de tanque
cheio a tanque cheio**: soma os litros de todos os abastecimentos entre dois "tanque cheio" e divide pelos km entre eles. É a
forma mais precisa. Esse fluxo também confere o abastecimento:
- **Bloqueia** se o odômetro for menor que o anterior ou se os litros passarem do tamanho do tanque.
- **Alerta** (o motorista justifica e a central aprova ou recusa) em casos como: velocidade média impossível, km diferente do
  rastreador, abastecimentos muito próximos, preço acima do combinado com o posto, ARLA fora da faixa ou abastecimento longe do posto.

---

## 10. O caixa da viagem do motorista

É o controle do dinheiro que fica **na mão do motorista** durante a viagem.

```mermaid
flowchart LR
  V[Vale no posto<br/>+ R$ 1.000] --> CX((Caixa da viagem))
  CX --> PD[Pedágio pago com o caixa<br/>− R$ 80]
  CX --> AL[Alimentação paga com o caixa<br/>− R$ 60]
  CX --> S[Saldo com o motorista<br/>R$ 860]
```

Como funciona:
1. **Vale:** o motorista pega R$ 1.000 no posto. A empresa passa a dever R$ 1.000 ao posto (conta a pagar) e o
   "Caixa em poder dos motoristas" sobe R$ 1.000.
2. **Despesa paga com o caixa:** o motorista paga um pedágio de R$ 80 com esse dinheiro. O sistema cria a conta do pedágio
   (que entra como custo na DRE) e já dá baixa nela pelo caixa do motorista. O caixa cai para R$ 920.
3. **Despesa que a empresa paga:** se ele marcar "empresa vai pagar", a conta fica em aberto para a central pagar e o caixa não muda.
4. **Abastecimento** nunca mexe no caixa da viagem.
5. **Fechamento da viagem:** saldo = vales recebidos − despesas pagas com o caixa. Esse saldo fica gravado na viagem.

> Repare: o **custo** da viagem aparece pelas despesas (pedágio, alimentação). O vale em si **não é custo**, é só a dívida com o
> posto. Assim nada é contado duas vezes na DRE.

---

## 11. Diárias do motorista

1. A empresa configura: diárias habilitadas, **valor de cada diária** e **em quantos dias paga** (padrão 5).
2. No fim da viagem, o motorista informa **quantas diárias** teve (de 1 a 120).
3. Total = quantidade × valor da diária. Ex.: 6 × R$ 90 = **R$ 540**.
4. A central **aprova ou recusa**.
5. Aprovou → conta a pagar de R$ 540 em **Diárias da Frota**, vencendo em hoje + prazo.
6. O valor é **dividido entre os fretes da viagem**, na proporção do valor de cada frete:
   - Viagem com frete A de R$ 6.000 e frete B de R$ 3.000 → A leva 2/3 (R$ 360) e B leva 1/3 (R$ 180).
   - Se nenhum frete tiver valor, divide em partes iguais. Se a viagem não teve frete concluído, vai inteiro para o caminhão.

---

## 12. Bancos e Caixas

Cadastro das contas onde o dinheiro fica: conta corrente, poupança, caixa (dinheiro em espécie), carteira ou outros.
Você informa nome, banco, agência, conta, **saldo inicial** e **a data desse saldo**.

**Saldo atual = saldo inicial + recebimentos − pagamentos (± estornos).**

A conta **"Caixa em poder dos motoristas"** é criada sozinha no primeiro vale. O saldo dela mostra quanto dinheiro da empresa
está com os motoristas: sobe com os vales e desce com as despesas pagas com o caixa da viagem.

---

## 13. Fluxo de Caixa

Mostra o dinheiro **entrando e saindo**. Tem duas visões.

### 13.1 Realizado (o que já aconteceu)
Baseado nas **baixas**, pela data da baixa.

```
Saldo inicial  = saldo de abertura dos bancos + tudo que entrou e saiu antes do período
Entradas       = recebimentos do período
Saídas         = pagamentos do período
Saldo final    = saldo inicial + entradas − saídas
```

Exemplo do mês: saldo inicial R$ 50.000; recebeu R$ 120.000; pagou R$ 95.000 → saldo final **R$ 75.000**.

### 13.2 Previsto (o que vai acontecer)
Baseado nas **contas em aberto**, pela data de vencimento. Mostra entradas e saídas previstas no período, o total vencido e
as projeções de **7 e 30 dias** a partir de hoje.

Filtros: período, entradas/saídas/ambos, um banco específico ou todos.
Pagamentos em lote aparecem agrupados com o nome do lote.

> Rascunhos e contas canceladas não entram no fluxo.

---

## 14. DRE Gerencial

A DRE responde: **a empresa deu lucro no período?** É uma DRE **gerencial**, para gestão. Não substitui a contabilidade.

### 14.1 Como monta
Pega todas as contas **lançadas** (inclusive pagas e parciais) e as distribui pelas **categorias**. Cada categoria pertence a um grupo:

| Grupo | Exemplos |
|---|---|
| Receita Bruta | Receitas com Fretes, Reembolsos |
| Descontos Obtidos | Descontos ganhos de fornecedores |
| Deduções da Receita | PIS, COFINS, ICMS lançados à parte |
| Custos Operacionais | Combustíveis, ARLA, Pedágio, Pneus, Manutenção, Diárias, Seguro de frota |
| Despesas Operacionais | Salários, Aluguel, Internet, Contabilidade, Despesas diversas |
| Depreciação e Amortização | Financiamento de veículos, Peças, Consórcio |
| Resultado Financeiro | Juros, Multas, Tarifas bancárias, Descontos concedidos, Empréstimos |
| Impostos sobre Resultado | |
| Outras Receitas/Despesas | Rendimentos, venda de caminhão |
| Pendente de Classificação | Conta sem categoria (precisa corrigir) |

```
Receita líquida        = Receita bruta − Deduções
Resultado bruto        = Receita líquida − Custos operacionais
Resultado operacional  = Resultado bruto − Despesas operacionais − Depreciação
Resultado do período   = tudo somado (receitas − todos os custos e despesas)
Margem                 = Resultado ÷ Receita bruta
```

### 14.2 Lançamento x Conciliação

| | **Lançamento** | **Conciliação** |
|---|---|---|
| Pergunta que responde | "Quanto eu gerei de receita e custo no mês?" | "Quanto dinheiro de fato entrou e saiu, por categoria?" |
| Data usada | Competência da conta | Data da baixa |
| Conta não paga | Entra | Não entra |
| Pagamento parcial | Entra o valor total | Entra só o que foi pago |

Exemplo: frete de novembro de R$ 9.300 recebido em 5 de dezembro.
- Em **Lançamento**: aparece em **novembro**.
- Em **Conciliação**: aparece em **dezembro**.

### 14.3 Filtros
- **Período** (mês, trimestre, ano ou personalizado).
- **Apropriação** (um setor ou a empresa inteira).
- **Caminhão**: mostra a **DRE de um caminhão**, só com o que foi apropriado àquela placa.
- **Base**: Lançamento ou Conciliação.
- Exporta em PDF.

As categorias aparecem em árvore: a linha "Despesas com frota" soma Combustíveis, Pedágio, Pneus etc.

### 14.4 Rateio
Uma conta pode estar dividida entre vários caminhões ou setores. Na DRE, cada parte vai para o seu lugar. Se só parte do valor
foi apropriada, o restante aparece como **"não apropriado"** na categoria da conta. O total nunca passa do valor da conta.

### 14.5 O que fica fora da DRE
- Rascunhos e contas canceladas.
- **Vales no posto** (são só dívida; o custo real vem das despesas).

---

## 15. Rentabilidade

Responde: **qual caminhão, frete ou cliente dá lucro?** Mostra faturamento, custos, resultado e margem.

### 15.1 Lógica
Usa **só o que está ligado a um caminhão ou a um frete**:
- **Faturamento:** contas a receber apropriadas ao caminhão/frete (o frete já líquido de ICMS).
- **Custos:** contas a pagar apropriadas ao caminhão/frete (combustível, pedágio, diárias, manutenção do caminhão, parcelas lançadas para aquela placa...).
- **Resultado** = faturamento − custos.
- **Margem** = resultado ÷ faturamento.

Despesas da empresa que não foram ligadas a nenhum caminhão (aluguel do escritório, contador...) aparecem à parte, como
**custos não apropriados**, no resumo geral.

> **Dica de ouro:** para a rentabilidade por caminhão ficar real, lance manutenção, pneus, seguro e parcela do caminhão
> **apropriados à placa** (Tipo de apropriação = Caminhão).

### 15.2 As três visões
- **Por caminhão:** placa, modelo, motorista, faturamento, custos, resultado, margem, número de fretes e implemento.
  Conta os fretes **encerrados no período**.
- **Por frete:** cada frete encerrado com seu faturamento e os custos lançados naquele frete (abastecimentos, despesas, diárias).
- **Por cliente:** soma dos fretes por cliente pagador. Frete sem cliente aparece como "Sem pagador".

Também mostra **frota própria x terceiros** (pela propriedade do caminhão na data do frete).

### 15.3 Filtros
Período, placa, cliente pagador, origem, destino, produto, modelo de implemento, CIF/FOB e ordenação (mais lucrativo, menor lucro,
maior faturamento, maior custo). Exporta CSV. Com `?demo=1` no endereço, a tela mostra dados de exemplo.

**Exemplo por frete:**
- Frete SP → SE: receita R$ 9.300.
- Diesel na viagem R$ 3.900, ARLA R$ 150, pedágio R$ 620, diárias R$ 360.
- Custos R$ 5.030. Resultado **R$ 4.270**. Margem **45,9%**.

---

## 16. Visão Geral (cockpit)

É a primeira tela do Financeiro. Período padrão: mês atual (pode ser trimestre, ano ou personalizado).

| Card | O que significa |
|---|---|
| **Saldo disponível** | Saldo final dos bancos no período (fluxo realizado). |
| **Resultado do período** | Lucro ou prejuízo pela DRE (Lançamento). |
| **Receitas do período** | Receita bruta da DRE. |
| **Custos + despesas** | Custos operacionais + despesas operacionais. |
| **Margem** | Resultado ÷ receitas. |
| **Posição** | Total a receber e total a pagar em aberto. |
| **Atenção** | A receber vencido, a pagar vencido, o que vence em 7 dias. |
| **Curto prazo** | Entradas e saídas previstas para os próximos 30 dias. |
| **Evolução mensal** | Receita, custos e resultado dos últimos 12 meses. |
| **Fluxo realizado** | Saldo inicial, entradas, saídas e variação. |
| **Top categorias de custo** | As 8 categorias que mais gastaram. |
| **Alertas** | Contas vencidas, saldo previsto negativo em 30 dias, lançamentos sem categoria e integrações em revisão. |

O alerta **"Saldo projetado negativo em 30 dias"** aparece quando: saldo final de hoje + (entradas − saídas dos próximos 30 dias) < 0.

---

## 17. Salários

Uma folha **gerencial** (não calcula INSS/FGTS automaticamente; você lança os valores).

1. **Cadastre o funcionário:** nome, função, motorista vinculado (se for), salário, setor, categoria e dia de pagamento.
   Ao salvar um funcionário novo, o sistema já cria o salário do mês e manda para o Contas a Pagar.
2. **Lançamento do mês:** começa com o salário base. Você pode incluir:
   - **Proventos:** comissão, hora extra, diária, bônus, adicional, benefício, outros.
   - **Descontos:** adiantamento, desconto, outros.
3. **Bruto** = soma dos proventos; **Líquido** = bruto − descontos.
4. Etapas: calcular → aprovar → **enviar ao financeiro** (gera a conta a pagar do **líquido**).
5. O vencimento é o **dia de pagamento no mês seguinte** à competência. Ex.: salário de novembro com dia 5 → vence 05/12.
6. Quando a conta é paga, o salário aparece como **Pago**.

**Adiantamento (vale salarial):**
- Ao lançar, já gera uma conta a pagar na data do adiantamento.
- No fechamento do mês, inclua o adiantamento como desconto no salário. Assim o líquido diminui e o total não é contado duas vezes.
- Exemplo: salário R$ 3.000, adiantamento de R$ 1.000 dia 20 → conta de R$ 1.000 no dia 20 e conta de R$ 2.000 no dia 5.

Indicadores da tela: salários brutos, líquidos, a pagar e pagos. Filtros por mês, funcionário, função, setor e situação.

---

## 18. Despesas recorrentes

Para contas que se repetem: aluguel, internet, seguro, rastreador, parcela de caminhão, contador, pró-labore...

Você cadastra a regra uma vez:

| Campo | Exemplo |
|---|---|
| Nome | Aluguel do galpão |
| Tipo | Despesa recorrente, Custo fixo ou Salário |
| Fornecedor | Imobiliária X |
| Valor mensal | R$ 4.500 |
| Dia de vencimento | 10 |
| Mês inicial / final | jan/2027 até (vazio = sem fim) |
| Categoria e apropriação | Aluguéis / Administrativo (ou um caminhão, para parcela de veículo) |
| Geração | Postar automaticamente ou gerar como rascunho |
| Situação | Ativa, Pausada, Encerrada |

**O que o sistema faz:** toda madrugada, ele verifica as regras ativas e cria a conta do mês, uma única vez por mês
(nunca duplica). A descrição fica "Aluguel do galpão - 01/2027" e o vencimento no dia 10 (se o mês não tiver o dia, usa o último dia).
Se algum mês ficou para trás, ele cria os que faltam. Ao abrir A Pagar/A Receber, o sistema confere de novo.
Cancelar uma recorrência **não apaga** as contas que já foram geradas.

> Hoje a geração é sempre **mensal**, mesmo que a regra esteja marcada como semanal ou anual.

---

## 19. Gerenciais (categorias) e Apropriações (setores)

### Gerenciais (plano de contas)
É a lista de categorias. Ela segue o modelo do "Demonstrativo 12 meses" da FrotaK, com numeração:
- **1.x Receitas** (ex.: 1.002 Receitas com Fretes)
- **2.x Despesas** (2.001 Operacionais/Pessoal, 2.002 Administrativas, 2.003 Financeiras, 2.004 Bancárias, 2.005 Comerciais,
  2.006 Custos variáveis e impostos, 2.007 Despesas de viagem, 2.008 Acidentes, 2.009 Despesas com frota)
- **5.x Imobilizado** (financiamentos, peças, consórcio)

Cada categoria tem um **grupo da DRE**. Mudou o grupo, mudou a linha em que o valor aparece na DRE.
As categorias usadas pelas automações são do sistema e não devem ser removidas.

### Apropriações (setores)
- **Empresa** (geral), **Operação**, **Administrativo**, **Oficina**.
- Tudo o que vem da operação cai em **Operação**.
- Na DRE, dá para ver o resultado de um setor só.

---

## 20. Quem pode fazer o quê

O **dono da empresa** pode tudo. Os demais usuários dependem do perfil:

| Ação | Permissão necessária |
|---|---|
| Ver o Financeiro, as listas e a Rentabilidade | Ver financeiro |
| Ver a Visão Geral | Ver dashboard |
| Ver o Fluxo de Caixa | Ver fluxo de caixa |
| Ver a DRE | Ver DRE |
| Ver e mexer em salários | Permissões de folha (ver, gerenciar, aprovar, enviar, cancelar) |
| Criar contas e parceiros, aprovar diárias | Criar lançamentos |
| Editar rascunho e cancelar conta | Editar rascunho |
| Receber / pagar | Receber / Pagar |
| Estornar baixa | Estornar |
| Bancos, categorias, setores, recorrências | Permissão de cada cadastro |

Abas sem permissão nem aparecem no menu (Salários, DRE e Fluxo de Caixa).

---

## 21. Um exemplo completo, do frete ao resultado

**Situação:** caminhão ABC1D23 faz um frete de São Paulo (SP) para Aracaju (SE), CIF, R$ 10.000, prazo do cliente de 30 dias.

| # | Quem | O que acontece | Efeito no Financeiro |
|---|---|---|---|
| 1 | Central | Cria o frete | ICMS calculado: 7%. Nada no financeiro ainda. |
| 2 | Motorista | Pega vale de R$ 800 no Posto Taiçoca | A Pagar R$ 800 ao posto. Caixa dos motoristas +R$ 800. |
| 3 | Motorista | Abastece 1.000 L de diesel, R$ 6.000, no Posto Taiçoca | A Pagar R$ 6.000 ao posto (Combustíveis), ligado ao frete. |
| 4 | Motorista | Paga pedágio de R$ 620 com o dinheiro da viagem | A Pagar R$ 620 (Pedágio), **já paga** pelo caixa. Caixa: R$ 180. |
| 5 | Motorista | Finaliza a entrega com canhoto | Frete pronto para encerrar. |
| 6 | Motorista | Informa 4 diárias (R$ 90 cada) | Aguardando aprovação. |
| 7 | Central | Encerra o frete em 15/11 | **A Receber R$ 9.300** do remetente, vence 15/12. |
| 8 | Central | Aprova as diárias | A Pagar R$ 360 (Diárias da Frota), ligado ao frete. |
| 9 | Central | Em 30/11 paga a fatura do posto (R$ 800 + R$ 6.000) em lote "Posto Taiçoca - novembro" | Banco −R$ 6.800. |
| 10 | Central | Em 15/12 recebe o frete | Banco +R$ 9.300. |

**Resultado do frete (Rentabilidade):** receita R$ 9.300 − (diesel R$ 6.000 + pedágio R$ 620 + diárias R$ 360) = **R$ 2.320**.

**DRE de novembro (Lançamento):** Receitas com Fretes R$ 9.300; Combustíveis R$ 6.000; Pedágio R$ 620; Diárias R$ 360.
O vale de R$ 800 não aparece (é só a dívida com o posto; o pedágio já representa o gasto).

**Fluxo de caixa:** novembro −R$ 6.800 (posto); dezembro +R$ 9.300 (cliente).

---

## 22. Perguntas frequentes

**O frete terminou e a conta a receber não apareceu. Por quê?**
A conta só nasce quando o frete é **encerrado/arquivado**. Se mesmo assim não apareceu, provavelmente faltou valor ou cliente
pagador (remetente/destinatário sem cadastro). Veja o aviso "Lançamentos financeiros precisam de atenção".

**Por que a conta a receber do frete é menor que o valor do frete?**
Porque o sistema desconta o ICMS da rota. A observação da conta mostra o valor bruto, a alíquota e o desconto.

**Por que a DRE e o saldo do banco não batem?**
Porque medem coisas diferentes. A DRE (Lançamento) mostra o que foi gerado no mês; o banco mostra o dinheiro que entrou e saiu.
Use a DRE em **Conciliação** para ver pelo dinheiro.

**Lancei uma conta errada. Como corrijo?**
Se ainda é rascunho, edite. Se foi lançada e não tem pagamento, cancele e lance de novo. Se já tem pagamento, estorne a baixa,
cancele e lance de novo.

**O motorista lançou o abastecimento com valor errado. E agora?**
Hoje, corrigir o abastecimento depois que a conta foi criada **não atualiza a conta**. Ajuste a conta no Financeiro (cancele e lance
o valor certo) e avise a equipe.

**Por que o mesmo posto aparece duas vezes nos fornecedores?**
O posto é criado pelo nome digitado no app. "Posto Taiçoca" e "Posto Taiçóca" viram dois fornecedores.

**Meu caminhão aparece com lucro alto demais.**
Provavelmente faltam custos apropriados à placa (manutenção, pneus, seguro, parcela). Lance essas contas com apropriação "Caminhão".

**O que é "Pendente de Classificação" na DRE?**
Contas sem categoria (ou com categoria sem grupo de DRE). Edite a categoria para corrigir.

---

## 23. Cuidados e limitações conhecidas

Coisas que o sistema faz hoje e que a equipe precisa saber (detalhes técnicos na seção 24 do [documento técnico](./FINANCEIRO.md)):

1. **Corrigir um lançamento da operação depois não atualiza a conta.** Se o abastecimento, a despesa ou o frete forem alterados depois
   que a conta foi criada, a conta continua com o valor antigo.
2. **Todo frete encerrado vira receita**, mesmo que o motivo do encerramento seja um cancelamento.
3. **Excluir um abastecimento na tela Abastecimentos não cancela a conta a pagar do posto.**
4. **Postos com nomes digitados diferentes viram fornecedores diferentes.**
5. **Na Rentabilidade, o vale do posto conta como custo**, além das despesas pagas com ele (na DRE isso não acontece).
6. **O saldo do "Caixa em poder dos motoristas"** aparece em Bancos e Caixas, mas os vales não entram no Fluxo de Caixa.
7. **Recorrências são sempre mensais**, mesmo marcadas como semanais ou anuais.
8. **Os totais de "Vencido" das listas** podem incluir rascunhos e contas canceladas.
9. **Pagamento em lote não é tudo ou nada:** se der erro no meio, as contas anteriores já ficaram pagas.
10. **Rentabilidade:** o resumo considera a competência das contas; a visão por caminhão considera os fretes encerrados no período.
    Os números podem não bater exatamente.
11. **"Custos + despesas" na Visão Geral** não inclui depreciação, juros e impostos, mas o "Resultado" inclui.
12. **Alimentação** lançada pelo motorista cai em "Diárias da Frota"; **estacionamento** e **outros** em "Despesas Diversas".
