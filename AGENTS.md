# FrotaK · repositório

> [!IMPORTANT]
> Este repositório já foi ligado ao [Lovable](https://lovable.dev). Não reescreva histórico já
> publicado (force push, rebase, amend ou squash de commits enviados). Desde 2026-11-26 os apps não
> ficam mais na raiz, então o Lovable não edita mais o código; a Vercel publica cada app pela pasta
> configurada em "Root Directory".

## Estrutura e limites

| Pasta | O que é | Instruções específicas |
|---|---|---|
| `frotak-central/` | **Central (Master)**: painel da equipe FrotaK (clientes, módulos, provisionamento, infraestrutura, regras de notificação) | `frotak-central/AGENTS.md` |
| `frotak-tms/` | **TMS**: sistema da transportadora cliente (frota, financeiro, Frotak IA, rastreadores, motorista, notificações) | `frotak-tms/AGENTS.md` |
| `supabase/` | Migrations e testes SQL, **compartilhados pelos dois apps** | — |
| `deploy/` | Instalação, agente (`deploy/db/agent/frotak_agent.py`), sentinela e scripts das VPS | `deploy/README.md` |
| `scripts/` | Verificação (`verify-all.mjs`) e deploy automático (`deploy-vps.ps1`) | — |
| `docs/` | Arquitetura, notificações (`docs/notificacoes.md`) e checkpoints | `ARQUITETURA-ATUAL-E-MUDANCAS.md` |

## Fluxo rápido para qualquer IA (corrigir → verificar → subir na VPS)

1. **Leia o contexto mínimo do módulo afetado** (`frotak-central/.frotak/RESUME.md`, `frotak-tms/.frotak/RESUME.md` e `docs/` relevantes).
2. **Respeite os contratos obrigatórios**:
   - **Dois modos sempre**: todo código novo precisa funcionar em **banco único** (Supabase hospedado) e **banco por cliente** (VPS via `frotak-agent`, quando `FROTAK_AGENT_URL` estiver definida).
   - **Clean architecture no TMS**: `frotak-tms/eslint.architecture.js` bloqueia imports na direção errada (`ui` -> `container` -> `infrastructure` / `application` -> `domain`). `domain` e `application` rodam direto em `node --experimental-strip-types`, sem `enum` nem parameter properties.
   - **Visual no TMS**: reutilize `src/components/frotak/` e `src/components/ui/` (pill buttons, cards `25px`, sem estilos duplicados).
   - **Migrations**: toda migration nova vai em `supabase/migrations/` na raiz. Nunca edite migrations já aplicadas.
   - **Notificações**: campos do catálogo em `frotak-central/src/modules/notifications/domain/catalog.ts` devem espelhar `private.notification_record` em `supabase/migrations/202611260001_notifications.sql`.
3. **Verifique antes de qualquer commit ou deploy** (no Windows, `npm.ps1` pode ser bloqueado por ExecutionPolicy; use `node scripts/verify-all.mjs` ou `npm.cmd`):
   - Verificação rápida dos escopos alterados: `node scripts/verify-all.mjs --changed`
   - Verificação completa (testes + lint): `node scripts/verify-all.mjs`
   - Verificação completa + build de produção (`NITRO_PRESET=node-server`): `node scripts/verify-all.mjs --build`
4. **Commit em Conventional Commits** (nunca reescreva commits já enviados).
5. **Subir na VPS com 1 comando** (requer `.env.deploy` preenchido a partir de `.env.deploy.example`):
   - Deploy inteligente (detecta o que mudou desde o último commit publicado: `deploy/`, `supabase/migrations/`, `frotak-central/`/`frotak-tms/`):
     `powershell -ExecutionPolicy Bypass -File scripts/deploy-vps.ps1`
   - Forçar deploy completo:
     `powershell -ExecutionPolicy Bypass -File scripts/deploy-vps.ps1 -Full`
   - Rollback imediato:
     `powershell -ExecutionPolicy Bypass -File scripts/deploy-vps.ps1 -Rollback NOME_DA_RELEASE`
   - **Regra Windows/CRLF**: ao gerar pacotes manualmente para Linux, use sempre `git -c core.autocrlf=false archive`.
