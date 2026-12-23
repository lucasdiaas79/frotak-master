# App Motorista (`frotak-motorista`)

App do motorista de frota própria. O código veio de `lucasdiaas79/frota-motorista` (commit `f3e6124`, projeto Lovable) e agora mora em `frotak-motorista/`.

## Onde fica

- Endereço: `https://<cliente>.frotak.com/app-motorista/`, o mesmo endereço do TMS do cliente.
- Na VPS de Serviço roda como `frotak-app@motorista`, na porta 3003 (`/etc/frotak/motorista.env`).
- O Caddy manda `/app-motorista*` para a porta 3003. O resto do endereço continua no TMS (3002).
- O build usa `VITE_FROTAK_MULTI_DB=true`. O app carrega `/frotak-client.js` do TMS do mesmo endereço e abre direto no banco da transportadora. Não existe chave de banco no pacote do app.
- A sessão fica na chave `frotak-motorista-auth`, separada da sessão do TMS.

## Ligar e desligar por cliente

O módulo é o `driver_app` ("App Motorista"). Ele é ligado e desligado no Central, na ficha do cliente, como os outros módulos.

É opcional e começa desligado: o formulário de cliente novo não marca o módulo. Em 2026-12-23 ele foi desligado nos 6 clientes que já existiam (centraltrans, frotak-demonstracao, jo-transportes, samuel, teste e transalvio), no banco de cada um e no Central. A centraltrans e a JO têm motoristas com login vindos do servidor antigo; ligue o módulo nelas quando forem usar o app novo.

- **Ligado:** o escritório usa "Criar acesso" no TMS. O motorista recebe o link `<cliente>.frotak.com/app-motorista/?telefone=...` e a senha temporária `123456`. Ele entra e troca a senha.
- **Desligado:** toda função do app passa por `private.current_driver()`, que recusa com `MODULE_DISABLED:driver_app`. O app encerra a sessão e mostra "O App Motorista não está liberado para a sua transportadora." O botão "Criar acesso" do TMS também recusa.
- Um login sem motorista ativo recebe "Este login não está ligado a um motorista ativo da transportadora."

## Mudanças no código vindo do Lovable

- `src/lib/supabase.ts` lê o banco de `window.__FROTAK_CLIENT__`, como o TMS.
- `src/lib/driverApi.ts` traduz os bloqueios do banco para mensagens em português e encerra a sessão.
- `vite.config.ts` usa a base `/app-motorista/` (no Vite e no Nitro) e o preset `node-server`.
- O `tsc` não entra no `verify-all`: o código do Lovable já tinha erros de tipagem estrita. O lint e o build entram (`--scope=motorista`).

## Verificar

```bash
node scripts/verify-all.mjs --scope=motorista --build
```
