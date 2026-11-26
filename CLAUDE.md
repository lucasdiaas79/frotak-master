# FrotaK · Instruções para IAs

Siga integralmente [AGENTS.md](./AGENTS.md) na raiz do repositório e a skill `.agents/skills/frotak-fast-fix-deploy/SKILL.md`.

Atalhos essenciais:
- Verificar tudo (testes + lint + arquitetura): `node scripts/verify-all.mjs`
- Verificar + build de produção: `node scripts/verify-all.mjs --build`
- Publicar na VPS: `powershell -ExecutionPolicy Bypass -File scripts/deploy-vps.ps1`
