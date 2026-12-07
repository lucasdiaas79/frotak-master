# Financeiro FrotaK · Documentação técnica completa

> Documento para a equipe de desenvolvimento. Descreve **como a aba Financeiro do TMS funciona de ponta a ponta**:
> telas, nomenclatura, tabelas, de onde cada número vem, regras de cálculo, o que chega do app do motorista,
> o que é lançado manualmente, automações e pontos de atenção.
>
> Gerado a partir do código em `main` (commit `bddb808`, 07/12/2026). Fonte da verdade: `supabase/migrations/`
> (lógica no banco) e `frotak-tms/src/modules/financial/` (telas). Quando o código mudar, atualize este arquivo.

---

## Sumário

1. [Visão geral e princípios](#1-visão-geral-e-princípios)
2. [Mapa do código](#2-mapa-do-código)
3. [Glossário e nomenclatura](#3-glossário-e-nomenclatura)
4. [Modelo de dados](#4-modelo-de-dados)
5. [De onde as informações chegam](#5-de-onde-as-informações-chegam)
6. [O que vem do app do motorista](#6-o-que-vem-do-app-do-motorista)
7. [O que vem manualmente](#7-o-que-vem-manualmente)
8. [Integração automática operação → financeiro](#8-integração-automática-operação--financeiro)
9. [Ciclo de vida de um título (A Pagar / A Receber)](#9-ciclo-de-vida-de-um-título-a-pagar--a-receber)
10. [Baixas, juros, multa, desconto e estorno](#10-baixas-juros-multa-desconto-e-estorno)
11. [Cálculo da receita do frete (preço, tonelada, ICMS)](#11-cálculo-da-receita-do-frete-preço-tonelada-icms)
12. [Cálculo do abastecimento e do consumo (km/L)](#12-cálculo-do-abastecimento-e-do-consumo-kml)
13. [Caixa da viagem do motorista (vales, despesas, diárias)](#13-caixa-da-viagem-do-motorista-vales-despesas-diárias)
14. [Telas, aba por aba](#14-telas-aba-por-aba)
15. [Cálculo do Fluxo de Caixa](#15-cálculo-do-fluxo-de-caixa)
16. [Cálculo da DRE Gerencial](#16-cálculo-da-dre-gerencial)
17. [Cálculo da Rentabilidade](#17-cálculo-da-rentabilidade)
18. [Salários (folha gerencial)](#18-salários-folha-gerencial)
19. [Despesas recorrentes](#19-despesas-recorrentes)
20. [Plano de contas gerencial e apropriações](#20-plano-de-contas-gerencial-e-apropriações)
21. [Permissões e segurança](#21-permissões-e-segurança)
22. [Jobs agendados e tempo real](#22-jobs-agendados-e-tempo-real)
23. [Códigos de erro](#23-códigos-de-erro)
24. [Pontos de atenção e dívidas técnicas](#24-pontos-de-atenção-e-dívidas-técnicas)
25. [Como evoluir sem quebrar](#25-como-evoluir-sem-quebrar)

---

## 1. Visão geral e princípios

O Financeiro é um **financeiro gerencial** (não é contabilidade fiscal). Ele transforma fatos da operação
(frete concluído, abastecimento, despesa de viagem, vale, diária) e lançamentos manuais em **títulos**
a pagar e a receber, controla **baixas** em bancos/caixas e gera **Fluxo de Caixa**, **DRE Gerencial** e
**Rentabilidade** por caminhão, frete e cliente.

Princípios que o código segue (e que toda mudança precisa respeitar):

| Princípio | Como está implementado |
|---|---|
| **Um fato econômico existe uma única vez** | Chave única parcial `(tenant_id, source_type, source_id, source_event)` em `financial_documents` e em `financial_integration_jobs`. |
| **Documento = fato; parcela = vencimento; baixa = dinheiro** | `financial_documents` (competência e valor), `financial_installments` (vencimento e saldo), `financial_settlements` (data e conta onde o dinheiro entrou/saiu). |
| **Apropriação sem rateio silencioso** | `financial_allocations` distribui o valor por frete, caminhão, motorista, parceiro, produto, apropriação (centro de custo) e conta gerencial. Nunca passa do valor do documento; a sobra vira "não apropriado". |
| **A operação nunca trava por causa do financeiro** | Triggers de captura engolem erro (`exception when others → raise warning`) e deixam o job em fila para nova tentativa. |
| **Toda lógica de dinheiro mora no banco** | RPCs `security definer` no Postgres/Supabase. A tela só chama RPC e formata. |
| **Dados ausentes nunca são inventados** | Faltou cliente, valor ou conta? O job fica `needs_review` com o motivo em `review_reasons`. |
| **Funciona nos dois modos** | Banco único (Supabase hospedado) e banco por cliente (VPS). O cliente Supabase é escolhido em `frotak-tms/src/lib/supabase.ts`; as RPCs são as mesmas. |

```mermaid
flowchart LR
  subgraph Operacao["Operação (TMS + App Motorista)"]
    F[Frete concluído]
    A[Abastecimento]
    D[Despesa de viagem]
    V[Vale no posto]
    DI[Diária aprovada]
  end
  subgraph Manual["Lançamentos manuais"]
    T[Novo título]
    R[Regra recorrente]
    S[Salário]
  end
  subgraph Financeiro["Financeiro (banco)"]
    DOC[(financial_documents)]
    INST[(financial_installments)]
    ALLOC[(financial_allocations)]
    SET[(financial_settlements)]
  end
  F -->|A Receber| DOC
  A -->|A Pagar| DOC
  D -->|A Pagar| DOC
  V -->|A Pagar ao posto| DOC
  DI -->|A Pagar| DOC
  T --> DOC
  R --> DOC
  S --> DOC
  DOC --> INST
  DOC --> ALLOC
  INST -->|baixa| SET
  DOC --> DRE[DRE Gerencial]
  ALLOC --> RENT[Rentabilidade]
  SET --> FC[Fluxo de Caixa realizado]
  INST --> FCP[Fluxo de Caixa previsto]
```

---

## 2. Mapa do código

### 2.1 Front-end (TMS)

| Caminho | Papel |
|---|---|
| `frotak-tms/src/modules/financial/module.ts` | Registro do módulo `financial` (menu, rotas ativas). |
| `frotak-tms/src/modules/financial/ui/FinancialNav.tsx` | Barra de abas do Financeiro e quem vê cada aba. |
| `frotak-tms/src/modules/financial/ui/FinancialModule.tsx` | Todas as telas (Visão Geral, Fluxo, DRE, A Receber, A Pagar, Bancos, Salários, Recorrências, Gerenciais, Apropriações) e diálogos (título, baixa, baixa em lote, parceiro). ~7.500 linhas. |
| `frotak-tms/src/modules/financial/ui/FleetProfitabilityPage.tsx` | Tela de Rentabilidade (também atende `/lucros-despesas`). |
| `frotak-tms/src/modules/financial/application/ports.ts` | Interfaces (portas) do módulo. |
| `frotak-tms/src/modules/financial/container.ts` | Composição: liga portas aos adaptadores Supabase. Telas importam daqui. |
| `frotak-tms/src/modules/financial/infrastructure/*.ts` | Adaptadores (chamadas RPC): `financialDocuments.ts`, `financialMasterData.ts`, `financialRecurring.ts`, `payroll.ts`, `profitability.ts`, `reports.ts`, `supabaseFinancialChangeFeed.ts` (tempo real). |
| `frotak-tms/src/modules/financial/domain/types.ts` | Tipos do domínio. |
| `frotak-tms/src/modules/financial/domain/financialAccess.ts` | `hasFinancialPermission()`: dono pode tudo, demais conforme papel. |
| `frotak-tms/src/modules/fleet-core/ui/pages/AbastecimentosPage.tsx` | Tela **Abastecimentos** (fora do Financeiro, mas é onde fica o cálculo de km/L). |
| `frotak-tms/src/routes/financeiro.*.tsx`, `lucros-despesas.tsx`, `abastecimentos.tsx` | Rotas (apenas apontam para os componentes acima). |
| `frotak-tms/docs/FINANCIAL_FOUNDATION_PHASE1.md`, `FINANCIAL_RECURRING_SCHEDULER.md` | Documentos históricos de fase. |

Regra de arquitetura do TMS: `ui → container → infrastructure / application → domain` (validado por
`frotak-tms/eslint.architecture.js`).

### 2.2 Banco (Supabase) · migrations relevantes, em ordem

| Migration | O que trouxe |
|---|---|
| `202608080001_create_operational_fleet_schema.sql` | `fuel_records`, `freight_history`, `vehicles`, `senders`, `recipients`... |
| `20260820123000_create_freight_expenses.sql` | `freight_expenses` (despesas por frete). |
| `202609010001_financial_foundation_phase1.sql` | `freights` (frete canônico), `business_partners`, `chart_of_accounts`, `cost_centers`, `financial_documents`, `financial_installments`, `financial_allocations`, razão (`journal_*`), auditoria. |
| `202609010003_financial_phase2_core.sql` | `financial_accounts` (bancos/caixas), `financial_settlements` (baixas), salvar/cancelar título, baixa, estorno. |
| `202609030001/0002_financial_phase3_*` | Fila de integração (`financial_integration_jobs/events/settings`) e triggers de captura. |
| `202609030003_financial_phase35_cif_fob.sql` | CIF/FOB e cliente pagador do frete. |
| `202609030005_financial_phase36_payment_terms.sql` | Prazos padrão por parceiro e por frete. |
| `202609030006_financial_phase4_fleet_profitability.sql` | RPCs de rentabilidade. |
| `202609030007/0008_*` | Recorrências e folha gerencial (salários, adiantamentos). |
| `202609030010/0011/0013_*` | DRE, Fluxo de Caixa, Dashboard. |
| `202609080001_driver_fuel_documents.sql` | `fuel_documents` + fotos (bomba/cupom). |
| `202609090003_freight_ton_pricing.sql` | Frete por tonelada. |
| `202609100001_financial_operational_auto_posting.sql` | **Versão atual** do processamento automático (frete → A Receber, abastecimento/despesa → A Pagar). |
| `202609100002_freight_tax_rate_net_receivable.sql` | Receita do frete líquida da alíquota. |
| `202609140001_driver_freight_cash_entries.sql` | `freight_cash_entries` (entradas de caixa do motorista). |
| `202609170002/0003_driver_trip_cycles*` | Ciclos de viagem (tiro longo) e vínculo de lançamentos ao ciclo. |
| `202609210001_auto_freight_icms_by_route.sql` | ICMS automático por rota (UF origem x destino). |
| `202609240001_financial_managerial_simplification.sql` | Salvar título (versão atual), recorrências (versão atual), cron diário, `entry_date`, motorista na apropriação. |
| `202609240002_financial_documents_paged_listing.sql` | Listagem paginada de A Pagar/A Receber. |
| `202609250001_settlement_adjustments_managerial_accounts.sql` | Baixa (versão atual): juros/multa/desconto viram documentos próprios. |
| `202609250002_frotak_dre_managerial_model.sql` | **Plano gerencial atual** (códigos 1.x, 2.x, 5.x) e mapeamento dos códigos antigos. |
| `20260925190858_dre_12m_statement_basis_fix.sql` | DRE 12 meses (Lançamento x Conciliação). |
| `20260928123000 / 20260928134500_*managerial_accounts*` | Conversão automática de códigos antigos para os atuais. |
| `20260928154946_financial_integration_automatic_reconciliation.sql` | Cron de reprocessamento a cada 5 minutos + saúde da integração. |
| `20260928173312_driver_station_cash_advances.sql` | Vale no posto → A Pagar; despesa paga com caixa da viagem → baixa automática na carteira. |
| `20260928193200_dre_period_and_vehicle_statement.sql` | DRE por período e por caminhão (usada pela tela). |
| `20260929124319_driver_long_trip_daily_allowances.sql` | Diárias do motorista. |
| `202609300001_driver_cash_excludes_fuel.sql` | Caixa do motorista não considera abastecimento. |
| `202609300004_long_trip_fuel_efficiency.sql` | Odômetro inicial/final do ciclo e registro de abastecimento com fotos (versão atual). |
| `202610050001_financial_settlement_batch_labels.sql` | Pagamento em lote com nome. |
| `202611170003_driver_ops_fuel.sql` | Abastecimento da "Operação embarcador" (tanque cheio, conferências, km/L tanque cheio a tanque cheio). |
| `202611260003_fleet_ownership_third_party.sql` | Frota própria x terceiros e rentabilidade por propriedade. |

> Regra do repositório: migration nova sempre em `supabase/migrations/` (raiz). Nunca editar migration já aplicada.
> Nunca usar `db push`.

---

## 3. Glossário e nomenclatura

### 3.1 Termos da tela x termos do código

| Na tela | No código / banco | Significado |
|---|---|---|
| Título | `financial_documents` | Um fato econômico a pagar ou a receber. |
| A Receber | `direction = 'receivable'` | Dinheiro que a empresa vai receber. |
| A Pagar | `direction = 'payable'` | Dinheiro que a empresa vai pagar. |
| Parcela | `financial_installments` | Vencimento de parte do título. Tem `amount`, `settled_amount` e `balance` (saldo). |
| Baixa / Recebimento / Pagamento | `financial_settlements` (`settlement_type = 'settlement'`) | Registro de dinheiro entrando/saindo de uma conta. |
| Estorno | `financial_settlements` (`settlement_type = 'reversal'`) | Desfaz uma baixa (nunca apaga). |
| Bancos e Caixas | `financial_accounts` + view `financial_account_balances` | Contas onde o dinheiro está (conta corrente, poupança, caixa, carteira). |
| Gerenciais / Categoria / Conta gerencial | `chart_of_accounts` | Plano de contas gerencial (ex.: `2.009.007 COMBUSTIVEIS`). |
| Classificação DRE | `chart_of_accounts.dre_group` | Grupo da DRE da conta (Receita Bruta, Custos Operacionais...). |
| Apropriação / Setor | `cost_centers` | Centro de custo (`EMPRESA`, `OPERACAO`, `ADMINISTRATIVO`, `OFICINA`). |
| Apropriação (do título) | `financial_allocations` | Distribuição do valor por frete, caminhão, motorista, parceiro, produto, centro de custo, conta. |
| Cliente / Fornecedor / Parceiro | `business_partners` + `business_partner_roles` | Cadastro único por CPF/CNPJ com papéis `customer`, `supplier`, `sender`, `recipient`. |
| Cliente pagador | `freights.billing_partner_id` | Quem paga o frete (CIF = remetente, FOB = destinatário). |
| Competência | `competence_date` | Mês/dia a que o fato pertence (base da DRE "Lançamento"). |
| Emissão | `issue_date` | Data de emissão do documento. |
| Data de lançamento | `entry_date` | Dia em que foi registrado no sistema. |
| Vencimento | `financial_installments.due_date` | Data esperada de pagamento/recebimento. |
| Lançamento (base da DRE) | `basis = 'accrual'` | DRE por competência. |
| Conciliação (base da DRE) | `basis = 'cash'` | DRE pelo dinheiro efetivamente baixado. |
| Frete canônico | `freights` | Tabela única de fretes (espelha `vehicles.current_freight_id` e `freight_history`). |
| Ciclo / Tiro longo | `driver_trip_cycles` | Viagem com um ou mais fretes, com caixa do motorista e odômetro inicial/final. |
| Vale de viagem | `freight_cash_entries` com `business_partner_id` | Dinheiro que o motorista retira no posto (vira dívida da empresa com o posto). |
| Caixa da viagem | conta `Caixa em poder dos motoristas` (`account_type = 'wallet'`) | Dinheiro em posse do motorista. |
| Diária | `driver_trip_daily_allowances` | Diárias informadas pelo motorista e aprovadas pela central. |

### 3.2 Status do título (`financial_documents.status`)

| Status | Na tela (`visual_status`) | Quando |
|---|---|---|
| `draft` | Rascunho | Criado mas não lançado. Único status editável. Não entra em DRE, Fluxo nem Rentabilidade. |
| `posted` | Em aberto / Vencido | Lançado, sem nenhuma baixa. "Vencido" quando tem saldo e o 1º vencimento em aberto é anterior a hoje. |
| `partially_settled` | Parcial | Parte do valor baixada. |
| `settled` | Quitado | Soma das baixas = valor original. |
| `voided` | Cancelado | Cancelado com motivo. Só é possível sem baixas. |

Status da parcela: `open`, `partially_settled`, `settled`, `voided`. O status do documento é recalculado por
`private.refresh_financial_document_status()` a partir da soma de `settled_amount` das parcelas.

### 3.3 Origem do título (`source_type` / `source_event`) e filtro "Origem" da tela

| `source_type` | `source_event` | `document_type` | Direção | Criado por | Filtro "Origem" |
|---|---|---|---|---|---|
| `null` | `null` | `manual` (ou informado) | ambos | Usuário (Novo título) | `manual` |
| `freight` | `completion_revenue` | `freight_revenue` | Receber | Frete concluído | `freight` |
| `fuel_record` | `fuel_expense` | `fuel_expense` | Pagar | Abastecimento | `fuel` |
| `freight_expense` | `expense_posting` | `freight_expense` | Pagar | Despesa de viagem (app ou operador) | `freight` |
| `driver_cash_advance` | `station_voucher_payable` | `driver_cash_advance` | Pagar | Vale retirado no posto | `other` |
| `driver_daily_allowance` | `approved` | `driver_daily_allowance` | Pagar | Diária aprovada | `other` |
| `recurring_rule` | `recurring:AAAA-MM` | `salary_expense`, `fixed_cost`, `recurring_expense`, `recurring_income` | Pagar (Receber se `recurring_income`) | Regra recorrente | `recurring` |
| `payroll` | `payroll_posting` | (folha) | Pagar | Salários | `payroll` |
| `payroll_advance` | `advance_payment` | `payroll_advance` | Pagar | Adiantamento de salário | `payroll` |
| `settlement_adjustment` | `interest` / `penalty` / `discount` | `settlement_interest`, `settlement_penalty`, `discount_obtained`, `discount_granted` | conforme | Baixa com juros/multa/desconto | **oculto** nas listas |

---

## 4. Modelo de dados

```mermaid
erDiagram
  business_partners ||--o{ business_partner_roles : "papéis"
  business_partners ||--o{ legacy_partner_links : "senders/recipients"
  chart_of_accounts ||--o{ chart_of_accounts : "pai"
  cost_centers ||--o{ cost_centers : "pai"
  financial_documents ||--|{ financial_installments : "parcelas"
  financial_documents ||--o{ financial_allocations : "apropriações"
  financial_documents ||--o{ financial_settlements : "baixas"
  financial_installments ||--o{ financial_settlements : "baixas"
  financial_accounts ||--o{ financial_settlements : "conta"
  financial_documents }o--|| chart_of_accounts : "conta gerencial"
  financial_documents }o--o| business_partners : "parceiro"
  financial_allocations }o--o| freights : "frete"
  financial_allocations }o--o| vehicles : "caminhão"
  financial_allocations }o--o| drivers : "motorista"
  financial_allocations }o--o| cost_centers : "apropriação"
  financial_integration_jobs }o--o| financial_documents : "documento gerado"
  financial_integration_jobs ||--o{ financial_integration_events : "histórico"
  financial_documents ||--o{ financial_audit_events : "auditoria"
```

### 4.1 Tabelas do núcleo financeiro

**`financial_documents`** (título)
- `direction` (`receivable`/`payable`), `partner_id`, `document_type`, `document_number`, `description`, `notes`.
- `original_amount` (> 0), `currency` (BRL).
- `competence_date`, `issue_date`, `entry_date`.
- `status` (ver 3.2), `chart_account_id` (conta gerencial principal).
- `source_type`, `source_id`, `source_event` (os três juntos ou nenhum). Índice único parcial impede duplicidade.
- `posted_at/by`, `voided_at/by`, `created_by`, `updated_by`.
- Trigger `protect_posted_financial_document`: documento contabilizado não pode ser apagado fisicamente.
- Triggers de auditoria gravam em `financial_audit_events`.
- Trigger `financial_documents_normalize_managerial_account`: converte código gerencial antigo para o atual.
- Trigger de frete líquido (ver seção 11).

**`financial_installments`** (parcela)
- `installment_number`, `amount`, `due_date`, `status`, `settled_amount`, `settled_at`.
- `balance` = `amount - settled_amount` (coluna gerada).
- Validação: soma das parcelas = valor do documento (`validate_installment_total`).

**`financial_allocations`** (apropriação)
- `freight_id`, `vehicle_id`, `driver_id`, `business_partner_id`, `cost_center_id`, `product_id`, `chart_account_id`.
- `amount` (> 0), `percentage` (0–100), `description`.
- Pelo menos uma dimensão preenchida. Validada para não ultrapassar o documento (`validate_financial_allocation`).

**`financial_settlements`** (baixa)
- `financial_account_id`, `installment_id`, `document_id`.
- `principal_amount` (> 0), `interest_amount`, `penalty_amount`, `discount_amount`.
- `net_amount` = `principal + juros + multa − desconto` (coluna gerada). É o que mexe no saldo da conta.
- `settled_on`, `payment_method`, `notes`.
- `settlement_type` (`settlement`/`reversal`), `original_settlement_id`, `reversal_reason` (obrigatório no estorno).
- `batch_id`, `batch_name` (pagamento em lote).
- Um estorno por baixa (índice único).

**`financial_accounts`** (bancos e caixas)
- `name` (único por workspace), `account_type` (`checking`, `savings`, `cash`, `wallet`, `other`), `bank_name`, `agency`,
  `account_number`, `opening_balance`, `opening_balance_date`, `active`.
- View **`financial_account_balances`**: `current_balance = opening_balance + Σ baixas (sinal) + Σ freight_cash_entries da conta`.

**`business_partners`** (parceiros)
- `trade_name` (obrigatório), `legal_name`, `tax_id` (11 ou 14 dígitos), `tax_id_type`, `active`, `requires_review`, `metadata`.
- `default_receivable_due_days`, `default_payable_due_days` (prazo padrão).
- Papéis em `business_partner_roles`: `customer`, `supplier`, `sender`, `recipient`.
- Vínculo com cadastros antigos (`senders`, `recipients`) em `legacy_partner_links`. Nomes parecidos não são mesclados.
- Parceiros criados automaticamente: posto (`metadata.source = 'fuel_station'`, pelo nome do posto) e
  "Despesas operacionais do motorista" (`metadata.source = 'driver_operational_expense'`).

**`freights`** (frete canônico)
- Espelha `vehicles.current_freight_id` (frete ativo) e `freight_history` (frete arquivado) com o mesmo UUID.
- `lifecycle_status` (`planned`, `active`, `completed`, `cancelled`), `completed_at`, `freight_value`,
  `freight_payment_type` (CIF/FOB), `billing_partner_id`, `payment_term_days`, `freight_tax_rate`, `freight_tax_rule_source`,
  `origin_uf`, `destination_uf`, `freight_pricing_mode` (`fixed`/`per_ton`), `freight_ton_price`, `unloaded_tons`,
  `trip_cycle_id`, `trip_sequence`, `ownership` (`propria`/`terceiro`, foto no momento do frete), `snapshot`, `requires_review`, `review_reasons`.

**Fila de integração**
- `financial_integration_settings`: prazos padrão do workspace (`default_receivable_due_days`, `default_payable_due_days`).
- `financial_integration_jobs`: um job por fato (`source_type` ∈ `freight`, `fuel_record`, `freight_expense`),
  `status` (`pending`, `processed`, `failed`, `needs_review`), `attempts`/`max_attempts` (5), `review_reasons`, `last_error`,
  `next_retry_at`, `financial_document_id`.
- `financial_integration_events`: histórico de cada tentativa.

**Razão contábil** (`accounting_periods`, `journal_entries`, `journal_lines`): existe, mas **os fluxos atuais não geram
lançamentos no razão**. DRE e relatórios leem `financial_documents` + `financial_allocations`.

### 4.2 Tabelas operacionais que alimentam o financeiro

| Tabela | Conteúdo | Quem grava |
|---|---|---|
| `fuel_records` | Um registro por combustível (Diesel S10 ou ARLA): posto, litros, valor, odômetro, foto, `freight_id`, `trip_cycle_id`, `fuel_document_id`, `tank_full`, conferências. | App motorista (RPCs) |
| `fuel_documents` / `fuel_document_files` | O "cupom" do abastecimento (diesel + arla juntos) e as fotos (bomba, cupom). | App motorista |
| `freight_expenses` | Despesa ligada ao frete: `category` (`diesel_s10`, `arla`, `pedagio`, `alimentacao`, `estacionamento`, `manutencao`, `outros`), `amount`, `fuel_record_id`, `payment_source` (`trip_cash`/`company_payable`), `source` (`driver_app`/`operator`/`system`). | App motorista, Frotak IA (operador) |
| `freight_cash_entries` | Entrada de dinheiro no caixa da viagem (vale no posto ou entrada legada). | App motorista |
| `driver_trip_cycles` | Ciclo da viagem: status, odômetro inicial/final, totais de fechamento (`total_cash_entries`, `total_expenses`, `closing_balance`). | App motorista / sistema |
| `driver_daily_allowance_settings` | Diária habilitada?, valor unitário, prazo de pagamento (dias). | Central |
| `driver_trip_daily_allowances` | Diárias por ciclo (quantidade, valor unitário, total, status). | Motorista informa, central aprova |

---

## 5. De onde as informações chegam

```mermaid
flowchart TB
  subgraph App["App do Motorista (repo frota-motorista)"]
    a1[Registrar abastecimento<br/>driver_app_register_fuel_document]
    a2[Registrar despesa<br/>driver_app_register_expense_v2]
    a3[Retirar vale no posto<br/>driver_app_register_station_cash_entry]
    a4[Informar diárias<br/>driver_app_submit_daily_allowance]
    a5[Finalizar entrega / toneladas<br/>driver_app_advance_stage]
    a6[Abastecimento Operação Embarcador<br/>driver_fuel_register]
  end
  subgraph Central["TMS (central)"]
    c1[Criar frete / vincular operação<br/>link_vehicle_operation]
    c2[Arquivar frete<br/>archive_vehicle_freight]
    c3[Novo título manual]
    c4[Regra recorrente]
    c5[Salários e adiantamentos]
    c6[Aprovar diária]
    c7[Frotak IA: lançar despesa]
  end
  a1 --> FR[(fuel_records)] --> J1{{job fuel_record}}
  a1 --> FE[(freight_expenses c/ fuel_record_id)] --> J2{{job freight_expense<br/>deduplica no abastecimento}}
  a2 --> FE2[(freight_expenses)] --> J3{{job freight_expense}}
  a3 --> CE[(freight_cash_entries)] --> T1[[trigger vale → A Pagar ao posto]]
  a4 --> DA[(driver_trip_daily_allowances)]
  c6 --> DA --> T2[[aprovação → A Pagar diária]]
  a5 --> V[(vehicles)]
  c1 --> V
  c2 --> FH[(freight_history)] --> FRT[(freights completed)] --> J4{{job freight}}
  c7 --> FE2
  J1 & J2 & J3 & J4 & T1 & T2 --> DOC[(financial_documents)]
  c3 & c4 & c5 --> DOC
```

Resumo rápido:

| Informação | Origem | Vira |
|---|---|---|
| Valor do frete, cliente, CIF/FOB, prazo | Central ao criar o frete | Título **A Receber** na conclusão |
| Toneladas descarregadas (frete por tonelada) | App motorista ao finalizar entrega | Recalcula o valor do frete |
| ICMS do frete | Automático pela UF do remetente e do destinatário | Receita líquida |
| Abastecimento (litros, valor, odômetro, posto, fotos) | App motorista | Título **A Pagar** ao posto |
| Despesa de viagem (pedágio, alimentação...) | App motorista (ou Frotak IA) | Título **A Pagar** (e baixa automática se paga com caixa da viagem) |
| Vale no posto | App motorista | Título **A Pagar** ao posto + entrada na carteira do motorista |
| Diárias | Motorista informa quantidade, central aprova | Título **A Pagar** |
| Títulos avulsos, recorrências, salários, bancos, plano de contas, apropriações | Manual (central) | Títulos e cadastros |

---

## 6. O que vem do app do motorista

O app do motorista é o repositório `lucasdiaas79/frota-motorista`. Ele chama RPCs `driver_app_*` que rodam no mesmo
banco. Todas exigem o motorista autenticado (`private.current_driver()`), um veículo vinculado e **um frete ativo**
(`vehicles.current_freight_id`). Sem frete ativo, o lançamento é recusado (`active freight not found for authenticated driver`).

### 6.1 Abastecimento (fluxo atual com fotos)

RPC: `public.driver_app_register_fuel_document(...)` · migration `202609300004_long_trip_fuel_efficiency.sql`.

Entradas: posto (obrigatório), odômetro (> 0), litros e valor do Diesel S10, litros e valor da ARLA, forma de pagamento,
observação, foto da bomba e foto do cupom (opcionais).

Validações:
- Litros e valor de cada combustível precisam vir juntos (os dois > 0 ou os dois vazios).
- Pelo menos um combustível precisa ter litros e valor.
- Nada negativo.

O que grava:
1. `fuel_documents` (o cupom inteiro) e `fuel_document_files` (fotos, bucket `driver-fuel-documents`).
2. Para cada combustível informado: **um** `fuel_records` (com `freight_id`, `trip_cycle_id`, `fuel_document_id`) e
   **uma** `freight_expenses` com `fuel_record_id` preenchido, categoria `diesel_s10` ou `arla`, `source = 'driver_app'`.
3. `fleet_events` com `event_type = 'driver_fuel_registered'`.

Reflexo no financeiro (ver seção 8): cada `fuel_records` gera **um título A Pagar ao posto**. A `freight_expenses`
ligada **não gera um segundo título**: o job dela só liga o frete/caminhão à apropriação do título do abastecimento
(deduplicação).

Existe ainda o fluxo antigo `driver_app_register_fuel` (um combustível por vez, sem fotos) e, para tenants com a
"Operação embarcador", o `driver_fuel_register` (seção 12.3). Todos terminam em `fuel_records` + `freight_expenses`.

### 6.2 Despesa de viagem

RPC: `public.driver_app_register_expense_v2(p_category, p_description, p_amount, p_notes, p_payment_source)`.

- Categorias aceitas: `pedagio`, `alimentacao`, `estacionamento`, `manutencao`, `outros`. (Combustível só pelo fluxo de abastecimento.)
- `p_payment_source`:
  - `company_payable` (padrão): a empresa ainda vai pagar → título A Pagar em aberto.
  - `trip_cash`: o motorista pagou com o dinheiro da viagem → título A Pagar **baixado automaticamente** na conta
    "Caixa em poder dos motoristas" (trigger `settle_driver_trip_cash_expense`, `payment_method = 'trip_cash'`).
- Grava `freight_expenses` (`source = 'driver_app'`) e `fleet_events` (`driver_expense_registered`).

### 6.3 Vale retirado no posto

RPC: `public.driver_app_register_station_cash_entry(p_station_partner_id, p_amount, p_notes)`.

- O posto precisa ser um parceiro ativo com papel `supplier` (lista via `get_driver_cash_entry_stations()`).
- Grava `freight_cash_entries` com `business_partner_id` do posto.
- Trigger `create_driver_cash_advance_financials` cria:
  - Título **A Pagar ao posto** (`source_type = 'driver_cash_advance'`), já lançado, conta `9.001 VALES DE VIAGEM A PAGAR`
    (passivo, **fora da DRE**), apropriado ao frete/caminhão/motorista, centro de custo `OPERACAO`, vencimento pelo prazo do posto.
  - A entrada recebe `financial_account_id` = carteira "Caixa em poder dos motoristas" (cria a conta se não existir).
    Assim o saldo da carteira sobe.

### 6.4 Diárias (tiro longo)

- Central configura em `save_driver_daily_allowance_settings` (habilitado, valor da diária, prazo de pagamento, padrão 5 dias).
- Motorista informa a **quantidade** (1 a 120) no fim do ciclo: `driver_app_submit_daily_allowance`. Valor unitário vem da configuração.
- `total_amount = quantity × unit_amount`.
- Central aprova/recusa em `review_driver_daily_allowance` (permissão `financial.create`). Na aprovação:
  - Título A Pagar (`driver_daily_allowance`), conta `2.007.004.6 DIARIAS DA FROTA`, competência = data do envio,
    vencimento = hoje + prazo configurado, sem parceiro.
  - Apropriação: se o ciclo teve fretes concluídos, o valor é **rateado entre os fretes proporcionalmente ao valor de cada frete**
    (ou em partes iguais se todos estiverem sem valor), a última parte recebe a diferença de arredondamento. Sem fretes, vai para o caminhão/motorista.

### 6.5 Finalização da entrega e toneladas

RPC: `public.driver_app_advance_stage(p_vehicle_id, p_target_stage, p_unloaded_tons)`.

- Para ir a `ENTREGA_FINALIZADA` o motorista precisa ter anexado comprovante (`comprovante_entrega`, `comprovante_descarga`, `canhoto` ou `recibo`)
  e informar **toneladas descarregadas** (> 0).
- Se o frete é por tonelada: `freight_value = round(freight_ton_price × unloaded_tons, 2)`.
- Isso muda o frete; a receita só é gerada quando o frete é **concluído/arquivado** (seção 8.1).

### 6.6 Odômetro do ciclo

O app informa o KM ao iniciar e ao chegar no pátio (`driver_trip_cycles.start_odometer` / `end_odometer`), usado na média
por frete/ciclo (seção 12.2).

### 6.7 O que o motorista vê

O app mostra o **caixa da viagem**: entradas (vales) − despesas pagas com o caixa = saldo. No fechamento do ciclo
(`close_open_driver_trip_cycle`) o banco grava `total_cash_entries`, `total_expenses` (somente `payment_source <> 'company_payable'`,
ou seja, abastecimentos não entram), `closing_balance` e o resumo em `metadata.closingSummary`.

---

## 7. O que vem manualmente

| O quê | Onde (tela) | RPC | Permissão |
|---|---|---|---|
| Título avulso a pagar/receber (com parcelas, apropriação, recorrência opcional) | A Pagar / A Receber → Novo | `save_financial_document` / `save_financial_document_with_recurring` | `financial.create` (criar), `financial.edit_draft` (editar rascunho) |
| Baixa individual (com juros, multa, desconto) | A Pagar / A Receber → Baixar | `settle_financial_installment` | `financial.pay` / `financial.receive` |
| Pagamento em lote (com nome) | A Pagar → selecionar → Baixar selecionados | `settle_financial_installment_with_batch` | `financial.pay` |
| Recebimento em lote | A Receber → selecionar | `settle_financial_installment` (sem lote) | `financial.receive` |
| Estorno de baixa | Detalhe do título | `reverse_financial_settlement` | `financial.reverse_settlement` |
| Cancelar título | Detalhe do título | `void_financial_document` | `financial.edit_draft` |
| Parceiro (cliente/fornecedor) e prazos | Diálogo de parceiro | `save_business_partner` | `financial.create` |
| Bancos e caixas | Bancos e Caixas | `save_financial_account` | `financial.manage_accounts` |
| Plano de contas | Gerenciais | `save_chart_account` | `financial.manage_chart` |
| Centros de custo | Apropriações | `save_cost_center` | `financial.manage_cost_centers` |
| Regras recorrentes | Recorrências | `save_financial_recurring_rule` | `financial.manage_recurring` |
| Salários e adiantamentos | Salários | `create_payroll_entry`, `save_payroll_item`, `create_employee_advance`... | `financial.payroll.*` |
| Prazos padrão do workspace | Configurações de integração | `save_financial_integration_settings` | `financial.settings.manage` |
| Valor, cliente, CIF/FOB, prazo, preço por tonelada do frete | Central (criação do frete) | `link_vehicle_operation` | operação |
| Despesa lançada pela Frotak IA | Frotak IA (ação confirmada pelo dono) | insert em `freight_expenses` com `source = 'operator'`, `payment_source = 'company_payable'` | dono |

A tela **Abastecimentos** não cria abastecimento manual: ela lista, exporta e **exclui** registros (`deleteFuelRecords`). Veja o ponto de atenção 24.3.

---

## 8. Integração automática operação → financeiro

### 8.1 Gatilhos de captura

| Trigger | Tabela | Dispara em | Enfileira |
|---|---|---|---|
| `freights_capture_financial_fact` | `freights` | insert ou update de `lifecycle_status`, `completed_at`, `freight_value`, `workspace_id`, `vehicle_id`, `sender_id`, `product_id` | `freight / <id> / completion_revenue` (só se `lifecycle_status = 'completed'` e `completed_at` preenchido) |
| `fuel_records_capture_financial_fact` | `fuel_records` | insert ou update de `amount`, `vehicle_id`, `station`, `fuel_type`, `recorded_at` | `fuel_record / <id> / fuel_expense` |
| `freight_expenses_capture_financial_fact` | `freight_expenses` | insert ou update de `amount`, `vehicle_id`, `freight_id`, `fuel_record_id`, `category` | `freight_expense / <id> / expense_posting` |

Cada trigger chama `private.enqueue_financial_integration()` (upsert idempotente do job) e em seguida
`private.process_financial_integration_job()`. Qualquer erro vira `raise warning`, sem travar a operação.

**Quando um frete fica "concluído"?** Quando é arquivado em `freight_history` (trigger `sync_freight_from_history`
marca `freights.lifecycle_status = 'completed'` e `completed_at`). Enquanto o frete está ativo no veículo
(`sync_freight_from_vehicle`) ele não gera receita.

### 8.2 Processamento do job (`private.process_financial_integration_job`)

```mermaid
flowchart TD
  S([job]) --> P{já processado?}
  P -- sim --> FIM([retorna processed])
  P -- não --> T[attempts + 1]
  T --> W[garante estrutura do workspace<br/>plano de contas, centros, prazos]
  W --> K{source_type}
  K -- freight --> FR[valor = freight_value<br/>cliente = billing_partner ou CIF→remetente / FOB→destinatário<br/>conta 3.01 → 1.002<br/>prazo = frete → parceiro → workspace → 0]
  K -- fuel_record --> FU[valor = amount<br/>fornecedor = posto pelo nome<br/>conta diesel 4.01→2.009.007 / arla 4.02→2.009.027<br/>prazo = parceiro → workspace → 0]
  K -- freight_expense --> EX{tem fuel_record_id?}
  EX -- sim --> DED[procura/gera título do abastecimento<br/>completa frete e caminhão na apropriação<br/>job = processed sem novo título]
  EX -- não --> EXP[valor = amount<br/>fornecedor = Despesas operacionais do motorista<br/>conta pela categoria]
  FR & FU & EXP --> V{valor > 0, workspace,<br/>conta e cliente ok?}
  V -- não --> NR([needs_review + motivos])
  V -- sim --> D[cria documento draft<br/>+ apropriação 100%<br/>+ 1 parcela: vencimento = data + prazo<br/>→ posted]
  D --> OK([processed ou needs_review se houve alerta])
  K -. erro .-> F([failed, nova tentativa em min(60, tentativas×5) min])
```

Mapeamento de categoria de despesa → conta gerencial (código antigo → código atual, convertido por trigger):

| `freight_expenses.category` | Código antigo | Conta atual |
|---|---|---|
| `diesel_s10` | 4.01 | `2.009.007 COMBUSTIVEIS` |
| `arla` | 4.02 | `2.009.027 DESPESAS C/ARLA` |
| `pedagio` | 4.03 | `2.009.004 PEDAGIO` |
| `alimentacao` | 4.05 | `2.007.004.6 DIARIAS DA FROTA` |
| `estacionamento` | 4.06 | `2.002.140 DESPESAS DIVERSAS` |
| `manutencao` | 5.01 | `2.009.015.1 MANUTENCAO GERAL` |
| `outros` / desconhecida | 4.99 | `2.002.140 DESPESAS DIVERSAS` (desconhecida também marca `unknown_category`) |

Datas do título gerado:
- Frete: competência e emissão = `completed_at::date`; vencimento = conclusão + prazo.
- Abastecimento/despesa: competência e emissão = `recorded_at::date`; vencimento = data + prazo.

**Prazo (dias)** — `private.resolve_financial_due_days`, em ordem de prioridade:
1. Prazo específico (`freights.payment_term_days`, só para frete).
2. Prazo padrão do parceiro (`business_partners.default_receivable_due_days` / `default_payable_due_days`).
3. Prazo padrão do workspace (`financial_integration_settings`).
4. `0` (vence no mesmo dia).

Apropriação automática: 100% para frete, caminhão, parceiro, produto (frete), conta e centro de custo `OPERACAO`.

Motivos de revisão (`review_reasons`): `missing_workspace`, `missing_freight_value`, `missing_customer`, `invalid_amount`,
`missing_vehicle`, `missing_supplier`, `unknown_category`, `missing_chart_account`.
Frete sem cliente pagador **não gera** título (fica `needs_review`). Abastecimento sem caminhão gera título, mas fica marcado.

### 8.3 Reprocessamento e saúde

- Cron `financial-integrations-every-5-minutes` → `private.run_financial_integration_reconciliation(200)`: reprocessa jobs
  `pending`/`failed` com `next_retry_at` vencido.
- Máximo de 5 tentativas por job (`max_attempts`).
- `get_financial_integration_health(workspace)` alimenta o aviso "Lançamentos financeiros precisam de atenção" no topo das telas.
- Reprocessamento manual: `process_financial_integrations(job_id?)` (permissão `financial.process_integrations`).
- O Dashboard mostra alerta "Integracoes financeiras em revisao" quando há jobs `needs_review`.

---

## 9. Ciclo de vida de um título (A Pagar / A Receber)

```mermaid
stateDiagram-v2
  [*] --> draft: Novo título (Rascunho)\nou geração automática
  draft --> draft: editar (apaga e recria parcelas e apropriação)
  draft --> posted: Lançar
  draft --> voided: Cancelar
  posted --> partially_settled: baixa parcial
  posted --> settled: baixa total
  partially_settled --> settled: baixa do restante
  partially_settled --> posted: estorno de todas as baixas
  settled --> partially_settled: estorno
  posted --> voided: Cancelar (sem baixas)
  settled --> [*]
  voided --> [*]
```

### 9.1 Criar/editar título manual (`save_financial_document`)

Campos enviados pela tela (Diálogo do título):
- Direção, parceiro, categoria (conta gerencial), descrição, número/documento, observação.
- Valor, **competência**, **emissão**, **data de lançamento**.
- Situação: Rascunho ou Lançado.
- Parcelas:
  - "Valores iguais, mensal": `installmentCount` + `firstDueDate`. Cada parcela = valor ÷ n **truncado a 2 casas**; a última recebe o resto.
    Vencimentos mensais a partir do primeiro (`firstDueDate + (n−1) meses`).
  - "Valores e datas personalizados": lista de parcelas; a soma precisa bater com o valor (`FINANCIAL_INSTALLMENTS_TOTAL_MISMATCH`).
- Tipo de apropriação: Empresa inteira, Setor/gerencial (centro de custo), Caminhão, Funcionário (motorista); produto e frete opcionais.
  Se houver qualquer dimensão, cria **uma** apropriação de 100% do valor.
- Recorrência (opcional): "Recorrente" chama `save_financial_document_with_recurring`, que salva o título e cria a regra.

Regras:
- Só **rascunho** é editável (`FINANCIAL_ONLY_DRAFT_EDITABLE`). Ao editar, parcelas e apropriações são apagadas e recriadas.
- Referências do payload são validadas para o mesmo tenant (`require_financial_payload_refs`).
- Lançar (`posted`) grava `posted_at/by`.

### 9.2 Cancelar (`void_financial_document`)
- Exige motivo. Recusado se já houver baixa (`settled` ou `partially_settled`).
- Documento e parcelas ficam `voided`; o motivo é anexado em `notes` ("Cancelamento: ...").

### 9.3 Como a tela lista (`list_financial_documents_page`)

Paginado (padrão 50, máx. 100), ordenado pelo **1º vencimento em aberto** (ou competência / criação).

Filtros: busca (descrição, número, parceiro), situação (`draft`, `open`, `overdue`, `partial`, `settled`, `voided`), origem
(`manual`, `freight`, `fuel`, `recurring`, `payroll`, `other`), parceiro, conta gerencial, apropriação, período **pelo 1º vencimento**,
valor mínimo/máximo **pelo saldo**. Títulos de ajuste de baixa (`settlement_adjustment`) nunca aparecem.

Resumo do topo (cards):

| Indicador | Cálculo |
|---|---|
| Em aberto | Σ saldo dos títulos que não estão rascunho, cancelado ou quitado. |
| Vencido | Σ saldo com 1º vencimento < hoje (e contagem). |
| Baixado no período | Σ `net_amount` das baixas do período (sem as estornadas). |
| Próximos 7 dias | Σ saldo com 1º vencimento entre hoje e hoje + 7. |
| Pressão de pagamentos (A Pagar) | Faixas: vencido · até 7 dias · 8 a 15 dias · 16 a 30 dias · depois de 30 dias. |

Ao abrir A Pagar/A Receber a tela também chama `generate_due_financial_recurring_documents(workspace, mês atual)` como
garantia de que as recorrências do mês existem (o cron diário é o caminho principal).

---

## 10. Baixas, juros, multa, desconto e estorno

### 10.1 Baixa (`settle_financial_installment`)

Entradas: parcela, conta financeira (ativa e do mesmo workspace), valor principal, juros, multa, desconto, data, forma
(`pix`, `bank_transfer`, `boleto`, `card`, `cash`, `other`; e `trip_cash` usado pelo sistema), observação.

Regras:
- Título precisa estar lançado (`FINANCIAL_DOCUMENT_NOT_POSTED`).
- `0 < principal ≤ saldo da parcela` (`FINANCIAL_INVALID_SETTLEMENT_AMOUNT`).
- Permissão `financial.receive` (A Receber) ou `financial.pay` (A Pagar).
- Grava a baixa. **Valor que mexe no banco = `net_amount = principal + juros + multa − desconto`.**
- Atualiza a parcela: `settled_amount += principal`; `settled` quando zera o saldo, senão `partially_settled`.
- Recalcula o status do documento.

Juros, multa e desconto **viram títulos próprios** (`source_type = 'settlement_adjustment'`, `source_id` = baixa), já lançados,
para aparecerem na DRE na conta certa:

| Ajuste | Direção do novo título | Conta |
|---|---|---|
| Juros | A Pagar | `2.003.001 JUROS PAGOS` |
| Multa | A Pagar | `2.003.009 MULTAS PAGAS` |
| Desconto obtido (em A Pagar) | A Receber | `1.003.0003.7 DESCONTOS OBTIDOS S/DUPLICADAS` |
| Desconto concedido (em A Receber) | A Pagar | `2.003.002 DESCONTOS CONCEDIDOS` |

Esses títulos não têm parcela (não entram em saldo a pagar/receber nem no previsto) e copiam a apropriação do título original
proporcionalmente. Se o título original não tem apropriação, a tela precisa enviar `adjustmentAllocation`
(`FINANCIAL_ADJUSTMENT_ALLOCATION_REQUIRED`).

### 10.2 Pagamento em lote

- A Pagar: a tela gera um `batch_id` (UUID) e pede um **nome** (ex.: "Faturas Posto Taiçoca - outubro", até 120 caracteres).
  Cada parcela selecionada é baixada pelo **saldo total**, sem juros/multa/desconto, via `settle_financial_installment_with_batch`.
- No Fluxo de Caixa realizado, baixas com o mesmo `batch_id` aparecem agrupadas; o detalhe vem de `get_cash_flow_settlement_batch_details`.
- A Receber: baixa em lote funciona, mas sem nome de lote.

### 10.3 Estorno (`reverse_financial_settlement`)
- Exige motivo; cria uma baixa `reversal` ligada à original (uma por baixa).
- Devolve o valor à parcela e recalcula o status do documento.
- Nos relatórios, o estorno entra com sinal invertido na data do estorno.

### 10.4 Saldo das contas (view `financial_account_balances`)

```
saldo_atual = saldo_inicial
            + Σ net_amount das baixas de A Receber   (− estornos)
            − Σ net_amount das baixas de A Pagar     (+ estornos)
            + Σ freight_cash_entries da conta        (vales na carteira do motorista)
```

---

## 11. Cálculo da receita do frete (preço, tonelada, ICMS)

### 11.1 Valor bruto do frete
- **Preço fixo** (`freight_pricing_mode = 'fixed'`): valor informado pela central.
- **Por tonelada** (`per_ton`): `freight_value = round(freight_ton_price × unloaded_tons, 2)`, com as toneladas informadas
  pelo motorista ao finalizar a entrega.

### 11.2 Cliente pagador (CIF/FOB)
- CIF → remetente paga; FOB → destinatário paga.
- Se o frete não tem tipo: remetente preenchido ⇒ CIF; senão destinatário ⇒ FOB.
- O parceiro é encontrado em `legacy_partner_links` (ou criado a partir do cadastro de remetente/destinatário) e recebe o papel `customer`.
  O frete é atualizado com `billing_partner_id` e `freight_payment_type`.

### 11.3 ICMS automático por rota
Trigger `freights_apply_freight_icms_route` (insert ou mudança de remetente/destinatário):
- `origin_uf` = UF do remetente; `destination_uf` = UF do destinatário.
- Mesma UF ⇒ alíquota interna da UF (`private.internal_freight_icms_rate`), ex.: SP 12, MG 18, BA 20,5, SE 19, PR 12, RJ 22...
- Origem em SP, RJ, MG, PR, SC ou RS e destino fora desse grupo ⇒ **7%**.
- Demais interestaduais ⇒ **12%**.
- UF ausente ⇒ 0% (`freight_tax_rule_source = 'missing_uf'`).
- `freight_tax_rule_source` registra a regra (`internal_sp`, `interstate_7`, `interstate_12`...).

### 11.4 Receita líquida no financeiro
Triggers em documento, parcela e apropriação do frete (`apply_freight_tax_to_financial_*`):

```
receita_liquida = round(freight_value × (100 − freight_tax_rate) / 100, 2)
```

- O título A Receber, a parcela e a apropriação gravam o **valor líquido**.
- A nota do título registra: "Receita liquida de frete. Valor bruto: R$ X. Aliquota: Y%. Desconto: R$ Z."
- Consequência: a DRE mostra a receita do frete **já líquida do ICMS**; não existe linha separada de dedução para esse imposto.

---

## 12. Cálculo do abastecimento e do consumo (km/L)

### 12.1 Custo do abastecimento
- Cada combustível do cupom vira um `fuel_records` e um título A Pagar ao posto no **valor informado** (`amount`).
- Fornecedor = parceiro com o **nome do posto** digitado (busca sem diferenciar maiúsculas; cria se não existir).
- Conta: Diesel → `2.009.007 COMBUSTIVEIS`; ARLA → `2.009.027 DESPESAS C/ARLA`.
- Apropriação: caminhão + frete (o frete vem da `freight_expenses` ligada) + centro `OPERACAO`.
- Abastecimento **não** entra no caixa da viagem do motorista (é dívida da empresa com o posto).

### 12.2 Tela Abastecimentos (`AbastecimentosPage.tsx`)

**Visão Geral** (ranking por placa): filtros de placa, combustível (Diesel S10, ARLA ou os dois), posto e período.
Para cada caminhão: quantidade de postos, registros, litros de diesel, litros de ARLA, valor total e **Km/L**.

Km/L por abastecimento (`calculateKmPerLiter`), só Diesel S10:
1. Pega os registros de diesel com litros > 0 e odômetro > 0, ordenados por odômetro (e data).
2. Para cada par consecutivo: `delta = odômetro_atual − odômetro_anterior`. Se `delta ≤ 0`, ignora o par.
3. `distância += delta` e `litros += litros do abastecimento atual` (o primeiro abastecimento só serve de ponto de partida).
4. `Km/L = distância ÷ litros`. Sem distância ou litros ⇒ "Sem Km/L".

**Visão Por frete** (tiro longo, `tripKmPerLiter`):
```
distância = odômetro_final_do_ciclo − odômetro_inicial_do_ciclo   (precisa ser > 0)
litros    = Σ litros de Diesel S10 dos abastecimentos do ciclo
Km/L      = distância ÷ litros
```

### 12.3 Operação embarcador (tanque cheio a tanque cheio)
Para tenants com o módulo `fuel_control` (`202611170003_driver_ops_fuel.sql`):
- Abastecimento pelo app com `tank_full`, posto da rede, posição, fila offline e conferências (`checks`):
  - **Bloqueia**: odômetro menor que o anterior; litros acima do tanque.
  - **Alerta** (motorista justifica, central aprova/recusa em `fuel_review`): média impossível (> 90 km/h), km do rastreador divergente,
    abastecimento muito próximo, preço acima do combinado, ARLA fora da faixa, longe do posto informado.
- `private.fuel_full_to_full(veículo, motorista?, de, até)`:
  - Percorre os abastecimentos de diesel por odômetro.
  - Começa no primeiro "tanque cheio". Soma os litros até o próximo "tanque cheio".
  - Em cada tanque cheio: `km = odômetro − odômetro do tanque cheio anterior`, `kml = km ÷ litros acumulados`.
  - `média = Σ km ÷ Σ litros`.
- Usado no painel de desempenho/score do motorista (aba km/l por veículo, 60 dias).
- O registro também gera `fuel_records` + `freight_expenses`, então o financeiro funciona igual (seção 12.1).

---

## 13. Caixa da viagem do motorista (vales, despesas, diárias)

```mermaid
sequenceDiagram
  participant M as Motorista (app)
  participant DB as Banco
  participant W as Carteira "Caixa em poder dos motoristas"
  participant P as A Pagar
  M->>DB: retira vale de R$ 1.000 no Posto X
  DB->>P: título A Pagar ao Posto X (conta 9.001, fora da DRE)
  DB->>W: +1.000 (freight_cash_entries)
  M->>DB: pedágio R$ 80 pago com caixa (trip_cash)
  DB->>P: título A Pagar pedágio (conta 2.009.004)
  DB->>W: baixa automática −80 (payment_method trip_cash)
  M->>DB: abastece R$ 2.500 (empresa paga)
  DB->>P: título A Pagar ao posto (2.009.007) em aberto
  Note over W: saldo da carteira = 1.000 − 80 = 920
  Note over P: empresa deve: vale 1.000 + combustível 2.500
```

- O custo da viagem entra na DRE pelas **despesas** (pedágio, combustível...), não pelo vale. O vale é só a dívida com o posto.
- A carteira mostra quanto dinheiro ainda está com os motoristas.
- No fechamento do ciclo: `closing_balance = Σ entradas − Σ despesas pagas com o caixa`.

---

## 14. Telas, aba por aba

Barra de abas (`FinancialNav`): **Visão Geral · Fluxo de Caixa · DRE Gerencial · Rentabilidade · A Receber · A Pagar ·
Bancos e Caixas · Salários · Gerenciais · Apropriações**. Recorrências fica em `/financeiro/recorrencias`.
Salários, DRE e Fluxo de Caixa só aparecem para o dono ou quem tem a permissão de visualização correspondente.

Toda tela passa por `FinancialBoundary`: carrega `get_financial_access()` (cache de 60 s), exige módulo `financial`
habilitado e `financial.view`/`financial.transactions.read` (ou dono) e mostra o aviso de saúde da integração.
As telas se atualizam sozinhas em tempo real (seção 22).

| Rota | Aba | Componente | Fonte de dados |
|---|---|---|---|
| `/financeiro` | Visão Geral | `FinancialOverviewPage` | `get_financial_dashboard` |
| `/financeiro/fluxo-caixa` | Fluxo de Caixa | `FinancialCashFlowPage` | `get_cash_flow_summary`, `get_cash_flow_entries`, `get_cash_flow_settlement_batch_details` |
| `/financeiro/dre` | DRE Gerencial | `FinancialDrePage` | `get_dre_period_statement` |
| `/financeiro/rentabilidade` e `/lucros-despesas` | Rentabilidade | `FleetProfitabilityPage` | `get_fleet_profitability_summary`, `get_vehicle_profitability`, `get_freight_profitability`, `get_partner_profitability`, `get_fleet_profitability_by_ownership` |
| `/financeiro/receber` e `/financeiro/contas-receber` | A Receber | `FinancialTitlesPage direction="receivable"` | `list_financial_documents_page` + RPCs de título/baixa |
| `/financeiro/pagar` e `/financeiro/contas-pagar` | A Pagar | `FinancialTitlesPage direction="payable"` | idem |
| `/financeiro/contas` | Bancos e Caixas | `FinancialAccountsPage` | view `financial_account_balances`, `save_financial_account` |
| `/financeiro/salarios` | Salários | `FinancialPayrollPage` | views `payroll_entries_overview`, `employee_advances_overview`, RPCs de folha |
| `/financeiro/recorrencias` | Despesas Recorrentes | `FinancialRecurringPage` | view `financial_recurring_rules_overview`, RPCs de recorrência |
| `/financeiro/plano-contas` | Gerenciais | `FinancialChartPage` | `chart_of_accounts`, `save_chart_account` |
| `/financeiro/centros-custo` | Apropriações | `FinancialCostCentersPage` | `cost_centers`, `save_cost_center` |
| `/abastecimentos` | (fora do Financeiro) | `AbastecimentosPage` | `fuel_records`, ciclos de viagem |

### 14.1 Visão Geral ("Cockpit financeiro")
Período: mês (padrão), trimestre, ano ou personalizado. Permissão `financial.dashboard.view`.

| Card | Fórmula |
|---|---|
| Saldo disponível | `cashFlow.realized.closingBalance` = saldo inicial do período + variação de caixa realizada (contas ativas). |
| Resultado do período | `dre.totals.managerial_result` = Σ de todos os fatos da DRE por competência (receitas − custos − despesas, inclusive resultado financeiro e outros). |
| Receitas do período | `dre.totals.gross_revenue` (grupo Receita Bruta). |
| Custos + despesas | `|variable_costs + operating_expenses|` (não inclui depreciação, financeiro e impostos). |
| Margem | `managerial_result ÷ gross_revenue × 100` ("N/A" sem receita). |
| Posição: A receber / A pagar | Σ saldo das parcelas em aberto de títulos lançados. |
| Atenção: Receber vencido / Pagar vencido / Vence em 7 dias | Saldos com vencimento < hoje; vencimento entre hoje e hoje + 7. |
| Curto prazo: Entradas 30 dias / Saídas 30 dias | Saldos a receber/pagar com vencimento entre hoje e hoje + 30. |
| Evolução mensal por competência | 12 meses até o fim do período: receita (Receita Bruta), custos+despesas (variáveis + operacionais + depreciação), resultado. |
| Fluxo realizado no período | Saldo inicial, entradas, saídas, variação. |
| Top categorias de custo | 8 contas com maior despesa no período. |
| Alertas financeiros | Receber vencido, pagar vencido, saldo projetado negativo em 30 dias (`saldo final + líquido 30 dias < 0`), lançamentos sem classificação de DRE, integrações em revisão. |

### 14.2 Fluxo de Caixa
Filtros: período, visão (**Realizado** / **Previsto**), direção (entradas, saídas ou ambas), conta financeira (ou consolidado).
Mostra: saldo inicial → entradas → saídas → saldo final, previsão 7/30 dias, linha do tempo e lista de movimentos
(agrupando pagamentos em lote). Cálculos na seção 15.

### 14.3 DRE Gerencial
Abas "DRE Geral" e "por caminhão". Filtros: período, **Caminhão** (placa), **Apropriação** (centro de custo ou empresa inteira),
**Base** (Lançamento = competência; Conciliação = caixa). Linhas em árvore do plano gerencial (contas 1.x, 2.x, 5.x),
resumo por grupo e exportação em PDF. Cálculos na seção 16.

### 14.4 Rentabilidade
"Resultado real da operação por caminhão, frete e cliente". Filtros: período inicial/final (padrão mês atual), placa,
cliente pagador, origem (remetente), destino (destinatário), produto, modelo de implemento, CIF/FOB; dimensão
(caminhões, fretes, clientes); ordenação (mais lucrativo, menor lucro, maior faturamento, maior custo).
Mostra: faturamento, custos + despesas, resultado, margem, itens analisados, prejuízos, frota própria x terceiros,
exportação CSV. `?demo=1` na URL mostra dados fictícios. Cálculos na seção 17.

### 14.5 A Receber e A Pagar
Mesma tela (`TitlesContent`), muda a direção. Cards de resumo (seção 9.3), prioridades (A Receber) e pressão de
pagamentos (A Pagar), painel de filtros, lista paginada, seleção múltipla para baixa em lote, detalhe do título
(parcelas, baixas, apropriações, histórico), novo título, baixa, estorno, cancelamento, cancelar recorrência.

### 14.6 Bancos e Caixas
"Saldos calculados por movimentações". Cadastro: nome, tipo (Conta corrente, Poupança, Caixa, Carteira, Outros), banco,
agência, conta, saldo inicial, data do saldo, situação. Saldo atual pela view `financial_account_balances` (seção 10.4).
A conta "Caixa em poder dos motoristas" é criada automaticamente no primeiro vale.

### 14.7 Salários
"Salários cadastrados e enviados ao financeiro". Cadastro do funcionário (nome, função, motorista vinculado, valor do salário,
apropriação, conta contábil, dia de pagamento, admissão). Filtros por competência, funcionário, função, apropriação e situação.
Indicadores: salários brutos, líquidos, a pagar, pago. Itens (comissão, hora extra, diária, bônus, descontos, adiantamento).
Detalhes na seção 18.

### 14.8 Despesas Recorrentes
"Custos periódicos gerando títulos canônicos por competência". Regra: nome, tipo (Salário, Despesa recorrente, Custo fixo),
fornecedor/favorecido, funcionário/referência, motorista, caminhão, apropriação, categoria, valor mensal, dia de vencimento,
frequência, mês inicial/final, geração (postar automaticamente ou rascunho), situação (Ativa, Pausada, Encerrada).
Botão "Gerar esta regra" gera a competência escolhida. Detalhes na seção 19.

### 14.9 Gerenciais (plano de contas) e Apropriações (centros de custo)
Edição de código, nome, pai, tipo (Ativo, Passivo, Receita, Despesa), classificação DRE e situação. Contas de sistema
(`is_system`) são criadas pelas migrations. Ver seção 20.

---

## 15. Cálculo do Fluxo de Caixa

RPC `get_cash_flow_summary` (permissão `financial.cashflow.view`). Considera só **contas ativas** (ou a conta filtrada).

**Sinal de cada baixa (`signed_cash`)**:

| Direção | Baixa | Estorno |
|---|---|---|
| A Receber | `+ net_amount` | `− net_amount` |
| A Pagar | `− net_amount` | `+ net_amount` |

**Realizado** (por `settled_on`):
```
saldo_inicial = Σ saldo_inicial das contas + Σ signed_cash com data < início
entradas      = Σ signed_cash > 0 no período
saídas        = Σ |signed_cash < 0| no período
variação      = Σ signed_cash no período
saldo_final   = saldo_inicial + variação
```

**Previsto** (por `due_date` das parcelas `open`/`partially_settled` com saldo > 0, de títulos lançados):
```
entradas_previstas = Σ saldo A Receber com vencimento no período
saídas_previstas   = Σ saldo A Pagar  com vencimento no período
líquido_previsto   = entradas − saídas
vencido            = Σ saldo com vencimento < hoje (+ contagem)
janelas 7 e 30 dias a partir de hoje (entradas, saídas, líquido)
```

Lista de movimentos (`get_cash_flow_entries`): realizado = baixas (com conta, forma, lote); previsto = parcelas em aberto
(status `overdue` se vencida). Filtros por direção, conta, origem e conta gerencial.

> Diferença conhecida: o saldo de **Bancos e Caixas** soma as entradas da carteira do motorista (`freight_cash_entries`),
> o **Fluxo de Caixa** não. Ver 24.6.

---

## 16. Cálculo da DRE Gerencial

### 16.1 Fato econômico da DRE (`private.financial_dre_facts`)
- Documentos lançados (`posted`, `partially_settled`, `settled`) com competência no período. Rascunhos e cancelados ficam fora.
- **Vales de viagem (`driver_cash_advance`) ficam fora** (são passivo, não custo).
- Cada documento é quebrado pelas apropriações:
  - Se Σ apropriações ≤ valor do documento: cada apropriação entra com seu valor; a **sobra** entra como "não apropriado" na conta do documento.
  - Se Σ apropriações > valor: rateio proporcional (`apropriação ÷ total × valor`).
  - Diferença de arredondamento vai para a maior linha.
- Conta usada: a da apropriação; se vazia, a do documento.
- Sinal: A Receber positivo, A Pagar negativo.

### 16.2 Grupos e totais

| `dre_group` | Rótulo | Ordem |
|---|---|---|
| `gross_revenue` | Receita Bruta | 10 |
| `discounts_obtained` | Receita - Descontos Obtidos | 15 |
| `revenue_deduction` | Deduções da Receita | 20 |
| `variable_cost` | Custos Operacionais | 30 |
| `operating_expense` | Despesas Operacionais | 40 |
| `depreciation_amortization` | Depreciação e Amortização | 50 |
| `financial_result` | Resultado Financeiro | 60 |
| `income_tax` | Impostos sobre Resultado | 70 |
| `other_result` | Outras Receitas/Despesas | 80 |
| `null` | Pendente de Classificação | 90 |

```
Receita líquida        = Receita bruta + Deduções
Resultado bruto        = Receita líquida + Custos operacionais
Resultado operacional  = Resultado bruto + Despesas operacionais + Depreciação
Resultado gerencial    = Σ de todos os fatos
Margem gerencial (%)   = Resultado gerencial ÷ Receita bruta × 100
```
(Os valores de custo/despesa já vêm negativos, por isso a soma.)

Conferência (`reconciliation`, no resumo): Σ valor dos documentos elegíveis = Σ |fatos|; diferença precisa ser < R$ 0,01.

### 16.3 Base Lançamento x Conciliação

| | Lançamento (`accrual`) | Conciliação (`cash`) |
|---|---|---|
| Data | `competence_date` do documento | `settled_on` da baixa (estorno na data do estorno, sinal invertido) |
| Valor | valor do documento | **principal** da baixa, rateado pelas apropriações na proporção `apropriação ÷ valor do documento` |
| Juros/multa/desconto | pela competência do título de ajuste (data da baixa) | na data da baixa original (e estorno) |

### 16.4 DRE por caminhão e por apropriação
`get_dre_period_statement` aplica o mesmo rateio e, depois do balanceamento de cada documento, filtra as linhas cuja
apropriação tem o `vehicle_id` (ou `cost_center_id`) escolhido. Linhas: só contas ativas com códigos `1.x`, `2.x` e `5.x`
e movimento ≥ R$ 0,01; uma conta pai soma todas as filhas (prefixo do código). Em contas de receita o valor exibido é o
sinal positivo; em despesas é invertido para aparecer positivo.

Existe também `get_dre_12_month_statement` (12 colunas mensais, média por mês com movimento), `get_dre_summary` e
`get_dre_detail` (drill-down). A tela atual usa `get_dre_period_statement`; o Dashboard usa `get_dre_summary`.

---

## 17. Cálculo da Rentabilidade

Base: **documentos lançados com competência no período** + **apropriações** com caminhão ou frete. Permissão `financial.view`.

### 17.1 Resumo (`get_fleet_profitability_summary`)
```
faturamento  = Σ apropriações de A Receber ligadas a caminhão ou frete concluído
custos       = Σ apropriações de A Pagar  ligadas a caminhão ou frete concluído
resultado    = faturamento − custos
margem (%)   = resultado ÷ faturamento × 100   (0 se não houver faturamento)
custos não apropriados = Σ valor dos A Pagar sem nenhuma apropriação de caminhão/frete
                         (só calculado quando não há filtro de placa, origem, destino, produto, implemento ou CIF/FOB)
```
Apropriações para frete não concluído são ignoradas. Filtros aplicados sobre o frete (remetente, destinatário, produto,
CIF/FOB, modelo do implemento pelas carretas do frete) e sobre o parceiro do documento/cliente do frete.

### 17.2 Por caminhão (`get_vehicle_profitability`)
- Considera fretes **concluídos no período** (`completed_at`) que passam nos filtros.
- Receita = Σ apropriações de A Receber desses fretes (caminhão = o da apropriação ou o do frete).
- Custos = Σ apropriações de A Pagar com competência no período ligadas ao caminhão (mesmo sem frete) ou a um desses fretes.
- Mostra placa, modelo, motorista atual, receita, custos, resultado, margem, nº de fretes e modelos de implemento.
- Só aparecem caminhões com receita ou custo ≠ 0. Ordenação e limite (até 500).

### 17.3 Por frete (`get_freight_profitability`)
- Fretes concluídos no período.
- Receita = Σ apropriações A Receber com aquele `freight_id`; custos = Σ apropriações A Pagar com aquele `freight_id`
  (combustível, despesas, diárias rateadas e também os vales, ver nota).
- Nome de placa, motorista, remetente, destinatário, produto vêm do cadastro ou do `snapshot` do frete.

> Nota: a rentabilidade **não** exclui `driver_cash_advance` como a DRE faz. Como o vale tem apropriação com caminhão e frete,
> ele entra como custo na Rentabilidade, somando-se às despesas pagas com ele. Ver 24.5.

### 17.4 Por cliente (`get_partner_profitability`)
Agrupa o resultado por frete pelo cliente pagador (`billing_partner_id`); sem cliente ⇒ "Sem pagador".

### 17.5 Frota própria x terceiros (`get_fleet_profitability_by_ownership`)
Mesma base do resumo, agrupada por `freights.ownership` (foto do momento do frete) ou, sem frete, `vehicles.ownership`.
Se a função não existir no banco, a tela esconde o bloco.

---

## 18. Salários (folha gerencial)

```mermaid
flowchart LR
  P[Perfil do funcionário<br/>employee_financial_profiles] --> E[Lançamento do mês<br/>create_payroll_entry<br/>item SALARY_BASE]
  E --> I[Itens: comissão, hora extra,<br/>diária, bônus, benefício...<br/>descontos e adiantamentos]
  I --> C[calculate<br/>bruto, descontos, líquido]
  C --> A[approve]
  A --> PO[post → título A Pagar<br/>valor = líquido]
  PO --> PG[baixa do título → paid]
  AD[Adiantamento<br/>create_employee_advance] -->|título A Pagar imediato| T2[(financial_documents)]
  AD -->|vira item ADVANCE| I
```

- **Perfil**: nome, função, motorista/usuário/parceiro opcional, salário base, centro de custo e conta padrão, dia de pagamento (1–31), admissão.
- **Lançamento do mês** (`payroll_entries`): um por funcionário por competência (`payroll_periods`). Guarda fotos (nome, função, salário).
  Vencimento = dia de pagamento no **mês seguinte** à competência (limitado ao último dia do mês).
- **Itens** (`payroll_items`): proventos `SALARY_BASE`, `COMMISSION`, `OVERTIME`, `DAILY_ALLOWANCE`, `BONUS`, `ADDITIONAL`, `BENEFIT`, `OTHER_EARNING`;
  descontos `ADVANCE`, `DISCOUNT`, `OTHER_DEDUCTION`.
- **Cálculo** (`refresh_payroll_entry_totals`): `bruto = Σ proventos`; `descontos = Σ descontos`; `líquido = bruto − descontos`.
- **Status**: `draft → calculated → approved → posted → paid` (ou `voided`). Itens só mudam em `draft`/`calculated`.
- **Postar** (`post_payroll_entry`): cria título A Pagar (`source_type = 'payroll'`) no **valor líquido**, 1 parcela no vencimento,
  apropriação 100% ao centro/conta do lançamento. Quando o título é baixado por completo o lançamento vira `paid`.
- **Adiantamento**: gera na hora um título A Pagar lançado (conta padrão do funcionário). Depois deve ser aplicado como item `ADVANCE`
  no mês (mesmo valor), o que reduz o líquido. Assim a soma (adiantamento + líquido) = bruto. Um adiantamento só pode ser aplicado uma vez.
- **Cancelar**: exige motivo; recusado se pago ou se o título já tem baixa.
- A tela, ao salvar um funcionário novo, já cria, calcula, aprova e posta o lançamento do mês.
- Permissões: `financial.payroll.view`, `.manage`, `.approve`, `.post`, `.void`. Na DRE, valores de salário podem aparecer
  marcados como "salários restritos" para quem não tem `financial.payroll.view`.

---

## 19. Despesas recorrentes

- Regra (`financial_recurring_rules`): tipo `salary`, `recurring_expense`, `fixed_cost` ou `recurring_income`; valor; dia de vencimento;
  mês inicial/final; `auto_post` (lançar ou deixar rascunho); `status` (`active`, `paused`, `ended`); apropriação (centro, caminhão, motorista, parceiro).
- Geração (`generate_financial_recurring_documents(workspace, mês, regra?)`):
  - Para cada regra ativa válida no mês, cria **um** título por competência (`source_event = 'recurring:AAAA-MM'`, idempotente).
  - Descrição "Nome - MM/AAAA"; competência e emissão = 1º dia do mês; vencimento = dia da regra (limitado ao último dia do mês).
  - Direção A Pagar (A Receber só para `recurring_income`).
  - Apropriação 100% se a regra tem caminhão, motorista, parceiro ou centro.
  - Lançado se `auto_post`, senão rascunho.
- `generate_due_financial_recurring_documents(workspace, até)` gera **mês a mês** desde o menor mês inicial até o mês informado (recupera meses perdidos).
- Cron diário `financial-recurring-daily` às 03:15 UTC (00:15 em Brasília) → `run_financial_recurring_cron(current_date)` para todos os workspaces ativos.
- Cancelar recorrência na tela preserva os títulos já gerados.

---

## 20. Plano de contas gerencial e apropriações

### 20.1 Estrutura atual (modelo "Demonstrativo 12 meses Frotak")
Criada por `202609250002_frotak_dre_managerial_model.sql` para todos os tenants (contas de sistema).

| Faixa | Grupo | Exemplos |
|---|---|---|
| `1` RECEITAS | | `1.002 RECEITAS COM FRETES` (gross_revenue), `1.001.005 REEMBOLSO DE DESPESAS`, `1.001.4 VIAGENS DO FROTA`, `1.003.0003.7 DESCONTOS OBTIDOS` (discounts_obtained), `1.003.0001 RENDIMENTOS`, `1.007 VENDA DE CAMINHAO` (other_result) |
| `2.001` DESPESAS OPERACIONAIS | operating_expense | Pessoal: `2.001.001.0005.2 SALARIO FUNCIONARIOS`, pró-labore, férias, INSS, plano de saúde... Empréstimos `2.001.6.*` (financial_result) |
| `2.002` DESPESAS ADMINISTRATIVAS | operating_expense | aluguel, energia, internet, contabilidade, gerenciador de risco, `2.002.140 DESPESAS DIVERSAS`... |
| `2.003` DESPESAS FINANCEIRAS | financial_result | `2.003.001 JUROS PAGOS`, `2.003.002 DESCONTOS CONCEDIDOS`, `2.003.009 MULTAS PAGAS`... |
| `2.004` DESPESAS BANCÁRIAS | financial_result | tarifas, IOF, capitalização |
| `2.005` DESPESAS COMERCIAIS | operating_expense | brindes |
| `2.006` CUSTOS VARIÁVEIS | variable_cost / revenue_deduction | parcelamentos; `2.006.008 COFINS`, `2.006.009 PIS`, `2.006.010.* ICMS` (revenue_deduction) |
| `2.007` DESPESAS OPERACIONAIS (viagem) | variable_cost | `2.007.002 DESCARGA`, `2.007.004.6 DIARIAS DA FROTA`, `2.007.005 ADIANTAMENTO DE FRETE`, `2.007.006 SALDO DE FRETE` |
| `2.008` ACIDENTES | operating_expense | custas judiciais |
| `2.009` DESPESAS COM FROTA | variable_cost | `2.009.004 PEDAGIO`, `2.009.007 COMBUSTIVEIS`, `2.009.011 PNEUS`, `2.009.015.1 MANUTENCAO GERAL`, `2.009.026 SEGURO DE FROTA`, `2.009.027 ARLA`, monitoramento, lavagem... |
| `5` IMOBILIZADA | depreciation_amortization | `5.003 FINANCIAMENTOS DE VEICULOS`, `5.3 PECAS`, consórcio, entrada de caminhão |
| `9` OBRIGAÇÕES OPERACIONAIS | (fora da DRE) | `9.001 VALES DE VIAGEM A PAGAR` |

### 20.2 Códigos antigos → atuais
Rotinas antigas ainda usam códigos `3.x`–`8.x`. A função `private.frotak_managerial_code_alias()` e o trigger
`normalize_financial_managerial_account` convertem automaticamente ao gravar documentos e apropriações:

`3.01→1.002 · 3.02→1.001.005 · 3.03→1.003.0003.7 · 3.09→2.003.002 · 4.01→2.009.007 · 4.02→2.009.027 · 4.03→2.009.004 ·
4.04→2.007.005 · 4.05→2.007.004.6 · 4.06/4.99/5.05/8.99→2.002.140 · 5.01→2.009.015.1 · 5.02→2.009.011 · 5.03→2.001.001.0005.2 ·
5.04→2.009.026 · 5.06→2.005.003 · 6.01→5.3 · 7.01→2.003.007 · 7.02→5.003 · 7.03→2.003.001 · 7.04→2.003.009 · 8.01→2.006.008`

Se a conta de destino não existir, o insert falha com `FINANCIAL_SYSTEM_ACCOUNT_NOT_FOUND:<código>`.

### 20.3 Apropriações (centros de custo)
Criados por workspace: `EMPRESA` (raiz), `OPERACAO`, `ADMINISTRATIVO`, `OFICINA`. Automações usam `OPERACAO`.

### 20.4 Estrutura criada automaticamente
Trigger `workspaces_ensure_financial_foundation` (novo workspace) e `ensure_financial_foundation_for_workspace` (a cada job)
garantem plano de contas, centros de custo e `financial_integration_settings` (prazos 0/0).

---

## 21. Permissões e segurança

- `get_financial_access()` devolve: workspace, tenant, `isOwner`, permissões do papel, `moduleEnabled` (módulo `financial`
  contratado) e `canView`. O **dono do workspace pode tudo**.
- Todas as tabelas financeiras têm **RLS**. O app autenticado só lê; escrita é feita por RPCs `security definer` que chamam
  `private.require_financial_permission(workspace, permissão)`.
- Funções de cron e helpers `private.*` não são concedidas a `anon`/`authenticated`.

| Permissão | Libera |
|---|---|
| `financial.view` / `financial.transactions.read` | Ver o financeiro, listas, rentabilidade |
| `financial.dashboard.view` | Visão Geral |
| `financial.cashflow.view` | Fluxo de Caixa |
| `financial.dre.view` | DRE |
| `financial.create` | Criar título, parceiro, aprovar diária |
| `financial.edit_draft` | Editar rascunho e cancelar título |
| `financial.receive` / `financial.pay` | Baixar A Receber / A Pagar |
| `financial.reverse_settlement` | Estornar baixa |
| `financial.manage_accounts` | Bancos e Caixas |
| `financial.manage_chart` | Plano de contas |
| `financial.manage_cost_centers` | Apropriações |
| `financial.manage_recurring` | Recorrências |
| `financial.payroll.view/manage/approve/post/void` | Salários |
| `financial.process_integrations` | Reprocessar integrações |
| `financial.settings.manage` | Prazos padrão |
| `financial.export`, `financial.reports.export` | Exportações |

Auditoria: `financial_audit_events` (criação, mudança de status, metadados da integração), `payroll_audit_events`,
`financial_integration_events`, além de `posted_by`, `voided_by`, `created_by` em cada registro.

---

## 22. Jobs agendados e tempo real

| Job (pg_cron) | Quando | O que faz |
|---|---|---|
| `financial-integrations-every-5-minutes` | a cada 5 min | `private.run_financial_integration_reconciliation(200)` reprocessa jobs pendentes/falhos. |
| `financial-recurring-daily` | 03:15 UTC (00:15 BRT) | `public.run_financial_recurring_cron(current_date)` gera títulos recorrentes. |

Se o `pg_cron` não existir quando a migration roda, o agendamento é pulado com aviso e precisa ser criado manualmente
(ver `frotak-tms/docs/FINANCIAL_RECURRING_SCHEDULER.md`).

Tempo real: `SupabaseFinancialChangeFeed` assina `financial_documents` e `financial_integration_jobs` do workspace
(canal `financial-workspace:<id>`). Qualquer mudança incrementa a "versão de sincronização" e as telas recarregam.

---

## 23. Códigos de erro

| Código | Significado |
|---|---|
| `FINANCIAL_INVALID_WORKSPACE` / `FINANCIAL_NO_WORKSPACE` | Workspace inexistente/inativo ou usuário sem workspace. |
| `FINANCIAL_INVALID_AMOUNT` | Valor ≤ 0. |
| `FINANCIAL_INVALID_STATUS` | Status diferente de rascunho/lançado ao salvar. |
| `FINANCIAL_ONLY_DRAFT_EDITABLE` | Tentativa de editar título lançado. |
| `FINANCIAL_DUE_DATE_REQUIRED` | Parcelas iguais sem primeiro vencimento. |
| `FINANCIAL_INSTALLMENTS_TOTAL_MISMATCH` | Soma das parcelas ≠ valor. |
| `FINANCIAL_DOCUMENT_NOT_POSTED` | Baixa em rascunho/cancelado. |
| `FINANCIAL_INVALID_SETTLEMENT_AMOUNT` | Principal ≤ 0 ou maior que o saldo. |
| `FINANCIAL_INVALID_ACCOUNT_WORKSPACE` | Conta inativa ou de outro workspace. |
| `FINANCIAL_ADJUSTMENT_ALLOCATION_REQUIRED` | Juros/multa/desconto em título sem apropriação. |
| `FINANCIAL_SETTLEMENT_BATCH_NAME_REQUIRED` | Lote sem nome ou nome > 120. |
| `FINANCIAL_SYSTEM_ACCOUNT_NOT_FOUND:<código>` | Conta gerencial de sistema ausente no tenant. |
| `FINANCIAL_INVALID_PAYMENT_TERM_DAYS` | Prazo negativo. |
| `FINANCIAL_INVALID_DRE_BASIS` / `FINANCIAL_INVALID_REPORT_PERIOD` | Parâmetros de relatório inválidos. |
| `FREIGHT_NET_AMOUNT_INVALID` | Receita líquida do frete ≤ 0. |
| `DRIVER_CASH_ENTRY_INVALID_STATION` | Vale em posto que não é fornecedor ativo. |
| `DRIVER_TRIP_CASH_FINANCIAL_DOCUMENT_NOT_READY` / `DRIVER_TRIP_CASH_INSTALLMENT_INVALID` | Despesa paga com caixa sem título pronto para baixa automática. |
| `DAILY_ALLOWANCE_*` | Erros de diária (configuração, não pendente, conta/centro ausente). |
| `PAYROLL_*` | Erros da folha (bloqueado, não calculado, não aprovado, adiantamento já aplicado, valor divergente...). |

---

## 24. Pontos de atenção e dívidas técnicas

Encontrados na leitura do código. Não foram alterados; ficam registrados para a equipe priorizar.

1. **Edição depois de processado não atualiza o título.** Se um abastecimento, despesa ou frete for alterado depois que o job ficou
   `processed`, o upsert do job mantém `processed` e o processamento retorna sem mexer no documento. O título fica com o valor antigo.
2. **Todo frete arquivado vira receita.** `sync_freight_from_history` marca qualquer frete arquivado como `completed`, independente do
   motivo de encerramento. Não há caminho que marque `cancelled`.
3. **Excluir abastecimento não cancela o título.** A tela Abastecimentos apaga `fuel_records`; não há trigger de exclusão, então o título
   A Pagar ao posto continua existindo (com o `source_id` órfão).
4. **Posto identificado só pelo nome digitado.** `ensure_station_partner` cria um parceiro por nome; variações de escrita geram fornecedores duplicados.
5. **Vale entra como custo na Rentabilidade.** A DRE exclui `driver_cash_advance`, mas as RPCs de rentabilidade não. Com o vale e as despesas
   pagas com ele apropriados ao mesmo frete/caminhão, o custo pode ficar duplicado na Rentabilidade.
6. **Saldo da carteira x Fluxo de Caixa.** A view de saldos soma `freight_cash_entries`; o Fluxo de Caixa só olha baixas. O saldo de
   "Caixa em poder dos motoristas" difere entre Bancos e Caixas e Fluxo de Caixa.
7. **Frequência das recorrências é ignorada.** A geração atual é sempre mensal, mesmo com regra `WEEKLY` ou `YEARLY` salva.
8. **Vencidos da listagem incluem rascunhos/cancelados.** Em `list_financial_documents_page` os totais "Vencido" e "Próximos 7 dias" filtram por
   saldo e vencimento, sem excluir `draft`/`voided`.
9. **Baixa em lote não é atômica.** A tela baixa parcela por parcela; se uma falhar no meio, as anteriores ficam baixadas.
10. **Período diferente entre resumo e caminhão na Rentabilidade.** O resumo usa só a competência do documento; por caminhão/frete
    também exige `completed_at` do frete no período. Os totais podem não bater.
11. **Dashboard "Custos + despesas"** soma só custos variáveis + despesas operacionais, enquanto o "Resultado" inclui todos os grupos.
12. **Diária sem parceiro.** O título da diária não tem `partner_id` (o favorecido é o motorista, só na descrição/apropriação).
13. **Razão contábil (`journal_*`) não é alimentado.** Existe a estrutura, mas nenhum fluxo gera lançamentos.
14. **Despesa "alimentação" vai para Diárias da Frota** (`4.05 → 2.007.004.6`), e "estacionamento"/"outros" para Despesas Diversas.
    Confirmar se é a classificação desejada.

---

## 25. Como evoluir sem quebrar

- **Nova origem automática**: crie `source_type/source_event` novos, use `on conflict (tenant_id, source_type, source_id, source_event)`,
  crie parcela e apropriação no mesmo passo e nunca deixe erro subir para a operação.
- **Nova conta de sistema**: adicione no seed gerencial e, se houver código antigo, no `frotak_managerial_code_alias`.
- **Mudança de cálculo de relatório**: mantenha `financial_dre_facts`/`financial_dre_period_facts` como fonte única e reaproveite o
  balanceamento por documento. Atualize a seção correspondente deste arquivo.
- **Contrato TS x SQL**: as portas em `application/ports.ts` e os adaptadores em `infrastructure/` são conferidos pelo compilador; se mudar a
  assinatura de uma RPC, ajuste os dois.
- **Dois modos de banco**: toda migration precisa rodar igual no banco único e no banco por cliente.
- **Verificação**: `node scripts/verify-all.mjs` (testes + lint + arquitetura) antes de qualquer commit.
