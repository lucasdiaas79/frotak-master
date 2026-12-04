"""Leitura do dump antigo e SQL da migracao, sem Postgres nem Docker.
Uso: python3 -m unittest deploy/db/agent/test_legacy_import.py"""
import gzip
import importlib.util
import io
import json
import sys
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("legacy_import", Path(__file__).parent / "legacy_import.py")
li = importlib.util.module_from_spec(spec)
sys.modules["legacy_import"] = li
spec.loader.exec_module(li)

TENANT = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"

DUMP = f"""--
-- PostgreSQL database dump
--
\\restrict abc123

SET statement_timeout = 0;
SET standard_conforming_strings = on;

CREATE FUNCTION public.tem_ponto_e_virgula() RETURNS text
    LANGUAGE plpgsql AS $_$
begin
  -- COPY public.falso (id) FROM stdin;
  return 'a;b';
end;
$_$;

COPY "public"."tenants" ("id", "slug", "legal_name", "settings") FROM stdin;
{TENANT}\tantiga\tTransportes Antiga\t{{"cor": "azul"}}
{OTHER}\toutra\tOutra Empresa\t{{}}
\\.

COPY auth.users (id, email, encrypted_password) FROM stdin;
aaaaaaaa-0000-0000-0000-000000000001\tdono@antiga.com\t$2a$10$hash
\\.

COPY storage.objects (id, name) FROM stdin;
x\tsegredo.pdf
\\.

INSERT INTO public.vehicles (id, tenant_id, plate) VALUES ('v1', '{TENANT}', 'ABC1D23');
INSERT INTO "public"."freights" ("id", "tenant_id", "notes") VALUES
\t('f1', '{TENANT}', 'linha com ; ponto e virgula'),
\t('f2', '{OTHER}', 'texto
em duas linhas'),
\t('f3', '{TENANT}', 'aspas '' simples');
INSERT INTO public.sem_colunas VALUES ('x', 1);
/* comentario de bloco; com ponto e virgula */
COPY public.drivers (id, tenant_id, name) FROM stdin;
d1\t{TENANT}\tJoao
\\.

\\unrestrict abc123
"""


def transform(text):
    out = io.StringIO()
    report = li.transform_dump(io.StringIO(text), out)
    return out.getvalue(), report


class LeituraDoDump(unittest.TestCase):
    def test_formato(self):
        self.assertEqual(li.detect_format(b"\x1f\x8b\x08\x00"), "gzip")
        self.assertEqual(li.detect_format(b"PGDMP\x01"), "custom")
        self.assertEqual(li.detect_format(b"--\n-- PostgreSQL"), "plain")
        tar = bytearray(512)
        tar[257:262] = b"ustar"
        self.assertEqual(li.detect_format(bytes(tar)), "tar")

    def test_so_dados_de_public_e_auth(self):
        sql, report = transform(DUMP)
        self.assertEqual(
            report["tables"],
            ["auth.users", "public.drivers", "public.freights", "public.sem_colunas", "public.tenants", "public.vehicles"],
        )
        self.assertEqual(report["unsupported"], ["public.sem_colunas"])
        self.assertFalse(report["truncated"])
        self.assertIn('CREATE TABLE IF NOT EXISTS legacy_data."tenants" ("id" text, "slug" text, "legal_name" text, "settings" text);', sql)
        self.assertIn('COPY legacy_auth."users" ("id", "email", "encrypted_password") FROM stdin;', sql)
        self.assertIn("aaaaaaaa-0000-0000-0000-000000000001\tdono@antiga.com\t$2a$10$hash\n", sql)
        # Estrutura, funcoes, storage e comandos do psql ficam de fora.
        self.assertNotIn("tem_ponto_e_virgula", sql)
        self.assertNotIn("falso", sql)
        self.assertNotIn("segredo.pdf", sql)
        self.assertNotIn("restrict", sql)
        self.assertNotIn("sem_colunas", sql)

    def test_insert_de_muitas_linhas_passa_inteiro(self):
        sql, _ = transform(DUMP)
        self.assertIn(
            'INSERT INTO legacy_data."freights" ("id", "tenant_id", "notes") VALUES\n'
            f"\t('f1', '{TENANT}', 'linha com ; ponto e virgula'),\n"
            f"\t('f2', '{OTHER}', 'texto\nem duas linhas'),\n"
            f"\t('f3', '{TENANT}', 'aspas '' simples');\n",
            sql,
        )
        self.assertIn(
            f"INSERT INTO legacy_data.\"vehicles\" (\"id\", \"tenant_id\", \"plate\") VALUES ('v1', '{TENANT}', 'ABC1D23');\n",
            sql,
        )
        self.assertIn(f'COPY legacy_data."drivers" ("id", "tenant_id", "name") FROM stdin;\nd1\t{TENANT}\tJoao\n\\.\n', sql)

    def test_coluna_nova_no_meio_do_dump(self):
        sql, _ = transform(
            "INSERT INTO public.a (id) VALUES ('1');\nINSERT INTO public.a (id, nome) VALUES ('2', 'x');\n"
        )
        self.assertIn('ALTER TABLE legacy_data."a" ADD COLUMN IF NOT EXISTS "nome" text;', sql)

    def test_fim_do_dump_com_comentarios_nao_e_corte(self):
        _, report = transform(
            "INSERT INTO public.a (id) VALUES\n('1');\n\n--\n-- dump complete\n--\n\n\\unrestrict x\n\n"
        )
        self.assertFalse(report["truncated"])

    def test_dump_cortado(self):
        _, report = transform("COPY public.tenants (id) FROM stdin;\n1\n2\n")
        self.assertTrue(report["truncated"])
        _, report = transform("INSERT INTO public.a (id) VALUES\n('1'),\n")
        self.assertTrue(report["truncated"])

    def test_gzip(self):
        raw = io.BytesIO(gzip.compress(DUMP.encode()))
        out = io.StringIO()
        report = li.transform_dump(li.text_lines(raw, compressed=True), out)
        self.assertIn("public.tenants", report["tables"])

    def test_aspas_em_identificador(self):
        self.assertEqual(li.split_qualified('"public"."Tabela ""X"""'), ("public", 'Tabela "X"'))
        self.assertEqual(li.split_columns('"a", B, "c,d"'), ["a", "b", "c,d"])


STAGED = {
    "tenants": ["id", "slug", "settings"],
    "workspaces": ["id", "tenant_id", "is_default", "created_at", "settings"],
    "workspace_roles": ["id", "workspace_id", "code"],
    "workspace_memberships": ["id", "workspace_id", "user_id", "is_owner"],
    "membership_roles": ["membership_id", "role_id", "workspace_id"],
    "role_permissions": ["role_id", "permission_id"],
    "vehicles": ["id", "tenant_id", "plate", "created_by"],
    "drivers": ["id", "tenant_id", "auth_user_id"],
    "shipper_carriers": ["id", "tenant_id", "shipper_id"],
    "shippers": ["id", "name"],
    "shipper_members": ["id", "shipper_id", "user_id"],
    "driver_network_profiles": ["id"],
    "workspace_modules": ["workspace_id", "tenant_id", "module_code"],
    "vehicle_positions": ["id", "tenant_id"],
    "profiles": ["id", "full_name"],
    "tabela_que_sumiu": ["id", "tenant_id"],
    "auth.users": ["id", "email", "encrypted_password"],
    "auth.identities": ["id", "user_id", "provider", "identity_data"],
}


class SeparacaoDaEmpresa(unittest.TestCase):
    def setUp(self):
        self.sql, self.picked = li.pick_sql(
            STAGED, TENANT, {"shippers": [("shipper_carriers", "shipper_id")], "driver_network_profiles": []}
        )

    def test_filtra_pela_empresa(self):
        self.assertIn(f"create table legacy_pick.\"vehicles\" as select * from legacy_data.\"vehicles\" s where s.tenant_id = '{TENANT}';", self.sql)
        self.assertIn("s.workspace_id in (select id from legacy_pick.workspaces)", self.sql)
        self.assertIn('s.id in (select "shipper_id" from legacy_pick."shipper_carriers")', self.sql)
        self.assertIn('s."shipper_id" in (select id from legacy_pick."shippers")', self.sql)

    def test_tabelas_do_central_e_posicoes_ficam_de_fora(self):
        self.assertNotIn("workspace_modules", self.picked)
        self.assertNotIn("vehicle_positions", self.picked)
        # Sem filho ligado, perfil da rede de motoristas nao entra.
        self.assertNotIn("driver_network_profiles", self.picked)

    def test_so_usuarios_com_login(self):
        self.assertIn(
            'u.id in (select "auth_user_id" from legacy_pick."drivers" union select "user_id" from legacy_pick."shipper_members" '
            'union select "user_id" from legacy_pick."workspace_memberships")',
            self.sql,
        )
        self.assertNotIn("created_by", self.sql)
        self.assertIn("i.user_id in (select id from legacy_pick_auth.users)", self.sql)
        self.assertIn('s."id" in (select id from legacy_pick_auth.users)', self.sql)
        self.assertEqual(self.picked[-1], "profiles")

    def test_aspas_no_id_da_empresa(self):
        sql, _ = li.pick_sql({"tenants": ["id"]}, "x'; drop table y; --", {})
        self.assertIn("s.id = 'x''; drop table y; --'", sql)


CATALOG = {
    "columns": {
        "workspaces": [["id", "uuid", False], ["tenant_id", "uuid", False], ["is_default", "boolean", False], ["settings", "jsonb", False]],
        "workspace_roles": [["id", "uuid", False], ["workspace_id", "uuid", False], ["code", "text", False]],
        "workspace_memberships": [["id", "uuid", False], ["workspace_id", "uuid", False], ["user_id", "uuid", False], ["is_owner", "boolean", False]],
        "membership_roles": [["membership_id", "uuid", False], ["role_id", "uuid", False], ["workspace_id", "uuid", False]],
        "role_permissions": [["role_id", "uuid", False], ["permission_id", "text", False]],
        "vehicles": [["id", "uuid", False], ["tenant_id", "uuid", False], ["plate", "text", False], ["plate_key", "text", True], ["created_by", "uuid", False]],
        "drivers": [["id", "uuid", False], ["tenant_id", "uuid", False], ["auth_user_id", "uuid", False]],
        "tenants": [["id", "uuid", False], ["settings", "jsonb", False]],
        "profiles": [["id", "uuid", False], ["full_name", "text", False]],
        "auth.users": [["id", "uuid", False], ["email", "character varying(255)", False], ["encrypted_password", "character varying(255)", False], ["confirmed_at", "timestamp with time zone", True]],
        "auth.identities": [["id", "uuid", False], ["user_id", "uuid", False], ["provider", "text", False], ["identity_data", "jsonb", False], ["email", "text", True]],
    },
    "fks": [
        ["vehicles", ["created_by"], "auth.users", ["id"], True],
        ["vehicles", ["tenant_id"], "tenants", ["id"], False],
        ["workspace_memberships", ["user_id"], "profiles", ["id"], False],
        ["membership_roles", ["membership_id", "workspace_id"], "workspace_memberships", ["id", "workspace_id"], False],
        ["membership_roles", ["role_id", "workspace_id"], "workspace_roles", ["id", "workspace_id"], False],
        ["role_permissions", ["role_id"], "workspace_roles", ["id"], False],
        ["shipper_carriers", ["shipper_id"], "shippers", ["id"], False],
    ],
    "uniques": [
        ["workspace_roles", ["workspace_id", "code"]],
        ["workspace_roles", ["id", "workspace_id"]],
        ["workspace_memberships", ["workspace_id", "user_id"]],
        ["vehicles", ["tenant_id", "plate"]],
        ["drivers", ["tenant_id", "cpf"]],
    ],
}

NEW_TENANT = "33333333-3333-3333-3333-333333333333"
NEW_WS = "44444444-4444-4444-4444-444444444444"


class CopiaParaOCliente(unittest.TestCase):
    def setUp(self):
        self.catalog = li.parse_catalog(json.dumps(CATALOG))
        self.refs = self.catalog["refs"]
        picked = ["tenants", "vehicles", "drivers", "tabela_que_sumiu", "workspaces", "workspace_roles",
                  "workspace_memberships", "membership_roles", "role_permissions", "profiles"]
        self.sql, self.skipped = li.apply_sql(picked, STAGED, self.catalog, NEW_TENANT, NEW_WS, TENANT)

    def line(self, needle):
        return next(l for l in self.sql.splitlines() if needle in l)

    def test_catalogo(self):
        self.assertEqual(self.refs[("membership_roles", "membership_id")], "workspace_memberships")
        self.assertNotIn(("membership_roles", "workspace_id"), self.refs)
        self.assertEqual(self.catalog["children"], {"shippers": [("shipper_carriers", "shipper_id")]})
        self.assertEqual(li.column_kind("membership_roles", "role_id", self.refs, ["workspace_roles"]), "workspace_roles")
        self.assertIsNone(li.column_kind("membership_roles", "role_id", self.refs))
        self.assertEqual(li.column_kind("vehicles", "created_by", self.refs), "user")
        self.assertEqual(li.column_kind("workspace_memberships", "user_id", self.refs), "user")
        self.assertIsNone(li.column_kind("vehicles", "plate", self.refs))

    def test_ordem_dos_pais(self):
        order = li.dependency_order(["membership_roles", "workspace_memberships", "workspace_roles", "role_permissions"], self.refs)
        self.assertLess(order.index("workspace_roles"), order.index("membership_roles"))
        self.assertLess(order.index("workspace_memberships"), order.index("membership_roles"))
        self.assertLess(order.index("workspace_roles"), order.index("role_permissions"))

    def test_transacao_com_triggers_desligados(self):
        self.assertTrue(self.sql.startswith("begin;\nset local session_replication_role = replica;\n"))
        self.assertIn(f"insert into _m_tenant values ('{TENANT}', '{NEW_TENANT}'::uuid);", self.sql)

    def test_area_padrao_antiga_vira_a_nova(self):
        self.assertIn(
            f"insert into _m_ws select s.id, '{NEW_WS}'::uuid from legacy_pick.workspaces s "
            "order by (s.is_default in ('t', 'true')) desc, s.created_at, s.id limit 1;",
            self.sql,
        )
        self.assertIn(f"s.id not in (select old from _m_ws where new = '{NEW_WS}'::uuid)", self.sql)
        self.assertIn(f"= '{NEW_WS}'::uuid then false else s.\"is_owner\"::boolean end", self.sql)

    def test_linha_que_ja_existe_vira_a_existente(self):
        line = self.line('insert into "_m_vehicles"')
        self.assertIn('join public."vehicles" e on e."tenant_id" = coalesce((select new from _m_tenant where old = s."tenant_id")', line)
        self.assertIn('and e."plate" = s."plate"::text', line)
        # Chave com coluna que o dump nao tem (drivers.cpf) ou com o id nao vira mapa.
        self.assertNotIn('"_m_drivers"', self.sql)
        self.assertEqual(self.sql.count('insert into "_m_workspace_roles"'), 1)
        self.assertIn("insert into _report select 'mesclados vehicles', count(*) from \"_m_vehicles\";", self.sql)
        line = self.line('insert into public."vehicles"')
        self.assertIn('not exists (select 1 from "_m_vehicles" m where m.old = s.id)', line)

    def test_colunas_e_trocas(self):
        line = self.line('insert into public."vehicles"')
        self.assertIn('("id", "tenant_id", "plate", "created_by") overriding system value', line)
        self.assertNotIn("plate_key", line)  # coluna gerada
        self.assertIn('coalesce((select new from _m_tenant where old = s."tenant_id"), s."tenant_id"::uuid)', line)
        self.assertIn('coalesce((select new from _m_user where old = s."created_by"), s."created_by"::uuid)', line)
        self.assertIn('s."plate"::text', line)
        self.assertIn("on conflict do nothing", line)

    def test_usuarios(self):
        line = self.line('insert into auth."users"')
        self.assertNotIn("confirmed_at", line)
        self.assertNotIn("overriding", line)
        self.assertIn("not exists (select 1 from auth.users e where lower(e.email) = lower(s.email))", line)
        line = self.line('insert into auth."identities"')
        self.assertNotIn('"email"', line.split(" select ")[0])
        self.assertIn("s.user_id in (select old from _m_user where new::text = old)", line)

    def test_papeis_e_membros(self):
        line = self.line('insert into "_m_workspace_roles"')
        self.assertIn('e."workspace_id" = coalesce((select new from _m_ws where old = s."workspace_id")', line)
        self.assertIn('e."code" = s."code"::text', line)
        line = self.line('insert into "_m_workspace_memberships"')
        self.assertIn('e."user_id" = coalesce((select new from _m_user where old = s."user_id")', line)
        self.assertIn('not exists (select 1 from "_m_workspace_roles" m where m.old = s.role_id)', self.line('insert into public."role_permissions"'))
        line = self.line('insert into public."membership_roles"')
        self.assertIn('"_m_workspace_memberships" where old = s."membership_id"', line)
        self.assertIn('"_m_workspace_roles" where old = s."role_id"', line)

    def test_configuracoes_somadas(self):
        self.assertIn(
            "update public.tenants t set settings = coalesce((select s.settings::jsonb from legacy_pick.tenants s limit 1), "
            f"'{{}}'::jsonb) || coalesce(t.settings, '{{}}'::jsonb) where t.id = '{NEW_TENANT}'::uuid;",
            self.sql,
        )

    def test_tabela_que_nao_existe_mais(self):
        self.assertEqual(self.skipped, ["tabela_que_sumiu"])

    def test_orfaos(self):
        targets = li.orphan_targets(self.catalog["fks"], {"vehicles", "membership_roles"})
        sql = li.orphan_sql(targets)
        self.assertIn('update public."vehicles" c set "created_by" = null where c."created_by" is not null', sql)
        self.assertIn("not exists (select 1 from auth.\"users\" p where p.\"id\" = c.\"created_by\")", sql)
        self.assertIn('delete from public."membership_roles" c where c."membership_id" is not null and c."workspace_id" is not null', sql)
        self.assertIn("'orfaos vehicles(created_by)'", sql)
        self.assertNotIn("shipper_carriers", sql)

    def test_relatorio(self):
        report = li.parse_report(
            "vehicles|3\nauth.users|0\norfaos vehicles(created_by)|2\nmesclados workspace_roles|6\nmesclados cost_centers|0\nlixo\nx|y\n"
        )
        self.assertEqual(
            report,
            {"imported": {"vehicles": 3}, "merged": {"workspace_roles": 6}, "orphans": {"vehicles(created_by)": 2}},
        )
        self.assertTrue(li.finish_sql().rstrip().endswith("commit;"))


if __name__ == "__main__":
    unittest.main()
