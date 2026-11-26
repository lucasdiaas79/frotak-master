---
name: frotak-fast-fix-deploy
description: >-
  Workflow pre-configurado do FrotaK para implementar correcoes com alta assertividade,
  validar tudo localmente (testes, lint de arquitetura e build) e publicar rapidamente nas VPS.
  Use sempre que precisar corrigir bugs, alterar Master/TMS/migrations/agente ou subir na VPS.
---

# FrotaK — Fluxo Rápido de Correção, Verificação e Deploy na VPS

## 1. Localizar antes de editar
- **Master (admin FrotaK)**: `frotak-central/src/modules/<modulo>/` (`domain`, `application`, `infrastructure`, `server.ts`, `ui`).
- **TMS (painel do cliente)**: `frotak-tms/src/modules/<modulo>/` (`domain`, `application`, `infrastructure`, `api`, `container.ts`, `ui`).
- **Banco**: `supabase/migrations/` (nunca altere migration já publicada; crie uma nova com timestamp `YYYYMMDDNNNN_<nome>.sql`).
- **Agente / Sentinela / Caddy**: `deploy/db/agent/frotak_agent.py`, `deploy/common/sentinel/frotak_sentinel.py`, `deploy/service/deploy-app.sh`.

## 2. Regras de Ouro (evitam retrabalho)
- **Dois modos**: valide sempre o comportamento em **banco único** e **banco por cliente (VPS)** (`isClientDatabaseMode()` no Master; `getSupabaseAdmin()` dinâmico no TMS).
- **Windows PowerShell**: `npm` (`npm.ps1`) falha se a ExecutionPolicy estiver restrita. Use `npm.cmd` ou `node scripts/verify-all.mjs`.
- **Clean Architecture (`frotak-tms`)**: telas (`ui/`) nunca importam `infrastructure/` ou `lib/supabase` direto — passe sempre por `container.ts`.

## 3. Verificação em 1 comando (antes de commitar/subir)
```bash
# Testes + ESLint + lint de arquitetura nos módulos alterados:
node scripts/verify-all.mjs --changed

# Verificação completa + build de produção (equivalente ao build da VPS):
node scripts/verify-all.mjs --build
```

## 4. Commit e Deploy na VPS em 1 comando
1. Confirme `git status` limpo com commit em Conventional Commits (sem `amend`/`rebase`/`force-push`).
2. Confirme que `.env.deploy` existe na raiz (baseado em `.env.deploy.example`, com `VPS_SERVICE_HOST` e `VPS_DB_HOST`).
3. Execute:
```powershell
powershell -ExecutionPolicy Bypass -File scripts/deploy-vps.ps1
```
O script automaticamente:
- Roda `verify-all.mjs` (pule apenas com `-SkipVerify` se acabou de rodar);
- Empacota `HEAD` com `git -c core.autocrlf=false archive` (LF puro para Linux);
- Atualiza `deploy/` e reinicia `frotak-agent`/`frotak-sentinel` se `deploy/` mudou;
- Sincroniza `supabase/migrations/` e executa `frotak_agent.py migrate` na VPS DB se houver migration nova;
- Publica `frotak-central` e `frotak-tms` na VPS de Serviço via `deploy-app.sh` e valida os endpoints de saúde.
