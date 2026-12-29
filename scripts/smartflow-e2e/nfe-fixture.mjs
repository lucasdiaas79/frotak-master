// NF-e de teste (Onda 3): XML no leiaute 4.00 da SEFAZ, com a chave de acesso e o digito
// verificador certos, para o E2E e os testes. Dados FICTICIOS; sem assinatura digital (a FrotaK
// nao confere a assinatura, D37).

const NS = "http://www.portalfiscal.inf.br/nfe";

/** Digito verificador da chave (modulo 11, pesos 2 a 9; letra do CNPJ alfanumerico = ASCII - 48). */
export function nfeKeyDigit(key43) {
  let sum = 0;
  let weight = 2;
  for (let i = key43.length - 1; i >= 0; i -= 1) {
    sum += (key43.charCodeAt(i) - 48) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const dv = 11 - (sum % 11);
  return dv >= 10 ? 0 : dv;
}

export function nfeKey({ uf = "35", yearMonth = "2612", taxId, model = "55", series = 1, number, emission = 1, code = 12345678 }) {
  const issuer = String(taxId).replace(/[^0-9A-Za-z]/g, "").toUpperCase().padStart(14, "0");
  const base =
    String(uf).padStart(2, "0") +
    yearMonth +
    issuer +
    model +
    String(series).padStart(3, "0") +
    String(number).padStart(9, "0") +
    String(emission) +
    String(code).padStart(8, "0");
  return base + nfeKeyDigit(base);
}

function esc(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function party(tag, data, addressTag) {
  if (!data) return "";
  const id =
    String(data.taxId).replace(/\D/g, "").length === 11
      ? `<CPF>${data.taxId}</CPF>`
      : `<CNPJ>${data.taxId}</CNPJ>`;
  return (
    `<${tag}>${id}<xNome>${esc(data.name)}</xNome>` +
    `<${addressTag}><xLgr>${esc(data.street ?? "Rua Teste")}</xLgr><nro>${esc(data.number ?? "100")}</nro>` +
    `<xBairro>${esc(data.district ?? "Centro")}</xBairro><cMun>${data.municipalityCode}</cMun>` +
    `<xMun>${esc(data.municipalityName)}</xMun><UF>${data.uf}</UF><CEP>${data.postalCode ?? "01001000"}</CEP>` +
    `<cPais>1058</cPais><xPais>Brasil</xPais></${addressTag}>` +
    `<IE>${data.stateRegistration ?? "ISENTO"}</IE></${tag}>`
  );
}

/**
 * XML de NF-e autorizada (nfeProc). Opcoes:
 * - emitter, recipient: { taxId, name, municipalityCode, municipalityName, uf, ... }
 * - carrier: { taxId, name } (transportadora informada na nota)
 * - items: [{ description, ncm, cfop, value }]
 * - volumes: [{ quantity, grossKg, netKg }]
 * - protocol: false (so NFe, sem protocolo) | { status: "100" | "110" | ..., message }
 * - environment: 1 (producao) | 2 (homologacao); freightMode: "0" CIF, "1" FOB, "9" sem frete
 * - keyOverride: chave diferente da identificacao (para testar a recusa)
 */
export function buildNfeXml(options) {
  const {
    uf = "35",
    series = 1,
    number,
    code = 12345678,
    emitter,
    recipient,
    carrier,
    items = [{ description: "CALCARIO DOLOMITICO", ncm: "25210000", cfop: "5102", value: 18000 }],
    volumes = [{ quantity: 1, grossKg: 32000, netKg: 31800 }],
    protocol = { status: "100", message: "Autorizado o uso da NF-e" },
    environment = 1,
    freightMode = "0",
    issuedAt = "2026-12-29T08:30:00-03:00",
    keyOverride,
  } = options;
  const key = keyOverride ?? nfeKey({ uf, taxId: emitter.taxId, series, number, code });
  const total = items.reduce((sum, item) => sum + item.value, 0).toFixed(2);
  const det = items
    .map(
      (item, index) =>
        `<det nItem="${index + 1}"><prod><cProd>${index + 1}</cProd><cEAN>SEM GTIN</cEAN>` +
        `<xProd>${esc(item.description)}</xProd><NCM>${item.ncm}</NCM><CFOP>${item.cfop}</CFOP>` +
        `<uCom>TON</uCom><qCom>1.0000</qCom><vUnCom>${item.value.toFixed(2)}</vUnCom>` +
        `<vProd>${item.value.toFixed(2)}</vProd><cEANTrib>SEM GTIN</cEANTrib><uTrib>TON</uTrib>` +
        `<qTrib>1.0000</qTrib><vUnTrib>${item.value.toFixed(2)}</vUnTrib><indTot>1</indTot></prod>` +
        `<imposto><ICMS><ICMS00><orig>0</orig><CST>00</CST></ICMS00></ICMS></imposto></det>`,
    )
    .join("");
  const vol = volumes
    .map(
      (v) =>
        `<vol><qVol>${v.quantity}</qVol><esp>GRANEL</esp><pesoL>${v.netKg.toFixed(3)}</pesoL>` +
        `<pesoB>${v.grossKg.toFixed(3)}</pesoB></vol>`,
    )
    .join("");
  const transporta = carrier
    ? `<transporta><CNPJ>${carrier.taxId}</CNPJ><xNome>${esc(carrier.name)}</xNome></transporta>`
    : "";
  const nfe =
    `<NFe xmlns="${NS}"><infNFe versao="4.00" Id="NFe${key}">` +
    `<ide><cUF>${uf}</cUF><cNF>${String(code).padStart(8, "0")}</cNF><natOp>VENDA DE MERCADORIA</natOp>` +
    `<mod>55</mod><serie>${series}</serie><nNF>${number}</nNF><dhEmi>${issuedAt}</dhEmi>` +
    `<tpNF>1</tpNF><idDest>1</idDest><cMunFG>${emitter.municipalityCode}</cMunFG><tpImp>1</tpImp>` +
    `<tpEmis>1</tpEmis><cDV>${key.slice(-1)}</cDV><tpAmb>${environment}</tpAmb><finNFe>1</finNFe>` +
    `<indFinal>0</indFinal><indPres>9</indPres><procEmi>0</procEmi><verProc>QA-1.0</verProc></ide>` +
    party("emit", emitter, "enderEmit").replace("</emit>", "<CRT>3</CRT></emit>") +
    party("dest", recipient, "enderDest") +
    det +
    `<total><ICMSTot><vBC>0.00</vBC><vICMS>0.00</vICMS><vProd>${total}</vProd><vNF>${total}</vNF></ICMSTot></total>` +
    `<transp><modFrete>${freightMode}</modFrete>${transporta}${vol}</transp>` +
    `</infNFe></NFe>`;
  if (protocol === false) return `<?xml version="1.0" encoding="UTF-8"?>${nfe}`;
  return (
    `<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="${NS}" versao="4.00">${nfe}` +
    `<protNFe versao="4.00"><infProt><tpAmb>${environment}</tpAmb><verAplic>SP_NFE_PL009</verAplic>` +
    `<chNFe>${key}</chNFe><dhRecbto>2026-12-29T08:31:10-03:00</dhRecbto><nProt>135260000012345</nProt>` +
    `<digVal>QUFBQQ==</digVal><cStat>${protocol.status}</cStat><xMotivo>${esc(protocol.message ?? "")}</xMotivo>` +
    `</infProt></protNFe></nfeProc>`
  );
}
