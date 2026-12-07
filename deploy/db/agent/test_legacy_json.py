"""Exportacao de cadastros em JSON -> SQL do importador, sem Postgres nem Docker.
Uso: python3 -m unittest deploy/db/agent/test_legacy_json.py"""
import importlib.util
import io
import json
import sys
import unittest
from pathlib import Path


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).parent / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


li = load("legacy_import")
lj = load("legacy_json")

TENANT = "11111111-1111-1111-1111-111111111111"
WS = "22222222-2222-2222-2222-222222222222"
OWNER = "33333333-3333-3333-3333-333333333333"
DRIVER_USER = "44444444-4444-4444-4444-444444444444"
NO_EMAIL = "55555555-5555-5555-5555-555555555555"
CREATED = "2026-09-29T12:56:36.832746+00:00"


def export():
    return {
        "formato": "frotak-cadastros-json-v1",
        "tenant_id": TENANT,
        "tenant": "jo-transportes",
        "data_exportacao_utc": "2026-12-03",
        "contagens": {},
        "tabelas": {
            "tenants": [{"id": TENANT, "slug": "jo", "legal_name": "JO", "settings": {"maxVehicles": 50}}],
            "workspaces": [{"id": WS, "tenant_id": TENANT, "is_default": True, "settings": {}}],
            "workspace_memberships": [
                {"id": "m1", "workspace_id": WS, "user_id": OWNER, "is_owner": True, "status": "active"},
                {"id": "m2", "workspace_id": WS, "user_id": NO_EMAIL, "is_owner": False, "status": "active"},
            ],
            "profiles": [
                {"id": OWNER, "email": "admin@jo.com.br", "full_name": "Admin", "must_change_password": False, "created_at": CREATED},
                {"id": DRIVER_USER, "email": "5579999990000@driver.frotak.local", "full_name": "Ze", "must_change_password": False, "created_at": CREATED},
                {"id": NO_EMAIL, "email": None, "full_name": "Sem e-mail", "must_change_password": False, "created_at": CREATED},
            ],
            "drivers": [
                {"id": "d1", "tenant_id": TENANT, "name": "JOSE D'AVILA", "phone": "(79) 99999-0000", "auth_user_id": DRIVER_USER},
                {"id": "d2", "tenant_id": TENANT, "name": "SEM LOGIN", "phone": None, "auth_user_id": None},
            ],
            "vehicles": [
                {"id": "v1", "tenant_id": TENANT, "plate": "oep-4660", "type": "Cavalo mecânico", "fleet_kind": "truck", "brand": "Volvo", "model": "fh 540", "renavam": "0123.456"},
                {"id": "v2", "tenant_id": TENANT, "plate": "ABC1D23", "type": "Truck", "fleet_kind": "truck", "brand": None, "model": None},
                {"id": "v3", "tenant_id": TENANT, "plate": "QMH9996", "type": "CAVALO TRATOR", "fleet_kind": "CAVALO TRATOR", "brand": "DAF", "model": "XF"},
            ],
            "trailers": [
                {"id": "t1", "tenant_id": TENANT, "identifier": "FQX-5878", "type": "Sider", "fleet_kind": "trailer", "implement_type": "Sider", "implement_model": "sr fg", "brand": "Randon"},
                {"id": "t2", "tenant_id": TENANT, "identifier": "QKQ5838", "type": "CACAMBA", "fleet_kind": None, "implement_type": "IMPLEMENTO", "brand": "RANDON"},
                {"id": "t3", "tenant_id": TENANT, "identifier": "NVL5290", "type": "BASCULANTE", "fleet_kind": "BASCULANTE", "implement_type": "BASCULANTE"},
            ],
            "vehicle_fuel_profiles": [],
        },
    }


def raw(data):
    return json.dumps(data, ensure_ascii=False).encode("utf-8")


class Deteccao(unittest.TestCase):
    def test_reconhece_a_exportacao_e_recusa_sql(self):
        self.assertTrue(lj.is_cadastros_json(raw(export())[:512]))
        self.assertTrue(lj.is_cadastros_json(b"\xef\xbb\xbf\n" + raw(export())[:512]))
        self.assertFalse(lj.is_cadastros_json(b"--\n-- PostgreSQL database dump\n"))
        self.assertFalse(lj.is_cadastros_json(b'{"outro": "json"}'))

    def test_arquivo_invalido_tem_mensagem_clara(self):
        with self.assertRaisesRegex(lj.CadastrosError, "corrompido"):
            lj.load_export(b'{"formato": "frotak-cadastros-json-v1", "tabelas": {')
        with self.assertRaisesRegex(lj.CadastrosError, "frotak-cadastros-json"):
            lj.load_export(b'{"formato": "planilha"}')
        sem_empresa = export()
        sem_empresa["tabelas"]["tenants"] = []
        with self.assertRaisesRegex(lj.CadastrosError, "empresas"):
            lj.load_export(raw(sem_empresa))
        nome_ruim = export()
        nome_ruim["tabelas"]['x"; drop table y; --'] = []
        with self.assertRaisesRegex(lj.CadastrosError, "Tabela inválida"):
            lj.load_export(raw(nome_ruim))


class FormatoAtual(unittest.TestCase):
    def test_veiculos_no_formato_que_o_tms_grava(self):
        v1, v2, v3 = (lj.normalize_vehicle(row) for row in export()["tabelas"]["vehicles"])
        self.assertEqual((v1["plate"], v1["type"], v1["fleet_kind"]), ("OEP4660", "CAVALO TRATOR", "CAVALO TRATOR"))
        self.assertEqual((v1["brand"], v1["model"], v1["renavam"]), ("VOLVO", "FH 540", "0123456"))
        self.assertEqual((v2["type"], v2["fleet_kind"], v2["brand"]), ("TRUCK", "TRUCK", None))
        self.assertEqual((v3["type"], v3["fleet_kind"]), ("CAVALO TRATOR", "CAVALO TRATOR"))

    def test_implementos_no_formato_que_o_tms_grava(self):
        t1, t2, t3 = (lj.normalize_trailer(row) for row in export()["tabelas"]["trailers"])
        self.assertEqual(
            (t1["identifier"], t1["type"], t1["fleet_kind"], t1["implement_type"], t1["implement_model"], t1["brand"]),
            ("FQX5878", "SIDER", "SIDER", "SIDER", "SR FG", "RANDON"),
        )
        self.assertEqual((t2["fleet_kind"], t2["implement_type"]), ("CACAMBA", "IMPLEMENTO"))
        self.assertEqual(t3["fleet_kind"], "BASCULANTE")

    def test_telefone_do_motorista_como_o_login_do_app(self):
        self.assertEqual(lj.driver_phone("(79) 99999-0000"), "+5579999990000")
        self.assertEqual(lj.driver_phone("+55 79 99999-0000"), "+5579999990000")
        self.assertIsNone(lj.driver_phone(""))


class Logins(unittest.TestCase):
    def test_membros_e_motoristas_viram_login_sem_senha(self):
        users, identities, missing = lj.login_rows(export()["tabelas"])
        by_id = {user["id"]: user for user in users}
        self.assertEqual(set(by_id), {OWNER, DRIVER_USER})
        self.assertEqual(missing, [NO_EMAIL])
        driver = by_id[DRIVER_USER]
        self.assertEqual(driver["encrypted_password"], "")
        self.assertEqual(driver["raw_user_meta_data"]["app_role"], "driver")
        self.assertEqual(driver["raw_user_meta_data"]["phone"], "+5579999990000")
        self.assertTrue(by_id[OWNER]["raw_user_meta_data"]["must_change_password"])
        for column in lj.EMPTY_TOKENS:
            self.assertEqual(driver[column], "")
        self.assertEqual({identity["user_id"] for identity in identities}, {OWNER, DRIVER_USER})
        again, _, _ = lj.login_rows(export()["tabelas"])
        self.assertEqual(identities, lj.login_rows(export()["tabelas"])[1])
        self.assertEqual(users, again)


class SqlDoImportador(unittest.TestCase):
    def test_sql_passa_pelo_leitor_do_importador(self):
        sql, summary = lj.to_sql(lj.load_export(raw(export())))
        self.assertEqual(summary["logins"], 2)
        self.assertEqual(summary["driverLogins"], 1)
        self.assertEqual(summary["loginsWithoutEmail"], 1)
        self.assertEqual(summary["normalized"], {"vehicles": 2, "trailers": 2, "drivers": 1})
        self.assertIn("'JOSE D''AVILA'", sql)
        self.assertNotIn("vehicle_fuel_profiles", sql)

        out = io.StringIO()
        report = li.transform_dump(lj.convert_file(io.BytesIO(raw(export()))), out)
        staged = out.getvalue()
        self.assertFalse(report["truncated"])
        self.assertEqual(report["unsupported"], [])
        for table in ("legacy_data.\"vehicles\"", "legacy_data.\"profiles\"", "legacy_auth.\"users\"", "legacy_auth.\"identities\""):
            self.assertIn(f"CREATE TABLE IF NOT EXISTS {table}", staged)
        self.assertIn("'OEP4660'", staged)
        self.assertIn("'{\"maxVehicles\":50}'", staged)
        # Todo login ganha troca de senha no primeiro acesso; perfil sem login fica como veio.
        profiles = [line for line in staged.splitlines() if line.startswith('INSERT INTO legacy_data."profiles"')]
        self.assertEqual(sum("'true'" in line for line in profiles), 2)

    def test_arquivo_grande_demais(self):
        original = lj.MAX_JSON_BYTES
        lj.MAX_JSON_BYTES = 10
        try:
            with self.assertRaisesRegex(lj.CadastrosError, "grande demais"):
                lj.convert_file(io.BytesIO(raw(export())))
        finally:
            lj.MAX_JSON_BYTES = original


if __name__ == "__main__":
    unittest.main()
