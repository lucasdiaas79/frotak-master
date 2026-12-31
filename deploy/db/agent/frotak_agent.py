#!/usr/bin/env python3
"""Agente provisionador da VPS de banco.

E o unico com acesso de administrador ao Postgres. Cria o banco de cada cliente, migra, roda os
disparos agendados e apaga. Escuta so no IP da WireGuard e exige token. Nunca registra segredo.

    frotak_agent.py serve         API para o Master e o TMS
    frotak_agent.py render-kong   regenera as rotas do portao
    frotak_agent.py migrate       aplica migrations no modelo, no Central e em cada cliente
    frotak_agent.py refresh-clients
                                  alinha os servicos de cada cliente ao client.compose.yml
    frotak_agent.py restore-client CLIENTE PASTA_DO_BACKUP CLIENTE
                                  restaura um cliente; repetir o nome confirma a substituicao
"""
import base64
import concurrent.futures
import contextlib
import datetime
import gzip
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import legacy_import  # noqa: E402  (mesma pasta; o servico roda este arquivo direto)
import legacy_json  # noqa: E402

ETC = Path("/etc/frotak")
CLIENTS_DIR = ETC / "clients"
KONG_DIR = ETC / "kong"
STORAGE_ROOT = Path("/var/lib/frotak/clients")
# A sentinela nao mexe nos servicos de um cliente marcado aqui.
MAINTENANCE_DIR = Path("/run/frotak/maintenance")
DEPLOY_DB = Path(__file__).resolve().parent.parent
MIGRATIONS = Path("/opt/frotak/supabase/migrations")

CENTRAL_DB = "frotak_central"
TEMPLATE_DB = "frotak_template"
JOBS_DB = "frotak_jobs"
PORT = 9100
DB_CONTAINER = "frotak-db"

SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$")
RESERVED_SLUGS = {
    "admin", "api", "app", "auth", "central", "db", "ftp", "jobs", "kong", "login", "mail",
    "master", "postgres", "realtime", "rest", "storage", "template", "www",
}
MODULE_CODE_RE = re.compile(r"^[a-z_]{2,40}$")
HOST_RE = re.compile(r"^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$")
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
MAX_CUSTOM_DOMAINS = 5

provision_lock = threading.RLock()


@contextlib.contextmanager
def maintenance(slug):
    """Avisa a sentinela: os servicos deste cliente vao parar de proposito."""
    MAINTENANCE_DIR.mkdir(parents=True, exist_ok=True)
    marker = MAINTENANCE_DIR / slug
    marker.touch()
    try:
        yield
    finally:
        marker.unlink(missing_ok=True)


class AgentError(Exception):
    def __init__(self, status, code, message):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def log(message):
    print(f"[agente] {message}", flush=True)


def scrub(text):
    return re.sub(r"(?i)(password\s+)'[^']*'", r"\1'***'", str(text or ""))[-600:]


def read_env(path):
    values = {}
    if not Path(path).exists():
        return values
    for line in Path(path).read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    return values


def settings():
    return {**read_env(ETC / "hosts.env"), **read_env(ETC / "db.env"), **read_env(ETC / "agent.env")}


def literal(value):
    return "'" + str(value).replace("'", "''") + "'"


def psql(database, statement, user="supabase_admin", timeout=300):
    cmd = [
        "docker", "exec", "-i", DB_CONTAINER, "psql", "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1",
        "-U", user, "-h", "127.0.0.1", "-d", database,
    ]
    result = subprocess.run(cmd, input=statement, text=True, capture_output=True, timeout=timeout)
    if result.returncode != 0:
        raise AgentError(500, "SQL_FAILED", f"SQL falhou em {database}: {scrub(result.stderr)}")
    return result.stdout.strip()


def jwt(secret, role):
    def b64(raw):
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    def part(value):
        return b64(json.dumps(value, separators=(",", ":")).encode())

    now = int(time.time())
    head = part({"alg": "HS256", "typ": "JWT"})
    body = part({"role": role, "iss": "supabase", "iat": now, "exp": now + 10 * 365 * 86400})
    signature = hmac.new(secret.encode(), f"{head}.{body}".encode(), hashlib.sha256).digest()
    return f"{head}.{body}.{b64(signature)}"


# ---------------------------------------------------------------- clientes


def names_for(slug):
    base = "frotak_" + slug.replace("-", "_")
    return {
        "db": base,
        "auth": f"{base}_auth",
        "rest": f"{base}_rest",
        "storage": f"{base}_storage",
    }


def validate_slug(slug):
    if not isinstance(slug, str) or not SLUG_RE.match(slug) or slug in RESERVED_SLUGS:
        raise AgentError(400, "INVALID_SLUG", "Endereço de cliente inválido ou reservado.")
    return slug


def env_path(slug):
    return CLIENTS_DIR / f"{slug}.env"


def meta_path(slug):
    return CLIENTS_DIR / f"{slug}.json"


def client_slugs():
    if not CLIENTS_DIR.exists():
        return []
    return sorted(path.stem for path in CLIENTS_DIR.glob("*.env"))


def client_env(slug):
    validate_slug(slug)
    if not env_path(slug).exists():
        raise AgentError(404, "CLIENT_NOT_FOUND", "Cliente não encontrado.")
    return read_env(env_path(slug))


def client_meta(slug):
    path = meta_path(slug)
    return json.loads(path.read_text()) if path.exists() else {}


# ---------------------------------------------------------------- enderecos
# O identificador (slug) nomeia banco, containers e rotas e nunca muda. O endereco e outra coisa:
# um subdominio da FrotaK, que pode mudar, e ate MAX_CUSTOM_DOMAINS dominios do proprio cliente.


def normalize_host(value):
    return str(value or "").strip().lower().split(":")[0].rstrip(".")


def subdomain_of(slug, meta=None):
    meta = client_meta(slug) if meta is None else meta
    return meta.get("subdomain") or slug


def client_hosts(slug, meta=None):
    meta = client_meta(slug) if meta is None else meta
    base = settings()["CLIENT_BASE_DOMAIN"].lower()
    hosts = [f"{subdomain_of(slug, meta)}.{base}"]
    hosts += [domain["host"] for domain in meta.get("domains", [])]
    return hosts


def primary_url(slug, meta=None):
    return f"https://{client_hosts(slug, meta)[0]}"


def host_index():
    index = {}
    for slug in client_slugs():
        meta = client_meta(slug)
        if meta:
            for host in client_hosts(slug, meta):
                index[host] = slug
    return index


def subdomain_taken(label, except_slug=None):
    """Subdominio nao pode repetir outro cliente, nem o identificador de outro cliente."""
    for slug in client_slugs():
        if slug != except_slug and label in (slug, subdomain_of(slug)):
            return True
    return False


def address_env(slug, meta):
    hosts = client_hosts(slug, meta)
    return {
        "CLIENT_SITE_URL": f"https://{hosts[0]}",
        "CLIENT_URI_ALLOW_LIST": ",".join(f"https://{host}/**" for host in hosts),
    }


def sync_address_env(slug):
    """Leva os enderecos ao env do cliente. True quando mudou e o login precisa ser recriado."""
    path = env_path(slug)
    if not path.exists():
        return False
    env = read_env(path)
    wanted = address_env(slug, client_meta(slug))
    if all(env.get(key) == value for key, value in wanted.items()):
        return False
    env.update(wanted)
    write_private(path, "".join(f"{key}={value}\n" for key, value in env.items()))
    return True


def write_private(path, text):
    temporary = Path(f"{path}.tmp")
    temporary.touch(mode=0o600)
    temporary.write_text(text)
    os.replace(temporary, path)


def compose(slug, *args, env_file=None):
    if env_file is None:
        sync_address_env(slug)
    cmd = [
        "docker", "compose", "-p", f"frotak-c-{slug}", "-f", str(DEPLOY_DB / "client.compose.yml"),
        "--env-file", str(env_file or env_path(slug)), *args,
    ]
    result = subprocess.run(cmd, text=True, capture_output=True, timeout=420)
    if result.returncode != 0:
        raise AgentError(500, "COMPOSE_FAILED", f"Serviços de {slug}: {scrub(result.stderr)}")


def api(slug, method, path, body=None, timeout=30):
    env = client_env(slug)
    cfg = settings()
    url = f"http://{cfg['WG_DB']}:8000/c/{slug}{path}"
    key = env["SERVICE_ROLE_KEY"]
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(
        url,
        method=method,
        data=data,
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
            return response.status, json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        raw = error.read().decode(errors="replace")
        try:
            return error.code, json.loads(raw)
        except ValueError:
            return error.code, raw[:300]


def wait_for_api(slug, seconds=90):
    deadline = time.time() + seconds
    last = None
    while time.time() < deadline:
        try:
            status, _ = api(slug, "GET", "/auth/v1/health", timeout=5)
            last = status
            if status == 200:
                return
        except (urllib.error.URLError, OSError) as error:
            last = str(error)
        time.sleep(1.5)
    raise AgentError(500, "API_TIMEOUT", f"API de {slug} não respondeu: {last}")


def realtime_request(method, path, body=None):
    cfg = settings()
    cmd = [
        "docker", "exec", "-i", "realtime-dev.supabase-realtime", "curl", "-sS", "-m", "60",
        "-o", "-", "-w", "\n%{http_code}", "-X", method,
        "-H", f"Authorization: Bearer {cfg['SERVICE_ROLE_KEY']}",
        "-H", "Content-Type: application/json",
        f"http://127.0.0.1:4000{path}",
    ]
    if body is not None:
        cmd += ["--data-binary", "@-"]
    result = subprocess.run(
        cmd,
        input=None if body is None else json.dumps(body),
        text=True,
        capture_output=True,
        timeout=90,
    )
    if result.returncode != 0:
        raise AgentError(500, "REALTIME_FAILED", f"Realtime: {scrub(result.stderr)}")
    output, _, code = result.stdout.rpartition("\n")
    return int(code or 0), output


def register_realtime(slug):
    cfg = settings()
    env = client_env(slug)
    names = names_for(slug)
    status, output = realtime_request(
        "POST",
        "/api/tenants",
        {
            "tenant": {
                "name": slug,
                "external_id": slug,
                "jwt_secret": env["JWT_SECRET"],
                "extensions": [
                    {
                        "type": "postgres_cdc_rls",
                        "settings": {
                            "db_name": names["db"],
                            "db_host": "frotak-db",
                            "db_user": "supabase_admin",
                            "db_password": cfg["POSTGRES_PASSWORD"],
                            "db_port": "5432",
                            "region": "us-east-1",
                            "poll_interval_ms": 100,
                            "poll_max_record_bytes": 1048576,
                            "ssl_enforced": False,
                            # Slot de replicacao tem nome unico no servidor inteiro.
                            "slot_name": f"frotak_rt_{slug.replace('-', '_')}",
                        },
                    }
                ],
            }
        },
    )
    if status >= 300:
        raise AgentError(500, "REALTIME_FAILED", f"Realtime recusou {slug}: HTTP {status} {scrub(output)}")


# ---------------------------------------------------------------- portao (Kong)


def api_services(label, prefix, hosts, groups):
    acl = {"name": "acl", "config": {"hide_groups_header": True, "allow": groups}}
    cors = {"name": "cors"}

    def route(name, *paths):
        return [{"name": f"{label}-{name}", "strip_path": True, "paths": [prefix + p for p in paths]}]

    def key_auth(hide):
        return {"name": "key-auth", "config": {"hide_credentials": hide}}

    auth = f"http://{hosts['auth']}:9999"
    realtime = {"host": hosts["realtime"], "port": 4000}

    services = [
        {"name": f"{label}-auth-verify", "url": f"{auth}/verify", "routes": route("auth-verify", "/auth/v1/verify"), "plugins": [cors]},
        {"name": f"{label}-auth-callback", "url": f"{auth}/callback", "routes": route("auth-callback", "/auth/v1/callback"), "plugins": [cors]},
        {"name": f"{label}-auth-authorize", "url": f"{auth}/authorize", "routes": route("auth-authorize", "/auth/v1/authorize"), "plugins": [cors]},
        {"name": f"{label}-auth", "url": f"{auth}/", "routes": route("auth", "/auth/v1/"), "plugins": [cors, key_auth(False), acl]},
        {"name": f"{label}-rest", "url": f"http://{hosts['rest']}:3000/", "routes": route("rest", "/rest/v1/"), "plugins": [cors, key_auth(True), acl]},
        # O Kong 2.8 nao tem protocolo "ws": servico http repassa o upgrade do WebSocket.
        {"name": f"{label}-realtime-ws", "protocol": "http", **realtime, "path": "/socket", "routes": route("realtime-ws", "/realtime/v1/"), "plugins": [cors, key_auth(False), acl]},
        # Administracao interna do Realtime nunca sai pelo portao.
        {
            "name": f"{label}-realtime-internal",
            "protocol": "http",
            **realtime,
            "path": "/api/tenants",
            "routes": route("realtime-internal", "/realtime/v1/api/tenants", "/realtime/v1/api/openapi"),
            "plugins": [{"name": "request-termination", "config": {"status_code": 403, "message": "Access is forbidden."}}],
        },
        {"name": f"{label}-realtime-rest", "protocol": "http", **realtime, "path": "/api", "routes": route("realtime-rest", "/realtime/v1/api"), "plugins": [cors, key_auth(False), acl]},
        # O Storage confere o JWT sozinho, como no compose oficial.
        {"name": f"{label}-storage", "url": f"http://{hosts['storage']}:5000/", "routes": route("storage", "/storage/v1/"), "plugins": [cors]},
    ]
    return services


def render_kong():
    cfg = settings()
    REALTIME_HOST = "realtime-dev.supabase-realtime"
    config = {
        "_format_version": "2.1",
        "_transform": True,
        "consumers": [
            {"username": "anon", "keyauth_credentials": [{"key": cfg["ANON_KEY"]}]},
            {"username": "service_role", "keyauth_credentials": [{"key": cfg["SERVICE_ROLE_KEY"]}]},
        ],
        "acls": [
            {"consumer": "anon", "group": "anon"},
            {"consumer": "service_role", "group": "admin"},
        ],
        "upstreams": [],
        "services": api_services(
            "central",
            "",
            {"auth": "frotak-auth", "rest": "frotak-rest", "storage": "frotak-storage", "realtime": REALTIME_HOST},
            ["admin", "anon"],
        ),
    }
    for slug in client_slugs():
        env = read_env(env_path(slug))
        upstream = f"rt-{slug}"
        # O Realtime descobre o cliente pelo primeiro pedaco do Host.
        config["upstreams"].append(
            {
                "name": upstream,
                "host_header": f"{slug}.realtime",
                "targets": [{"target": f"{REALTIME_HOST}:4000"}],
            }
        )
        config["consumers"] += [
            {"username": f"anon-{slug}", "keyauth_credentials": [{"key": env["ANON_KEY"]}]},
            {"username": f"service-{slug}", "keyauth_credentials": [{"key": env["SERVICE_ROLE_KEY"]}]},
        ]
        config["acls"] += [
            {"consumer": f"anon-{slug}", "group": f"anon-{slug}"},
            {"consumer": f"service-{slug}", "group": f"admin-{slug}"},
        ]
        config["services"] += api_services(
            f"c-{slug}",
            f"/c/{slug}",
            {
                "auth": f"frotak-{slug}-auth",
                "rest": f"frotak-{slug}-rest",
                "storage": f"frotak-{slug}-storage",
                "realtime": upstream,
            },
            [f"admin-{slug}", f"anon-{slug}"],
        )
    KONG_DIR.mkdir(parents=True, exist_ok=True)
    temporary = KONG_DIR / "kong.json.tmp"
    temporary.write_text(json.dumps(config))
    temporary.chmod(0o644)
    os.replace(temporary, KONG_DIR / "kong.json")
    running = subprocess.run(
        ["docker", "ps", "-q", "--filter", "name=^frotak-kong$", "--filter", "status=running"],
        text=True,
        capture_output=True,
    )
    if running.stdout.strip():
        result = subprocess.run(
            ["docker", "exec", "frotak-kong", "kong", "reload"], text=True, capture_output=True, timeout=120
        )
        if result.returncode != 0:
            raise AgentError(500, "KONG_FAILED", f"Portão: {scrub(result.stderr)}")


# ---------------------------------------------------------------- criar e apagar


def create_database(slug, env):
    names = names_for(slug)
    psql("postgres", f'CREATE DATABASE "{names["db"]}" TEMPLATE {TEMPLATE_DB} OWNER postgres;')
    psql(
        "postgres",
        f"""
        REVOKE CONNECT ON DATABASE "{names['db']}" FROM PUBLIC;

        CREATE ROLE "{names['auth']}" LOGIN NOINHERIT PASSWORD {literal(env['AUTH_DB_PASSWORD'])};
        GRANT supabase_auth_admin TO "{names['auth']}" WITH INHERIT FALSE;
        ALTER ROLE "{names['auth']}" SET role = 'supabase_auth_admin';
        ALTER ROLE "{names['auth']}" SET search_path = 'auth';
        ALTER ROLE "{names['auth']}" SET idle_in_transaction_session_timeout = '60s';

        CREATE ROLE "{names['rest']}" LOGIN NOINHERIT PASSWORD {literal(env['REST_DB_PASSWORD'])};
        GRANT anon, authenticated, service_role TO "{names['rest']}";
        ALTER ROLE "{names['rest']}" SET session_preload_libraries = supautils, safeupdate;
        ALTER ROLE "{names['rest']}" SET statement_timeout = '8s';
        ALTER ROLE "{names['rest']}" SET lock_timeout = '8s';

        CREATE ROLE "{names['storage']}" LOGIN NOINHERIT PASSWORD {literal(env['STORAGE_DB_PASSWORD'])};
        GRANT supabase_storage_admin TO "{names['storage']}" WITH INHERIT FALSE;
        ALTER ROLE "{names['storage']}" SET role = 'supabase_storage_admin';
        ALTER ROLE "{names['storage']}" SET search_path = 'storage';
        """,
    )
    grant_connect(slug)


def isolate_roles(slug):
    """Os papeis do cliente entram so no banco dele. Herdar supabase_auth_admin e
    supabase_storage_admin daria CONNECT no Central; o vinculo fica so para o SET ROLE."""
    names = names_for(slug)
    psql(
        "postgres",
        f"""
        ALTER ROLE "{names['auth']}" NOINHERIT;
        ALTER ROLE "{names['storage']}" NOINHERIT;
        GRANT supabase_auth_admin TO "{names['auth']}" WITH INHERIT FALSE;
        GRANT supabase_storage_admin TO "{names['storage']}" WITH INHERIT FALSE;
        """,
    )


def grant_connect(slug):
    names = names_for(slug)
    psql(
        "postgres",
        f"""GRANT CONNECT ON DATABASE "{names['db']}" TO "{names['auth']}", "{names['rest']}",
        "{names['storage']}", postgres, pgbouncer, supabase_admin;
        GRANT CREATE ON DATABASE "{names['db']}" TO supabase_storage_admin;""",
    )


def schedule_jobs(slug):
    names = names_for(slug)
    jobs = [
        ("financial-recurring", "15 3 * * *", "select public.run_financial_recurring_cron(current_date);"),
        ("financial-integrations", "*/5 * * * *", "select private.run_financial_integration_reconciliation(200);"),
        ("positions-retention", "7 * * * *", "select public.purge_old_vehicle_positions(interval '24 hours');"),
    ]
    for name, schedule, command in jobs:
        psql(
            JOBS_DB,
            f"select cron.schedule_in_database({literal(f'{slug}:{name}')}, {literal(schedule)}, "
            f"{literal(command)}, {literal(names['db'])}, 'postgres');",
        )


def unschedule_jobs(slug):
    psql(
        JOBS_DB,
        f"select cron.unschedule(jobid) from cron.job where jobname like {literal(slug + ':%')};",
    )


def drop_client_database(database):
    # O Realtime mantem slots de replicacao ativos, e banco com slot ativo nao pode ser apagado.
    # Quem chama ja tirou o cliente do Realtime; ele so pode demorar um pouco a soltar.
    for attempt in range(10):
        psql(
            "postgres",
            "select pg_terminate_backend(active_pid) from pg_replication_slots "
            f"where database = {literal(database)} and active_pid is not null;",
        )
        time.sleep(1)
        try:
            psql(
                "postgres",
                "select pg_drop_replication_slot(slot_name) from pg_replication_slots "
                f"where database = {literal(database)};",
            )
            psql("postgres", f'DROP DATABASE IF EXISTS "{database}" WITH (FORCE);')
            return
        except AgentError:
            if attempt == 9:
                raise
            time.sleep(2)


def create_auth_user(slug, email, password, metadata):
    status, user = api(
        slug,
        "POST",
        "/auth/v1/admin/users",
        {"email": email, "password": password, "email_confirm": True, "user_metadata": metadata},
    )
    if status != 200 or not isinstance(user, dict) or not user.get("id"):
        detail = user.get("msg") if isinstance(user, dict) else user
        if isinstance(detail, str) and "password" in detail.lower():
            raise AgentError(400, "WEAK_PASSWORD", "A senha temporária não atende às regras atuais.")
        raise AgentError(500, "AUTH_FAILED", f"Auth de {slug} recusou o usuário: HTTP {status} {scrub(detail)}")
    return user["id"]


def create_client(payload):
    slug = validate_slug(payload.get("slug"))
    required = ["legalName", "ownerName", "ownerEmail", "ownerPassword"]
    missing = [field for field in required if not payload.get(field)]
    if missing:
        raise AgentError(400, "INVALID_INPUT", "Dados incompletos: " + ", ".join(missing))

    cfg = settings()
    names = names_for(slug)
    with provision_lock, maintenance(slug):
        if env_path(slug).exists():
            raise AgentError(409, "CLIENT_EXISTS", "Já existe um banco para este cliente.")
        if subdomain_taken(slug):
            raise AgentError(409, "SUBDOMAIN_TAKEN", "Este endereço já é usado por outro cliente.")
        started = time.time()
        log(f"criando {slug}")
        CLIENTS_DIR.mkdir(parents=True, exist_ok=True)
        storage_dir = STORAGE_ROOT / slug / "storage"
        secret = secrets.token_hex(32)
        env = {
            "CLIENT_SLUG": slug,
            "CLIENT_DB": names["db"],
            "API_HOST": cfg["API_HOST"],
            "CLIENT_BASE_DOMAIN": cfg["CLIENT_BASE_DOMAIN"],
            "JWT_SECRET": secret,
            "ANON_KEY": jwt(secret, "anon"),
            "SERVICE_ROLE_KEY": jwt(secret, "service_role"),
            "AUTH_DB_USER": names["auth"],
            "AUTH_DB_PASSWORD": secrets.token_hex(24),
            "REST_DB_USER": names["rest"],
            "REST_DB_PASSWORD": secrets.token_hex(24),
            "STORAGE_DB_USER": names["storage"],
            "STORAGE_DB_PASSWORD": secrets.token_hex(24),
            "CLIENT_STORAGE_DIR": str(storage_dir),
            **address_env(slug, {}),
        }
        try:
            write_private(env_path(slug), "".join(f"{k}={v}\n" for k, v in env.items()))
            storage_dir.mkdir(parents=True, mode=0o700, exist_ok=True)
            create_database(slug, env)
            compose(slug, "up", "-d", "--wait", "--wait-timeout", "240")
            register_realtime(slug)
            render_kong()
            wait_for_api(slug)

            # Autor dos comandos do Central neste banco. Sem 2FA nem senha conhecida, nao entra.
            system_user = create_auth_user(
                slug, "agente@frotak.internal", secrets.token_urlsafe(32), {"system": True}
            )
            psql(
                names["db"],
                "insert into public.platform_users (user_id, platform_role, active) "
                f"values ({literal(system_user)}::uuid, 'operations', true);",
            )
            owner = create_auth_user(
                slug,
                str(payload["ownerEmail"]).strip().lower(),
                str(payload["ownerPassword"]),
                {"full_name": payload["ownerName"], "must_change_password": True},
            )
            now = datetime.datetime.now(datetime.timezone.utc)
            ends = payload.get("endsAt") or (now + datetime.timedelta(days=31)).isoformat()
            status, rows = api(
                slug,
                "POST",
                "/rest/v1/rpc/provision_tenant",
                {
                    "p_owner_user_id": owner,
                    "p_owner_full_name": payload["ownerName"],
                    "p_legal_name": payload["legalName"],
                    "p_trade_name": payload.get("tradeName") or None,
                    "p_cnpj": payload.get("cnpj") or None,
                    "p_tenant_slug": slug,
                    "p_workspace_name": payload.get("workspaceName") or payload["legalName"],
                    "p_workspace_slug": slug,
                    "p_plan_code": payload.get("planCode") or "BASIC",
                    "p_starts_at": payload.get("startsAt") or now.isoformat(),
                    "p_ends_at": ends,
                    "p_subscription_period": payload.get("subscriptionPeriod") or "Mensal",
                    "p_max_vehicles": int(payload.get("maxVehicles") or 1),
                    "p_enabled_module_codes": payload.get("modules") or [],
                    "p_actor_user_id": system_user,
                },
            )
            if status >= 300:
                raise AgentError(500, "PROVISION_FAILED", f"provision_tenant: HTTP {status} {scrub(rows)}")
            row = rows[0] if isinstance(rows, list) else rows
            meta = {
                "name": payload.get("tradeName") or payload["legalName"],
                "tenantId": row["tenant_id"],
                "workspaceId": row["workspace_id"],
                "systemUserId": system_user,
                "ownerEmail": str(payload["ownerEmail"]).strip().lower(),
                "createdAt": now.isoformat(),
                "subdomain": slug,
                "domains": [],
            }
            write_private(meta_path(slug), json.dumps(meta))

            for product in payload.get("products") or []:
                if product != "tms":
                    set_entitlement(slug, {"kind": "product", "code": product, "enabled": True})
            schedule_jobs(slug)
        except Exception as error:
            log(f"falha ao criar {slug}: {scrub(error)}; desfazendo")
            try:
                remove_client(slug)
            except Exception as cleanup_error:
                log(f"falha ao desfazer {slug}: {scrub(cleanup_error)}")
            raise
        log(f"{slug} criado em {time.time() - started:.0f}s")
        return {
            "slug": slug,
            "tenantId": meta["tenantId"],
            "workspaceId": meta["workspaceId"],
            "databaseName": names["db"],
            "clientUrl": primary_url(slug, meta),
        }


def remove_client(slug):
    validate_slug(slug)
    names = names_for(slug)
    with provision_lock, maintenance(slug):
        log(f"apagando {slug}")
        if env_path(slug).exists():
            try:
                compose(slug, "down", "-v", "--remove-orphans")
            except AgentError as error:
                log(f"servicos de {slug}: {scrub(error)}")
        try:
            realtime_request("DELETE", f"/api/tenants/{slug}")
        except AgentError as error:
            log(f"realtime de {slug}: {scrub(error)}")
        try:
            unschedule_jobs(slug)
        except AgentError as error:
            log(f"agendamentos de {slug}: {scrub(error)}")
        drop_client_database(names["db"])
        for key in ("auth", "rest", "storage"):
            psql("postgres", f'DROP ROLE IF EXISTS "{names[key]}";')
        env_path(slug).unlink(missing_ok=True)
        meta_path(slug).unlink(missing_ok=True)
        subprocess.run(["rm", "-rf", "--", str(STORAGE_ROOT / slug)], check=False)
        render_kong()


# ---------------------------------------------------------------- operacao


def connection(slug):
    env = client_env(slug)
    cfg = settings()
    meta = client_meta(slug)
    if not meta:
        raise AgentError(404, "CLIENT_NOT_READY", "Cliente em provisionamento.")
    return {
        "slug": slug,
        "name": meta.get("name"),
        "tenantId": meta.get("tenantId"),
        "workspaceId": meta.get("workspaceId"),
        "internalUrl": f"http://{cfg['WG_DB']}:8000/c/{slug}",
        "publicUrl": f"https://{cfg['API_HOST']}/c/{slug}",
        "anonKey": env["ANON_KEY"],
        "serviceRoleKey": env["SERVICE_ROLE_KEY"],
        "hosts": client_hosts(slug, meta),
        "clientUrl": primary_url(slug, meta),
    }


def resolve_host(host):
    """O TMS pergunta de quem e o endereco que chegou. Desconhecido: 404, e o Caddy nao emite HTTPS."""
    slug = host_index().get(normalize_host(host))
    if not slug:
        raise AgentError(404, "UNKNOWN_HOST", "Endereço não pertence a nenhum cliente.")
    return connection(slug)


ACTIVATION_ELSEWHERE = {
    "smartflow_docs": "Ligue o SmartFlow pela aba Fiscal do cliente, em Ativação: lá a configuração é conferida antes.",
}


def set_entitlement(slug, payload):
    client_env(slug)
    meta = client_meta(slug)
    code = str(payload.get("code") or "")
    if not MODULE_CODE_RE.match(code) or not isinstance(payload.get("enabled"), bool):
        raise AgentError(400, "INVALID_INPUT", "Liberação inválida.")
    function = {"module": "master_set_tenant_module", "product": "master_set_tenant_product"}.get(payload.get("kind"))
    if not function:
        raise AgentError(400, "INVALID_INPUT", "Liberação inválida.")
    if payload["kind"] == "module" and code in ACTIVATION_ELSEWHERE and payload["enabled"]:
        # Liga pela propria conferencia (D82); desligar continua por aqui.
        raise AgentError(409, "ACTIVATION_ELSEWHERE", ACTIVATION_ELSEWHERE[code])
    enabled = "true" if payload["enabled"] else "false"
    psql(
        names_for(slug)["db"],
        f"select public.{function}({literal(meta['tenantId'])}::uuid, {literal(code)}, "
        f"{enabled}, {literal(meta['systemUserId'])}::uuid);",
    )
    return {"ok": True}


# ---------------------------------------------------------------- integracoes
# O Central cola as credenciais de cada cliente (Sascar e as proximas) e o agente grava no banco
# dele: configuracao em workspace_integrations, segredos em workspace_integration_credentials
# (so service_role le). A senha nunca volta para o Central: so "tem senha" e o usuario.

INTEGRATION_SECRETS = {"sascar": ("user", "password")}
INTEGRATION_URL_RE = re.compile(r"^https://[A-Za-z0-9.-]+(:[0-9]{2,5})?(/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*)?$")
INTEGRATION_TEXT_RE = re.compile(r"^[^\x00-\x1f\x7f]{1,200}$")


def integration_provider(name):
    if name not in INTEGRATION_SECRETS:
        raise AgentError(404, "NOT_FOUND", "Integração desconhecida.")
    return name


def integration_workspace_sql(tenant_id):
    """Workspace padrao do cliente: a frota e o cursor da sincronizacao sao do cliente inteiro,
    e duas integracoes com a mesma conta disputariam a fila de posicoes."""
    return (
        "(select id from public.workspaces where tenant_id = "
        f"{literal(tenant_id)}::uuid and status <> 'archived' "
        "order by is_default desc, created_at limit 1)"
    )


def list_integrations(slug):
    client_env(slug)
    tenant = client_meta(slug)["tenantId"]
    workspace = integration_workspace_sql(tenant)
    result = psql_json(
        names_for(slug)["db"],
        f"""
select json_build_object(
  'integrations', coalesce((
    select json_agg(json_build_object(
      'provider', i.provider,
      'status', i.status,
      'config', i.config,
      'lastSyncedAt', i.last_synced_at,
      'lastError', i.last_error,
      'updatedAt', i.updated_at,
      'user', c.credentials->>'user',
      'hasPassword', coalesce(c.credentials ? 'password', false),
      'credentialsUpdatedAt', c.updated_at,
      'credentialsUpdatedBy', c.updated_by,
      'syncedAt', s.synced_at,
      'syncMetadata', s.metadata
    ) order by i.provider)
    from public.workspace_integrations i
    left join public.workspace_integration_credentials c on c.integration_id = i.id
    left join public.integration_sync_state s
      on s.tenant_id = i.tenant_id and s.integration = i.provider and s.scope = 'positions'
    where i.workspace_id = {workspace}
  ), '[]'::json),
  'fleet', (
    select json_build_object(
      'plates', coalesce(json_agg(v.plate order by v.plate), '[]'::json),
      'linked', count(v.sascar_id),
      'withPosition', count(v.last_position_at),
      'lastPositionAt', max(v.last_position_at)
    )
    from public.vehicles v
    where v.tenant_id = {literal(tenant)}::uuid
  )
);""",
    )
    return result or {"integrations": [], "fleet": None}


def save_integration(slug, provider, payload):
    client_env(slug)
    provider = integration_provider(provider)
    tenant = client_meta(slug)["tenantId"]
    status = payload.get("status")
    if status not in ("active", "inactive"):
        raise AgentError(400, "INVALID_INPUT", "Situação da integração inválida.")
    config = payload.get("config") if isinstance(payload.get("config"), dict) else {}
    wsdl = str(config.get("wsdlUrl") or "").strip()
    if wsdl and (len(wsdl) > 300 or not INTEGRATION_URL_RE.match(wsdl)):
        raise AgentError(400, "INVALID_INPUT", "Endereço do serviço inválido: use https://.")
    clean_config = {"wsdlUrl": wsdl} if wsdl else {}

    secrets_in = payload.get("credentials") if isinstance(payload.get("credentials"), dict) else {}
    new_secrets = {}
    for key in INTEGRATION_SECRETS[provider]:
        value = secrets_in.get(key)
        if value is None or value == "":
            continue
        if not isinstance(value, str) or not INTEGRATION_TEXT_RE.match(value):
            raise AgentError(400, "INVALID_INPUT", "Credencial inválida.")
        new_secrets[key] = value.strip() if key == "user" else value
    actor = str(payload.get("actor") or "")[:200]

    workspace = integration_workspace_sql(tenant)
    statement = f"""
begin;
insert into public.workspace_integrations (workspace_id, tenant_id, provider, status, config)
select id, {literal(tenant)}::uuid, {literal(provider)}, {literal(status)},
       {literal(json.dumps(clean_config))}::jsonb
from {workspace} as ws(id)
on conflict (workspace_id, provider) do update
  set status = excluded.status, config = excluded.config, last_error = null;
"""
    if new_secrets:
        statement += f"""
insert into public.workspace_integration_credentials (integration_id, tenant_id, credentials, updated_by)
select i.id, i.tenant_id, {literal(json.dumps(new_secrets))}::jsonb, {literal(actor)}
from public.workspace_integrations i
where i.workspace_id = {workspace} and i.provider = {literal(provider)}
on conflict (integration_id) do update
  set credentials = public.workspace_integration_credentials.credentials || excluded.credentials,
      updated_by = excluded.updated_by;
"""
    statement += "commit;"
    psql(names_for(slug)["db"], statement)
    return list_integrations(slug)


def integration_credentials(slug, provider):
    """So para o servidor do Central testar sem pedir a senha de novo; nunca vai ao navegador."""
    client_env(slug)
    provider = integration_provider(provider)
    tenant = client_meta(slug)["tenantId"]
    result = psql_json(
        names_for(slug)["db"],
        f"""
select json_build_object(
  'user', c.credentials->>'user',
  'password', c.credentials->>'password',
  'wsdlUrl', nullif(i.config->>'wsdlUrl', '')
)
from public.workspace_integrations i
join public.workspace_integration_credentials c on c.integration_id = i.id
where i.workspace_id = {integration_workspace_sql(tenant)} and i.provider = {literal(provider)};""",
    )
    return result or {}


def remove_integration(slug, provider):
    client_env(slug)
    provider = integration_provider(provider)
    tenant = client_meta(slug)["tenantId"]
    psql(
        names_for(slug)["db"],
        f"""
begin;
delete from public.workspace_integrations
where tenant_id = {literal(tenant)}::uuid and provider = {literal(provider)};
delete from public.integration_sync_state
where tenant_id = {literal(tenant)}::uuid and integration = {literal(provider)};
commit;""",
    )
    return list_integrations(slug)


# ---------------------------------------------------------------- SmartFlow fiscal
# Empresa emitente, Focus NF e ANTT de cada cliente (demandas 05 e 06). O Central valida, cifra os
# segredos e manda pronto; o agente so chama as funcoes smartflow_admin_* do banco do cliente, que
# conferem tudo de novo. Erro de negocio (SMARTFLOW_*) volta como 400 com o codigo, e o Central
# traduz para o operador.

SMARTFLOW_PROVIDERS = ("focus_nfe", "antt_ciot")
SMARTFLOW_EMITTER_KEYS = (
    "cnpj", "legalName", "tradeName", "stateRegistration", "taxRegime", "rntrc", "addressStreet",
    "addressNumber", "addressComplement", "addressDistrict", "postalCode", "ibgeCityCode", "phone",
    "email",
)
SMARTFLOW_PATCH_KEYS = ("environment", "confirmProduction", "status", "baseUrls", "certificate", "secrets", "test")
SMARTFLOW_PATCH_MAX = 200_000
SMARTFLOW_ERROR_RE = re.compile(r"\b(SMARTFLOW_[A-Z_]+(?::[A-Za-z0-9]+)?|MODULE_DISABLED)\b")


def smartflow_provider(name):
    if name not in SMARTFLOW_PROVIDERS:
        raise AgentError(404, "NOT_FOUND", "Integração desconhecida.")
    return name


def smartflow_sql(slug, statement):
    """Uma funcao smartflow_admin_* no banco do cliente, com o JSON que ela devolve."""
    try:
        return psql_json(names_for(slug)["db"], "\\set VERBOSITY terse\n" + statement)
    except AgentError as error:
        match = SMARTFLOW_ERROR_RE.search(error.message) if error.code == "SQL_FAILED" else None
        if not match:
            raise
        code = match.group(1)
        status = 404 if code == "SMARTFLOW_TENANT_NOT_FOUND" else 400
        raise AgentError(status, code.split(":")[0], code) from error


def smartflow_overview(slug):
    client_env(slug)
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(slug, f"select public.smartflow_admin_fiscal({literal(tenant)}::uuid);")


def smartflow_actor(payload):
    return str(payload.get("actor") or "")[:200]


def smartflow_save_emitter(slug, payload):
    client_env(slug)
    emitter = payload.get("emitter")
    if not isinstance(emitter, dict):
        raise AgentError(400, "INVALID_INPUT", "Empresa emitente inválida.")
    clean = {}
    for key in SMARTFLOW_EMITTER_KEYS:
        value = emitter.get(key)
        if value is None:
            value = ""
        if not isinstance(value, str) or len(value) > 200 or not INTEGRATION_TEXT_RE.match(value or " "):
            raise AgentError(400, "INVALID_INPUT", "Empresa emitente inválida.")
        clean[key] = value
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(
        slug,
        f"select public.smartflow_admin_save_emitter({literal(tenant)}::uuid, "
        f"{literal(json.dumps(clean))}::jsonb, {literal(smartflow_actor(payload))});",
    )


def smartflow_save_integration(slug, provider, payload):
    client_env(slug)
    provider = smartflow_provider(provider)
    patch = payload.get("patch")
    if not isinstance(patch, dict) or not patch or any(key not in SMARTFLOW_PATCH_KEYS for key in patch):
        raise AgentError(400, "INVALID_INPUT", "Alteração da integração inválida.")
    encoded = json.dumps(patch)
    if len(encoded) > SMARTFLOW_PATCH_MAX:
        raise AgentError(400, "INVALID_INPUT", "Alteração da integração grande demais.")
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(
        slug,
        f"select public.smartflow_admin_save_integration({literal(tenant)}::uuid, {literal(provider)}, "
        f"{literal(encoded)}::jsonb, {literal(smartflow_actor(payload))});",
    )


def smartflow_secrets(slug, provider):
    """Envelopes cifrados, so para o servidor do Central abrir; o agente nao tem a chave."""
    client_env(slug)
    provider = smartflow_provider(provider)
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(
        slug, f"select public.smartflow_admin_secrets({literal(tenant)}::uuid, {literal(provider)});"
    ) or {}


def smartflow_remove_integration(slug, provider):
    client_env(slug)
    provider = smartflow_provider(provider)
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(
        slug,
        f"select public.smartflow_admin_remove_integration({literal(tenant)}::uuid, {literal(provider)});",
    )


# Ativacao conferida e monitoramento (Onda 8, D81 a D83). Ligar e desligar usam o usuario de
# sistema do cliente, como as liberacoes; quem pediu vai no texto do ator.
SMARTFLOW_MONITOR_HOURS = ("24", "168")
SMARTFLOW_TRACE_MIN = 3
SMARTFLOW_TRACE_MAX = 120


def smartflow_activation(slug):
    client_env(slug)
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(slug, f"select public.smartflow_admin_activation({literal(tenant)}::uuid);")


def smartflow_switch(slug, payload, enabled):
    client_env(slug)
    meta = client_meta(slug)
    function = "smartflow_admin_activate" if enabled else "smartflow_admin_deactivate"
    return smartflow_sql(
        slug,
        f"select public.{function}({literal(meta['tenantId'])}::uuid, "
        f"{literal(smartflow_actor(payload))}, {literal(meta['systemUserId'])}::uuid);",
    )


def query_value(query, key, default=""):
    """Um valor so; repetido vira None (recusado)."""
    values = query.get(key)
    if not values:
        return default
    return values[0] if len(values) == 1 else None


def smartflow_monitor(slug, query):
    hours = query_value(query, "hours", "24")
    if hours not in SMARTFLOW_MONITOR_HOURS:
        raise AgentError(400, "INVALID_INPUT", "Janela inválida.")
    client_env(slug)
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(slug, f"select public.smartflow_admin_monitor({literal(tenant)}::uuid, {hours});")


def smartflow_trace(slug, query):
    text = (query_value(query, "q") or "").strip()
    if not SMARTFLOW_TRACE_MIN <= len(text) <= SMARTFLOW_TRACE_MAX or any(
        ord(char) < 32 or ord(char) == 127 for char in text
    ):
        raise AgentError(400, "SMARTFLOW_TRACE_QUERY_INVALID", "SMARTFLOW_TRACE_QUERY_INVALID")
    client_env(slug)
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(slug, f"select public.smartflow_admin_trace({literal(tenant)}::uuid, {literal(text)});")


def smartflow_resolve_alert(slug, alert_id, payload):
    if not UUID_RE.match(alert_id or ""):
        raise AgentError(400, "INVALID_INPUT", "Alerta inválido.")
    client_env(slug)
    tenant = client_meta(slug)["tenantId"]
    return smartflow_sql(
        slug,
        f"select public.smartflow_admin_resolve_alert({literal(tenant)}::uuid, "
        f"{literal(alert_id.lower())}::uuid, {literal(smartflow_actor(payload))});",
    )


def sync_integration(slug, provider):
    """Sincroniza agora pelo TMS do cliente, com o mesmo token do agendamento."""
    client_env(slug)
    provider = integration_provider(provider)
    tenant = client_meta(slug)["tenantId"]
    workspace = psql(names_for(slug)["db"], f"select {integration_workspace_sql(tenant)};")
    if not workspace:
        raise AgentError(404, "NOT_FOUND", "Cliente sem área de trabalho ativa.")
    status, body = post_to_tms_json(
        slug,
        "/api/sascar/sync",
        {"workspaceId": workspace, "source": "manual", "quantity": 3000, "forceFull": False},
        {"x-sascar-sync-token": settings().get("SASCAR_SYNC_TOKEN", "")},
        timeout=150,
    )
    return {"status": status, "body": body}


# ---------------------------------------------------------------- migracao do servidor antigo
# O operador sobe pelo Central o dump do banco antigo (todas as empresas juntas). O arquivo chega em
# partes, e lido para um banco temporario so de texto, o operador escolhe a empresa e so as linhas
# dela vao para o banco do cliente, numa transacao. O dump tem dados e senhas de todas as empresas:
# fica so nesta VPS, sai do disco depois da leitura e o banco temporario e apagado ao terminar.
# Nada do conteudo vai para o log.

IMPORTS_ROOT = Path("/var/lib/frotak/imports")
IMPORT_ID_RE = re.compile(r"^[0-9a-f]{32}$")
IMPORT_MAX_BYTES = 20 * 1024 ** 3
IMPORT_CHUNK_MAX = 8 * 1024 * 1024
IMPORT_KEEP_SECONDS = 3 * 24 * 3600
IMPORT_RUNNING_STATES = ("analyzing", "applying")
import_state_lock = threading.RLock()
import_work_lock = threading.Lock()
import_running = set()


def now_iso():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def import_db(import_id):
    return f"frotak_import_{import_id}"


def import_dir(import_id):
    return IMPORTS_ROOT / import_id


def import_upload(import_id):
    return import_dir(import_id) / "upload.bin"


def import_record_path(slug):
    return IMPORTS_ROOT / f"{slug}.json"


def read_import(slug):
    path = import_record_path(slug)
    if not path.exists():
        return None
    try:
        return json.loads(path.read_text())
    except ValueError:
        return None


def write_import(slug, job):
    job["updatedAt"] = now_iso()
    IMPORTS_ROOT.mkdir(parents=True, mode=0o700, exist_ok=True)
    write_private(import_record_path(slug), json.dumps(job))


def import_job(slug, import_id):
    job = read_import(slug)
    if not job or job.get("id") != import_id:
        raise AgentError(404, "IMPORT_NOT_FOUND", "Importação não encontrada. Comece de novo.")
    return job


def release_import(job):
    """Apaga o banco temporario e o arquivo enviado. O registro (e o relatorio) continua."""
    import_id = job.get("id") or ""
    if not IMPORT_ID_RE.match(import_id):
        return
    try:
        psql("postgres", f'DROP DATABASE IF EXISTS "{import_db(import_id)}" WITH (FORCE);')
    except AgentError as error:
        log(f"importacao {import_id}: banco temporario nao apagado: {scrub(error.message)}")
    shutil.rmtree(import_dir(import_id), ignore_errors=True)


def import_age(job):
    try:
        changed = datetime.datetime.fromisoformat(job.get("updatedAt") or job.get("createdAt"))
    except (TypeError, ValueError):
        return 0
    return (datetime.datetime.now(datetime.timezone.utc) - changed).total_seconds()


def import_view(slug):
    """Situacao da importacao do cliente para o Central, sem caminhos do servidor."""
    client_env(slug)
    with import_state_lock:
        job = read_import(slug)
        if not job:
            return {}
        if job["status"] in IMPORT_RUNNING_STATES and job["id"] not in import_running:
            job["status"] = "failed"
            job["error"] = "O agente reiniciou no meio da etapa. Confira os dados e tente de novo."
            job.pop("stage", None)
            write_import(slug, job)
        if job["status"] not in IMPORT_RUNNING_STATES + ("done",) and import_age(job) > IMPORT_KEEP_SECONDS:
            if job.get("status") != "expired":
                release_import(job)
                job.update(status="expired", error="A importação ficou parada por mais de 3 dias e foi apagada.")
                job.pop("analysis", None)
                write_import(slug, job)
        if job["status"] == "uploading":
            upload = import_upload(job["id"])
            job["received"] = upload.stat().st_size if upload.exists() else 0
    keys = ("id", "status", "stage", "fileName", "size", "received", "createdAt", "updatedAt", "actor",
            "error", "analysis", "result", "legacyTenantId", "legacyTenantName")
    return {key: job[key] for key in keys if key in job}


def start_import(slug, payload):
    client_env(slug)
    meta = client_meta(slug)
    if not meta.get("tenantId") or not meta.get("workspaceId"):
        raise AgentError(409, "CLIENT_INCOMPLETE", "A ficha deste cliente não tem empresa e área de trabalho.")
    name = re.sub(r"[\x00-\x1f\x7f/\\]", "", str(payload.get("fileName") or ""))[-200:] or "dump.sql"
    try:
        size = int(payload.get("size") or 0)
    except (TypeError, ValueError):
        size = 0
    if size <= 0 or size > IMPORT_MAX_BYTES:
        raise AgentError(400, "INVALID_SIZE", "Arquivo vazio ou maior que 20 GB.")
    IMPORTS_ROOT.mkdir(parents=True, mode=0o700, exist_ok=True)
    # Arquivo + banco temporario + copia no cliente; o banco fica no mesmo disco.
    if shutil.disk_usage(IMPORTS_ROOT).free < size * 4 + 2 * 1024 ** 3:
        raise AgentError(400, "DISK_FULL", "Espaço livre insuficiente no servidor de bancos para este arquivo.")
    with import_state_lock:
        current = read_import(slug)
        if current and current.get("status") in IMPORT_RUNNING_STATES and current.get("id") in import_running:
            raise AgentError(409, "IMPORT_RUNNING", "Já existe uma importação rodando para este cliente.")
        if current:
            release_import(current)
        job = {
            "id": secrets.token_hex(16),
            "status": "uploading",
            "fileName": name,
            "size": size,
            "received": 0,
            "createdAt": now_iso(),
            "actor": str(payload.get("actor") or "")[:200],
        }
        import_dir(job["id"]).mkdir(parents=True, mode=0o700)
        import_upload(job["id"]).touch(mode=0o600)
        write_import(slug, job)
    log(f"importacao {slug}: envio comecou ({size} bytes)")
    return import_view(slug)


def receive_import_chunk(slug, import_id, offset, data):
    with import_state_lock:
        job = import_job(slug, import_id)
        if job["status"] != "uploading":
            raise AgentError(409, "UPLOAD_CLOSED", "O envio deste arquivo já terminou.")
        upload = import_upload(import_id)
        current = upload.stat().st_size if upload.exists() else 0
        if offset + len(data) <= current:
            return {"received": current}  # parte repetida (nova tentativa do navegador)
        if offset != current:
            raise AgentError(409, "OFFSET_MISMATCH", f"O servidor tem {current} bytes; continue de lá.")
        if current + len(data) > job["size"]:
            raise AgentError(400, "TOO_LARGE", "O arquivo passou do tamanho informado no começo.")
        with open(upload, "ab") as target:
            target.write(data)
        return {"received": current + len(data)}


def set_import_stage(slug, import_id, stage):
    with import_state_lock:
        job = read_import(slug)
        if job and job.get("id") == import_id:
            job["stage"] = stage
            write_import(slug, job)


def import_error_message(error):
    """Mensagem para o operador: so a linha do erro, sem trechos de dados do dump."""
    if isinstance(error, AgentError):
        if error.code == "SQL_FAILED":
            match = re.search(r"ERROR:\s+([^\n]{1,240})", error.message)
            return "O banco recusou: " + (match.group(1).strip() if match else "erro sem detalhe.")
        return error.message
    return "Falha inesperada na importação."


def run_import_job(slug, import_id, kind, legacy_tenant):
    try:
        with import_work_lock:
            set_import_stage(slug, import_id, "Começando")
            started = time.time()
            if kind == "analyze":
                result = analyze_import_work(slug, import_id)
            else:
                result = apply_import_work(slug, import_id, legacy_tenant)
            result["seconds"] = round(time.time() - started)
        with import_state_lock:
            job = read_import(slug)
            if job and job.get("id") == import_id:
                job["status"] = "analyzed" if kind == "analyze" else "done"
                job["analysis" if kind == "analyze" else "result"] = result
                job.pop("stage", None)
                job.pop("error", None)
                write_import(slug, job)
        log(f"importacao {slug}: {kind} concluida em {result['seconds']}s")
    except Exception as error:
        message = import_error_message(error)
        log(f"importacao {slug}: {kind} falhou: {scrub(message)}")
        with import_state_lock:
            job = read_import(slug)
            if job and job.get("id") == import_id:
                job["status"] = "failed"
                job["error"] = message
                job.pop("stage", None)
                write_import(slug, job)
    finally:
        import_running.discard(import_id)


def launch_import_job(slug, job, kind, legacy_tenant=None):
    job["status"] = "analyzing" if kind == "analyze" else "applying"
    job["stage"] = "Na fila"
    job.pop("error", None)
    write_import(slug, job)
    import_running.add(job["id"])
    threading.Thread(
        target=run_import_job, args=(slug, job["id"], kind, legacy_tenant), daemon=True
    ).start()


def analyze_import(slug, import_id):
    client_env(slug)
    with import_state_lock:
        job = import_job(slug, import_id)
        if job["status"] not in ("uploading", "failed") or job.get("analysis"):
            raise AgentError(409, "INVALID_STATE", "Este arquivo já foi lido.")
        upload = import_upload(import_id)
        received = upload.stat().st_size if upload.exists() else 0
        if received != job["size"]:
            raise AgentError(409, "UPLOAD_INCOMPLETE", "O envio do arquivo não terminou.")
        launch_import_job(slug, job, "analyze")
    return import_view(slug)


def apply_import(slug, import_id, payload):
    client_env(slug)
    legacy_tenant = str(payload.get("legacyTenantId") or "")
    with import_state_lock:
        job = import_job(slug, import_id)
        analysis = job.get("analysis") or {}
        if job["status"] not in ("analyzed", "failed") or not analysis:
            raise AgentError(409, "INVALID_STATE", "Leia o arquivo antes de importar.")
        tenant = next((t for t in analysis.get("tenants", []) if t.get("id") == legacy_tenant), None)
        if not tenant:
            raise AgentError(400, "INVALID_TENANT", "Escolha uma empresa encontrada no arquivo.")
        job["legacyTenantId"] = legacy_tenant
        job["legacyTenantName"] = tenant.get("name")
        job["actor"] = str(payload.get("actor") or job.get("actor") or "")[:200]
        launch_import_job(slug, job, "apply", legacy_tenant)
    return import_view(slug)


def discard_import(slug, import_id):
    client_env(slug)
    with import_state_lock:
        job = import_job(slug, import_id)
        if job["status"] in IMPORT_RUNNING_STATES and import_id in import_running:
            raise AgentError(409, "IMPORT_RUNNING", "Espere a etapa atual terminar.")
        release_import(job)
        import_record_path(slug).unlink(missing_ok=True)
    return {}


def psql_command(database):
    return [
        "docker", "exec", "-i", DB_CONTAINER, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1",
        "-U", "supabase_admin", "-h", "127.0.0.1", "-d", database,
    ]


def failure_text(handle):
    handle.seek(0)
    return handle.read().decode("utf-8", "replace")


def load_dump(upload, kind, database):
    """Le o dump e carrega as tabelas de texto no banco temporario, sem passar tudo pela memoria."""
    with tempfile.TemporaryFile() as loader_err, tempfile.TemporaryFile() as restore_err:
        loader = subprocess.Popen(
            psql_command(database), stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=loader_err
        )
        restore = None
        report = None
        try:
            with open(upload, "rb") as raw:
                if kind == "custom":
                    restore = subprocess.Popen(
                        ["docker", "exec", "-i", DB_CONTAINER, "pg_restore", "--data-only", "-f", "-"],
                        stdin=raw, stdout=subprocess.PIPE, stderr=restore_err,
                    )
                    lines = io.TextIOWrapper(restore.stdout, encoding="utf-8", errors="replace", newline="")
                elif kind == "json":
                    lines = legacy_json.convert_file(raw)
                else:
                    lines = legacy_import.text_lines(raw, compressed=kind == "gzip")
                out = io.TextIOWrapper(loader.stdin, encoding="utf-8", newline="")
                try:
                    report = legacy_import.transform_dump(lines, out)
                    out.flush()
                finally:
                    with contextlib.suppress(BrokenPipeError, OSError, ValueError):
                        out.close()
        except BrokenPipeError:
            pass  # o psql parou num erro; a mensagem esta no stderr dele
        except legacy_json.CadastrosError as error:
            loader.kill()
            raise AgentError(400, "INVALID_DUMP", str(error)) from error
        except (EOFError, OSError, gzip.BadGzipFile) as error:
            loader.kill()
            raise AgentError(400, "INVALID_DUMP", "Não foi possível ler o arquivo: ele está corrompido ou incompleto.") from error
        finally:
            if restore is not None:
                with contextlib.suppress(OSError):
                    restore.stdout.close()  # se o psql parou antes, o pg_restore nao fica preso
                try:
                    restore.wait(timeout=120)
                except subprocess.TimeoutExpired:
                    restore.kill()
                    restore.wait()
        code = loader.wait()
        if restore is not None and restore.returncode != 0:
            detail = failure_text(restore_err)
            if "unsupported version" in detail:
                raise AgentError(400, "DUMP_VERSION", "O dump veio de um pg_dump mais novo que o do servidor. Gere em SQL (.sql ou .sql.gz).")
            raise AgentError(400, "INVALID_DUMP", "O pg_restore não conseguiu ler o arquivo. Gere o dump em SQL (.sql ou .sql.gz).")
        if code != 0:
            raise AgentError(500, "SQL_FAILED", failure_text(loader_err)[-2000:])
        if report is None:
            raise AgentError(400, "INVALID_DUMP", "Não foi possível ler o arquivo.")
        return report


def analyze_import_work(slug, import_id):
    upload = import_upload(import_id)
    with open(upload, "rb") as raw:
        head = raw.read(512)
    kind = "json" if legacy_json.is_cadastros_json(head) else legacy_import.detect_format(head)
    if kind == "tar":
        raise AgentError(400, "UNSUPPORTED_DUMP", "Dump no formato tar não é aceito. Gere em SQL (.sql ou .sql.gz) ou com -Fc.")
    database = import_db(import_id)
    psql("postgres", f'DROP DATABASE IF EXISTS "{database}" WITH (FORCE);')
    psql("postgres", f"CREATE DATABASE \"{database}\" TEMPLATE template0 ENCODING 'UTF8';")
    psql("postgres", f'REVOKE CONNECT ON DATABASE "{database}" FROM PUBLIC;')
    set_import_stage(slug, import_id, "Lendo o arquivo")
    report = load_dump(upload, kind, database)
    set_import_stage(slug, import_id, "Contando as empresas")
    staged = json.loads(psql(database, legacy_import.staged_columns_sql()) or "{}")
    if "tenants" not in staged:
        raise AgentError(400, "NO_TENANTS", "O arquivo não tem a tabela de empresas (public.tenants). Confira se é o dump do FrotaK antigo.")
    counts = json.loads(psql(database, legacy_import.row_counts_sql(staged), timeout=3600) or "{}")
    tenants = json.loads(psql(database, legacy_import.tenants_summary_sql(staged), timeout=3600) or "[]")
    if not tenants:
        raise AgentError(400, "NO_TENANTS", "Nenhuma empresa encontrada no arquivo.")
    warnings = []
    if report["truncated"]:
        warnings.append("O arquivo parece cortado no fim. Confira se o dump terminou de ser gerado.")
    if report["unsupported"]:
        warnings.append(
            "Ficaram de fora tabelas com INSERT sem lista de colunas ("
            + ", ".join(report["unsupported"][:8])
            + "). Gere o dump com COPY (padrão do pg_dump) ou com --column-inserts."
        )
    if "auth.users" not in staged:
        warnings.append("O arquivo não tem auth.users: os logins antigos não vêm, só o administrador criado agora entra.")
    upload.unlink(missing_ok=True)  # o que interessa ja esta no banco temporario
    return {
        "format": kind,
        "tenants": tenants,
        "tables": len(staged),
        "rows": sum(int(value) for value in counts.values()),
        "usersInFile": int(counts.get("auth.users", 0)),
        "warnings": warnings,
    }


def transfer_pick(scratch, database):
    names = f"-n {legacy_import.PICK} -n {legacy_import.PICK_AUTH}"
    script = (
        f"pg_dump -U supabase_admin -h 127.0.0.1 -d {scratch} {names} --no-owner --no-privileges "
        f"| psql -X -q -v ON_ERROR_STOP=1 -U supabase_admin -h 127.0.0.1 -d {database}"
    )
    result = subprocess.run(
        ["docker", "exec", DB_CONTAINER, "bash", "-o", "pipefail", "-c", script],
        capture_output=True, text=True, timeout=7200,
    )
    if result.returncode != 0:
        raise AgentError(500, "SQL_FAILED", result.stderr[-2000:])


def drop_pick(database):
    with contextlib.suppress(AgentError):
        psql(
            database,
            f"drop schema if exists {legacy_import.PICK} cascade; drop schema if exists {legacy_import.PICK_AUTH} cascade;",
        )


def apply_import_work(slug, import_id, legacy_tenant):
    meta = client_meta(slug)
    database = names_for(slug)["db"]
    scratch = import_db(import_id)
    set_import_stage(slug, import_id, "Lendo a estrutura do cliente")
    catalog = legacy_import.parse_catalog(psql(database, legacy_import.CATALOG_SQL))
    staged = json.loads(psql(scratch, legacy_import.staged_columns_sql()) or "{}")
    set_import_stage(slug, import_id, "Separando os dados da empresa")
    pick, picked = legacy_import.pick_sql(staged, legacy_tenant, catalog["children"])
    psql(scratch, pick, timeout=7200)
    picked_columns = json.loads(
        psql(scratch, legacy_import.staged_columns_sql(legacy_import.PICK, legacy_import.PICK_AUTH)) or "{}"
    )
    set_import_stage(slug, import_id, "Copiando para o banco do cliente")
    drop_pick(database)
    try:
        transfer_pick(scratch, database)
        set_import_stage(slug, import_id, "Gravando os dados")
        body, skipped = legacy_import.apply_sql(
            picked, picked_columns, catalog, meta["tenantId"], meta["workspaceId"], legacy_tenant
        )
        script = (
            body
            + legacy_import.orphan_sql(legacy_import.orphan_targets(catalog["fks"], set(picked)))
            + legacy_import.finish_sql()
        )
        output = psql(database, script, timeout=7200)
    finally:
        drop_pick(database)
    report = legacy_import.parse_report(output)
    release_import({"id": import_id})
    return {
        "legacyTenantId": legacy_tenant,
        "imported": report["imported"],
        "merged": report["merged"],
        "orphans": report["orphans"],
        "skippedTables": skipped,
        "finishedAt": now_iso(),
    }


NOTIFICATION_SOURCES = {"freights", "vehicles", "fleet_events", "driver_compliance_documents"}
NOTIFICATION_RULES_MAX = 200
NOTIFICATION_RULES_MAX_BYTES = 512_000
UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE)


def notification_rules_json(payload):
    """Confere o formato das regras que o Master manda; o banco do cliente valida o resto."""
    rules = payload.get("rules") if isinstance(payload, dict) else None
    if not isinstance(rules, list) or len(rules) > NOTIFICATION_RULES_MAX:
        raise AgentError(400, "INVALID_INPUT", "Regras de notificação inválidas.")
    for rule in rules:
        if (
            not isinstance(rule, dict)
            or not UUID_RE.match(str(rule.get("id") or ""))
            or rule.get("source") not in NOTIFICATION_SOURCES
        ):
            raise AgentError(400, "INVALID_INPUT", "Regra de notificação inválida.")
    raw = json.dumps(rules, ensure_ascii=False, separators=(",", ":"))
    if len(raw.encode()) > NOTIFICATION_RULES_MAX_BYTES:
        raise AgentError(400, "INVALID_INPUT", "Regras de notificação grandes demais.")
    return raw


def set_notification_rules(slug, payload):
    """Substitui as regras de notificacao no banco do cliente (as gerais e as dele, vindas do Master)."""
    client_env(slug)
    meta = client_meta(slug)
    raw = notification_rules_json(payload)
    count = psql(
        names_for(slug)["db"],
        f"select public.master_sync_notification_rules({literal(meta['tenantId'])}::uuid, {literal(raw)}::jsonb);",
    )
    return {"ok": True, "rules": int(count) if str(count).isdigit() else 0}


def dispatch_notifications_async(slug, cfg):
    token = cfg.get("FROTAK_PUSH_CRON_TOKEN", "")
    if not token:
        return
    threading.Thread(
        target=post_to_tms,
        args=(slug, "/api/notifications/dispatch", {}, {"x-frotak-push-token": token}),
        daemon=True,
    ).start()


def send_manual_notification(slug, payload):
    """Grava um aviso manual vindo do Master no banco do cliente e dispara o push ao Windows."""
    client_env(slug)
    meta = client_meta(slug)
    if not isinstance(payload, dict):
        raise AgentError(400, "INVALID_INPUT", "Pedido inválido.")
    body = str(payload.get("body") or "").strip()
    if not body or len(body) > 500:
        raise AgentError(400, "INVALID_INPUT", "Escreva a mensagem da notificação (até 500 letras).")
    title = str(payload.get("title") or "").strip() or "Comunicado FrotaK"
    if len(title) > 140:
        raise AgentError(400, "INVALID_INPUT", "O título pode ter no máximo 140 letras.")
    link_path = str(payload.get("linkPath") or "/notificacoes").strip() or "/notificacoes"
    if not re.match(r"^/[A-Za-z0-9/_.=&%-]*$", link_path) or link_path.startswith("//"):
        raise AgentError(400, "INVALID_INPUT", "Destino inválido.")

    count_raw = psql(
        names_for(slug)["db"],
        f"select public.master_emit_manual_notification("
        f"{literal(meta['tenantId'])}::uuid, {literal(title)}, {literal(body)}, {literal(link_path)});",
    )
    recipients = int(count_raw) if str(count_raw).isdigit() else 0
    if recipients > 0:
        dispatch_notifications_async(slug, settings())
    return {"ok": True, "recipients": recipients}


def set_status(slug, payload):
    client_env(slug)
    meta = client_meta(slug)
    status = payload.get("status")
    if status not in ("active", "trial", "suspended", "cancelled"):
        raise AgentError(400, "INVALID_INPUT", "Situação inválida.")
    psql(
        names_for(slug)["db"],
        f"select public.master_set_client_status({literal(meta['tenantId'])}::uuid, {literal(status)}, "
        f"{literal(meta['systemUserId'])}::uuid);",
    )
    return {"ok": True}


# ---------------------------------------------------------------- administracao do cliente


def addresses_of(slug):
    cfg = settings()
    meta = client_meta(slug)
    return {
        "slug": slug,
        "subdomain": subdomain_of(slug, meta),
        "baseDomain": cfg["CLIENT_BASE_DOMAIN"].lower(),
        "primaryHost": client_hosts(slug, meta)[0],
        "clientUrl": primary_url(slug, meta),
        "domains": meta.get("domains", []),
        "serviceIp": cfg.get("SERVICE_PUBLIC_IP", ""),
        "apiUrl": f"https://{cfg['API_HOST']}/c/{slug}",
    }


def apply_addresses(slug):
    """O login do cliente guarda os enderecos validos; so ele precisa ser recriado."""
    if sync_address_env(slug):
        with maintenance(slug):
            compose(slug, "up", "-d", "--wait", "--wait-timeout", "120", "c-auth")


def check_subdomain(label, except_slug=None):
    cfg = settings()
    label = str(label or "").strip().lower()
    base = cfg["CLIENT_BASE_DOMAIN"].lower()
    result = {"subdomain": label, "host": f"{label}.{base}", "baseDomain": base, "serviceIp": cfg.get("SERVICE_PUBLIC_IP", "")}
    if not SLUG_RE.match(label):
        return {**result, "available": False, "reason": "Use de 1 a 40 letras minúsculas, números e hífen, sem hífen nas pontas."}
    if label in RESERVED_SLUGS:
        return {**result, "available": False, "reason": "Endereço reservado para a FrotaK."}
    if subdomain_taken(label, except_slug):
        return {**result, "available": False, "reason": "Já usado por outro cliente."}
    return {**result, "available": True, "reason": ""}


def set_subdomain(slug, payload):
    client_env(slug)
    with provision_lock:
        meta = client_meta(slug)
        check = check_subdomain(payload.get("subdomain"), except_slug=slug)
        if not check["available"]:
            raise AgentError(409 if "usado" in check["reason"] else 400, "SUBDOMAIN_UNAVAILABLE", check["reason"])
        if check["subdomain"] != subdomain_of(slug, meta):
            meta["subdomain"] = check["subdomain"]
            write_private(meta_path(slug), json.dumps(meta))
            apply_addresses(slug)
            log(f"{slug}: subdominio agora {check['subdomain']}")
    return addresses_of(slug)


def add_domain(slug, payload):
    client_env(slug)
    cfg = settings()
    host = normalize_host(payload.get("host"))
    base = cfg["CLIENT_BASE_DOMAIN"].lower()
    if not HOST_RE.match(host):
        raise AgentError(400, "INVALID_DOMAIN", "Domínio inválido. Exemplo: tms.suaempresa.com.br")
    if host == base or host.endswith("." + base):
        raise AgentError(400, "INVALID_DOMAIN", "Endereço da FrotaK se troca pelo subdomínio.")
    if host in (cfg.get("API_HOST", "").lower(), cfg.get("MASTER_HOST", "").lower()):
        raise AgentError(400, "INVALID_DOMAIN", "Endereço reservado para a FrotaK.")
    with provision_lock:
        owner = host_index().get(host)
        if owner and owner != slug:
            raise AgentError(409, "DOMAIN_TAKEN", "Este domínio já está ligado a outro cliente.")
        meta = client_meta(slug)
        domains = meta.get("domains", [])
        if not owner:
            if len(domains) >= MAX_CUSTOM_DOMAINS:
                raise AgentError(400, "TOO_MANY_DOMAINS", f"Cada cliente pode ter até {MAX_CUSTOM_DOMAINS} domínios.")
            domains.append({"host": host, "addedAt": datetime.datetime.now(datetime.timezone.utc).isoformat()})
            meta["domains"] = domains
            write_private(meta_path(slug), json.dumps(meta))
            apply_addresses(slug)
            log(f"{slug}: dominio {host} ligado")
    return addresses_of(slug)


def remove_domain(slug, payload):
    client_env(slug)
    host = normalize_host(payload.get("host"))
    with provision_lock:
        meta = client_meta(slug)
        domains = [domain for domain in meta.get("domains", []) if domain["host"] != host]
        if len(domains) != len(meta.get("domains", [])):
            meta["domains"] = domains
            write_private(meta_path(slug), json.dumps(meta))
            apply_addresses(slug)
            log(f"{slug}: dominio {host} desligado")
    return addresses_of(slug)


def update_profile(slug, payload):
    client_env(slug)
    legal = str(payload.get("legalName") or "").strip()
    trade = str(payload.get("tradeName") or "").strip()
    cnpj = re.sub(r"\D", "", str(payload.get("cnpj") or ""))
    max_vehicles = payload.get("maxVehicles")
    if not legal or len(legal) > 200 or len(trade) > 200:
        raise AgentError(400, "INVALID_INPUT", "Informe a razão social, com até 200 caracteres.")
    if len(cnpj) != 14:
        raise AgentError(400, "INVALID_INPUT", "CNPJ inválido.")
    if not isinstance(max_vehicles, int) or isinstance(max_vehicles, bool) or not 1 <= max_vehicles <= 100000:
        raise AgentError(400, "INVALID_INPUT", "Limite de veículos inválido.")
    with provision_lock:
        meta = client_meta(slug)
        psql(
            names_for(slug)["db"],
            f"select public.master_update_client_profile({literal(meta['tenantId'])}::uuid, {literal(legal)}, "
            f"{literal(trade) if trade else 'null'}, {literal(cnpj)}, {max_vehicles}, "
            f"{literal(meta['systemUserId'])}::uuid);",
        )
        meta["name"] = trade or legal
        write_private(meta_path(slug), json.dumps(meta))
    return {"ok": True, "name": meta["name"]}


def temporary_password():
    """16 caracteres com maiuscula, minuscula e numero, sem os que se confundem ao ditar."""
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"
    while True:
        value = "".join(secrets.choice(alphabet) for _ in range(16))
        if any(c.isupper() for c in value) and any(c.islower() for c in value) and any(c.isdigit() for c in value):
            return value


def reset_login_password(slug, payload):
    client_env(slug)
    user_id = str(payload.get("userId") or "").lower()
    if not UUID_RE.match(user_id):
        raise AgentError(400, "INVALID_INPUT", "Login inválido.")
    raw = psql(
        names_for(slug)["db"],
        "select json_build_object('email', email, 'system', coalesce((raw_user_meta_data->>'system')::boolean, false)) "
        f"from auth.users where id = {literal(user_id)}::uuid;",
    )
    if not raw:
        raise AgentError(404, "NOT_FOUND", "Login não encontrado.")
    user = json.loads(raw)
    if user["system"]:
        raise AgentError(400, "SYSTEM_LOGIN", "Este é o login interno do agente e não tem senha de uso.")
    password = temporary_password()
    status, body = api(
        slug,
        "PUT",
        f"/auth/v1/admin/users/{user_id}",
        {"password": password, "user_metadata": {"must_change_password": True}},
    )
    if status >= 300:
        raise AgentError(500, "AUTH_FAILED", f"Auth de {slug} recusou a senha: HTTP {status} {scrub(body)}")
    log(f"{slug}: senha temporaria nova para um login")
    return {"email": user["email"], "temporaryPassword": password}


CLIENT_RESOURCES_SQL = """
select json_build_object(
  'tenant', (select json_build_object('name', coalesce(trade_name, legal_name), 'legalName', legal_name,
                                      'tradeName', trade_name, 'cnpj', cnpj, 'status', status)
             from public.tenants where id = {tenant}::uuid),
  'publicTables', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                   where n.nspname = 'public' and c.relkind in ('r', 'p')),
  'migrations', (select count(*) from supabase_migrations.schema_migrations),
  'lastMigration', (select max(version) from supabase_migrations.schema_migrations),
  'storageBuckets', (select count(*) from storage.buckets),
  'storageObjects', (select count(*) from storage.objects),
  'logins', (select coalesce(json_agg(json_build_object(
      'id', u.id, 'email', u.email, 'createdAt', u.created_at, 'lastSignInAt', u.last_sign_in_at,
      'system', coalesce((u.raw_user_meta_data->>'system')::boolean, false),
      'owner', exists (select 1 from public.workspace_memberships m
                       where m.user_id = u.id and m.is_owner and m.status = 'active'),
      'member', exists (select 1 from public.workspace_memberships m
                        where m.user_id = u.id and m.status = 'active'),
      'banned', coalesce(u.banned_until > now(), false)) order by u.created_at), '[]')
    from auth.users u)
);
"""

SERVER_RESOURCES_SQL = """
select json_build_object(
  'sizeBytes', pg_database_size({db}),
  'connections', (select count(*) from pg_stat_activity where datname = {db}),
  'publicCanConnect', has_database_privilege('public', {db}, 'CONNECT'),
  'roles', (select coalesce(json_agg(json_build_object(
      'name', r.rolname,
      'canLogin', r.rolcanlogin,
      'inherits', r.rolinherit,
      'sessions', (select count(*) from pg_stat_activity a where a.usename = r.rolname),
      'ownDatabase', has_database_privilege(r.rolname, {db}, 'CONNECT'),
      'otherDatabases', (select coalesce(json_agg(d.datname order by d.datname), '[]')
                         from pg_database d
                         where d.datname not in ({db}, 'template0', 'template1') and d.datallowconn
                           and has_database_privilege(r.rolname, d.datname, 'CONNECT'))) order by r.rolname), '[]')
    from pg_roles r where r.rolname in ({roles})),
  'slot', (select json_build_object('name', slot_name, 'active', active,
                                    'lagBytes', pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn))
           from pg_replication_slots where database = {db} and slot_name like 'frotak_rt_%' limit 1)
);
"""

CLIENT_JOBS_SQL = """
select coalesce(json_agg(r order by r.name), '[]') from (
  select j.jobname as name, j.schedule, j.active, last.status as "lastStatus", last.start_time as "lastRunAt"
  from cron.job j
  left join lateral (select status, start_time from cron.job_run_details d
                     where d.jobid = j.jobid order by d.start_time desc limit 1) last on true
  where j.jobname like {prefix}
) r;
"""


def container_states(slug):
    names = [f"frotak-{slug}-{part}" for part in ("auth", "rest", "storage")]
    result = subprocess.run(["docker", "inspect", *names], text=True, capture_output=True, timeout=30)
    found = {}
    for item in json.loads(result.stdout or "[]"):
        state = item.get("State") or {}
        found[(item.get("Name") or "").lstrip("/")] = {
            "state": state.get("Status"),
            "health": (state.get("Health") or {}).get("Status"),
            "startedAt": state.get("StartedAt"),
            "image": (item.get("Config") or {}).get("Image"),
        }
    return [{"name": name, **found.get(name, {"state": "missing", "health": None, "startedAt": None, "image": None})} for name in names]


def gateway_state(slug):
    try:
        config = json.loads((KONG_DIR / "kong.json").read_text())
    except (OSError, ValueError):
        return {"routes": [], "consumers": []}
    routes = [
        path
        for service in config.get("services", [])
        if service["name"].startswith(f"c-{slug}-")
        for route in service.get("routes", [])
        for path in route.get("paths", [])
    ]
    consumers = [item["username"] for item in config.get("consumers", []) if item["username"] in (f"anon-{slug}", f"service-{slug}")]
    return {"routes": sorted(set(routes)), "consumers": consumers}


def latest_backup(slug):
    root = Path("/var/backups/frotak")
    copies = sorted(root.glob(f"*/clients/{slug}.dump"), reverse=True) if root.exists() else []
    if not copies:
        return None
    dump = copies[0]
    files = dump.with_name(f"{slug}.storage.tar.gz")
    return {
        "copy": dump.parent.parent.name,
        "at": int(dump.stat().st_mtime),
        "databaseBytes": dump.stat().st_size,
        "filesBytes": files.stat().st_size if files.exists() else 0,
        "copies": len(copies),
    }


def client_resources(slug):
    env = client_env(slug)
    meta = client_meta(slug)
    names = names_for(slug)
    database = psql_json(names["db"], CLIENT_RESOURCES_SQL.format(tenant=literal(meta.get("tenantId", ""))))
    server = psql_json(
        "postgres",
        SERVER_RESOURCES_SQL.format(
            db=literal(names["db"]),
            roles=", ".join(literal(names[key]) for key in ("auth", "rest", "storage")),
        ),
    )
    jobs = psql_json(JOBS_DB, CLIENT_JOBS_SQL.format(prefix=literal(f"{slug}:%")))
    storage_dir = env["CLIENT_STORAGE_DIR"]
    du = subprocess.run(["du", "-sb", storage_dir], text=True, capture_output=True, timeout=60)
    return {
        "slug": slug,
        "createdAt": meta.get("createdAt"),
        "tenantId": meta.get("tenantId"),
        "workspaceId": meta.get("workspaceId"),
        "addresses": addresses_of(slug),
        "database": {"name": names["db"], **server, **{k: v for k, v in database.items() if k != "logins"}},
        "logins": database["logins"],
        "containers": container_states(slug),
        "gateway": gateway_state(slug),
        "probes": panel_client(slug),
        "storage": {"path": storage_dir, "bytes": int(du.stdout.split()[0]) if du.stdout.split() else 0},
        "jobs": jobs,
        "backup": latest_backup(slug),
        "keys": {
            "ownJwtSecret": bool(env.get("JWT_SECRET")),
            "anonKey": bool(env.get("ANON_KEY")),
            "serviceRoleKey": bool(env.get("SERVICE_ROLE_KEY")),
        },
    }


OWNER_SQL = """
select json_build_object(
  'userId', m.user_id,
  'email', p.email
)
from public.workspace_memberships m
join public.profiles p on p.id = m.user_id
where m.is_owner and m.status = 'active'
order by m.created_at
limit 1;
"""


def owner_of(slug):
    client_env(slug)
    raw = psql(names_for(slug)["db"], OWNER_SQL)
    return json.loads(raw) if raw else None


def support_login(slug):
    cfg = settings()
    owner = owner_of(slug)
    if not owner or not owner.get("email"):
        raise AgentError(404, "OWNER_NOT_FOUND", "Este cliente não tem um administrador ativo para acessar.")
    status, link = api(slug, "POST", "/auth/v1/admin/generate_link", {"type": "magiclink", "email": owner["email"]})
    token = link.get("hashed_token") if isinstance(link, dict) else None
    if status >= 300 or not token:
        raise AgentError(500, "AUTH_FAILED", f"Auth de {slug} não gerou a credencial: HTTP {status}")
    return {
        "tokenHash": token,
        "userId": owner["userId"],
        "email": owner["email"],
        "clientName": client_meta(slug).get("name"),
        "clientUrl": primary_url(slug),
    }


USAGE_SQL = """
select json_build_object(
  'usage', (select row_to_json(u) from public.master_tenant_usage() u limit 1),
  'users', (select count(*) from public.workspace_memberships where status = 'active'),
  'ownerEmail', (
    select p.email
    from public.workspace_memberships m
    join public.profiles p on p.id = m.user_id
    where m.is_owner and m.status = 'active'
    order by m.created_at
    limit 1
  )
);
"""

usage_cache = {"at": 0.0, "value": None}
usage_lock = threading.Lock()


def usage_of(slug):
    try:
        return slug, json.loads(psql(names_for(slug)["db"], USAGE_SQL))
    except (AgentError, ValueError) as error:
        log(f"uso de {slug}: {scrub(error)}")
        return slug, None


def usage_all():
    with usage_lock:
        if usage_cache["value"] is not None and time.time() - usage_cache["at"] < 30:
            return usage_cache["value"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        value = dict(pool.map(usage_of, client_slugs()))
    with usage_lock:
        usage_cache.update(at=time.time(), value=value)
    return value


def restore_client(slug, backup_dir):
    """Substitui so este cliente pelo backup. Os outros bancos nao sao tocados."""
    env = client_env(slug)
    names = names_for(slug)
    backup = Path(backup_dir)
    dump = backup / "clients" / f"{slug}.dump"
    files = backup / "clients" / f"{slug}.storage.tar.gz"
    if not dump.exists():
        raise AgentError(404, "BACKUP_NOT_FOUND", f"Backup de {slug} nao encontrado em {backup}.")
    check = subprocess.run(
        ["sha256sum", "-c", "--quiet", "--ignore-missing", "SHA256SUMS"], cwd=backup, text=True, capture_output=True
    )
    if check.returncode != 0:
        raise AgentError(500, "BACKUP_CORRUPT", f"Backup corrompido: {scrub(check.stderr or check.stdout)}")

    with provision_lock, maintenance(slug):
        compose(slug, "stop")
        realtime_request("DELETE", f"/api/tenants/{slug}")
        try:
            drop_client_database(names["db"])
            psql("postgres", f'CREATE DATABASE "{names["db"]}" TEMPLATE template0 OWNER postgres;')
            with open(dump, "rb") as source:
                # Avisos sobre objetos do proprio Supabase sao esperados; quem decide e a conferencia.
                restored = subprocess.run(
                    ["docker", "exec", "-i", "frotak-db", "pg_restore", "-U", "supabase_admin", "-h", "127.0.0.1",
                     "-d", names["db"], "--no-comments"],
                    stdin=source,
                    capture_output=True,
                    text=True,
                    timeout=1800,
                )
            warnings = restored.stderr.count("pg_restore: error")
            psql("postgres", f'REVOKE CONNECT ON DATABASE "{names["db"]}" FROM PUBLIC;')
            grant_connect(slug)
            if files.exists():
                storage_dir = Path(env["CLIENT_STORAGE_DIR"])
                subprocess.run(["rm", "-rf", "--", str(storage_dir)], check=True)
                storage_dir.mkdir(parents=True, mode=0o700)
                subprocess.run(["tar", "-xzf", str(files), "-C", str(storage_dir)], check=True)
        finally:
            # Falhe o que falhar, o cliente nao fica sem os servicos.
            compose(slug, "up", "-d", "--wait", "--wait-timeout", "180")
            register_realtime(slug)
        wait_for_api(slug)
    counts = psql(
        names["db"],
        "select (select count(*) from auth.users) || ' usuarios, ' || "
        "(select count(*) from public.vehicles) || ' veiculos';",
    )
    return {"warnings": warnings, "counts": counts}


def refresh_clients():
    """Recria so o que mudou no client.compose.yml, um cliente por vez e em manutencao."""
    report = {}
    with provision_lock:
        for slug in client_slugs():
            isolate_roles(slug)
            with maintenance(slug):
                compose(slug, "up", "-d", "--wait", "--wait-timeout", "180")
            report[slug] = "ok"
    return report


def run_migrations(database):
    result = subprocess.run(
        [str(DEPLOY_DB / "migrate.sh"), str(MIGRATIONS), database], text=True, capture_output=True, timeout=900
    )
    if result.returncode != 0:
        raise AgentError(500, "MIGRATE_FAILED", f"Migrations em {database}: {scrub(result.stderr)}")
    return result.stdout.strip().splitlines()[-1] if result.stdout.strip() else ""


def migrate_all():
    report = {}
    with provision_lock:
        psql("postgres", f"ALTER DATABASE {TEMPLATE_DB} ALLOW_CONNECTIONS true;")
        try:
            report[TEMPLATE_DB] = run_migrations(TEMPLATE_DB)
        finally:
            psql("postgres", f"ALTER DATABASE {TEMPLATE_DB} ALLOW_CONNECTIONS false;")
        report[CENTRAL_DB] = run_migrations(CENTRAL_DB)
        for slug in client_slugs():
            report[names_for(slug)["db"]] = run_migrations(names_for(slug)["db"])
    return report


# ---------------------------------------------------------------- painel do Master (leitura)


PANEL_DB_RE = re.compile(r"^[a-z][a-z0-9_]{0,62}$")
PANEL_IDENTIFIER_RE = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_$]{0,62}$")
# Mostrar linhas exige Master com papel de administrador e fica na auditoria. Mesmo assim, estas
# colunas nunca saem do banco: credenciais e documentos pessoais aparecem mascarados.
SENSITIVE_COLUMN_RE = re.compile(
    r"(?i)(password|passwd|senha|secret|token|hash|salt|api_?key|_key$|^key$|private|credential|"
    r"certificate|certificado|encrypted|cipher|otp|recovery|p256dh|^auth$|cpf|cnh)"
)
PANEL_ROW_SCHEMAS = {"public"}
PANEL_MAX_ROWS = 100
PANEL_RELATIONS = "('r', 'p', 'v', 'm', 'f')"

panel_lock = threading.Lock()
panel_cache = {}


def panel_cached(key, ttl, compute):
    with panel_lock:
        entry = panel_cache.get(key)
        if entry and time.time() - entry[0] < ttl:
            return entry[1]
    value = compute()
    with panel_lock:
        panel_cache[key] = (time.time(), value)
    return value


def psql_json(database, statement):
    output = psql(database, statement)
    return json.loads(output) if output else None


def quote_identifier(name):
    return '"' + name.replace('"', '""') + '"'


def database_kind(name, slugs_by_database):
    if name == CENTRAL_DB:
        return "central"
    if name == JOBS_DB:
        return "jobs"
    if name == TEMPLATE_DB:
        return "template"
    if name == "postgres":
        return "system"
    return "client" if name in slugs_by_database else "other"


def database_details(name):
    try:
        return name, psql_json(
            name,
            """
            select json_build_object(
              'publicTables', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
                               where n.nspname = 'public' and c.relkind in ('r', 'p')),
              'migrations', (select count(*) from supabase_migrations.schema_migrations),
              'lastMigration', (select max(version) from supabase_migrations.schema_migrations));
            """,
        )
    except (AgentError, ValueError) as error:
        log(f"painel, banco {name}: {scrub(error)}")
        return name, None


def panel_databases():
    def compute():
        server = psql_json(
            "postgres",
            """
            select json_build_object(
              'version', current_setting('server_version'),
              'startedAt', pg_postmaster_start_time(),
              'maxConnections', current_setting('max_connections')::int,
              'connections', (select count(*) from pg_stat_activity where backend_type = 'client backend'),
              'sharedBuffers', current_setting('shared_buffers'),
              'slots', (select coalesce(json_agg(json_build_object(
                  'name', slot_name, 'database', database, 'active', active,
                  'lagBytes', pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)) order by slot_name), '[]')
                from pg_replication_slots),
              'databases', (select coalesce(json_agg(json_build_object(
                  'name', d.datname,
                  'sizeBytes', pg_database_size(d.oid),
                  'connections', coalesce(s.numbackends, 0),
                  'allowConnections', d.datallowconn,
                  'commits', coalesce(s.xact_commit, 0),
                  'rollbacks', coalesce(s.xact_rollback, 0),
                  'deadlocks', coalesce(s.deadlocks, 0),
                  'cacheHitPercent', case when coalesce(s.blks_hit + s.blks_read, 0) > 0
                    then round(100.0 * s.blks_hit / (s.blks_hit + s.blks_read), 1) end) order by d.datname), '[]')
                from pg_database d left join pg_stat_database s on s.datid = d.oid
                where d.datname not in ('template0', 'template1')));
            """,
        )
        slugs = {names_for(slug)["db"]: slug for slug in client_slugs()}
        with_ledger = [row["name"] for row in server["databases"] if row["name"] == CENTRAL_DB or row["name"] in slugs]
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            details = dict(pool.map(database_details, with_ledger))
        for row in server["databases"]:
            row["kind"] = database_kind(row["name"], slugs)
            row["clientSlug"] = slugs.get(row["name"])
            row.update(details.get(row["name"]) or {})
        return server

    return panel_cached("databases", 20, compute)


def panel_database(name):
    if not isinstance(name, str) or not PANEL_DB_RE.match(name):
        raise AgentError(400, "INVALID_INPUT", "Banco inválido.")
    allowed = psql(
        "postgres",
        f"select datallowconn from pg_database where datname = {literal(name)} and datname not in ('template0', 'template1');",
    )
    if allowed == "":
        raise AgentError(404, "NOT_FOUND", "Banco não encontrado.")
    if allowed != "t":
        raise AgentError(400, "NOT_READABLE", "Este banco não aceita conexão. É o modelo dos clientes.")
    return name


def panel_identifier(name):
    if not isinstance(name, str) or not PANEL_IDENTIFIER_RE.match(name):
        raise AgentError(400, "INVALID_INPUT", "Nome inválido.")
    return name


def panel_tables(database):
    panel_database(database)
    return {
        "database": database,
        "rowSchemas": sorted(PANEL_ROW_SCHEMAS),
        "tables": psql_json(
            database,
            f"""
            select coalesce(json_agg(t order by t."totalBytes" desc, t.schema, t.name), '[]') from (
              select n.nspname as schema, c.relname as name, c.relkind::text as kind,
                     greatest(c.reltuples::bigint, coalesce(s.n_live_tup, 0)) as "estimatedRows",
                     pg_total_relation_size(c.oid) as "totalBytes",
                     c.relrowsecurity as rls,
                     (select count(*) from pg_policy p where p.polrelid = c.oid) as policies,
                     (select count(*) from pg_index i where i.indrelid = c.oid) as indexes,
                     (select count(*) from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped) as columns,
                     coalesce(s.n_dead_tup, 0) as "deadRows",
                     greatest(s.last_vacuum, s.last_autovacuum) as "lastVacuum",
                     obj_description(c.oid, 'pg_class') as comment
              from pg_class c
              join pg_namespace n on n.oid = c.relnamespace
              left join pg_stat_user_tables s on s.relid = c.oid
              where c.relkind in {PANEL_RELATIONS}
                and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
                and n.nspname not like 'pg_temp%' and n.nspname not like 'pg_toast_temp%'
            ) t;
            """,
        ),
    }


def panel_table(database, schema, table):
    panel_database(database)
    panel_identifier(schema)
    panel_identifier(table)
    detail = psql_json(
        database,
        f"""
        select json_build_object(
          'schema', n.nspname, 'name', c.relname, 'kind', c.relkind::text,
          'rls', c.relrowsecurity, 'rlsForced', c.relforcerowsecurity,
          'comment', obj_description(c.oid, 'pg_class'),
          'totalBytes', pg_total_relation_size(c.oid),
          'columns', (select coalesce(json_agg(json_build_object(
              'name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'nullable', not a.attnotnull,
              'default', pg_get_expr(d.adbin, d.adrelid), 'comment', col_description(c.oid, a.attnum))
              order by a.attnum), '[]')
            from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
            where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
          'constraints', (select coalesce(json_agg(json_build_object(
              'name', con.conname, 'type', con.contype::text, 'definition', pg_get_constraintdef(con.oid))
              order by con.contype, con.conname), '[]')
            from pg_constraint con where con.conrelid = c.oid),
          'indexes', (select coalesce(json_agg(json_build_object(
              'name', i.relname, 'definition', pg_get_indexdef(x.indexrelid), 'unique', x.indisunique,
              'primary', x.indisprimary, 'bytes', pg_relation_size(i.oid), 'scans', coalesce(st.idx_scan, 0))
              order by i.relname), '[]')
            from pg_index x join pg_class i on i.oid = x.indexrelid
            left join pg_stat_user_indexes st on st.indexrelid = x.indexrelid
            where x.indrelid = c.oid),
          'policies', (select coalesce(json_agg(json_build_object(
              'name', p.policyname, 'command', p.cmd, 'roles', p.roles, 'permissive', p.permissive,
              'using', p.qual, 'check', p.with_check) order by p.policyname), '[]')
            from pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname),
          'triggers', (select coalesce(json_agg(json_build_object(
              'name', t.tgname, 'definition', pg_get_triggerdef(t.oid)) order by t.tgname), '[]')
            from pg_trigger t where t.tgrelid = c.oid and not t.tgisinternal))
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = {literal(schema)} and c.relname = {literal(table)} and c.relkind in {PANEL_RELATIONS};
        """,
    )
    if not detail:
        raise AgentError(404, "NOT_FOUND", "Tabela não encontrada.")
    for column in detail["columns"]:
        column["masked"] = bool(SENSITIVE_COLUMN_RE.search(column["name"]))
    detail["rowsReadable"] = schema in PANEL_ROW_SCHEMAS
    detail["exactRows"] = exact_row_count(database, schema, table)
    return detail


def exact_row_count(database, schema, table):
    target = f"{quote_identifier(schema)}.{quote_identifier(table)}"
    try:
        output = psql(
            database,
            f"begin read only; set local statement_timeout = '3s'; select count(*) from {target}; commit;",
        )
        return int(output) if output.isdigit() else None
    except AgentError:
        return None


def panel_rows(database, schema, table, limit, offset):
    panel_database(database)
    panel_identifier(schema)
    panel_identifier(table)
    if schema not in PANEL_ROW_SCHEMAS:
        raise AgentError(400, "NOT_READABLE", "Dados de login, arquivos e sistema não aparecem no painel: só a estrutura.")
    limit = max(1, min(limit, PANEL_MAX_ROWS))
    offset = max(0, offset)
    columns = psql_json(
        database,
        f"""
        select json_build_object(
          'columns', (select coalesce(json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod)) order by a.attnum), '[]')
                      from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped),
          'primaryKey', (select coalesce(json_agg(a.attname order by k.ord), '[]')
                         from pg_index x
                         cross join lateral unnest(x.indkey) with ordinality as k(attnum, ord)
                         join pg_attribute a on a.attrelid = x.indrelid and a.attnum = k.attnum
                         where x.indrelid = c.oid and x.indisprimary))
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = {literal(schema)} and c.relname = {literal(table)} and c.relkind in {PANEL_RELATIONS};
        """,
    )
    if not columns or not columns["columns"]:
        raise AgentError(404, "NOT_FOUND", "Tabela não encontrada.")

    selected, described = [], []
    for column in columns["columns"]:
        name = quote_identifier(column["name"])
        masked = bool(SENSITIVE_COLUMN_RE.search(column["name"]))
        expression = f"case when {name} is null then null else '••••' end" if masked else f"left(({name})::text, 300)"
        selected.append(f"{expression} as {name}")
        described.append({**column, "masked": masked})
    order = ", ".join(quote_identifier(key) for key in columns["primaryKey"]) or "1"
    target = f"{quote_identifier(schema)}.{quote_identifier(table)}"
    rows = psql_json(
        database,
        f"""
        begin read only;
        set local statement_timeout = '8s';
        set local lock_timeout = '1s';
        select coalesce(json_agg(row_to_json(t)), '[]') from (
          select {", ".join(selected)} from {target} order by {order} limit {limit} offset {offset}
        ) t;
        commit;
        """,
    )
    return {
        "columns": described,
        "rows": rows,
        "limit": limit,
        "offset": offset,
        "total": exact_row_count(database, schema, table),
    }


def panel_jobs():
    def compute():
        return psql_json(
            JOBS_DB,
            """
            select coalesce(json_agg(r order by r.name), '[]') from (
              select j.jobname as name, j.schedule, j.database, j.active,
                     last.status as "lastStatus", last.start_time as "lastRunAt",
                     left(last.return_message, 200) as "lastMessage",
                     (select count(*) from cron.job_run_details d
                      where d.jobid = j.jobid and d.status = 'failed' and d.start_time > now() - interval '24 hours') as "failures24h"
              from cron.job j
              left join lateral (select status, start_time, return_message from cron.job_run_details d
                                 where d.jobid = j.jobid order by d.start_time desc limit 1) last on true
            ) r;
            """,
        )

    return panel_cached("jobs", 30, compute)


def panel_client(slug):
    def probe(path):
        started = time.time()
        try:
            status, _ = api(slug, "GET", path, timeout=6)
        except (urllib.error.URLError, OSError):
            status = None
        return {"status": status, "ms": int((time.time() - started) * 1000)}

    try:
        realtime, _ = realtime_request("GET", f"/api/tenants/{slug}")
    except (AgentError, subprocess.TimeoutExpired):
        realtime = None
    return {
        "slug": slug,
        "auth": probe("/auth/v1/health"),
        "rest": probe("/rest/v1/"),
        "storage": probe("/storage/v1/status"),
        "realtimeRegistered": realtime == 200,
    }


def panel_clients():
    def compute():
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            return {"clients": list(pool.map(panel_client, client_slugs()))}

    return panel_cached("clients", 15, compute)


def panel_route(method, parts, query):
    if method != "GET":
        raise AgentError(405, "METHOD_NOT_ALLOWED", "O painel só lê.")
    if parts == ["databases"]:
        return 200, panel_databases()
    if parts == ["jobs"]:
        return 200, {"jobs": panel_jobs()}
    if parts == ["clients"]:
        return 200, panel_clients()
    if len(parts) == 3 and parts[0] == "databases" and parts[2] == "tables":
        return 200, panel_tables(parts[1])
    if len(parts) in (5, 6) and parts[0] == "databases" and parts[2] == "tables":
        database, schema, table = parts[1], parts[3], parts[4]
        if len(parts) == 5:
            return 200, panel_table(database, schema, table)
        if parts[5] == "rows":
            limit = query.get("limit", ["50"])[0]
            offset = query.get("offset", ["0"])[0]
            return 200, panel_rows(
                database, schema, table, int(limit) if limit.isdigit() else 50, int(offset) if offset.isdigit() else 0
            )
    raise AgentError(404, "NOT_FOUND", "Rota inexistente.")


# ---------------------------------------------------------------- disparos agendados


def post_to_tms_json(slug, path, body, headers, timeout=55):
    """POST no TMS do cliente pelo endereco dele (o subdominio pode ter mudado). Devolve
    (status, corpo JSON ou None); status 0 quando o TMS nao respondeu."""
    cfg = settings()
    request = urllib.request.Request(
        f"https://{subdomain_of(slug)}.{cfg['CLIENT_BASE_DOMAIN']}{path}",
        method="POST",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", **headers},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
            status = response.status
    except urllib.error.HTTPError as error:
        raw = error.read()
        status = error.code
    except (urllib.error.URLError, OSError) as error:
        log(f"disparo para {slug}{path}: {scrub(error)}")
        return 0, None
    try:
        return status, json.loads(raw) if raw else None
    except ValueError:
        return status, None


def post_to_tms(slug, path, body, headers):
    return post_to_tms_json(slug, path, body, headers)[0]


def notification_tick(slug, database, now, cfg):
    """Notificacoes do cliente: regras "dado no banco" a cada 15 min e envio ao Windows quando ha
    aviso pendente (o TMS do cliente manda o Web Push)."""
    if now.minute % 15 == 0:
        try:
            psql(database, "select public.evaluate_scheduled_notification_rules();")
        except AgentError as error:
            if "does not exist" not in str(error):
                log(f"notificacoes agendadas de {slug}: {scrub(error)}")
    try:
        pending = psql(
            database,
            "select exists (select 1 from public.notifications where push_status = 'pending' "
            "and created_at > now() - interval '1 day');",
        )
    except AgentError as error:
        # Banco ainda sem a migration de notificacoes: nada a fazer, sem encher o log.
        if "does not exist" not in str(error):
            log(f"notificacoes pendentes de {slug}: {scrub(error)}")
        return
    if pending == "t":
        post_to_tms(
            slug,
            "/api/notifications/dispatch",
            {},
            {"x-frotak-push-token": cfg["FROTAK_PUSH_CRON_TOKEN"]},
        )


SMARTFLOW_SYNC_RUNNING = set()
SMARTFLOW_SYNC_LOCK = threading.Lock()


def smartflow_sync_post(slug, token):
    try:
        post_to_tms(slug, "/api/smartflow/sync", {}, {"x-smartflow-sync-token": token})
    finally:
        with SMARTFLOW_SYNC_LOCK:
            SMARTFLOW_SYNC_RUNNING.discard(slug)


def smartflow_tick(slug, database, cfg, background=True):
    """CT-e do SmartFlow (D10): chama a consulta agendada do TMS do cliente quando ha documento
    vencido. Em segundo plano, uma por cliente de cada vez, para nao atrasar os outros disparos."""
    token = cfg.get("FROTAK_PUSH_CRON_TOKEN", "")
    if not token:
        return
    try:
        due = psql(
            database,
            "select exists (select 1 from public.freight_fiscal_documents "
            "where sync_due_at is not null and sync_due_at <= now());",
        )
    except AgentError as error:
        # Banco ainda sem a migration do CT-e: nada a fazer, sem encher o log.
        if "does not exist" not in str(error):
            log(f"smartflow de {slug}: {scrub(error)}")
        return
    if due != "t":
        return
    with SMARTFLOW_SYNC_LOCK:
        if slug in SMARTFLOW_SYNC_RUNNING:
            return
        SMARTFLOW_SYNC_RUNNING.add(slug)
    if background:
        threading.Thread(target=smartflow_sync_post, args=(slug, token), daemon=True).start()
    else:
        smartflow_sync_post(slug, token)


SMARTFLOW_ALERT_EVERY_MINUTES = 5


def smartflow_alert_tick(slug, database, now):
    """Alertas do SmartFlow (D81): documento parado, encerramento parado e CIOT em contingencia
    nao dependem de chamada ao fornecedor. O banco so examina quem esta com o SmartFlow ligado."""
    if now.minute % SMARTFLOW_ALERT_EVERY_MINUTES:
        return
    try:
        psql(database, "select public.smartflow_scan_alerts();")
    except AgentError as error:
        # Banco ainda sem a migration da Onda 8: nada a fazer, sem encher o log.
        if "does not exist" not in str(error):
            log(f"alertas do smartflow de {slug}: {scrub(error)}")


def dispatch_tick(now):
    cfg = settings()
    push_time = now.hour == 11 and now.minute == 0
    for slug in client_slugs():
        if not meta_path(slug).exists():
            continue
        database = names_for(slug)["db"]
        notification_tick(slug, database, now, cfg)
        smartflow_tick(slug, database, cfg)
        smartflow_alert_tick(slug, database, now)
        try:
            active = psql(
                database,
                "select coalesce(string_agg(workspace_id::text, ','), '') from public.workspace_integrations "
                "where provider = 'sascar' and status = 'active';",
            )
        except AgentError as error:
            log(f"integracoes de {slug}: {scrub(error)}")
            continue
        for workspace in filter(None, active.split(",")):
            post_to_tms(
                slug,
                "/api/sascar/sync",
                {"workspaceId": workspace, "source": "cron"},
                {"x-sascar-sync-token": cfg["SASCAR_SYNC_TOKEN"]},
            )
        if push_time:
            post_to_tms(
                slug,
                "/api/frotak-ia/push-dispatch",
                {},
                {"x-frotak-push-token": cfg["FROTAK_PUSH_CRON_TOKEN"]},
            )


def dispatch_loop():
    while True:
        started = time.time()
        try:
            dispatch_tick(datetime.datetime.now(datetime.timezone.utc))
        except Exception as error:
            log(f"disparos: {scrub(error)}")
        time.sleep(max(1, 60 - (time.time() - started)))


# ---------------------------------------------------------------- API


class Handler(BaseHTTPRequestHandler):
    server_version = "frotak-agent"

    def log_message(self, fmt, *args):
        # Sem query string nem corpo: so metodo, caminho e resposta.
        log(f"{self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}")

    def respond(self, status, body):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length))
        except ValueError as error:
            raise AgentError(400, "INVALID_JSON", "Corpo inválido.") from error

    def raw_body(self, limit):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            raise AgentError(400, "EMPTY_BODY", "Parte vazia.")
        if length > limit:
            raise AgentError(413, "TOO_LARGE", "Parte grande demais.")
        data = bytearray()
        while len(data) < length:
            piece = self.rfile.read(min(length - len(data), 1024 * 1024))
            if not piece:
                raise AgentError(400, "TRUNCATED", "A parte chegou incompleta.")
            data.extend(piece)
        return bytes(data)

    def import_route(self, slug, method, rest):
        """/clients/<slug>/imports[/<id>[/chunk|analyze|apply]]"""
        if not rest:
            if method == "GET":
                return 200, import_view(slug)
            if method == "POST":
                return 201, start_import(slug, self.body())
            raise AgentError(404, "NOT_FOUND", "Rota inexistente.")
        import_id = rest[0]
        if not IMPORT_ID_RE.match(import_id):
            raise AgentError(400, "INVALID_IMPORT", "Importação inválida.")
        step = rest[1] if len(rest) > 1 else ""
        if method == "POST" and step == "chunk":
            query = urllib.parse.parse_qs(self.path.split("?", 1)[1]) if "?" in self.path else {}
            try:
                offset = int((query.get("offset") or ["-1"])[0])
            except ValueError:
                offset = -1
            if offset < 0:
                raise AgentError(400, "INVALID_OFFSET", "Posição inválida.")
            return 200, receive_import_chunk(slug, import_id, offset, self.raw_body(IMPORT_CHUNK_MAX))
        if method == "POST" and step == "analyze":
            return 202, analyze_import(slug, import_id)
        if method == "POST" and step == "apply":
            return 202, apply_import(slug, import_id, self.body())
        if method == "DELETE" and not step:
            return 200, discard_import(slug, import_id)
        raise AgentError(404, "NOT_FOUND", "Rota inexistente.")

    def smartflow_route(self, slug, method, rest):
        """/clients/<slug>/smartflow[/emitter | /integrations/<fornecedor>[/secrets] | /activation |
        /activate | /deactivate | /monitor?hours= | /trace?q= | /alerts/<id>/resolve]"""
        if not rest and method == "GET":
            return 200, smartflow_overview(slug)
        if rest == ["emitter"] and method == "POST":
            return 200, smartflow_save_emitter(slug, self.body())
        if rest == ["activation"] and method == "GET":
            return 200, smartflow_activation(slug)
        if rest in (["activate"], ["deactivate"]) and method == "POST":
            return 200, smartflow_switch(slug, self.body(), rest[0] == "activate")
        if rest in (["monitor"], ["trace"]) and method == "GET":
            query = urllib.parse.parse_qs(self.path.split("?", 1)[1]) if "?" in self.path else {}
            if rest[0] == "monitor":
                return 200, smartflow_monitor(slug, query)
            return 200, smartflow_trace(slug, query)
        if len(rest) == 3 and rest[0] == "alerts" and rest[2] == "resolve" and method == "POST":
            return 200, smartflow_resolve_alert(slug, rest[1], self.body())
        if len(rest) in (2, 3) and rest[0] == "integrations":
            provider = smartflow_provider(rest[1])
            if len(rest) == 2 and method == "POST":
                return 200, smartflow_save_integration(slug, provider, self.body())
            if len(rest) == 2 and method == "DELETE":
                return 200, smartflow_remove_integration(slug, provider)
            if len(rest) == 3 and rest[2] == "secrets" and method == "GET":
                return 200, smartflow_secrets(slug, provider)
        raise AgentError(404, "NOT_FOUND", "Rota inexistente.")

    def route(self):
        path = self.path.split("?")[0].rstrip("/")
        parts = path.split("/")[1:]
        method = self.command
        if path == "/clients" and method == "POST":
            return 201, create_client(self.body())
        if path == "/clients" and method == "GET":
            return 200, {"clients": client_slugs()}
        if path == "/clients/usage" and method == "GET":
            return 200, usage_all()
        if path == "/migrate" and method == "POST":
            return 200, migrate_all()
        if path == "/resolve" and method == "GET":
            query = urllib.parse.parse_qs(self.path.split("?", 1)[1]) if "?" in self.path else {}
            return 200, resolve_host((query.get("host") or [""])[0])
        if path == "/addresses/check" and method == "GET":
            query = urllib.parse.parse_qs(self.path.split("?", 1)[1]) if "?" in self.path else {}
            return 200, check_subdomain((query.get("subdomain") or [""])[0])
        if parts and parts[0] == "panel":
            query = urllib.parse.parse_qs(self.path.split("?", 1)[1]) if "?" in self.path else {}
            return panel_route(method, parts[1:], query)
        if len(parts) >= 2 and parts[0] == "clients":
            slug = validate_slug(parts[1])
            action = parts[2] if len(parts) > 2 else ""
            if method == "GET" and action == "connection":
                return 200, connection(slug)
            if method == "GET" and action == "owner":
                return 200, owner_of(slug) or {}
            if method == "POST" and action == "entitlements":
                return 200, set_entitlement(slug, self.body())
            if action == "integrations":
                provider = parts[3] if len(parts) > 3 else ""
                if method == "GET" and not provider:
                    return 200, list_integrations(slug)
                if method == "POST" and provider and len(parts) == 4:
                    return 200, save_integration(slug, provider, self.body())
                if method == "GET" and provider and len(parts) == 5 and parts[4] == "credentials":
                    return 200, integration_credentials(slug, provider)
                if method == "POST" and provider and len(parts) == 5 and parts[4] == "sync":
                    return 200, sync_integration(slug, provider)
                if method == "DELETE" and provider and len(parts) == 4:
                    return 200, remove_integration(slug, provider)
            if action == "smartflow":
                return self.smartflow_route(slug, method, parts[3:])
            if action == "imports":
                return self.import_route(slug, method, parts[3:])
            if method == "POST" and action == "notification-rules":
                return 200, set_notification_rules(slug, self.body())
            if method == "POST" and action == "notifications" and len(parts) > 3 and parts[3] == "manual":
                return 200, send_manual_notification(slug, self.body())
            if method == "POST" and action == "status":
                return 200, set_status(slug, self.body())
            if method == "POST" and action == "support-login":
                return 200, support_login(slug)
            if method == "GET" and action == "resources":
                return 200, client_resources(slug)
            if method == "GET" and action == "addresses":
                client_env(slug)
                return 200, addresses_of(slug)
            if method == "POST" and action == "subdomain":
                return 200, set_subdomain(slug, self.body())
            if method == "POST" and action == "domains":
                return 200, add_domain(slug, self.body())
            if method == "DELETE" and action == "domains":
                return 200, remove_domain(slug, self.body())
            if method == "POST" and action == "profile":
                return 200, update_profile(slug, self.body())
            if method == "POST" and action == "login-password":
                return 200, reset_login_password(slug, self.body())
            if method == "DELETE" and not action:
                if self.body().get("confirm") != slug:
                    raise AgentError(400, "CONFIRM_REQUIRED", "Confirme o cliente a apagar.")
                client_env(slug)
                remove_client(slug)
                return 200, {"ok": True}
        raise AgentError(404, "NOT_FOUND", "Rota inexistente.")

    def handle_request(self):
        token = settings().get("FROTAK_AGENT_TOKEN", "")
        sent = (self.headers.get("Authorization") or "").replace("Bearer ", "", 1)
        if self.path == "/health":
            return self.respond(200, {"ok": True})
        if not token or not hmac.compare_digest(sent, token):
            return self.respond(401, {"code": "UNAUTHORIZED", "message": "Token inválido."})
        try:
            status, body = self.route()
            self.respond(status, body)
        except AgentError as error:
            if error.status >= 500:
                log(f"{self.command} {self.path}: {scrub(error.message)}")
            self.respond(error.status, {"code": error.code, "message": error.message if error.status < 500 else "Falha no agente."})
        except Exception as error:
            log(f"{self.command} {self.path}: {scrub(error)}")
            self.respond(500, {"code": "INTERNAL", "message": "Falha no agente."})

    def do_GET(self):
        self.handle_request()

    def do_POST(self):
        self.handle_request()

    def do_DELETE(self):
        self.handle_request()


def serve():
    cfg = settings()
    threading.Thread(target=dispatch_loop, daemon=True).start()
    server = ThreadingHTTPServer((cfg["WG_DB"], PORT), Handler)
    log(f"escutando em {cfg['WG_DB']}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if command == "serve":
        serve()
    elif command == "render-kong":
        render_kong()
    elif command == "migrate":
        print(json.dumps(migrate_all(), indent=2))
    elif command == "refresh-clients":
        print(json.dumps(refresh_clients()))
    elif command == "restore-client":
        if len(sys.argv) != 5 or sys.argv[2] != sys.argv[4]:
            print("uso: frotak_agent.py restore-client CLIENTE PASTA_DO_BACKUP CLIENTE")
            sys.exit(2)
        print(json.dumps(restore_client(sys.argv[2], sys.argv[3])))
    else:
        print(__doc__)
        sys.exit(2)
