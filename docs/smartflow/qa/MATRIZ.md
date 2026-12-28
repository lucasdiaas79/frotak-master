# SmartFlow documental · matriz de QA

Cada critério de aceite do backlog vira pelo menos um teste. A coluna Ambiente diz onde ele rodou:
`unit` (regra pura), `sql` (banco descartável), `e2e-sim` (telas com simulador),
`e2e-hml` (homologação real da Focus NF ou da ANTT), `vps` (servidor, cliente `homologacao`).

As evidências (vídeo, print, log) ficam em `C:\Users\vinic\Desktop\frotak\smartflow-qa\<onda>\`
e entram no relatório final.

| Demanda | Critério de aceite | Teste | Ambiente | Resultado | Evidência |
|---|---|---|---|---|---|
| Base (D1) | O módulo existe e nasce desligado em todo cliente | `smartflow_module.sql` §1; `master_product_module_entitlements.sql` | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D1) | Sem o módulo ninguém passa, nem o dono (`MODULE_DISABLED:smartflow_docs`) | `smartflow_module.sql` §2 | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D1) | Ligar o módulo aplica as permissões padrão por cargo | `smartflow_module.sql` §3; carga `seed-base.sql` (OWNER 10, ADMIN 10, MANAGER 9, DISPATCHER 5, FINANCIAL 1, VIEWER 2) | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D1) | Operador emite e não cancela nem libera exceção; leitura só lê; dono faz tudo | `smartflow_module.sql` §4 | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base (D2) | Desligar bloqueia de novo sem apagar permissões | `smartflow_module.sql` §5 | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
| Base | O resto do banco continua igual com a migration nova | `stack.sh test-sql` (10 de 11; `financial_foundation_phase1` falha por motivo alheio, ver README) | sql | ✅ 2026-12-28 | `onda-0/sql.txt` |
