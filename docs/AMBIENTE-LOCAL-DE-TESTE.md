# Ambiente local de teste (tenants sem tocar a produção)

Roda o Master e o app do Cliente no seu PC, ligados a um **Supabase local** (Docker) com todas as
migrations de `supabase/migrations`. Tenants, usuários e dados criados aqui ficam só no seu PC.
Se quiser abrir pelo celular ou receber webhooks, um **túnel temporário** (cloudflared) expõe o
ambiente local com um endereço `https://….trycloudflare.com`.

O que garante que a produção não é tocada:

- Os scripts nunca usam `--linked`, `--db-url` nem `db push`.
- O Vite dá prioridade às variáveis do processo sobre os arquivos `.env`, e os scripts definem
  todas as chaves do Supabase apontando para o banco local. Testado: com o `.env` do cliente
  presente, o app recebeu a URL e a chave locais.
- Qualquer URL com `supabase.co` ou com o ref de produção é recusada antes de rodar.
- Sascar, Gemini e o token do Master ficam com valores falsos (`local-disabled`), e o modo
  "banco por cliente" (`FROTAK_AGENT_URL`) é desligado.

## 1. Instalar uma vez

Precisa de permissão de administrador e reinício do PC (o Docker usa o WSL2).

```powershell
winget install -e --id Docker.DockerDesktop
```

```powershell
winget install -e --id Cloudflare.cloudflared
```

Depois do reinício, abra o Docker Desktop e espere aparecer "Engine running". Na raiz do projeto:

```powershell
npm install
```

## 2. Subir o banco local

```powershell
npm run local:db
```

Na primeira vez baixa as imagens (alguns minutos) e aplica todas as migrations. No fim mostra a
API (`http://127.0.0.1:54321`) e o Studio (`http://127.0.0.1:54323`), onde dá para ver as tabelas.

## 3. Criar um tenant de teste

```powershell
npm run local:tenant
```

Cria o operador do Master e o cliente "Transportes Teste" pelo mesmo RPC que o Master usa
(`provision_tenant`), com os módulos `fleet_core`, `financial` e `frotak_tracking`.

| Login | Endereço | Usuário | Senha |
|---|---|---|---|
| Master | http://localhost:5173 | `master@frotak.local` | `Master@12345` (pede 2FA na primeira vez) |
| Cliente | http://localhost:5174 | `dono@transportes-teste.local` | `Teste@12345` |

Outro tenant, com nome e login próprios:

```powershell
npm run local:tenant -- -Name "Transportes Alfa" -Email alfa@teste.local -Password "Alfa@12345"
```

Opções: `-Slug`, `-Modules "fleet_core,financial"`, `-ClientUrl`. Rodar de novo com o mesmo nome
não duplica: só atualiza as senhas. Também dá para criar clientes pela tela do Master
(Clientes > Novo cliente) depois de entrar com o operador acima.

## 4. Rodar os apps

Só no seu PC:

```powershell
npm run local:dev
```

Com túnel (celular, outro PC, webhooks):

```powershell
npm run local:dev:tunnel
```

O terminal mostra três endereços `trycloudflare.com`: Master, Cliente e Supabase. Eles mudam a cada
execução e somem quando você fecha com Ctrl+C. Para o botão "abrir cliente" do Master usar o túnel,
rode em outro terminal, com o endereço do Cliente que apareceu:

```powershell
npm run local:tenant -- -ClientUrl https://SEU-ENDERECO.trycloudflare.com
```

Cuidado: enquanto o túnel está aberto, quem tiver o endereço do Supabase chega no banco local,
e as chaves do Supabase local são públicas por padrão. Só guarde dados de teste e feche o túnel
quando terminar.

## 5. Zerar ou desligar

```powershell
npm run local:db:reset
```

Apaga só o banco local e reaplica as migrations do zero.

```powershell
npm run local:db:stop
```

## Limites

- As Edge Functions de `central-dias-main/supabase/functions` não sobem com estes scripts.
- Integrações externas (Sascar, IA, push) ficam desligadas no ambiente local.
- Os scripts ficam em `scripts/local/`.
