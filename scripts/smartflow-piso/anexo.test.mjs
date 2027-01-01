// Testes do gerador da tabela oficial do piso (D84): leitura do anexo, travas contra texto fora do
// formato e a migration guardada no repositorio igual a que o texto oficial gera.
// node --test scripts/smartflow-piso/anexo.test.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import {
  AXLES,
  CARGO_TYPES,
  decodeHtml,
  flattenCoefficients,
  htmlText,
  parseAnnex,
} from "./anexo.mjs";
import { buildMigration, coefficientsDigest, loadVersion, repoRoot } from "./gerar-migration.mjs";

const versionPath = path.join(repoRoot, "scripts/smartflow-piso/versoes/ANTT-SUROC-22-2026.json");

const TITLES = {
  A: "TABELA A - TRANSPORTE RODOVI&Aacute;RIO DE CARGA LOTA&Ccedil;&Atilde;O",
  B: "TABELA B - TRANSPORTE RODOVI&Aacute;RIO DE CARGA LOTA&Ccedil;&Atilde;O APENAS DA UNIDADE DE TRA&Ccedil;&Atilde;O",
  C: "TABELA C - TRANSPORTE RODOVI&Aacute;RIO DE CARGA LOTA&Ccedil;&Atilde;O DE ALTO DESEMPENHO",
  D: "TABELA D - ALTO DESEMPENHO APENAS DA UNIDADE DE TRA&Ccedil;&Atilde;O",
};

const NAMES_HTML = CARGO_TYPES.map((name) =>
  name.replace("ó", "&oacute;").replace("í", "&iacute;"),
);

const td = (value) => `<td colspan="1" rowspan="1"><p>${value}</p></td>`;
const tr = (cells) => `<tr>${cells.map(td).join("")}</tr>`;

/** Valores de exemplo: CCD e CC por tabela, tipo e eixo (o tipo 4 nao usa 2 eixos). */
function sampleValues(table, cargo, axlesIndex) {
  if (cargo === 4 && axlesIndex === 0) return ["", ""];
  const base = { A: 4, B: 5, C: 3, D: 4 }[table];
  const ccd = (base + cargo / 10 + axlesIndex / 100).toFixed(4).replace(".", ",");
  const cc = (400 + cargo * 10 + axlesIndex).toFixed(2).replace(".", ",");
  return [ccd, cc];
}

/** Anexo sintetico no mesmo formato do ANTTlegis (A pelo nome; B a D com numero e nome). */
function sampleAnnex({ tables = ["A", "B", "C", "D"], mutate = () => {} } = {}) {
  const parts = ["<html><body><p>Art. 1&ordm; Reajusta os coeficientes.</p>"];
  for (const table of tables) {
    const numbered = table !== "A";
    const lead = numbered ? ["&nbsp;"] : [];
    const rows = [
      "<tr></tr>",
      tr([
        ...lead,
        numbered ? "#Tipo de carga" : "Tipo de carga",
        "Coeficiente de custo",
        "unidade",
        "N&uacute;mero de eixos",
      ]),
      tr([...lead, "&nbsp;", "&nbsp;", "&nbsp;", ...AXLES.map(String)]),
    ];
    const data = [];
    CARGO_TYPES.forEach((_, index) => {
      const cargo = index + 1;
      const values = AXLES.map((__, axlesIndex) => sampleValues(table, cargo, axlesIndex));
      const label = numbered ? [String(cargo), NAMES_HTML[index]] : [NAMES_HTML[index]];
      const blank = numbered ? ["&nbsp;", "&nbsp;"] : ["&nbsp;"];
      data.push([...label, "Deslocamento (CCD)", "R$/km", ...values.map((pair) => pair[0])]);
      data.push([...blank, "Carga e descarga (CC)", "R$", ...values.map((pair) => pair[1])]);
    });
    mutate(table, data);
    parts.push(`<p>${TITLES[table]}</p><br><table><tbody>${rows.join("")}</tbody></table>`);
    parts.push(`<br><table><tbody><tr></tr>${data.map(tr).join("")}</tbody></table>`);
    parts.push(
      "<p>Nota: As c&eacute;lulas sem valores de coeficiente de custos n&atilde;o se aplicam.</p>",
    );
  }
  parts.push("</body></html>");
  return parts.join("\n");
}

test("le as quatro tabelas, os 12 tipos e deixa fora as celulas vazias", () => {
  const annex = parseAnnex(sampleAnnex());
  const rows = flattenCoefficients(annex);
  assert.equal(rows.length, 4 * (12 * 7 - 1));
  assert.deepEqual(annex.repeated, []);
  assert.deepEqual(rows[0], { tabela: "A", tipoCarga: 1, eixos: 2, ccd: "4.1000", cc: "410.00" });
  assert.equal(
    rows.find((row) => row.tabela === "B" && row.tipoCarga === 4 && row.eixos === 2),
    undefined,
  );
  assert.deepEqual(
    rows.find((row) => row.tabela === "C" && row.tipoCarga === 12 && row.eixos === 9),
    { tabela: "C", tipoCarga: 12, eixos: 9, ccd: "4.2600", cc: "526.00" },
  );
  assert.equal(annex.tables.B[6].nome, "Perigosa (granel sólido)");
});

test("numero com milhar vira o valor do banco", () => {
  const html = sampleAnnex({
    mutate: (table, data) => {
      if (table === "A") data[1][3] = "1.067,06";
    },
  });
  const row = flattenCoefficients(parseAnnex(html))[0];
  assert.equal(row.cc, "1067.06");
});

test("tabela repetida e identica entra uma vez; diferente para o gerador", () => {
  const twice = sampleAnnex({ tables: ["A", "B", "C", "D", "D"] });
  const annex = parseAnnex(twice);
  assert.deepEqual(annex.repeated, ["D"]);
  assert.equal(flattenCoefficients(annex).length, 4 * 83);
  let copy = 0;
  const different = sampleAnnex({
    tables: ["A", "B", "C", "D", "D"],
    mutate: (table, data) => {
      if (table === "D" && ++copy === 2) data[0][4] = "9,9999";
    },
  });
  assert.throws(() => parseAnnex(different), /Tabela D aparece duas vezes/);
});

test("trava quando o texto sai do formato", () => {
  const cases = [
    [
      "CC vazio com CCD preenchido",
      (table, data) => {
        if (table === "A") data[1][3] = "";
      },
      /CCD e o CC precisam vir juntos/,
    ],
    [
      "tipos de carga fora de ordem",
      (table, data) => {
        if (table === "A") [data[0][0], data[2][0]] = [data[2][0], data[0][0]];
      },
      /o tipo 1 deveria ser "Granel sólido"/,
    ],
    [
      "numero do tipo trocado",
      (table, data) => {
        if (table === "B") data[2][0] = "7";
      },
      /Tabela B: o tipo 2/,
    ],
    [
      "casas decimais erradas",
      (table, data) => {
        if (table === "C") data[0][4] = "3,10";
      },
      /4 casas decimais/,
    ],
    [
      "texto no lugar do numero",
      (table, data) => {
        if (table === "A") data[0][3] = "4.1056";
      },
      /formato brasileiro/,
    ],
    [
      "coluna a menos",
      (table, data) => {
        if (table === "D") data[0].pop();
      },
      /esperava 7 colunas/,
    ],
    [
      "tipo sem a linha de CC",
      (table, data) => {
        if (table === "A") data.splice(1, 1);
      },
      /linha de CC fora do lugar|não tem a linha de CC/,
    ],
    [
      "tipo a mais",
      (table, data) => {
        if (table === "A")
          data.push([
            "Outra carga",
            "Deslocamento (CCD)",
            "R$/km",
            "1,0000",
            "",
            "",
            "",
            "",
            "",
            "",
          ]);
      },
      /mais de 12 tipos/,
    ],
  ];
  for (const [label, mutate, error] of cases) {
    assert.throws(() => parseAnnex(sampleAnnex({ mutate })), error, label);
  }
  assert.throws(
    () => parseAnnex(sampleAnnex({ tables: ["A", "B", "C"] })),
    /Esperava as tabelas A, B, C, D/,
  );
  assert.throws(() => parseAnnex(sampleAnnex({ tables: ["A", "C", "B", "D"] })), /nessa ordem/);
  assert.throws(() => htmlText("Carga &euro;"), /Entidade HTML desconhecida/);
});

test("le o arquivo em ISO-8859-1 mesmo com a pagina dizendo utf-8", () => {
  const latin = Buffer.from('<meta charset="utf-8"><p>Este texto n\u00e3o substitui</p>', "latin1");
  assert.match(decodeHtml(latin), /não substitui/);
  const utf8 = Buffer.from("<p>Este texto não substitui</p>", "utf8");
  assert.match(decodeHtml(utf8), /não substitui/);
});

test("a migration guardada e a que o texto oficial gera (sem edicao a mao)", () => {
  const { version, html, versionFile } = loadVersion(versionPath);
  const result = buildMigration(version, html, versionFile);
  const stored = fs
    .readFileSync(path.join(repoRoot, version.migration), "utf8")
    .replace(/\r\n/g, "\n");
  assert.equal(stored, result.sql);
  assert.deepEqual(result.counts, { A: 78, B: 58, C: 78, D: 58 });
  assert.deepEqual(result.repeated, ["D"]);
  assert.equal(result.digest, coefficientsDigest(result.rows));
  assert.match(result.sql, /'\{"retornoVazioFator":0\.92,"precoDieselS10":7\.33\}'::jsonb/);
});

test("a versao oficial confere os valores e o SHA-256 do texto", () => {
  const { version, html, versionFile } = loadVersion(versionPath);
  const changed = Buffer.from(html);
  changed[changed.length - 2] ^= 1;
  assert.throws(() => buildMigration(version, changed, versionFile), /O texto oficial mudou/);
  const wrong = structuredClone(version);
  wrong.conferencias[0].ccd = "5.2178";
  assert.throws(() => buildMigration(wrong, html, versionFile), /CCD 5\.2177, esperado 5\.2178/);
  const filled = structuredClone(version);
  filled.ausentes.push({ tabela: "A", tipoCarga: 1, eixos: 2, origem: "teste" });
  assert.throws(() => buildMigration(filled, html, versionFile), /deveria estar vazia/);
  const testVersion = structuredClone(version);
  testVersion.situacao = "teste";
  assert.throws(() => buildMigration(testVersion, html, versionFile), /só grava versão oficial/);
  const noFactor = structuredClone(version);
  delete noFactor.parametros.retornoVazioFator;
  assert.throws(() => buildMigration(noFactor, html, versionFile), /retornoVazioFator/);
});
