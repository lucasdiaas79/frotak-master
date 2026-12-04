"""Migracao de clientes do servidor antigo (banco unico) para o banco proprio do cliente.

O operador sobe pelo Central um dump SQL do banco antigo, com todas as empresas juntas. Este modulo:

1. le o dump (pg_dump em texto, .sql ou .sql.gz) e reescreve so os DADOS de public.* e
   auth.users/auth.identities em tabelas de texto num banco temporario. Estrutura, funcoes e o
   resto sao ignorados: vale dump completo ou so de dados, com COPY ou com INSERT;
2. separa as linhas da empresa escolhida (por tenant_id, area de trabalho e dependentes);
3. gera o SQL que copia essas linhas para o banco do cliente numa transacao so, trocando os ids da
   empresa e da area de trabalho antigas pelos do cliente novo.

Nao acessa banco: o agente executa o SQL gerado. Testes em test_legacy_import.py.
"""

import gzip
import io
import json
import re

STAGE = "legacy_data"
STAGE_AUTH = "legacy_auth"
PICK = "legacy_pick"
PICK_AUTH = "legacy_pick_auth"

AUTH_TABLES = {"users", "identities"}

# O Central controla essas tabelas (plano, modulos, integracoes) ou elas nao fazem sentido no
# servidor novo (posicoes de 24 h, assinaturas de push do endereco antigo, catalogos globais).
EXCLUDED_TABLES = {
    "client_databases",
    "tenant_platform_products",
    "tenant_subscriptions",
    "workspace_modules",
    "workspace_integrations",
    "workspace_integration_credentials",
    "integration_sync_state",
    "integration_locks",
    "integration_cron_settings",
    "frotak_push_subscriptions",
    "vehicle_positions",
    "notification_rules",
    "platform_users",
    "modules",
    "permissions",
    "plans",
    "plan_modules",
    "platform_products",
}

# Tabelas de acesso: pertencem a empresa pela area de trabalho.
WORKSPACE_TABLES = ("workspaces", "workspace_roles", "workspace_memberships", "membership_roles")

# Cadastros compartilhados entre transportadoras no banco antigo. Entram os ligados a empresa
# por alguma linha dela (ex.: shipper_carriers.shipper_id, driver_network_links.profile_id).
SHARED_PARENTS = ("shippers", "driver_network_profiles")

# Tabelas sem tenant_id que pertencem a empresa por outra tabela ja separada:
# (tabela, [(coluna, tabela_pai)]); todas as condicoes valem (E), sempre contra o id do pai.
DEPENDENT_TABLES = [
    ("role_permissions", [("role_id", "workspace_roles")]),
    ("shipper_members", [("shipper_id", "shippers")]),
    ("shipper_network_settings", [("shipper_id", "shippers")]),
    ("driver_network_documents", [("profile_id", "driver_network_profiles")]),
    ("shipper_driver_decisions", [("shipper_id", "shippers"), ("profile_id", "driver_network_profiles")]),
    ("shipper_driver_notes", [("shipper_id", "shippers"), ("profile_id", "driver_network_profiles")]),
]

# Quem tem login: membros das areas de trabalho, motoristas do app e usuarios do portal do
# embarcador. Outros usuarios citados (ex.: created_by de alguem da equipe antiga) nao entram;
# a referencia fica vazia.
LOGIN_COLUMNS = {
    "workspace_memberships": "user_id",
    "drivers": "auth_user_id",
    "shipper_members": "user_id",
}

# Ligadas ao usuario (separadas depois dos usuarios).
USER_TABLES = [("profiles", "id"), ("notification_preferences", "user_id")]

# Colunas de usuario que podem nao ter FK declarada para auth.users.
EXTRA_USER_COLUMNS = {
    "workspace_memberships": {"user_id", "invited_by"},
    "profiles": {"id"},
    "notification_preferences": {"user_id"},
    "shipper_members": {"user_id"},
    "drivers": {"auth_user_id"},
}

SUMMARY_TABLES = ("vehicles", "drivers", "freights", "trailers", "financial_documents", "fuel_records")

MAX_HEADER = 65536


def quote_ident(name):
    return '"' + str(name).replace('"', '""') + '"'


def quote_literal(value):
    return "'" + str(value).replace("'", "''") + "'"


# ---------------------------------------------------------------- formato do arquivo


def detect_format(head):
    """gzip, custom (pg_dump -Fc), tar (pg_dump -Ft) ou plain."""
    if head[:2] == b"\x1f\x8b":
        return "gzip"
    if head[:5] == b"PGDMP":
        return "custom"
    if len(head) >= 262 and head[257:262] == b"ustar":
        return "tar"
    return "plain"


def text_lines(raw, compressed=False):
    """Linhas de texto de um arquivo binario aberto (gzip ou nao)."""
    stream = gzip.GzipFile(fileobj=raw) if compressed else raw
    return io.TextIOWrapper(stream, encoding="utf-8", errors="replace", newline="")


# ---------------------------------------------------------------- leitura do dump

_IDENT = r'(?:"(?:[^"]|"")+"|[A-Za-z_][A-Za-z0-9_$]*)'
_NAME = rf"{_IDENT}(?:\s*\.\s*{_IDENT})?"
_QUALIFIED = re.compile(rf"^\s*({_IDENT})(?:\s*\.\s*({_IDENT}))?")
_COPY = re.compile(rf"^COPY\s+({_NAME})\s*(\((.*?)\))?\s+FROM\s+stdin", re.I | re.S)
_INSERT_HEAD = re.compile(
    rf"^INSERT\s+INTO\s+({_NAME})\s*(?:\(([^)]*)\))?\s*(?=VALUES\b|OVERRIDING\b|\()", re.I | re.S
)
_DOLLAR_TAG = re.compile(r"\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$")
_BLOCK = re.compile(r"/\*|\*/")
_SPECIAL = re.compile(r"['\";$\-/]")


def unquote_ident(name):
    name = name.strip()
    if name.startswith('"') and name.endswith('"'):
        return name[1:-1].replace('""', '"')
    return name.lower()


def split_qualified(text):
    match = _QUALIFIED.match(text)
    if not match:
        return None, None
    first, second = match.group(1), match.group(2)
    if second is None:
        return "public", unquote_ident(first)
    return unquote_ident(first), unquote_ident(second)


def split_columns(text):
    columns, current, quoted = [], [], False
    for char in text:
        if char == '"':
            quoted = not quoted
        if char == "," and not quoted:
            columns.append(unquote_ident("".join(current)))
            current = []
        else:
            current.append(char)
    if "".join(current).strip():
        columns.append(unquote_ident("".join(current)))
    return columns


def strip_leading(statement):
    """Tira comentarios, linhas em branco e comandos do psql (\\connect, \\restrict) do inicio."""
    text = statement.lstrip()
    while True:
        if text.startswith("--") or text.startswith("\\"):
            newline = text.find("\n")
            text = "" if newline < 0 else text[newline + 1 :].lstrip()
        elif text.startswith("/*"):
            end = text.find("*/")
            text = "" if end < 0 else text[end + 2 :].lstrip()
        else:
            return text


class StatementScanner:
    """Acha o fim dos comandos SQL respeitando aspas, identificadores, dollar quotes e comentarios."""

    def __init__(self):
        self.mode = "normal"  # normal, squote, dquote, dollar, block
        self.tag = ""
        self.depth = 0

    def ends(self, line):
        """Posicoes dos ';' que fecham comandos nesta linha."""
        found = []
        i, n = 0, len(line)
        while i < n:
            if self.mode == "normal":
                match = _SPECIAL.search(line, i)
                if not match:
                    break
                i = match.start()
                char = line[i]
                if char == "'":
                    self.mode = "squote"
                elif char == '"':
                    self.mode = "dquote"
                elif char == "$":
                    tag = _DOLLAR_TAG.match(line, i)
                    if tag:
                        self.mode, self.tag = "dollar", tag.group(0)
                        i += len(self.tag)
                        continue
                elif char == "-" and line.startswith("--", i):
                    break
                elif char == "/" and line.startswith("/*", i):
                    self.mode, self.depth = "block", 1
                    i += 2
                    continue
                elif char == ";":
                    found.append(i)
                i += 1
            elif self.mode in ("squote", "dquote"):
                quote = "'" if self.mode == "squote" else '"'
                end = line.find(quote, i)
                if end < 0:
                    break
                if line.startswith(quote * 2, end):
                    i = end + 2
                    continue
                self.mode = "normal"
                i = end + 1
            elif self.mode == "dollar":
                end = line.find(self.tag, i)
                if end < 0:
                    break
                self.mode = "normal"
                i = end + len(self.tag)
            else:
                match = _BLOCK.search(line, i)
                if not match:
                    break
                self.depth += 1 if match.group(0) == "/*" else -1
                i = match.end()
                if self.depth == 0:
                    self.mode = "normal"
        return found


class DumpTransformer:
    """Le o dump linha a linha e escreve o script de carga do banco temporario.

    Memoria constante: COPY e INSERT com muitas linhas passam direto, sem juntar o comando inteiro.
    """

    def __init__(self, out):
        self.out = out
        self.scanner = StatementScanner()
        self.buffer = []
        self.buffered = 0
        self.copy_target = None  # None: fora de COPY; False: COPY ignorado; str: tabela de destino
        self.streaming = None  # None; "write": INSERT copiado; "skip": INSERT de tabela ignorada
        self.columns = {}  # tabela de destino -> colunas criadas
        self.tables = set()
        self.unsupported = set()
        out.write(
            "SET client_encoding = 'UTF8';\nSET standard_conforming_strings = on;\n"
            f"CREATE SCHEMA IF NOT EXISTS {STAGE};\nCREATE SCHEMA IF NOT EXISTS {STAGE_AUTH};\n"
        )

    def _target(self, schema, table):
        if schema == "public":
            return f"{STAGE}.{quote_ident(table)}"
        if schema == "auth" and table in AUTH_TABLES:
            return f"{STAGE_AUTH}.{quote_ident(table)}"
        return None

    def _ensure_table(self, target, columns):
        known = self.columns.get(target)
        if known is None:
            self.columns[target] = list(columns)
            body = ", ".join(f"{quote_ident(column)} text" for column in columns)
            self.out.write(f"CREATE TABLE IF NOT EXISTS {target} ({body});\n")
            return
        for column in columns:
            if column not in known:
                known.append(column)
                self.out.write(f"ALTER TABLE {target} ADD COLUMN IF NOT EXISTS {quote_ident(column)} text;\n")

    def feed(self, line):
        if self.copy_target is not None:
            if line.rstrip("\r\n") == "\\.":
                if self.copy_target:
                    self.out.write("\\.\n")
                self.copy_target = None
            elif self.copy_target:
                self.out.write(line if line.endswith("\n") else line + "\n")
            return
        if self.streaming is None and not self.buffered and line.lstrip().startswith(("\\", "--")):
            return  # entre comandos: comentario ou comando do psql (\connect, \restrict)
        position = 0
        for end in self.scanner.ends(line):
            piece = line[position : end + 1]
            position = end + 1
            if self.streaming:
                if self.streaming == "write":
                    self.out.write(piece + "\n")
                self.streaming = None
                continue
            self.buffer.append(piece)
            statement = "".join(self.buffer)
            self.buffer, self.buffered = [], 0
            self._statement(statement)
            if self.copy_target is not None:
                return  # o resto da linha nao conta: os dados do COPY comecam na proxima
        rest = line[position:]
        if not rest:
            return
        if self.streaming:
            if self.streaming == "write":
                self.out.write(rest)
            return
        if not rest.strip() and not self.buffered:
            return
        self.buffer.append(rest)
        self.buffered += len(rest)
        if self.buffered <= MAX_HEADER:
            self._maybe_stream()

    def _maybe_stream(self):
        """INSERT longo: troca o cabecalho e passa as linhas seguintes direto."""
        text = strip_leading("".join(self.buffer))
        if text[:7].upper() != "INSERT ":
            return
        match = _INSERT_HEAD.match(text)
        if not match:
            return
        schema, table = split_qualified(match.group(1))
        target = self._target(schema, table)
        self.buffer, self.buffered = [], 0
        if not target:
            self.streaming = "skip"
            return
        self.tables.add(f"{schema}.{table}")
        if match.group(2) is None:
            self.unsupported.add(f"{schema}.{table}")
            self.streaming = "skip"
            return
        columns = split_columns(match.group(2))
        self._ensure_table(target, columns)
        self.out.write(f"INSERT INTO {target} ({', '.join(quote_ident(c) for c in columns)}) {text[match.end():]}")
        self.streaming = "write"

    def _statement(self, statement):
        text = strip_leading(statement)
        head = text[:7].upper()
        if head.startswith("COPY "):
            match = _COPY.match(text)
            if not match:
                return
            schema, table = split_qualified(match.group(1))
            target = self._target(schema, table)
            if not target:
                self.copy_target = False
                return
            self.tables.add(f"{schema}.{table}")
            if not match.group(3):
                self.unsupported.add(f"{schema}.{table}")
                self.copy_target = False
                return
            columns = split_columns(match.group(3))
            self._ensure_table(target, columns)
            self.out.write(f"COPY {target} ({', '.join(quote_ident(c) for c in columns)}) FROM stdin;\n")
            self.copy_target = target
            return
        if head == "INSERT ":
            match = _INSERT_HEAD.match(text)
            if not match:
                return
            schema, table = split_qualified(match.group(1))
            target = self._target(schema, table)
            if not target:
                return
            self.tables.add(f"{schema}.{table}")
            if match.group(2) is None:
                # Sem lista de colunas, a ordem das colunas do banco antigo nao e conhecida.
                self.unsupported.add(f"{schema}.{table}")
                return
            columns = split_columns(match.group(2))
            self._ensure_table(target, columns)
            self.out.write(
                f"INSERT INTO {target} ({', '.join(quote_ident(c) for c in columns)}) {text[match.end():].rstrip()}\n"
            )

    def finish(self):
        return {
            "tables": sorted(self.tables),
            "unsupported": sorted(self.unsupported),
            "truncated": bool(strip_leading("".join(self.buffer)).strip())
            or self.copy_target is not None
            or self.streaming is not None,
        }


def transform_dump(lines, out):
    transformer = DumpTransformer(out)
    for line in lines:
        transformer.feed(line)
    return transformer.finish()


# ---------------------------------------------------------------- analise (banco temporario)


def staged_columns_sql(stage=STAGE, stage_auth=STAGE_AUTH):
    return (
        "select coalesce(json_object_agg(t, cols), '{}') from ("
        f"select case when table_schema = {quote_literal(stage_auth)} then 'auth.' || table_name "
        "else table_name::text end t, "
        "json_agg(column_name::text order by ordinal_position) cols "
        f"from information_schema.columns where table_schema in ({quote_literal(stage)}, {quote_literal(stage_auth)}) "
        "group by table_schema, table_name) x;"
    )


def _stage_ref(table):
    if table.startswith("auth."):
        return f"{STAGE_AUTH}.{quote_ident(table[5:])}"
    return f"{STAGE}.{quote_ident(table)}"


def row_counts_sql(staged):
    parts = [f"select {quote_literal(table)} t, count(*) n from {_stage_ref(table)}" for table in sorted(staged)]
    if not parts:
        return "select '{}';"
    return f"select coalesce(json_object_agg(t, n), '{{}}') from ({' union all '.join(parts)}) x;"


def tenants_summary_sql(staged):
    """Empresas encontradas no dump, com contagens. Roda no banco temporario."""
    if "id" not in staged.get("tenants", []):
        return "select '[]';"
    counts = []
    for table in SUMMARY_TABLES:
        if "tenant_id" in staged.get(table, []):
            counts.append(
                f"{quote_literal(table)}, (select count(*) from {STAGE}.{quote_ident(table)} x where x.tenant_id = t.id)"
            )
    users = "0"
    memberships = staged.get("workspace_memberships", [])
    if "user_id" in memberships and "workspace_id" in memberships and "tenant_id" in staged.get("workspaces", []):
        users = (
            f"(select count(distinct m.user_id) from {STAGE}.workspace_memberships m "
            f"join {STAGE}.workspaces w on w.id = m.workspace_id where w.tenant_id = t.id)"
        )
    counts_json = f"json_build_object({', '.join(counts)})" if counts else "'{}'::json"
    return f"""
select coalesce(json_agg(x order by lower(x.name)), '[]') from (
  select t.id,
         nullif(to_jsonb(t)->>'slug', '') as slug,
         coalesce(nullif(to_jsonb(t)->>'trade_name', ''), nullif(to_jsonb(t)->>'legal_name', ''), t.id) as name,
         nullif(to_jsonb(t)->>'cnpj', '') as cnpj,
         nullif(to_jsonb(t)->>'status', '') as status,
         {counts_json} as counts,
         {users} as users
  from {STAGE}.tenants t
  where t.id is not null
) x;
"""


# ---------------------------------------------------------------- separacao da empresa


def pick_sql(staged, legacy_tenant_id, shared_children):
    """Copia para legacy_pick so as linhas da empresa escolhida. Roda no banco temporario.

    staged: {tabela: [colunas]} de legacy_data e {"auth.users": [...], "auth.identities": [...]}.
    shared_children: {tabela_compartilhada: [(tabela_filha, coluna)]} das FKs do banco do cliente.
    Devolve (sql, tabelas separadas na ordem em que foram criadas).
    """
    tenant = quote_literal(legacy_tenant_id)
    lines = [
        f"drop schema if exists {PICK} cascade;",
        f"drop schema if exists {PICK_AUTH} cascade;",
        f"create schema {PICK};",
        f"create schema {PICK_AUTH};",
    ]
    picked = []

    def create(table, where):
        lines.append(
            f"create table {PICK}.{quote_ident(table)} as select * from {STAGE}.{quote_ident(table)} s where {where};"
        )
        picked.append(table)

    def has(table, column):
        return column in staged.get(table, [])

    if has("tenants", "id"):
        create("tenants", f"s.id = {tenant}")
    for table in sorted(t for t in staged if not t.startswith("auth.")):
        if table in EXCLUDED_TABLES or table == "tenants" or table in WORKSPACE_TABLES:
            continue
        if has(table, "tenant_id"):
            create(table, f"s.tenant_id = {tenant}")
    if has("workspaces", "tenant_id"):
        create("workspaces", f"s.tenant_id = {tenant}")
        for table in WORKSPACE_TABLES[1:]:
            if has(table, "workspace_id"):
                create(table, f"s.workspace_id in (select id from {PICK}.workspaces)")

    for parent in SHARED_PARENTS:
        if not has(parent, "id") or parent in picked:
            continue
        sources = [
            f"select {quote_ident(column)} from {PICK}.{quote_ident(child)}"
            for child, column in sorted(shared_children.get(parent, []))
            if child in picked and has(child, column)
        ]
        if sources:
            create(parent, f"s.id in ({' union '.join(sources)})")

    for table, conditions in DEPENDENT_TABLES:
        if table in picked or table in EXCLUDED_TABLES:
            continue
        if not all(has(table, column) and parent in picked for column, parent in conditions):
            continue
        create(
            table,
            " and ".join(
                f"s.{quote_ident(column)} in (select id from {PICK}.{quote_ident(parent)})"
                for column, parent in conditions
            ),
        )

    if has("auth.users", "id"):
        refs = [
            f"select {quote_ident(column)} from {PICK}.{quote_ident(table)}"
            for table, column in sorted(LOGIN_COLUMNS.items())
            if table in picked and has(table, column)
        ]
        source = " union ".join(refs) if refs else "select null::text where false"
        lines.append(
            f"create table {PICK_AUTH}.users as select * from {STAGE_AUTH}.users u where u.id in ({source});"
        )
        if has("auth.identities", "user_id"):
            lines.append(
                f"create table {PICK_AUTH}.identities as select * from {STAGE_AUTH}.identities i "
                f"where i.user_id in (select id from {PICK_AUTH}.users);"
            )
        for table, column in USER_TABLES:
            if has(table, column) and table not in picked and table not in EXCLUDED_TABLES:
                create(table, f"s.{quote_ident(column)} in (select id from {PICK_AUTH}.users)")
    return "\n".join(lines) + "\n", picked


# ---------------------------------------------------------------- copia para o banco do cliente


def column_kind(table, column, refs, mapped=()):
    """Que troca de id a coluna precisa. refs: {(tabela, coluna): tabela_pai} das FKs do cliente;
    mapped: tabelas com mapa de linhas que ja existiam no cliente novo."""
    target = refs.get((table, column))
    if column == "tenant_id" or target == "tenants":
        return "tenant"
    if column == "workspace_id" or target == "workspaces":
        return "workspace"
    if target in ("auth.users", "profiles") or column in EXTRA_USER_COLUMNS.get(table, set()):
        return "user"
    if target in mapped:
        return target
    return None


_MAPS = {"tenant": "_m_tenant", "workspace": "_m_ws", "user": "_m_user"}


def map_name(table):
    return quote_ident(f"_m_{table}")


def _expr(table, column, kind, target_type, new_workspace):
    source = f"s.{quote_ident(column)}"
    if kind:
        name = _MAPS.get(kind) or map_name(kind)
        return f"coalesce((select new from {name} where old = {source}), {source}::uuid)"
    if table == "workspace_memberships" and column == "is_owner":
        # A area de trabalho padrao ja tem o dono do cliente novo; quem vem do antigo entra como membro.
        return (
            f"case when coalesce((select new from _m_ws where old = s.workspace_id), s.workspace_id::uuid) "
            f"= {quote_literal(new_workspace)}::uuid then false else {source}::boolean end"
        )
    return f"{source}::{target_type}"


def _target_name(table):
    if table.startswith("auth."):
        return f"auth.{quote_ident(table[5:])}"
    return f"public.{quote_ident(table)}"


def dependency_order(tables, refs):
    """Pais antes dos filhos (para montar os mapas); ciclos ficam em ordem alfabetica."""
    pending = sorted(tables)
    parents = {
        table: {parent for (child, _), parent in refs.items() if child == table and parent in tables and parent != table}
        for table in pending
    }
    ordered, done = [], set()
    while pending:
        ready = [table for table in pending if parents[table] <= done] or pending[:1]
        for table in ready:
            ordered.append(table)
            done.add(table)
            pending.remove(table)
    return ordered


def unique_keys(table, catalog, source_columns):
    """Chaves unicas do cliente que o dump tambem tem (sem o id, sem expressao, sem filtro)."""
    keys = []
    for columns in catalog["uniques"].get(table, []):
        if "id" in columns or not all(column in source_columns for column in columns):
            continue
        keys.append(columns)
    return keys


def apply_sql(picked, staged, catalog, new_tenant, new_workspace, legacy_tenant):
    """Comeco da transacao de copia para o banco do cliente (abre com begin; finish_sql fecha).

    picked: tabelas em legacy_pick; staged: {tabela: [colunas]} de legacy_pick e "auth.users"/
    "auth.identities" de legacy_pick_auth; catalog: parse_catalog do banco do cliente.
    Linha antiga que bate numa chave unica com uma que o cliente novo ja tem (papeis padrao, plano
    de contas, centros de custo, o proprio dono) nao entra: quem apontava para ela passa a apontar
    para a existente. Devolve (sql, tabelas do dump que nao existem no sistema novo).
    """
    target_columns, refs = catalog["columns"], catalog["refs"]
    ws = quote_literal(new_workspace)
    lines = [
        "begin;",
        "set local session_replication_role = replica;",
        "create temp table _m_tenant (old text primary key, new uuid) on commit drop;",
        f"insert into _m_tenant values ({quote_literal(legacy_tenant)}, {quote_literal(new_tenant)}::uuid);",
        "create temp table _m_ws (old text primary key, new uuid) on commit drop;",
        "create temp table _m_user (old text primary key, new uuid) on commit drop;",
        "create temp table _report (tabela text, linhas bigint) on commit drop;",
    ]
    if "workspaces" in picked:
        columns = staged.get("workspaces", [])
        order = "(s.is_default in ('t', 'true')) desc, " if "is_default" in columns else ""
        order += "s.created_at, " if "created_at" in columns else ""
        lines.append(
            f"insert into _m_ws select s.id, {ws}::uuid from {PICK}.workspaces s order by {order}s.id limit 1;"
        )
        lines.append(f"insert into _m_ws select s.id, s.id::uuid from {PICK}.workspaces s on conflict do nothing;")
    has_users = "auth.users" in staged
    if has_users:
        lines.append(
            "insert into _m_user select u.id, coalesce((select e.id from auth.users e "
            "where lower(e.email) = lower(u.email) limit 1), u.id::uuid) "
            f"from {PICK_AUTH}.users u where u.id is not null on conflict do nothing;"
        )

    # Mapas das linhas que ja existem no cliente novo, pais antes dos filhos.
    mapped = []
    for table in dependency_order([t for t in picked if t not in ("tenants", "workspaces")], refs):
        source_columns = staged.get(table, [])
        if "id" not in source_columns or table not in target_columns:
            continue
        types = {name: type_name for name, type_name, _ in target_columns[table]}
        if "id" not in types:
            continue
        keys = unique_keys(table, catalog, source_columns)
        if not keys:
            continue
        name = map_name(table)
        lines.append(f"create temp table {name} (old text primary key, new uuid) on commit drop;")
        for key in keys:
            match = " and ".join(
                f"e.{quote_ident(column)} = "
                + _expr(table, column, column_kind(table, column, refs, mapped), types[column], new_workspace)
                for column in key
            )
            lines.append(
                f"insert into {name} select s.id, e.id from {PICK}.{quote_ident(table)} s "
                f"join public.{quote_ident(table)} e on {match} where s.id is not null on conflict do nothing;"
            )
        lines.append(f"insert into _report select {quote_literal('mesclados ' + table)}, count(*) from {name};")
        mapped.append(table)

    skipped = []

    def insert(table, source, where="true"):
        source_columns = staged.get(table, [])
        if table not in target_columns:
            skipped.append(table)
            return
        columns = [
            (name, type_name)
            for name, type_name, generated in target_columns[table]
            if not generated and name in source_columns
        ]
        if not columns:
            skipped.append(table)
            return
        short = table.split(".")[-1]
        names = ", ".join(quote_ident(name) for name, _ in columns)
        exprs = ", ".join(
            _expr(short, name, column_kind(short, name, refs, mapped), type_name, new_workspace)
            for name, type_name in columns
        )
        if short in mapped:
            where += f" and not exists (select 1 from {map_name(short)} m where m.old = s.id)"
        overriding = "" if table.startswith("auth.") else " overriding system value"
        lines.append(
            f"with ins as (insert into {_target_name(table)} ({names}){overriding} select {exprs} from {source} s "
            f"where {where} on conflict do nothing returning 1) "
            f"insert into _report select {quote_literal(table)}, count(*) from ins;"
        )

    if has_users:
        insert(
            "auth.users",
            f"{PICK_AUTH}.users",
            "not exists (select 1 from auth.users e where lower(e.email) = lower(s.email))",
        )
        if "auth.identities" in staged:
            insert(
                "auth.identities",
                f"{PICK_AUTH}.identities",
                "s.user_id in (select old from _m_user where new::text = old)",
            )

    for table, key in (("tenants", new_tenant), ("workspaces", new_workspace)):
        if table in picked and "settings" in staged.get(table, []) and table in target_columns:
            source = (
                f"(select s.settings::jsonb from {PICK}.tenants s limit 1)"
                if table == "tenants"
                else f"(select s.settings::jsonb from {PICK}.workspaces s join _m_ws m on m.old = s.id "
                f"where m.new = {ws}::uuid limit 1)"
            )
            lines.append(
                f"update public.{table} t set settings = coalesce({source}, '{{}}'::jsonb) "
                f"|| coalesce(t.settings, '{{}}'::jsonb) where t.id = {quote_literal(key)}::uuid;"
            )

    for table in picked:
        if table == "tenants":
            continue
        where = "true"
        if table == "workspaces":
            where = f"s.id not in (select old from _m_ws where new = {ws}::uuid)"
        elif table == "role_permissions" and "workspace_roles" in mapped:
            # Papeis padrao do cliente novo ficam como estao; so papeis proprios do antigo trazem permissoes.
            where = f"not exists (select 1 from {map_name('workspace_roles')} m where m.old = s.role_id)"
        insert(table, f"{PICK}.{quote_ident(table)}", where)

    return "\n".join(lines) + "\n", sorted(set(skipped))


def orphan_sql(foreign_keys):
    """Resolve linhas que ficaram apontando para o que nao veio (FKs nao conferidas na copia).

    foreign_keys: [(tabela, [colunas], tabela_pai, [colunas_pai], anulavel)], nomes ja qualificados.
    Referencia anulavel fica vazia; obrigatoria apaga a linha. Repete ate nao sobrar nada (uma
    linha apagada pode deixar outras orfas).
    """
    steps = []
    for table, columns, parent, parent_columns, nullable in foreign_keys:
        filled = " and ".join(f"c.{quote_ident(column)} is not null" for column in columns)
        match = " and ".join(f"p.{quote_ident(pc)} = c.{quote_ident(cc)}" for cc, pc in zip(columns, parent_columns))
        label = quote_literal(f"orfaos {table.replace('public.', '').replace(chr(34), '')}({','.join(columns)})")
        missing = f"{filled} and not exists (select 1 from {parent} p where {match})"
        if nullable:
            assign = ", ".join(f"{quote_ident(column)} = null" for column in columns)
            action = f"update {table} c set {assign} where {missing} returning 1"
        else:
            action = f"delete from {table} c where {missing} returning 1"
        steps.append(
            f"    with x as ({action}) select count(*) into n from x;\n"
            f"    if n > 0 then changed := changed + n; insert into _report values ({label}, n); end if;"
        )
    body = "\n".join(steps) or "    null;"
    return (
        "do $$\ndeclare n bigint; changed bigint; pass int := 0;\nbegin\n"
        "  loop\n    changed := 0;\n    pass := pass + 1;\n"
        f"{body}\n"
        "    exit when changed = 0 or pass >= 10;\n  end loop;\nend $$;\n"
    )


SEQUENCES_SQL = """
do $$
declare r record; m bigint;
begin
  for r in
    select s.oid::regclass as seq, t.oid::regclass as tbl, a.attname
    from pg_class s
    join pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
    join pg_class t on t.oid = d.refobjid
    join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
    join pg_namespace n on n.oid = t.relnamespace
    where s.relkind = 'S' and n.nspname = 'public'
  loop
    execute format('select max(%I)::bigint from %s', r.attname, r.tbl) into m;
    if m is not null then
      perform setval(r.seq, m, true);
    end if;
  end loop;
end $$;
"""


def finish_sql():
    return (
        SEQUENCES_SQL
        + f"drop schema if exists {PICK} cascade;\ndrop schema if exists {PICK_AUTH} cascade;\n"
        + "select tabela || '|' || linhas from _report;\ncommit;\n"
    )


# ---------------------------------------------------------------- catalogo do banco do cliente

CATALOG_SQL = r"""
select json_build_object(
  'columns', (
    select coalesce(json_object_agg(t, cols), '{}') from (
      select case when n.nspname = 'public' then c.relname::text else n.nspname || '.' || c.relname end t,
             json_agg(json_build_array(a.attname, format_type(a.atttypid, a.atttypmod), a.attgenerated <> '')
                      order by a.attnum) cols
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
      where c.relkind in ('r', 'p') and not c.relispartition
        and (n.nspname = 'public' or (n.nspname = 'auth' and c.relname in ('users', 'identities')))
      group by 1
    ) x
  ),
  'fks', (
    select coalesce(json_agg(json_build_array(child, cols, parent, pcols, nullable)), '[]') from (
      select ch.relname::text as child,
             (select json_agg(a.attname order by k.i) from unnest(c.conkey) with ordinality k(num, i)
               join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num) as cols,
             case when pn.nspname = 'public' then pa.relname::text else pn.nspname || '.' || pa.relname end as parent,
             (select json_agg(a.attname order by k.i) from unnest(c.confkey) with ordinality k(num, i)
               join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.num) as pcols,
             (select bool_and(not a.attnotnull) from pg_attribute a
               where a.attrelid = c.conrelid and a.attnum = any(c.conkey)) as nullable
      from pg_constraint c
      join pg_class ch on ch.oid = c.conrelid
      join pg_namespace cn on cn.oid = ch.relnamespace
      join pg_class pa on pa.oid = c.confrelid
      join pg_namespace pn on pn.oid = pa.relnamespace
      where c.contype = 'f' and cn.nspname = 'public' and not ch.relispartition
    ) f
  ),
  'uniques', (
    select coalesce(json_agg(json_build_array(t, cols)), '[]') from (
      select c.relname::text as t,
             (select json_agg(a.attname order by k.i) from unnest(i.indkey::smallint[]) with ordinality k(num, i)
               join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.num) as cols
      from pg_index i
      join pg_class c on c.oid = i.indrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and i.indisunique and not i.indisprimary
        and i.indpred is null and i.indexprs is null
    ) u
  )
);
"""


def parse_catalog(raw):
    """Saida do CATALOG_SQL: colunas, refs (coluna -> tabela pai), fks, filhos das tabelas
    compartilhadas e chaves unicas por tabela."""
    data = json.loads(raw)
    columns = {
        table: [(c[0], c[1], bool(c[2])) for c in cols] for table, cols in (data.get("columns") or {}).items()
    }
    refs, children, fks, uniques = {}, {}, [], {}
    for child, cols, parent, parent_cols, nullable in data.get("fks") or []:
        fks.append((child, cols, parent, parent_cols, bool(nullable)))
        for column, parent_column in zip(cols, parent_cols):
            if parent_column == "id":
                refs[(child, column)] = parent
        if len(cols) == 1 and parent_cols == ["id"] and parent in SHARED_PARENTS:
            children.setdefault(parent, []).append((child, cols[0]))
    for table, cols in data.get("uniques") or []:
        if cols and cols not in uniques.setdefault(table, []):
            uniques[table].append(cols)
    return {"columns": columns, "refs": refs, "fks": fks, "children": children, "uniques": uniques}


def orphan_targets(fks, picked):
    """FKs a conferir: as das tabelas copiadas, com o nome qualificado para o SQL."""
    return [
        (_target_name(child), cols, _target_name(parent), parent_cols, nullable)
        for child, cols, parent, parent_cols, nullable in fks
        if child in picked
    ]


def parse_report(output):
    """Linhas "tabela|n" do relatorio em {"imported", "merged", "orphans"}, sem zeros."""
    groups = {"imported": {}, "merged": {}, "orphans": {}}
    prefixes = (("orfaos ", "orphans"), ("mesclados ", "merged"))
    for row in output.splitlines():
        if "|" not in row:
            continue
        name, count = row.rsplit("|", 1)
        try:
            value = int(count)
        except ValueError:
            continue
        group = "imported"
        for prefix, key in prefixes:
            if name.startswith(prefix):
                name, group = name[len(prefix) :], key
        if value:
            groups[group][name] = groups[group].get(name, 0) + value
    return {key: dict(sorted(values.items())) for key, values in groups.items()}


def to_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
