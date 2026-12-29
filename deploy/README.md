# Implantação nas VPS

Guia para quem opera o FrotaK. Instala o Central (Master) e o TMS em duas VPS Ubuntu, com **um banco para cada cliente**, criado remotamente pelo Master. A VPS View fica fora desta instalação. Nenhum segredo nem IP real fica neste diretório.

## O que roda onde

```mermaid
flowchart LR
  U[Navegador] -->|HTTPS| C[Caddy]
  subgraph S[VPS de Serviço]
    C --> M[Central / Master :3001]
    C --> T[TMS :3002]
    R[(Redis)]
  end
  subgraph D[VPS DB]
    K[Kong :8000] --> SC[Auth, API e arquivos do Central]
    K --> SA[Auth, API e arquivos do cliente A]
    K --> SB[Auth, API e arquivos do cliente B]
    K --> RT[Realtime único]
    SC --> PC[(frotak_central)]
    SA --> PA[(frotak_cliente_a)]
    SB --> PB[(frotak_cliente_b)]
    RT --> PC & PA & PB
    AG[Agente :9100] -->|único admin| PG[Postgres]
    J[(frotak_jobs: pg_cron)] -.-> PA & PB
  end
  C -->|WireGuard| K
  M & T -->|WireGuard| K
  M & T -->|WireGuard + token| AG
  AG -->|disparos: push e Sascar| C
```

| Endereço | O que abre |
|---|---|
| `MASTER_HOST` | Central, para a equipe FrotaK, com 2FA |
| `<subdomínio>.CLIENT_BASE_DOMAIN` e domínios próprios do cliente | TMS daquele cliente, com login próprio |
| `API_HOST/c/<cliente>` | API daquele cliente, usada pelo navegador |
| `API_HOST` | API do Central |

| Banco | Para quê |
|---|---|
| `frotak_central` | Cadastro de clientes, contratos, liberações, equipe e auditoria do Master |
| `frotak_<cliente>` | Tudo do cliente: operação, financeiro, logins e auditoria. Nasce em segundos, copiado do modelo |
| `frotak_template` | Modelo com todas as migrations. Não aceita conexão |
| `frotak_jobs` | Só os agendamentos. `pg_cron` e `pg_net` atendem um único banco por servidor |
| `postgres` | Origem do modelo. Intocado depois da instalação |

### O que separa um cliente do outro

- **Banco próprio**, com papéis e senhas que não conectam em nenhum outro banco, nem no Central. Os papéis de login e de arquivos usam `supabase_auth_admin` e `supabase_storage_admin` só por `SET ROLE`, sem herdar o acesso deles; a ficha do cliente mostra onde cada papel entra.
- **Chave de assinatura própria.** Token e chaves de um cliente não valem na API de outro nem no Central.
- **Rotas próprias** no Kong, com grupo de acesso por cliente.
- **Arquivos** em pasta própria e **backup** em arquivo próprio.

O Postgres, o Kong, o Realtime e os apps são compartilhados. Quem entrar como root na VPS DB alcança todos os bancos.

### Portas

| Porta aberta para a internet | VPS DB | VPS de Serviço |
|---|---|---|
| 22 (SSH) | Sim | Sim |
| 80 e 443 (Caddy) | Não | Sim |
| 51820/udp (WireGuard) | Só para o IP da outra VPS | Só para o IP da outra VPS |

Postgres escuta em localhost. Kong, PgBouncer, o agente (9100) e a sentinela (9101) escutam só no IP da WireGuard; agente e sentinela ainda exigem token. Redis e os apps escutam só em localhost. O Docker publica portas por fora do UFW, por isso `common/firewall.sh` acrescenta uma regra `DOCKER-USER` que descarta o que chega pela interface pública.

## O PDF e o que foi instalado

| Item do PDF | Situação | Observação |
|---|---|---|
| Painel e API Master | Instalado | Com 2FA obrigatório para a equipe, cobrado também no servidor e no banco |
| Catálogo em Postgres próprio | Instalado | `frotak_central`, com as mesmas migrations; as tabelas da operação ficam vazias nele |
| TMS em `cliente-a.dominio` | Instalado | O endereço escolhe o cliente; desconhecido não abre nem ganha HTTPS |
| Um banco por cliente, com usuário e senha próprios | Instalado | Mesmo servidor Postgres, bancos separados |
| Agente provisionador | Instalado | Cria, apaga, liga módulo, gera acesso de suporte, migra todos. Sem fila: o Master espera a resposta, de cerca de 10 s |
| WireGuard | Instalado | Autentica as duas pontas |
| mTLS Master-agente | **Não feito** | Token em cima da WireGuard |
| PgBouncer | Instalado | Nenhum app conecta direto ao Postgres ainda; os apps usam a API |
| Redis | Instalado | O código ainda não usa; `REDIS_URL` já está no ambiente do TMS |
| Backup por banco e restauração testada | Instalado | Vai para a VPS de Serviço; trocar por object storage quando existir |
| Object storage | Parcial | Arquivos em disco na VPS DB, em pasta por cliente |
| Postgres 16 + Timescale | **Divergente** | Postgres 17, como no projeto atual. A imagem do Supabase 17 não traz Timescale, e nenhuma migration o usa |
| Cofre de segredos | **Não feito** | Segredos em `/etc/frotak`, acessíveis só ao root, e cópia no backup sem criptografia |
| Fila de provisionamento, ondas, mudar cliente de servidor, réplica | **Não feito** | Fases 2 e 3 do PDF |
| Front View | Fora do escopo | Decisão de 2026-11-05 |
| Painel de saúde por cliente e servidor (Fase 2) | Instalado | Master > Painel de controle, alimentado por uma sentinela em cada VPS. Ver [Painel de controle e auto-heal](#painel-de-controle-e-auto-heal) |
| Convite por e-mail para o admin do cliente | **Não feito** | O Master define uma senha temporária. Não há SMTP |
| Limites (veículos, câmeras, usuários) e fuso no cadastro | Parcial | Só o limite de veículos |
| Catálogo com servidores, versão do schema e referências do cofre | Parcial | Um servidor só, sem tabela de servidores. A versão do schema de cada banco aparece no painel, lida do próprio banco |

## Instalar do zero

Em cada VPS, o conteúdo de `deploy/` fica em `/opt/frotak/deploy` e `supabase/migrations` em `/opt/frotak/supabase/migrations` (só na VPS DB). Preencha `/etc/frotak/hosts.env` a partir de `hosts.example.env`. Para gerar os pacotes no Windows, use `git -c core.autocrlf=false archive`, senão os scripts vão com CRLF.

| # | Onde | Comando |
|---|---|---|
| 1 | As duas | `ROLE=db common/base.sh` ou `ROLE=service common/base.sh` |
| 2 | As duas | `common/wireguard.sh keys`, depois `common/wireguard.sh up ADDR PEER_ADDR PEER_PUB PEER_IP` |
| 3 | As duas | `ROLE=... PEER_PUBLIC_IP=... WG_PEER=... common/firewall.sh` |
| 4 | As duas, em **sessão nova** | `systemctl stop frotak-ufw-rollback.timer`. Sem isso, o firewall desliga sozinho em 5 minutos |
| 5 | VPS DB | `db/install.sh`: Postgres, agendamentos, modelo, Central e agente |
| 6 | Copiar | `/etc/frotak/shared.env` da VPS DB para a de Serviço, com permissão 600 |
| 7 | Serviço | `service/install.sh` |
| 8 | Serviço | `service/deploy-app.sh pacote.tar.gz NOME_DA_VERSAO` |
| 9 | VPS DB | `OPERATOR_EMAIL=... db/bootstrap-operator.sh`. A senha fica em `/root/frotak-acesso-inicial.txt`; apague o arquivo depois do primeiro login |
| 10 | VPS DB, depois Serviço | `db/setup-backup.sh` imprime a chave; passe-a para `service/backup-target.sh "CHAVE"` |

## Cliente novo

Pela tela Clientes do Master. O formulário sugere o subdomínio a partir do nome e confere se está livre. O Master pede ao agente o banco, os serviços, as rotas, o login do dono e os agendamentos e, por último, registra o cliente no Central. Se algo falhar no caminho, tudo é desfeito. O cliente abre na hora em `https://<subdomínio>.CLIENT_BASE_DOMAIN`, sem DNS novo, por causa do registro curinga.

O subdomínio escolhido também vira o **identificador** do cliente, que nomeia banco (`frotak_<identificador>`), containers, rotas `/c/<identificador>` e backups e **nunca muda**. O endereço pode mudar depois sem tocar em nada disso.

### Ficha do cliente

Clientes > nome do cliente (`/clientes/<identificador>`):

| Aba | O que faz |
|---|---|
| Resumo | Uso, cadastro e a lista do que foi criado, conferida na hora: banco, logins do banco, serviços, rotas, tempo real, arquivos, agendamentos, login do dono e backup |
| Ambiente criado | Detalhe de cada item: nome e tamanho do banco, versão do schema, os 3 logins do banco e em quais bancos cada um entra, containers, rotas e chaves no Kong, slot do tempo real, pasta de arquivos, agendamentos, último backup |
| Endereço e domínios | Muda o subdomínio, liga até 5 domínios do cliente, mostra os registros de DNS a criar e confere DNS, HTTPS e TMS de cada endereço |
| Logins | Quem entra no TMS deste cliente e quando entrou; gera senha temporária, com auditoria antes da troca |
| Produtos e módulos | O mesmo controle da lista |
| Cadastro | Razão social, nome fantasia, CNPJ e limite de veículos, no banco do cliente e no Central; suspender e reativar |

As senhas dos logins do banco nunca aparecem: ficam só em `/etc/frotak/clients/<identificador>.env`. Editar, suspender, mudar endereço e gerar senha ficam em `audit_logs`.

### Endereço e domínio próprio

- **Mudar o subdomínio:** o endereço antigo para de abrir em até 30 s (cache do TMS). O login do cliente é recriado com o endereço novo, alguns segundos fora do ar. Dados e logins não mudam.
- **Domínio do cliente** (ex.: `tms.empresa.com.br`): ligue na ficha e peça ao cliente o registro que ela mostra. Subdomínio: `CNAME tms -> <subdomínio>.CLIENT_BASE_DOMAIN.`; domínio principal, que não aceita CNAME: `A @ -> IP da VPS de Serviço`. Depois que o DNS propagar, "Verificar agora" faz a primeira visita, e o Caddy emite o HTTPS. O Caddy só emite certificado para endereço que o agente conhece.
- O TMS descobre o cliente perguntando ao agente de quem é o endereço (`GET /resolve?host=`). Endereço desconhecido mostra "Empresa não encontrada" e não ganha HTTPS.
- **Apagar cliente** ainda não tem botão, porque apaga banco e arquivos sem volta.


Ligar ou desligar produto e módulo no Master vale na hora: o pedido vai primeiro ao banco do cliente, onde o bloqueio é cobrado. Se ele estiver fora do ar, nada muda e o operador é avisado.

Apagar cliente ainda não tem tela. Pelo agente, de dentro da VPS DB, com a confirmação do identificador. Isso apaga o banco e os arquivos dele, mas não o cadastro no Central, que precisa sair à parte:

```bash
. /etc/frotak/hosts.env; . /etc/frotak/agent.env
curl -X DELETE -H "Authorization: Bearer $FROTAK_AGENT_TOKEN" -H 'Content-Type: application/json' \
  -d '{"confirm":"CLIENTE"}' "http://$WG_DB:9100/clients/CLIENTE"
```

## Publicar uma nova versão

```bash
# No computador de desenvolvimento
git -c core.autocrlf=false archive --format=tar.gz HEAD -o app.tgz
scp app.tgz root@VPS_SERVICO:/tmp/app.tgz

# Migrations novas vão primeiro: o agente aplica no modelo, no Central e em cada cliente
python3 /opt/frotak/deploy/db/agent/frotak_agent.py migrate

# Na VPS de Serviço
/opt/frotak/deploy/service/deploy-app.sh /tmp/app.tgz NOME_DA_VERSAO
```

Mudou algo em `deploy/` (sentinela, agente, compose)? Copie a pasta para `/opt/frotak/deploy` nas duas VPS e rode de novo `db/install.sh` e `service/install.sh`. Os dois mantêm segredos e bancos e atualizam a sentinela; o da VPS DB também recria os containers de cliente cuja configuração mudou, um cliente por vez (`frotak_agent.py refresh-clients`).

Para voltar atrás, as 3 últimas versões ficam em `/opt/frotak/releases`:

```bash
ln -sfn /opt/frotak/releases/ANTERIOR /opt/frotak/current
systemctl restart frotak-app@master frotak-app@tms
```

## Notificações

O agente copia as regras do Master para cada cliente, avalia as regras "dado no banco" a cada 15
minutos e chama `/api/notifications/dispatch` no TMS do cliente quando há aviso pendente para o
Windows. Nada a configurar além da migration `202611260001`, da publicação e do agente atualizado.
Como funciona: [docs/notificacoes.md](../docs/notificacoes.md).

## Trocar para o domínio definitivo

1. Crie os registros DNS apontando para a VPS de Serviço: `master.dominio`, `api.dominio` e o curinga `*.dominio`.
2. Edite `API_HOST`, `MASTER_HOST` e `CLIENT_BASE_DOMAIN` em `/etc/frotak/hosts.env` nas duas VPS.
3. Na VPS DB: `db/install.sh`. Cada cliente guarda o endereço no próprio `/etc/frotak/clients/<cliente>.env`; ajuste e suba de novo com `docker compose -p frotak-c-CLIENTE -f db/client.compose.yml --env-file ... up -d`.
4. No Serviço: `service/install.sh` e `service/deploy-app.sh`, porque o Central grava o endereço da API no pacote do navegador.

O HTTPS de cada cliente é emitido na primeira visita, depois de o TMS confirmar que o cliente existe.

## Chaves de terceiros

Edite `/etc/frotak/tms.secrets.env` na VPS de Serviço e rode `systemctl restart frotak-app@tms`. O script de instalação nunca sobrescreve este arquivo.

| Variável | Sem ela |
|---|---|
| `GEMINI_API_KEY` | A Frotak IA avisa que não está configurada |
| `GOOGLE_MAPS_API_KEY` | A busca de endereços usa só o OpenStreetMap |
| `SASCAR_USER`, `SASCAR_PASSWORD` ou `SASCAR_<SECRET_REF>_USER` e `_PASSWORD` | Rastreador não sincroniza |

As chaves valem para todos os clientes do TMS.

Sem SMTP, o Auth não envia e-mail. O código atual não usa cadastro público nem recuperação de senha por e-mail, e os logins são criados pela API de administração.

## Acesso da equipe e 2FA

O Master exige um autenticador (Google Authenticator, Microsoft Authenticator ou outro TOTP). No primeiro login, a tela mostra o QR Code para cadastrar; depois pede o código a cada entrada. Quem é cliente entra só com a senha, no endereço dele.

Operador perdeu o celular: rode `db/reset-mfa.sh operador@empresa.com.br` na VPS DB. O 2FA dele é apagado, as sessões são encerradas e ele cadastra outro no próximo login.

O "Login como cliente" do Master abre o TMS como dono daquele cliente, com credencial de uso único e registro em `audit_logs` do Central (`master.client_access`). O token do operador não sai do Master, e a aba mostra um aviso de modo suporte.

Com `VITE_FROTAK_HIDE_PROTOTYPES=true` (padrão nas VPS), o Master mostra só o que é real: os indicadores do Dashboard e a tela Clientes. As demais telas ainda usam dados fictícios e redirecionam para Clientes.

## Painel de controle e auto-heal

No Master, **Infraestrutura > Painel de controle** (`/infraestrutura`). Aparece só com `VITE_FROTAK_CONTROL_PANEL=true` no build, padrão nas VPS. A produção atual não tem a sentinela e não mostra o item.

| Aba | O que mostra |
|---|---|
| Visão geral | O que pede atenção agora, contadores e o desenho das duas VPS com o estado de cada peça |
| Servidores | CPU, memória, disco, swap e rede com histórico de até 7 dias; serviços com logs e reinício; portas abertas e quem alcança; disco por pasta; WireGuard; certificados HTTPS; firewall |
| Containers | Todos os containers da VPS DB, por cliente, com CPU, memória, reinícios, logs, histórico de 2 dias e reinício |
| Bancos de dados | Servidor Postgres, cada banco com tamanho, conexões e versão do schema; tabelas com colunas, índices, restrições, políticas RLS e gatilhos; dados das tabelas; agendamentos do `pg_cron` |
| Clientes | Teste real a cada 20 s de login, API, arquivos e tempo real de cada cliente, pelo Kong |
| Auto-heal | Regras, liga e pausa por VPS, histórico de consertos e alertas, e o que a equipe fez no painel |
| Backups | Último backup e último teste de restauração, cópias nas duas VPS |

**Quem pode o quê.** Toda a equipe vê. Logs, reinício e pausa do auto-heal exigem `super_admin` ou `operations`. Ver linhas de tabela e reiniciar o Postgres exigem `super_admin`. Reinício, pausa e leitura de linhas ficam em `audit_logs` do Central (`master.infra_restart`, `master.infra_autoheal`, `master.database_rows_read`) **antes** da ação. As linhas saem só do schema `public`, 100 por vez, em transação somente leitura com limite de 8 s, com valores cortados em 300 caracteres e colunas de senha, token, chave, certificado, CPF e CNH mascaradas. Os logs saem sem JWT, senhas e tokens.

**Sentinela.** `common/sentinel/frotak_sentinel.py`, serviço `frotak-sentinel` em cada VPS, instalado pelo `db/install.sh` e pelo `service/install.sh`. Mede a cada minuto e guarda em `/var/lib/frotak-sentinel/sentinel.db`: 7 dias de máquina, 2 dias de container e 90 dias de eventos. Se as verificações travarem, o watchdog do systemd a reinicia. Testes das regras: `python3 -m unittest deploy/common/sentinel/test_sentinel.py`.

**Regras do auto-heal**, conferidas a cada 30 s:

| Alvo | Quando age | O que faz |
|---|---|---|
| Containers de login, API e arquivos do Central e dos clientes, Kong, Realtime | Parado, apagado ou `unhealthy` por cerca de 90 s | Reinicia ou recria só aquele container |
| Postgres | Parado ou `unhealthy` | **Só avisa.** Reiniciar derruba todos e pode atrapalhar uma recuperação. Enquanto ele está fora, nada que depende dele é reiniciado |
| Agente, PgBouncer, Docker, Master, TMS, Caddy, Redis, WireGuard | Inativo, sem resposta, ou interface `wg0` desligada, por cerca de 90 s | Reinicia o serviço |
| Disco | 90% ou mais | Limpa log antigo do sistema e imagem Docker sem uso, no máximo a cada 6 h. Nunca toca em dados nem em backups |
| Memória, CPU, backup, teste de restauração, certificados, a outra VPS | Limites de uso, backup com mais de 26 h, última execução com falha, certificado a menos de 14 dias | Só avisa |

Cada alvo tem **3 tentativas em 30 minutos**. Se não resolver, a sentinela para, abre um alerta "precisa de uma pessoa" e espera; reiniciar pelo painel fecha o alerta quando o alvo volta.

**Manutenção à mão.** O agente marca `/run/frotak/maintenance/CLIENTE` enquanto cria, apaga, restaura ou recria um cliente, e a sentinela não mexe nele. Para parar os serviços de um cliente de propósito, faça o mesmo (`touch /run/frotak/maintenance/CLIENTE`, vale 30 minutos) ou pause o auto-heal da VPS no painel.

**Limites.** O aviso existe só no painel: não há e-mail nem WhatsApp. Se uma VPS cair inteira, a sentinela dela cai junto, e quem avisa é o painel, mostrando "sem resposta". Se as duas caírem, ninguém avisa: um monitor externo resolveria, e ainda não existe.

## Backup e restauração

| O quê | Quando | Onde |
|---|---|---|
| Cópia física do servidor inteiro, para desastre na VPS | Todo dia às 06:30 UTC | `/var/backups/frotak`, 14 dias |
| Um arquivo por banco e os arquivos de cada cliente | Junto | `/var/backups/frotak/DATA/clients` |
| Cópia de tudo | Logo depois | VPS de Serviço, `/var/backups/frotak-db`, 30 dias |
| Teste de restauração em contêiner descartável, sem rede | Domingo às 08:00 UTC | Resultado em `journalctl -u frotak-restore-test` |

Manualmente: `systemctl start frotak-backup` e `db/restore-test.sh`.

**Restaurar um cliente, sem encostar nos outros.** Os dados atuais dele são substituídos, por isso o endereço é repetido:

```bash
python3 /opt/frotak/deploy/db/agent/frotak_agent.py restore-client CLIENTE /var/backups/frotak/DATA CLIENTE
```

Para recuperar a VPS inteira numa máquina nova (ainda não ensaiado): faça os passos 1 a 4 de [Instalar do zero](#instalar-do-zero), extraia `etc-frotak.tar.gz` em `/etc`, crie o volume `frotak_db-config` e extraia nele `db-config.tar.gz`, extraia `postgres.tar.gz` em `/var/lib/frotak/db` com `chmod 700`, os arquivos dos clientes em `/var/lib/frotak/clients`, e rode `db/install.sh`.

O destino do backup na VPS de Serviço aceita a chave só pela WireGuard, só para gravar. Com essa chave, um invasor na VPS DB não consegue baixar as cópias nem apagá-las com `--delete`.

## Pontos de atenção

- **Capacidade:** cada cliente parado consome cerca de 175 MB (login, API, arquivos e conexões no Postgres). Nesta VPS de 8 GB e 2 vCPU, a estimativa é de cerca de 20 clientes, deixando folga para o Postgres. Não houve teste de carga; com uso real, o número cai. Cada cliente abre até uns 15 conexões, e o limite do Postgres é 400.
- `common/base.sh` não desliga o login por senha, porque isso trancaria quem ainda não tem chave instalada. Depois de instalar uma chave, ajuste o `sshd` para `PasswordAuthentication no`.
- Ubuntu 26.10 não é LTS, com suporte de cerca de 9 meses. Para produção longa, prefira reinstalar em LTS.
- `vehicle_positions` guarda só as últimas 24 horas de cada cliente, mesmo prazo da produção atual.
- Sem `FROTAK_AGENT_URL`, Master e TMS funcionam em banco único, como na produção atual (Lovable, Vercel e Supabase).

## Chave das credenciais fiscais (SmartFlow)

`service/install.sh` gera uma vez `/etc/frotak/smartflow.env` com `SMARTFLOW_SECRETS_KEY` (32 bytes
em base64) e copia a linha para `master.env` e `tms.env`. Num servidor instalado antes disso,
`service/deploy-app.sh` faz o mesmo na primeira publicação e depois só confere. O Central cifra com ela o token da Focus
NF e o certificado A1 de cada cliente (AES-256-GCM); o banco do cliente guarda só o envelope, e o
TMS vai abrir com a mesma chave para emitir. O script nunca troca esta chave: sem ela, os tokens e
certificados já gravados não abrem mais, e cada cliente precisa enviá-los de novo pelo Central.
Guarde o arquivo junto do backup de `/etc/frotak`. Sem a variável, a aba Fiscal do Central mostra o
cadastro, mas gravar ou testar credencial responde que o servidor não está configurado.
