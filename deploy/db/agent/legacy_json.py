"""Exportacao de cadastros do FrotaK antigo em JSON (formato frotak-cadastros-json-v1).

A exportacao traz as tabelas de cadastro de uma empresa (veiculos, motoristas, implementos,
parceiros, plano de contas...) com os UUIDs da origem, sem senhas, sem auth.users e sem
movimento (fretes, abastecimentos, lancamentos). Este modulo a converte no SQL que o importador
(legacy_import.py) ja le: INSERT com lista de colunas em public.* e auth.users/auth.identities.

Na conversao os valores passam para o formato que o TMS atual grava:
- placa e identificador do implemento so com letras e numeros, em maiusculas;
- tipo, marca e modelo em maiusculas; "Cavalo mecanico" vira "CAVALO TRATOR";
- fleet_kind generico da origem ("truck", "trailer") vira o tipo do veiculo ou do implemento;
- telefone do motorista em +55 e so numeros, como o login do app.

Os logins (membros e motoristas com acesso) entram sem senha: a exportacao nao tem os hashes.
Ninguem entra ate a senha ser definida (motorista: "Criar acesso" no TMS, que usa a senha
inicial do app; equipe: senha temporaria definida pelo operador).

Nao acessa banco. Testes em test_legacy_json.py.
"""

import io
import json
import re
import unicodedata
import uuid

FORMAT_PREFIX = "frotak-cadastros-json"
MAX_JSON_BYTES = 256 * 1024 * 1024

# Ordem de escrita: pais antes dos filhos ajuda a ler o SQL; o importador reordena sozinho.
TABLE_ORDER = (
    "tenants",
    "workspaces",
    "workspace_roles",
    "workspace_memberships",
    "membership_roles",
    "role_permissions",
    "profiles",
)

GENERIC_FLEET_KINDS = {"truck", "trailer", "vehicle", "veiculo"}
VEHICLE_TYPE_ALIASES = {"CAVALO MECANICO": "CAVALO TRATOR"}

AUTH_INSTANCE = "00000000-0000-0000-0000-000000000000"
IDENTITY_NAMESPACE = uuid.UUID("6f1c2b9e-6a43-4c55-9a51-0e2f6b7d8c10")
# Colunas de token que o GoTrue le como texto: nulas, o login quebra.
EMPTY_TOKENS = (
    "confirmation_token",
    "recovery_token",
    "email_change_token_new",
    "email_change",
    "email_change_token_current",
    "phone_change",
    "phone_change_token",
    "reauthentication_token",
)


class CadastrosError(ValueError):
    """Arquivo JSON que nao e uma exportacao de cadastros valida."""


def is_cadastros_json(head):
    """O comeco do arquivo (bytes) e de uma exportacao frotak-cadastros-json?"""
    text = head.lstrip(b"\xef\xbb\xbf \t\r\n")
    return text[:1] == b"{" and FORMAT_PREFIX.encode() in head[:4096]


def quote_ident(name):
    return '"' + str(name).replace('"', '""') + '"'


def literal(value):
    """Valor como texto SQL: o importador carrega tudo em tabelas de texto e converte depois."""
    if value is None:
        return "NULL"
    if isinstance(value, bool):
        return "'true'" if value else "'false'"
    if isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return "'" + str(value).replace("'", "''") + "'"


# ---------------------------------------------------------------- formato atual do TMS


def _strip_accents(value):
    return "".join(
        char for char in unicodedata.normalize("NFD", value) if unicodedata.category(char) != "Mn"
    )


def _upper(value):
    if value is None:
        return None
    text = str(value).strip().upper()
    return text or None


def _alnum_upper(value):
    if value is None:
        return value
    return re.sub(r"[^A-Za-z0-9]", "", str(value)).upper()


def _digits(value):
    if value is None:
        return None
    digits = re.sub(r"[^0-9]", "", str(value))
    return digits or None


def vehicle_type(value):
    text = _upper(value)
    if text is None:
        return None
    return VEHICLE_TYPE_ALIASES.get(_strip_accents(text), text)


def _fleet_kind(kind, normalized_type, convert=lambda value: _upper(value)):
    if kind is None or not str(kind).strip() or str(kind).strip().lower() in GENERIC_FLEET_KINDS:
        return normalized_type
    return convert(kind)


def driver_phone(value):
    """Mesma regra do login do app: +55 e so numeros."""
    digits = _digits(value)
    if not digits:
        return None
    return f"+{digits}" if digits.startswith("55") else f"+55{digits}"


def normalize_vehicle(row):
    row = dict(row)
    row["plate"] = _alnum_upper(row.get("plate"))
    row["type"] = vehicle_type(row.get("type"))
    row["fleet_kind"] = _fleet_kind(row.get("fleet_kind"), row["type"], vehicle_type)
    for column in ("brand", "model"):
        if column in row:
            row[column] = _upper(row[column])
    if "renavam" in row:
        row["renavam"] = _digits(row["renavam"])
    return row


def normalize_trailer(row):
    row = dict(row)
    row["identifier"] = _alnum_upper(row.get("identifier"))
    row["type"] = _upper(row.get("type"))
    for column in ("brand", "model", "implement_type", "implement_model"):
        if column in row:
            row[column] = _upper(row[column])
    row["fleet_kind"] = _fleet_kind(row.get("fleet_kind"), row["type"])
    if "renavam" in row:
        row["renavam"] = _digits(row["renavam"])
    return row


def normalize_driver(row):
    row = dict(row)
    if row.get("phone"):
        row["phone"] = driver_phone(row["phone"])
    return row


NORMALIZERS = {
    "vehicles": normalize_vehicle,
    "trailers": normalize_trailer,
    "drivers": normalize_driver,
}


# ---------------------------------------------------------------- logins


def login_rows(tables):
    """auth.users e auth.identities de quem tinha acesso: membros e motoristas com login.

    Devolve (users, identities, ids de login sem perfil ou sem e-mail).
    """
    profiles = {row["id"]: row for row in tables.get("profiles", []) if row.get("id")}
    drivers = {
        row["auth_user_id"]: row for row in tables.get("drivers", []) if row.get("auth_user_id")
    }
    logins = set(drivers)
    logins.update(
        row["user_id"] for row in tables.get("workspace_memberships", []) if row.get("user_id")
    )
    users, identities, missing = [], [], []
    for user_id in sorted(logins):
        profile = profiles.get(user_id)
        email = (profile or {}).get("email")
        if not email:
            missing.append(user_id)
            continue
        created = profile.get("created_at")
        driver = drivers.get(user_id)
        if driver:
            metadata = {
                "full_name": driver.get("name") or profile.get("full_name"),
                "app_role": "driver",
                "phone": driver_phone(driver.get("phone")),
                "email_verified": True,
            }
        else:
            metadata = {
                "full_name": profile.get("full_name"),
                "email_verified": True,
                "must_change_password": True,
            }
        user = {
            "instance_id": AUTH_INSTANCE,
            "id": user_id,
            "aud": "authenticated",
            "role": "authenticated",
            "email": email,
            "encrypted_password": "",
            "email_confirmed_at": created,
            "raw_app_meta_data": {"provider": "email", "providers": ["email"]},
            "raw_user_meta_data": metadata,
            "created_at": created,
            "updated_at": profile.get("updated_at") or created,
            "is_sso_user": False,
            "is_anonymous": False,
        }
        user.update({column: "" for column in EMPTY_TOKENS})
        users.append(user)
        identities.append(
            {
                "id": str(uuid.uuid5(IDENTITY_NAMESPACE, user_id)),
                "user_id": user_id,
                "provider": "email",
                "provider_id": user_id,
                "identity_data": {
                    "sub": user_id,
                    "email": email,
                    "email_verified": False,
                    "phone_verified": False,
                },
                "created_at": created,
                "updated_at": created,
            }
        )
    return users, identities, missing


# ---------------------------------------------------------------- conversao


def _insert(schema, table, rows):
    columns = []
    for row in rows:
        for column in row:
            if column not in columns:
                columns.append(column)
    if not columns:
        return []
    head = f"INSERT INTO {quote_ident(schema)}.{quote_ident(table)} ({', '.join(quote_ident(c) for c in columns)}) VALUES "
    return [head + "(" + ", ".join(literal(row.get(column)) for column in columns) + ");" for row in rows]


def load_export(raw_bytes):
    try:
        export = json.loads(raw_bytes.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise CadastrosError("O arquivo JSON está corrompido ou incompleto.") from error
    if not isinstance(export, dict) or not str(export.get("formato", "")).startswith(FORMAT_PREFIX):
        raise CadastrosError("O JSON não é uma exportação de cadastros do FrotaK (frotak-cadastros-json).")
    tables = export.get("tabelas")
    if not isinstance(tables, dict) or not isinstance(tables.get("tenants"), list) or not tables["tenants"]:
        raise CadastrosError("A exportação não tem a tabela de empresas (tenants).")
    for name, rows in tables.items():
        if not re.fullmatch(r"[a-z_][a-z0-9_]*", str(name)) or not isinstance(rows, list):
            raise CadastrosError(f"Tabela inválida na exportação: {str(name)[:60]}.")
        if any(not isinstance(row, dict) for row in rows):
            raise CadastrosError(f"Linha inválida na tabela {name}.")
    return export


def to_sql(export):
    """SQL no formato que o importador le. Devolve (texto, resumo da conversao)."""
    tables = export["tabelas"]
    order = [name for name in TABLE_ORDER if name in tables]
    order += sorted(name for name in tables if name not in TABLE_ORDER)
    users, identities, missing = login_rows(tables)
    login_ids = {user["id"] for user in users}

    lines = [
        f"-- Convertido de {export.get('formato')} ({export.get('tenant') or ''}, "
        f"{export.get('data_exportacao_utc') or ''}) para o formato atual do FrotaK.",
        "SET client_encoding = 'UTF8';",
        "SET standard_conforming_strings = on;",
    ]
    lines += _insert("auth", "users", users)
    lines += _insert("auth", "identities", identities)
    changed = {}
    for name in order:
        rows = tables[name]
        normalize = NORMALIZERS.get(name)
        if normalize:
            converted = [normalize(row) for row in rows]
            changed[name] = sum(1 for before, after in zip(rows, converted) if before != after)
            rows = converted
        if name == "profiles":
            # Senha nova para todos: troca obrigatoria no primeiro acesso.
            rows = [
                dict(row, must_change_password=True) if row.get("id") in login_ids else row
                for row in rows
            ]
        lines += _insert("public", name, rows)
    summary = {
        "logins": len(users),
        "driverLogins": sum(1 for user in users if user["raw_user_meta_data"].get("app_role") == "driver"),
        "loginsWithoutEmail": len(missing),
        "normalized": {name: count for name, count in changed.items() if count},
    }
    return "\n".join(lines) + "\n", summary


def convert_file(raw):
    """Arquivo aberto em binario -> linhas de texto do SQL convertido (para transform_dump)."""
    data = raw.read(MAX_JSON_BYTES + 1)
    if len(data) > MAX_JSON_BYTES:
        raise CadastrosError("Exportação JSON grande demais (limite de 256 MB).")
    sql, _ = to_sql(load_export(data))
    return io.StringIO(sql, newline="")


if __name__ == "__main__":  # python legacy_json.py exportacao.json > exportacao.sql
    import sys

    with open(sys.argv[1], "rb") as source:
        text, info = to_sql(load_export(source.read()))
    sys.stdout.write(text)
    sys.stderr.write(json.dumps(info, ensure_ascii=False) + "\n")
