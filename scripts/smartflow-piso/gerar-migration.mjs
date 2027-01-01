#!/usr/bin/env node
// Gera a migration de uma versao oficial do piso minimo da ANTT a partir do texto do ato (D57,
// D84). Nenhum coeficiente e digitado: todos saem do HTML do ANTTlegis guardado em fontes/, que
// precisa bater com o SHA-256 da versao. O gerador confere as tabelas (12 tipos de carga, eixos,
// CCD e CC juntos, tabela repetida igual) e os valores de conferencia da versao antes de escrever.
//
// Uso:
//   node scripts/smartflow-piso/gerar-migration.mjs scripts/smartflow-piso/versoes/<ID>.json
//   node scripts/smartflow-piso/gerar-migration.mjs <versao.json> --conferir   # so compara
//
// Nova tabela da ANTT: baixe o texto do ato para fontes/ (sem mexer no arquivo), crie a versao em
// versoes/ com o SHA-256, a vigencia, a norma e as conferencias, e gere a migration.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { decodeHtml, flattenCoefficients, parseAnnex, TABLES } from "./anexo.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, "../..");

const sqlText = (value) => `'${String(value).replace(/'/g, "''")}'`;

function isoDate(value, field) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${field} precisa ser uma data AAAA-MM-DD.`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new Error(`${field} não é uma data válida: ${value}.`);
  }
  return date;
}

function dayBefore(value) {
  const date = isoDate(value, "vigenciaInicio");
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/** Confere os campos da versao com as mesmas regras da tabela do banco. */
export function checkVersion(version) {
  if (!/^[A-Za-z0-9._-]{3,60}$/.test(version.id ?? ""))
    throw new Error("id fora do padrão da tabela.");
  if (version.situacao !== "oficial")
    throw new Error("O gerador só grava versão oficial (a de teste fica no teste).");
  for (const [field, min, max] of [
    ["norma", 3, 200],
    ["fonte", 3, 500],
  ]) {
    const length = typeof version[field] === "string" ? version[field].length : 0;
    if (length < min || length > max)
      throw new Error(`${field} precisa ter de ${min} a ${max} caracteres.`);
  }
  if (typeof version.observacao !== "string" || version.observacao.length > 1000) {
    throw new Error("observacao precisa ter até 1000 caracteres.");
  }
  isoDate(version.vigenciaInicio, "vigenciaInicio");
  isoDate(version.publicadoEm, "publicadoEm");
  if (version.publicadoEm > version.vigenciaInicio)
    throw new Error("publicadoEm depois da vigência.");
  const factor = version.parametros?.retornoVazioFator;
  if (typeof factor !== "number" || !(factor > 0 && factor <= 1)) {
    throw new Error("parametros.retornoVazioFator precisa ser um número entre 0 e 1.");
  }
  if (!/^supabase\/migrations\/\d{12}_[a-z0-9_]+\.sql$/.test(version.migration ?? "")) {
    throw new Error("migration precisa ser supabase/migrations/<numero>_<nome>.sql.");
  }
  if (!Array.isArray(version.conferencias) || version.conferencias.length < 2) {
    throw new Error("A versão precisa de pelo menos duas conferências de valores.");
  }
}

/** Confere os valores esperados (e as celulas que precisam estar vazias) na tabela lida. */
export function checkExpected(version, rows) {
  const find = (item) =>
    rows.find(
      (row) =>
        row.tabela === item.tabela && row.tipoCarga === item.tipoCarga && row.eixos === item.eixos,
    );
  for (const item of version.conferencias) {
    const row = find(item);
    const label = `Conferência ${item.tabela}/${item.tipoCarga}/${item.eixos} eixos (${item.origem})`;
    if (!row) throw new Error(`${label}: a célula está vazia no texto.`);
    if (item.ccd !== undefined && row.ccd !== item.ccd)
      throw new Error(`${label}: CCD ${row.ccd}, esperado ${item.ccd}.`);
    if (item.cc !== undefined && row.cc !== item.cc)
      throw new Error(`${label}: CC ${row.cc}, esperado ${item.cc}.`);
  }
  for (const item of version.ausentes ?? []) {
    if (find(item))
      throw new Error(
        `${item.tabela}/${item.tipoCarga}/${item.eixos} eixos deveria estar vazia (${item.origem}).`,
      );
  }
}

/** Impressao digital dos coeficientes, igual a que a migration calcula no banco. */
export function coefficientsDigest(rows) {
  const text = rows
    .map((row) => `${row.tabela}|${row.tipoCarga}|${row.eixos}|${row.ccd}|${row.cc}`)
    .join(";");
  return crypto.createHash("md5").update(text).digest("hex");
}

/** Le e confere o texto oficial e devolve a migration (texto SQL) e o resumo. */
export function buildMigration(version, html, versionFile) {
  checkVersion(version);
  const sha = crypto.createHash("sha256").update(html).digest("hex");
  if (sha !== version.textoOficial?.sha256) {
    throw new Error(
      `O texto oficial mudou: SHA-256 ${sha}, a versão espera ${version.textoOficial?.sha256}.`,
    );
  }
  const annex = parseAnnex(decodeHtml(html));
  const rows = flattenCoefficients(annex);
  checkExpected(version, rows);
  const counts = Object.fromEntries(
    TABLES.map((table) => [table, rows.filter((row) => row.tabela === table).length]),
  );
  const digest = coefficientsDigest(rows);
  const id = sqlText(version.id);
  const start = version.vigenciaInicio;
  const official = version.textoOficial;

  const lines = [
    `-- Piso minimo da ANTT: versao oficial ${version.id} (D57, D84).`,
    "-- GERADO por scripts/smartflow-piso/gerar-migration.mjs; nao editar a mao. Para corrigir, ajuste",
    `-- ${versionFile} ou o texto oficial e gere de novo (--conferir compara com este arquivo).`,
    `-- Texto oficial: scripts/smartflow-piso/${official.arquivo}`,
    `--   SHA-256 ${sha}, baixado do ANTTlegis em ${official.baixadoEm}.`,
    `-- Vigencia a partir de ${start}. Tabelas ${TABLES.map((table) => `${table} ${counts[table]}`).join(", ")}: ${rows.length} coeficientes.`,
    annex.repeated.length > 0
      ? `-- O texto repete a tabela ${annex.repeated.join(", ")}; as copias sao identicas e entram uma vez.`
      : "-- Nenhuma tabela repetida no texto.",
    "-- Celula vazia no anexo e composicao que a ANTT nao usa para aquele tipo de carga: fica sem linha",
    "-- e o TMS pede a confirmacao do operador (sem_tabela).",
    "",
    "begin;",
    "",
    "-- A versao oficial anterior vale ate a vespera desta.",
    "update public.smartflow_piso_versions",
    `set vigencia_fim = date '${dayBefore(start)}'`,
    `where situacao = 'oficial' and id <> ${id} and vigencia_inicio < date '${start}'`,
    `  and (vigencia_fim is null or vigencia_fim >= date '${start}');`,
    "",
    "insert into public.smartflow_piso_versions",
    "  (id, norma, situacao, vigencia_inicio, vigencia_fim, fonte, publicado_em, parametros, observacao)",
    "values (",
    `  ${id},`,
    `  ${sqlText(version.norma)},`,
    `  'oficial', date '${start}', null,`,
    `  ${sqlText(version.fonte)},`,
    `  date '${version.publicadoEm}',`,
    `  ${sqlText(JSON.stringify(version.parametros))}::jsonb,`,
    `  ${sqlText(version.observacao)}`,
    ")",
    "on conflict (id) do nothing;",
    "",
    "insert into public.smartflow_piso_coefficients (version_id, tabela, tipo_carga, eixos, ccd, cc) values",
    rows
      .map((row, index) => {
        const end = index === rows.length - 1 ? "" : ",";
        return `  (${id}, '${row.tabela}', ${row.tipoCarga}, ${row.eixos}, ${row.ccd}, ${row.cc})${end}`;
      })
      .join("\n"),
    "on conflict (version_id, tabela, tipo_carga, eixos) do nothing;",
    "",
    "-- Confere o que ficou gravado: se ja existia uma versao com este id e outros valores, para aqui.",
    "do $$",
    "declare",
    "  v_count integer;",
    "  v_digest text;",
    "begin",
    "  if not exists (",
    "    select 1 from public.smartflow_piso_versions",
    `    where id = ${id} and situacao = 'oficial' and vigencia_inicio = date '${start}'`,
    `      and (parametros ->> 'retornoVazioFator')::numeric = ${version.parametros.retornoVazioFator}`,
    "  ) then",
    `    raise exception 'SMARTFLOW_PISO_VERSAO_DIVERGENTE: ${version.id}';`,
    "  end if;",
    "  select count(*), md5(string_agg(format('%s|%s|%s|%s|%s', tabela, tipo_carga, eixos, ccd, cc), ';'",
    "      order by tabela, tipo_carga, eixos))",
    "    into v_count, v_digest",
    `    from public.smartflow_piso_coefficients where version_id = ${id};`,
    `  if v_count <> ${rows.length} or v_digest <> '${digest}' then`,
    `    raise exception 'SMARTFLOW_PISO_TABELA_DIVERGENTE: ${version.id} tem % coeficientes (md5 %)', v_count, v_digest;`,
    "  end if;",
    "end;",
    "$$;",
    "",
    "commit;",
    "",
  ];
  return {
    sql: lines.join("\n"),
    counts,
    total: rows.length,
    digest,
    repeated: annex.repeated,
    rows,
  };
}

/** Le a versao e o texto oficial do disco. */
export function loadVersion(versionPath) {
  const absolute = path.resolve(versionPath);
  const version = JSON.parse(fs.readFileSync(absolute, "utf8"));
  const html = fs.readFileSync(
    path.resolve(path.dirname(absolute), "..", version.textoOficial.arquivo),
  );
  const versionFile = path.relative(repoRoot, absolute).split(path.sep).join("/");
  return { version, html, versionFile };
}

function main(argv) {
  const args = argv.filter((arg) => !arg.startsWith("--"));
  const check = argv.includes("--conferir");
  if (args.length !== 1) {
    console.error(
      "Uso: node scripts/smartflow-piso/gerar-migration.mjs <versao.json> [--conferir]",
    );
    process.exit(2);
  }
  const { version, html, versionFile } = loadVersion(args[0]);
  const result = buildMigration(version, html, versionFile);
  const target = path.resolve(repoRoot, version.migration);
  const summary = `${version.id}: ${Object.entries(result.counts)
    .map(([table, count]) => `${table} ${count}`)
    .join(", ")} (${result.total} coeficientes, md5 ${result.digest})`;
  if (check) {
    const current = fs.existsSync(target)
      ? fs.readFileSync(target, "utf8").replace(/\r\n/g, "\n")
      : null;
    if (current !== result.sql) {
      console.error(
        `${version.migration} não bate com o texto oficial. Gere de novo sem --conferir.`,
      );
      process.exit(1);
    }
    console.log(`OK ${summary}: ${version.migration} confere.`);
    return;
  }
  fs.writeFileSync(target, result.sql, "utf8");
  console.log(`Gerado ${version.migration}: ${summary}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`Erro: ${error.message}`);
    process.exit(1);
  }
}
