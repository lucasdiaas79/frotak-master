# SmartFlow · ambiente de teste

Tudo aqui roda na máquina de desenvolvimento, com dados fictícios. O plano está em
[docs/smartflow/PLANO.md](../../docs/smartflow/PLANO.md) e a matriz de QA em
[docs/smartflow/qa/MATRIZ.md](../../docs/smartflow/qa/MATRIZ.md).

## Banco local descartável

Projeto Supabase `frotak-sf`, nas portas 575xx. Ele não usa o `frota-master`, que nunca deve
ser resetado.

```bash
export SUPABASE_CLI=/caminho/do/supabase   # 2.115 ou mais novo
bash scripts/smartflow-e2e/stack.sh init    # cria ../smartflow-qa/stack, fora do Git
bash scripts/smartflow-e2e/stack.sh start
bash scripts/smartflow-e2e/stack.sh reset   # todas as migrations + seed-base.sql
bash scripts/smartflow-e2e/stack.sh test-sql
```

| Serviço | Endereço |
|---|---|
| API (Kong, Auth, REST, Storage) | http://127.0.0.1:57521 |
| Postgres | 127.0.0.1:57522, conteiner `supabase_db_frotak-sf` |
| E-mails de teste (Inbucket) | http://127.0.0.1:57524 |

As chaves `anon` e `service_role` são as de demonstração que o `supabase start` mostra. Elas só
valem nesta pilha.

## Carga de teste

[seed-base.sql](seed-base.sql) cria o cliente **Transportes Serra Fiscal** (`sf-teste`) pelo
provisionamento oficial, com TMS, `fleet_core`, `driver_app` e `smartflow_docs` ligados.

| Usuário | Cargo |
|---|---|
| plataforma@smartflow.test | equipe FrotaK (`super_admin`) |
| dono@smartflow.test | OWNER |
| gestor@smartflow.test | MANAGER |
| operador@smartflow.test | DISPATCHER |
| leitura@smartflow.test | VIEWER |

Todos usam a senha `SmartFlow#2026`, que só existe neste banco descartável.

A frota tem três cavalos próprios (SFA1A11, SFB2B22, SFC3C33) e um de terceiro (TRC4D44), dois
implementos próprios e um de terceiro, dois motoristas próprios e um terceiro, além de dois
remetentes, dois destinatários e dois produtos.

## Testes SQL

`stack.sh test-sql` roda cada arquivo de `supabase/tests` que termina em `rollback`, então nada
fica gravado. Situação em 2026-12-28: 10 passam. `financial_foundation_phase1.sql` falha por um
motivo alheio ao SmartFlow: espera o plano de contas completo (8 grupos de DRE) de um banco já em
uso, e um banco novo tem 3. A migration do SmartFlow não toca no plano de contas.
