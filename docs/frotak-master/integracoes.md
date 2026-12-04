# Integrações por cliente (Sascar)

A equipe FrotaK configura as integrações de cada cliente no Central, em **Clientes → (cliente) → Integrações**. Hoje o catálogo tem a Sascar (SasIntegra). Um fornecedor novo entra em `frotak-central/src/modules/integrations/domain/integrations.ts` e ganha um adaptador em `frotak-tms/src/modules/frotak-tracking/infrastructure/`.

## Como funciona

1. O operador cola o **usuário integrador** e a **senha**. O endereço do serviço (WSDL) é opcional; vazio, vale o oficial.
2. **Testar conexão** consulta a Sascar sem gravar nada e mostra:
   - quantos veículos a conta tem;
   - quais placas já existem no TMS do cliente;
   - quais placas faltam cadastrar;
   - a última posição de um veículo.

   O teste usa só a lista de veículos (`getVehiclesJSON`) e o histórico (`obterPacotePosicaoHistorico`). Ele não consome a fila de posições.
3. **Salvar e ativar** testa de novo antes de gravar. Credencial errada não é ativada.
4. A partir daí, o agente da VPS de banco chama `/api/sascar/sync` no TMS do cliente a cada minuto. **Sincronizar agora** faz a mesma chamada na hora.
5. A ficha mostra a última sincronização, o último erro, quantos veículos a Sascar tem e quantos estão ligados no TMS.

Onde fica cada coisa no banco do cliente:

| Dado | Tabela | Quem lê |
|---|---|---|
| Situação, endereço do serviço, último erro, última sincronização | `workspace_integrations` | Dono do workspace e `service_role` |
| Usuário e senha | `workspace_integration_credentials` (migration `202612040001`) | Só `service_role`: RLS sem política e sem grant para `anon`/`authenticated` |
| Cursor da fila e números da última sincronização | `integration_sync_state` | Dono do workspace e `service_role` |
| Trava por sincronização | `integration_locks` (migration `202612040002`) | Só `service_role` |

A senha nunca volta ao navegador: o Central recebe só "tem senha" e o usuário. A auditoria (`audit_logs`, ações `master.client_integration_*`) registra quem salvou, removeu ou sincronizou, sem a senha.

**Banco por cliente (VPS)**: o Central fala com o agente:
- `GET /clients/<slug>/integrations`
- `POST /clients/<slug>/integrations/sascar`
- `POST /clients/<slug>/integrations/sascar/sync`
- `DELETE /clients/<slug>/integrations/sascar`
- `GET /clients/<slug>/integrations/sascar/credentials` (só entre servidores, para testar sem pedir a senha de novo)

**Banco único**: o Central grava direto nas mesmas tabelas. O botão de sincronizar não existe; vale o agendamento ou o botão do Mapa no TMS.

## Regras da Sascar que o código respeita

- **Uma consulta de posições por vez** para cada usuário integrador. Duas chamadas ao mesmo tempo voltam com "a nova plataforma só permite 1 conexão em execução".
- **As últimas posições são uma fila** (`getPositionPacketWithLicensePlateJSON`): quem lê, consome. Por isso:
  - a sincronização não lê a fila quando nenhum veículo do TMS está ligado à Sascar;
  - dois sistemas com a mesma conta disputam os pacotes. O TMS recupera buracos pelo número do pacote (`getPositionPacketByRangeJSON`), até 2 páginas de 3.000.
- A placa liga os veículos usando só os 7 primeiros caracteres alfanuméricos: `IAN5585-1` vira `IAN5585`. Só veículos cadastrados no TMS recebem posição.

## Antes × agora

| | Sistema antigo (`central-dias-main`) | Agora |
|---|---|---|
| Credenciais | Variáveis de ambiente do servidor (`SASCAR_<REF>_USER/PASSWORD`), uma por cliente, exigindo mexer no servidor | Coladas no Central, gravadas no banco do cliente. As variáveis continuam valendo como reserva quando não há credencial gravada |
| Sincronização | `server/lib/sascar-sync.ts` chamado pelo Mapa e por `pg_cron` + `pg_net` (`invoke_sascar_sync_cron`) | Módulo `frotak-tracking` do TMS (mesma lógica de cursor, recuperação e histórico), chamado pelo agente a cada minuto ou pelo Mapa |
| Trava | `acquire/release_integration_lock`, que existiam só no banco antigo | Mesmas funções, agora em migration (antes, todo banco novo falhava no primeiro passo) |
| Onde os dados aparecem | Mapa, veículos (`lat/lng/city/state/last_position_at`) | Mapa da frota, veículos e cards da Central de Fretes, link do motorista terceiro (`hasTracker`, posição), portal do embarcador (`tracked`), alertas da Frotak IA (veículos com rastreador sem posição recente) |
| Erros | Só na resposta da chamada | Gravados em `workspace_integrations.last_error` e mostrados no Central |

## Teste de ponta a ponta (2026-12-04)

Feito num Supabase local descartável, com a conta real da Sascar e o TMS em build de produção:

- 2 veículos com placas da conta (OEP1D98 e NVJ1627) e 1 sem rastreador.
- Senha errada: o erro "user and password don't match" ficou gravado e apareceu legível.
- Senha certa:
  - a primeira sincronização ligou as 2 placas e aplicou a posição delas (Candeias/BA e Laranjeiras/SE);
  - a segunda foi incremental (91 pacotes).
- No navegador: o Mapa mostrou os 2 caminhões nos lugares certos e o botão "Sincronizar Sascar" respondeu com sucesso.
- O veículo sem rastreador saiu do mapa. Antes, ele aparecia no ponto 0,0, no oceano.
- Remover apagou a integração, a credencial e o cursor.
- O navegador (`anon`) recebe "permissão negada" ao ler as credenciais.
