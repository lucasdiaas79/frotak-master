# Migração de clientes do servidor antigo

O servidor antigo tem um banco único, com todas as empresas juntas. No modelo novo, cada cliente tem banco próprio. A migração leva os dados de **uma** empresa do dump antigo para o banco de um cliente criado no Central.

Só o administrador do Master (`super_admin`) vê e usa a migração, porque o dump tem dados e senhas de todas as empresas. Ela só existe com banco por cliente (VPS).

## Como usar

1. Gere o dump do banco antigo. Basta os dados dos esquemas `public` e `auth`, mas o dump completo também serve:

   ```bash
   pg_dump "postgresql://USUARIO:SENHA@HOST:5432/postgres" --data-only -n public -n auth -f frotak-antigo.sql
   gzip frotak-antigo.sql
   ```

   Formatos aceitos:
   - `.sql` e `.sql.gz`, com COPY (padrão do `pg_dump`) ou com `--column-inserts`;
   - `.dump` (`-Fc`). Este só serve se o `pg_dump` não for mais novo que o Postgres da VPS. Na dúvida, use `.sql.gz`.

   Também aceita a **exportação de cadastros em JSON** (`frotak-cadastros-json-v1`, uma empresa por arquivo, veja abaixo).

2. No Central, abra **Clientes → Novo cliente** e escolha o arquivo em "Migrar do servidor antigo". Também dá para fazer depois, na ficha do cliente, aba **Migração**.

3. O arquivo sobe em partes de 4 MB. Se cair, escolha o mesmo arquivo de novo: o envio continua de onde parou.

4. O servidor de bancos lê o arquivo e lista as empresas encontradas, com veículos, motoristas, fretes e usuários. O Central sugere a empresa certa: primeiro pelo CNPJ, depois pelo identificador, depois pelo nome.

5. Escolha a empresa e confirme. A cópia roda em segundo plano. A tela mostra:
   - o que entrou;
   - o que foi aproveitado do cadastro padrão;
   - as referências que ficaram vazias.

## O que entra e o que não entra

| Entra | Não entra |
|---|---|
| Todas as tabelas com `tenant_id` da empresa: veículos, motoristas, fretes, financeiro, folha, abastecimentos, auditoria, etc. | As outras empresas do dump |
| Áreas de trabalho, papéis, membros, permissões de papéis próprios | Plano, assinatura, módulos e integrações: continuam os do Central |
| Embarcadores e perfis da rede de motoristas ligados à empresa | Posições de rastreador (`vehicle_positions`, retidas por 24 h) |
| Logins de quem tem acesso: membros, motoristas do app e usuários do portal do embarcador. Eles continuam entrando com a senha antiga | Usuários da equipe antiga sem acesso à empresa: a referência a eles (ex.: "alterado por") fica vazia |
| `settings` da empresa e da área de trabalho padrão, somados aos atuais | Fotos e PDFs: ficam no storage antigo, fora do SQL |

Regras da cópia (`deploy/db/agent/legacy_import.py`):

- **Uma transação só.** Se algo falhar, nada é gravado. O arquivo lido fica guardado para tentar de novo ou descartar.
- **A empresa e a área de trabalho padrão antigas viram as do cliente novo.** Os outros ids continuam os mesmos.
- **O que o cliente novo já tem é aproveitado.** Uma linha antiga que bate numa chave única com uma linha existente não é duplicada; quem apontava para ela passa a apontar para a existente. Vale para:
  - papéis padrão;
  - plano de contas e centros de custo de fábrica;
  - o próprio dono (mesmo e-mail).
- **O dono do cliente novo continua dono.** Quem vem do antigo entra como membro, com os papéis que tinha.
- **Referências a algo que não veio:** se a coluna aceita vazio, fica vazia; se é obrigatória, a linha sai. As duas coisas aparecem no relatório.
- **Tabelas do sistema antigo que não existem no novo** aparecem no relatório e ficam de fora. Colunas que só existem de um lado também ficam de fora; as do lado novo recebem o valor padrão.

## Exportação de cadastros em JSON

A exportação `frotak-cadastros-json-v1` traz os cadastros de uma empresa com os UUIDs da origem:
- veículos, motoristas e implementos;
- remetentes, destinatários, produtos e parceiros;
- plano de contas, centros de custo e conta financeira;
- áreas de trabalho, papéis, membros e perfis.

Ela não traz senhas, `auth.users`, fretes, abastecimentos, lançamentos nem posições.

O agente (`deploy/db/agent/legacy_json.py`) converte o JSON no SQL que o importador já lê, e daí em diante o caminho é o mesmo do dump. Na conversão, os valores passam para o formato que o TMS atual grava:

- **Placas e implementos:**
  - placa e identificador do implemento ficam só com letras e números, em maiúsculas (`OEP-4660` vira `OEP4660`);
  - tipo, marca, modelo e tipo de implemento ficam em maiúsculas;
  - "Cavalo mecânico" vira `CAVALO TRATOR`;
  - `fleet_kind` genérico (`truck`, `trailer`) vira o tipo do veículo ou do implemento.
- **Telefone do motorista:** fica em `+55` e só números, como o login do app.
- **Logins:** membros e motoristas com acesso viram usuários **sem senha**, com troca obrigatória no primeiro acesso. Ninguém entra até a senha ser definida:
  - motorista: "Criar acesso" no TMS (senha inicial do app);
  - equipe: senha temporária definida pelo operador.

  O roteiro usado na primeira migração está em "Migração de 2026-12-07".

### Migração de 2026-12-07 (CENTRAL DE TRANSPORTES e JO Transportes)

Os dois arquivos foram importados nos clientes `centraltrans` e `jo-transportes`, que estavam vazios. Antes, os dois passaram pelo Supabase local descartável, e as contagens bateram com o arquivo.

Depois da importação, as senhas foram definidas por SQL no banco de cada cliente, só para os logins migrados (`encrypted_password` vazio), usando o `crypt` do pgcrypto:
- motoristas: senha inicial do app (`123456`);
- equipe: uma senha temporária aleatória por pessoa.

As senhas temporárias foram entregues só na conversa.

## Por dentro

```
Navegador ──partes de 4 MB──> Central (server functions, só super_admin) ──WireGuard──> agente
agente: /var/lib/frotak/imports/<id>/upload.bin
     ──leitura em fluxo──> banco temporário frotak_import_<id> (tabelas só de texto)
     ──separa a empresa──> legacy_pick (no temporário)
     ──pg_dump | psql────> banco do cliente
     ──uma transação─────> tabelas reais
```

- **Rotas do agente:**
  - `GET|POST /clients/<slug>/imports`
  - `POST .../<id>/chunk?offset=N` (bytes crus, até 8 MB)
  - `POST .../<id>/analyze`
  - `POST .../<id>/apply`
  - `DELETE .../<id>`
- **Uma etapa pesada por vez** no servidor de bancos. Se o agente reiniciar no meio, a importação aparece como falha e pode ser repetida.
- **O arquivo é apagado depois da leitura.** O banco temporário é apagado ao terminar ou ao descartar. Uma importação parada há mais de 3 dias é apagada na próxima consulta.
- **O log do agente só tem método, caminho e etapa.** O erro mostrado ao operador é só a linha do Postgres, sem trechos do dump.
- **Auditoria no Central:** `audit_logs`, ações `master.client_legacy_import_started|applied|discarded`. Registra o arquivo e a empresa escolhida.

## Teste de ponta a ponta (2026-12-04)

Feito no Supabase local descartável, com as funções reais do agente e depois pela rede (agente HTTP local + gateway do Central). Roteiro:

1. Empresa antiga com veículos, motoristas (um com login no app), frete, papel próprio com permissões e um segundo membro.
2. Segunda empresa no mesmo banco.
3. Dump gerado. As duas empresas e os usuários delas foram apagados do banco.
4. Empresa nova criada e importada.

Resultado:

- **Contagens:** 3 veículos, 2 motoristas, 1 frete, 3 registros de auditoria, 2 notificações, 2 membros, 3 logins.
- **Aproveitados:** 14 contas, 4 centros de custo, a configuração financeira e 6 papéis padrão, sem duplicar.
- **Logins antigos entraram com a senha antiga:**
  - o dono antigo e o membro veem os 3 veículos;
  - o motorista do app entrou;
  - o login da outra empresa não entrou.
- **Papéis:** o membro ficou com o papel próprio (com as 3 permissões) e com o papel padrão "DISPATCHER" do cliente novo. O dono novo continuou dono.
- **Formatos:** COPY, INSERT com várias linhas (estilo `supabase db dump`) e `.sql.gz` deram o mesmo resultado.
- **Falhas:**
  - arquivo `.gz` cortado: mensagem de arquivo corrompido;
  - data inválida no meio da cópia: nada gravado (0 veículos, 0 logins), banco temporário guardado para nova tentativa;
  - "Descartar" apagou o banco temporário.
- **Envio:** parte repetida não duplica; parte fora de ordem é recusada com a posição certa.
- **Sobras:** nenhum esquema de passagem nem banco temporário ficou para trás.
