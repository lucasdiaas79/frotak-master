// Leitura do Anexo das tabelas do piso minimo da ANTT (Resolucao 5.867/2020, Anexo II, e as
// portarias da SUROC que reajustam os coeficientes), como o ANTTlegis publica o texto do ato.
// Funcoes puras: recebem o HTML do ato e devolvem os coeficientes por tabela (A a D), tipo de
// carga (1 a 12, a mesma tabela da ANTT do CIOT) e eixos (2, 3, 4, 5, 6, 7 e 9). Qualquer coisa
// fora do formato esperado para o gerador com erro: nenhum numero e adivinhado.

export const AXLES = [2, 3, 4, 5, 6, 7, 9];

export const TABLES = ["A", "B", "C", "D"];

/** Tipos de carga da ANTT, na ordem do codigo (1 a 12). */
export const CARGO_TYPES = [
  "Granel sólido",
  "Granel líquido",
  "Frigorificada ou Aquecida",
  "Conteinerizada",
  "Carga Geral",
  "Neogranel",
  "Perigosa (granel sólido)",
  "Perigosa (granel líquido)",
  "Perigosa (frigorificada ou aquecida)",
  "Perigosa (conteinerizada)",
  "Perigosa (carga geral)",
  "Carga Granel Pressurizada",
];

const ENTITIES = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  ordm: "º",
  ordf: "ª",
  deg: "°",
  sect: "§",
  aacute: "á",
  Aacute: "Á",
  agrave: "à",
  Agrave: "À",
  acirc: "â",
  Acirc: "Â",
  atilde: "ã",
  Atilde: "Ã",
  eacute: "é",
  Eacute: "É",
  ecirc: "ê",
  Ecirc: "Ê",
  iacute: "í",
  Iacute: "Í",
  oacute: "ó",
  Oacute: "Ó",
  ocirc: "ô",
  Ocirc: "Ô",
  otilde: "õ",
  Otilde: "Õ",
  uacute: "ú",
  Uacute: "Ú",
  uuml: "ü",
  Uuml: "Ü",
  ccedil: "ç",
  Ccedil: "Ç",
  ndash: "–",
  mdash: "—",
};

/** Texto de um trecho de HTML: sem tags, com as entidades resolvidas e os espacos juntos. */
export function htmlText(fragment) {
  return fragment
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&([a-zA-Z]+);/g, (match, name) => {
      if (!(name in ENTITIES)) throw new Error(`Entidade HTML desconhecida no texto: ${match}`);
      return ENTITIES[name];
    })
    .replace(/[\s\u00a0]+/g, " ")
    .trim();
}

/** Nome para comparar: sem acento, minusculo e com um espaco entre as palavras. */
export function nameKey(value) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Decodifica o arquivo baixado. O ANTTlegis declara utf-8 na pagina, mas serve o texto em
 * ISO-8859-1: vale UTF-8 so quando o arquivo inteiro e UTF-8 valido.
 */
export function decodeHtml(buffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return Buffer.from(buffer).toString("latin1");
  }
}

/**
 * Numero no formato brasileiro ("1.067,06"). Celula vazia devolve null (a nota da ANTT diz que a
 * celula sem valor e composicao que nao se usa para aquele tipo de carga).
 */
export function parseBrazilianNumber(value, decimals, where) {
  if (value === "" || value === "-") return null;
  const match = /^(\d{1,3}(?:\.\d{3})*|\d+),(\d+)$/.exec(value);
  if (!match) throw new Error(`${where}: "${value}" não é um número no formato brasileiro.`);
  if (match[2].length !== decimals) {
    throw new Error(`${where}: "${value}" deveria ter ${decimals} casas decimais.`);
  }
  const text = `${match[1].replace(/\./g, "")}.${match[2]}`;
  return { text, value: Number(text) };
}

const COEFFICIENT_LABELS = {
  ccd: "deslocamento (ccd)",
  cc: "carga e descarga (cc)",
};

const UNITS = { ccd: "r$/km", cc: "r$" };

const DECIMALS = { ccd: 4, cc: 2 };

/** Linhas do anexo na ordem do documento: titulos "TABELA X - ..." e linhas de tabela. */
function annexTokens(html) {
  const tokens = [];
  const pattern = /<p(?:\s[^>]*)?>([\s\S]*?)<\/p>|<tr(?:\s[^>]*)?>([\s\S]*?)<\/tr>/gi;
  for (const match of html.matchAll(pattern)) {
    if (match[1] !== undefined) {
      const text = htmlText(match[1]);
      const title = /^TABELA ([A-Z]) - (.+)$/.exec(text);
      if (title) tokens.push({ kind: "title", table: title[1], title: text });
      continue;
    }
    const cells = [...match[2].matchAll(/<t[dh](?:\s[^>]*)?>([\s\S]*?)<\/t[dh]>/gi)].map((cell) =>
      htmlText(cell[1]),
    );
    if (cells.length > 0) tokens.push({ kind: "row", cells });
  }
  return tokens;
}

/** Le uma tabela (as linhas depois do titulo) e devolve os 12 tipos de carga com os eixos. */
function parseTable(table, rows) {
  const where = `Tabela ${table}`;
  let axlesSeen = false;
  let current = null;
  const cargos = [];
  for (const cells of rows) {
    const keys = cells.map(nameKey);
    if (!axlesSeen) {
      if (keys.some((key) => key.includes("tipo de carga"))) continue;
      const tail = keys.slice(-AXLES.length);
      if (tail.join(",") !== AXLES.join(",")) {
        throw new Error(
          `${where}: esperava a linha dos eixos (${AXLES.join(", ")}), veio ${JSON.stringify(cells)}.`,
        );
      }
      axlesSeen = true;
      continue;
    }
    const kind = Object.entries(COEFFICIENT_LABELS).find(([, label]) => keys.includes(label))?.[0];
    if (!kind) throw new Error(`${where}: linha sem CCD nem CC: ${JSON.stringify(cells)}.`);
    const at = keys.indexOf(COEFFICIENT_LABELS[kind]);
    if (keys[at + 1] !== UNITS[kind]) {
      throw new Error(
        `${where}: a unidade de ${kind.toUpperCase()} deveria ser ${UNITS[kind]}: ${JSON.stringify(cells)}.`,
      );
    }
    const values = cells.slice(at + 2);
    if (values.length !== AXLES.length) {
      throw new Error(
        `${where}: esperava ${AXLES.length} colunas de eixos, veio ${values.length}: ${JSON.stringify(cells)}.`,
      );
    }
    const label = cells.slice(0, at).filter((cell) => cell !== "");
    if (kind === "ccd") {
      const code = cargos.length + 1;
      const expected = CARGO_TYPES[code - 1];
      if (!expected) throw new Error(`${where}: há mais de ${CARGO_TYPES.length} tipos de carga.`);
      const name = label[label.length - 1] ?? "";
      const number = label.length > 1 ? label[0] : null;
      if (nameKey(name) !== nameKey(expected) || (number !== null && number !== String(code))) {
        throw new Error(
          `${where}: o tipo ${code} deveria ser "${expected}", veio ${JSON.stringify(label)}.`,
        );
      }
      current = { tipoCarga: code, nome: expected, ccd: values, cc: null };
      cargos.push(current);
    } else {
      if (!current || current.cc !== null || label.length > 0) {
        throw new Error(`${where}: linha de CC fora do lugar: ${JSON.stringify(cells)}.`);
      }
      current.cc = values;
    }
  }
  if (!axlesSeen) throw new Error(`${where}: não achei a linha dos eixos.`);
  if (cargos.length !== CARGO_TYPES.length) {
    throw new Error(
      `${where}: esperava ${CARGO_TYPES.length} tipos de carga, veio ${cargos.length}.`,
    );
  }
  return cargos.map((cargo) => {
    if (cargo.cc === null)
      throw new Error(`${where}: o tipo ${cargo.tipoCarga} não tem a linha de CC.`);
    const eixos = [];
    AXLES.forEach((axles, index) => {
      const at = `${where}, tipo ${cargo.tipoCarga}, ${axles} eixos`;
      const ccd = parseBrazilianNumber(cargo.ccd[index], DECIMALS.ccd, `${at} (CCD)`);
      const cc = parseBrazilianNumber(cargo.cc[index], DECIMALS.cc, `${at} (CC)`);
      if ((ccd === null) !== (cc === null)) {
        throw new Error(`${at}: o CCD e o CC precisam vir juntos (um está vazio e o outro não).`);
      }
      if (ccd !== null) eixos.push({ eixos: axles, ccd, cc });
    });
    if (eixos.length === 0)
      throw new Error(`${where}: o tipo ${cargo.tipoCarga} não tem nenhum coeficiente.`);
    return { tipoCarga: cargo.tipoCarga, nome: cargo.nome, eixos };
  });
}

/**
 * Le o anexo inteiro. Tabela repetida no texto (o ato publicado repete a D) precisa ser identica a
 * primeira; senao o gerador para, porque nao da para saber qual vale.
 */
export function parseAnnex(html) {
  const sections = [];
  for (const token of annexTokens(html)) {
    if (token.kind === "title") sections.push({ table: token.table, title: token.title, rows: [] });
    else if (sections.length > 0) sections.at(-1).rows.push(token.cells);
  }
  const tables = {};
  const titles = {};
  const repeated = [];
  for (const section of sections) {
    if (!TABLES.includes(section.table))
      throw new Error(`Tabela ${section.table} não é uma das tabelas A a D.`);
    const parsed = parseTable(section.table, section.rows);
    if (tables[section.table]) {
      if (JSON.stringify(tables[section.table]) !== JSON.stringify(parsed)) {
        throw new Error(
          `A Tabela ${section.table} aparece duas vezes no texto com valores diferentes.`,
        );
      }
      repeated.push(section.table);
      continue;
    }
    tables[section.table] = parsed;
    titles[section.table] = section.title;
  }
  const order = Object.keys(tables);
  if (order.join(",") !== TABLES.join(",")) {
    throw new Error(
      `Esperava as tabelas ${TABLES.join(", ")} nessa ordem, veio ${order.join(", ") || "nenhuma"}.`,
    );
  }
  return { tables, titles, repeated };
}

/** Lista plana dos coeficientes, na ordem da chave da tabela do banco. */
export function flattenCoefficients(annex) {
  const rows = [];
  for (const table of TABLES) {
    for (const cargo of annex.tables[table]) {
      for (const item of cargo.eixos) {
        rows.push({
          tabela: table,
          tipoCarga: cargo.tipoCarga,
          eixos: item.eixos,
          ccd: item.ccd.text,
          cc: item.cc.text,
        });
      }
    }
  }
  return rows;
}
