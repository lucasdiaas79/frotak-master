import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
// Mesma NF-e de teste do E2E (leiaute 4.00, chave com digito certo).
import { buildNfeXml, nfeKey } from "../../scripts/smartflow-e2e/nfe-fixture.mjs";
import {
  attachNfe,
  buildDraftViews,
  rejectNfe,
  removeNfe,
  saveDraftField,
} from "@/modules/smartflow-docs/application/nfe";
import type {
  DraftFieldInput,
  NfeLinkInput,
  SmartflowNfeRepository,
} from "@/modules/smartflow-docs/application/ports";
import { formatAccessKey } from "@/modules/smartflow-docs/domain/documents";
import {
  draftSaveRequest,
  formatDraftValue,
  parseDraftInput,
  resolveDraft,
  type DocumentContext,
  type DraftFieldSpec,
  type ResolvedDraft,
} from "@/modules/smartflow-docs/domain/documentDraft";
import { draftAvailability, draftCatalog } from "@/modules/smartflow-docs/domain/draftCatalog";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { describeDocEvent, draftEventValue } from "@/modules/smartflow-docs/domain/events";
import {
  classifyNfeFile,
  decodeXmlBytes,
  isValidNfeKey,
  nfeActions,
  nfeKeyParts,
  nfeKeyProblem,
  nfeReasonProblem,
  nfeStatusLabel,
  nfeSummary,
  normalizeNfeKey,
  quickNfeXmlProblem,
  safeStorageName,
  sortNfeRecords,
  type NfeRecord,
} from "@/modules/smartflow-docs/domain/nfe";
import type { DocEvent } from "@/modules/smartflow-docs/domain/types";
import {
  documentContextFromRpc,
  nfeListFromRpc,
} from "@/modules/smartflow-docs/infrastructure/nfeRows";

const here = dirname(fileURLToPath(import.meta.url));
const migration = readFileSync(
  resolve(here, "../../supabase/migrations/202612290003_smartflow_nfe_review.sql"),
  "utf8",
);

const EMITTER = {
  taxId: "11222333000181",
  name: "Fazenda Boa Vista",
  municipalityCode: "2806701",
  municipalityName: "São Cristóvão",
  uf: "SE",
};
const RECIPIENT = {
  taxId: "12ABC34501DE35",
  name: "Armazém Central",
  municipalityCode: "2927408",
  municipalityName: "Salvador",
  uf: "BA",
};

// NF-e -------------------------------------------------------------------------------------------

test("chave: digito, modelo, CNPJ alfanumerico e partes", () => {
  const key = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 4521, series: 2 });
  assert.equal(key.length, 44);
  assert.equal(isValidNfeKey(key), true);
  assert.equal(nfeKeyProblem(key), null);
  assert.equal(isValidNfeKey(key.replace(/.$/, (d) => String((Number(d) + 1) % 10))), false);
  assert.equal(nfeKeyProblem(key.slice(0, 43)), "tamanho");
  assert.equal(nfeKeyProblem(""), "vazia");
  // Colada do DANFE, com espacos.
  assert.equal(normalizeNfeKey(formatAccessKey(key)), key);
  const parts = nfeKeyParts(key)!;
  assert.equal(parts.uf, "28");
  assert.equal(parts.series, "2");
  assert.equal(parts.number, "4521");
  assert.equal(parts.issuerTaxId, EMITTER.taxId);

  const nfce = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 1, model: "65" });
  assert.equal(isValidNfeKey(nfce), true);
  assert.equal(nfeKeyProblem(nfce), "modelo");

  const alpha = nfeKey({ uf: "29", taxId: RECIPIENT.taxId, number: 77 });
  assert.match(alpha, /^[0-9]{6}12ABC34501DE35/);
  assert.equal(isValidNfeKey(alpha), true);
  assert.equal(nfeKeyProblem(alpha.toLowerCase()), null);
  assert.equal(formatAccessKey(alpha)?.replace(/ /g, ""), alpha);

  const cpf = nfeKey({ uf: "28", taxId: "12345678909", number: 3 });
  assert.equal(nfeKeyParts(cpf)?.issuerTaxId, "12345678909");
});

test("arquivo: XML, PDF e foto, limites de 5 MB e 20 MB, nome seguro", () => {
  assert.deepEqual(classifyNfeFile({ name: "nota.XML", type: "", size: 10 }), {
    ok: true,
    format: "xml",
    contentType: "application/xml",
  });
  assert.equal(
    (
      classifyNfeFile({ name: "danfe.pdf", type: "application/pdf", size: 10 }) as {
        format: string;
      }
    ).format,
    "pdf",
  );
  assert.equal(
    (classifyNfeFile({ name: "foto.jpeg", type: "image/jpeg", size: 10 }) as { format: string })
      .format,
    "imagem",
  );
  assert.equal(classifyNfeFile({ name: "planilha.xlsx", type: "", size: 10 }).ok, false);
  assert.equal(classifyNfeFile({ name: "vazia.xml", type: "", size: 0 }).ok, false);
  assert.equal(classifyNfeFile({ name: "grande.xml", type: "", size: 6 * 1024 * 1024 }).ok, false);
  assert.equal(classifyNfeFile({ name: "grande.pdf", type: "", size: 6 * 1024 * 1024 }).ok, true);
  assert.equal(classifyNfeFile({ name: "enorme.pdf", type: "", size: 21 * 1024 * 1024 }).ok, false);
  assert.equal(safeStorageName("NF-e nº 123 (cópia).xml"), "NF-e-n-123-c-pia-.xml");
  assert.match(safeStorageName("../../etc/passwd"), /^[A-Za-z0-9._-]+$/);
});

test("XML: encoding da declaracao, BOM e conferencia rapida antes do envio", () => {
  const latin = new Uint8Array([
    ...new TextEncoder().encode('<?xml version="1.0" encoding="ISO-8859-1"?><x>S'),
    0xe3,
    ...new TextEncoder().encode("o</x>"),
  ]);
  assert.match(decodeXmlBytes(latin), /São/);
  const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode("<x>Ação</x>")]);
  assert.equal(decodeXmlBytes(bom), "<x>Ação</x>");

  const xml = buildNfeXml({ uf: "28", number: 4521, emitter: EMITTER, recipient: RECIPIENT });
  assert.equal(quickNfeXmlProblem(xml), null);
  assert.equal(quickNfeXmlProblem(`<!DOCTYPE x [<!ENTITY a "b">]>${xml}`), "dtd");
  assert.equal(
    quickNfeXmlProblem("<cteProc><CTe><infCte Id='CTe123'/></CTe></cteProc>"),
    "nao_nfe",
  );
  const key = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 4521 });
  const broken = key.slice(0, 43) + String((Number(key[43]) + 1) % 10);
  assert.equal(
    quickNfeXmlProblem(
      buildNfeXml({ number: 1, emitter: EMITTER, recipient: RECIPIENT, keyOverride: broken }),
    ),
    "chave",
  );
});

function record(overrides: Partial<NfeRecord> = {}): NfeRecord {
  return {
    id: "n1",
    status: "em_conferencia",
    live: true,
    accessKey: nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 1 }),
    number: "1",
    series: "1",
    issuerTaxId: EMITTER.taxId,
    issuedAt: "2026-12-29T11:30:00Z",
    environment: "producao",
    protocol: "135260000012345",
    reference: "nfe-1",
    format: "xml",
    keySource: "xml",
    xmlSha256: "abc",
    nfe: { source: "xml", totals: { value: 18000 }, volumes: { grossKg: 32000 } },
    replacesDocumentId: null,
    replacedById: null,
    reviewedAt: null,
    reviewedBy: null,
    reviewReason: null,
    confirmedWarnings: [],
    createdAt: "2026-12-29T12:00:00Z",
    createdBy: "Operadora",
    file: null,
    checks: [],
    ...overrides,
  };
}

test("botoes da NF-e por situacao, perfil e trava do CT-e", () => {
  const prepare = { canPrepare: true, locked: false, active: true };
  assert.deepEqual(nfeActions(record(), prepare), {
    approve: true,
    reject: true,
    setKey: false,
    resend: true,
    remove: true,
  });
  // Sem chave: nao aprova; PDF deixa informar a chave.
  const pdf = record({
    format: "pdf",
    keySource: null,
    accessKey: null,
    checks: [{ code: "sem_chave", level: "erro", message: "Sem chave" }],
  });
  assert.equal(nfeActions(pdf, prepare).approve, false);
  assert.equal(nfeActions(pdf, prepare).setKey, true);
  // Aprovada: so reprovar e remover, ate o CT-e sair.
  const approved = record({ status: "aprovada" });
  assert.deepEqual(nfeActions(approved, prepare), {
    approve: false,
    reject: true,
    setKey: false,
    resend: false,
    remove: true,
  });
  assert.deepEqual(nfeActions(approved, { ...prepare, locked: true }), {
    approve: false,
    reject: false,
    setKey: false,
    resend: false,
    remove: false,
  });
  // Leitura, frete encerrado, substituida e removida: nada.
  assert.equal(
    Object.values(nfeActions(record(), { ...prepare, canPrepare: false })).some(Boolean),
    false,
  );
  assert.equal(
    Object.values(nfeActions(record(), { ...prepare, active: false })).some(Boolean),
    false,
  );
  assert.equal(
    Object.values(nfeActions(record({ status: "reprovada", replacedById: "n2" }), prepare)).some(
      Boolean,
    ),
    false,
  );
  assert.equal(nfeStatusLabel(record({ status: "reprovada", replacedById: "n2" })), "Substituída");
  assert.equal(nfeStatusLabel(record({ status: "cancelada", live: false })), "Removida");
  // Reprovada sem substituta: reenviar.
  assert.equal(nfeActions(record({ status: "reprovada", live: false }), prepare).resend, true);
});

test("resumo e ordem: em uso primeiro, historico depois", () => {
  const list = [
    record({
      id: "old",
      status: "reprovada",
      live: false,
      replacedById: "new",
      createdAt: "2026-12-29T10:00:00Z",
    }),
    record({ id: "new", status: "aprovada", createdAt: "2026-12-29T11:00:00Z" }),
    record({
      id: "second",
      status: "em_conferencia",
      createdAt: "2026-12-29T12:00:00Z",
      nfe: null,
    }),
    record({ id: "gone", status: "cancelada", live: false, createdAt: "2026-12-29T13:00:00Z" }),
  ];
  assert.deepEqual(
    sortNfeRecords(list).map((item) => item.id),
    ["new", "second", "gone", "old"],
  );
  const summary = nfeSummary(list);
  assert.equal(summary.live, 2);
  assert.equal(summary.approved, 1);
  assert.equal(summary.reviewing, 1);
  assert.equal(summary.rejected, 0);
  assert.equal(summary.value, 18000);
  assert.equal(nfeReasonProblem("curto") !== null, true);
  assert.equal(nfeReasonProblem("Valor diferente do pedido"), null);
  assert.equal(nfeReasonProblem("x".repeat(501)) !== null, true);
});

test("mensagens: todo codigo da migration da Onda 3 tem texto, com o detalhe do banco", () => {
  const codes = new Set(
    [...migration.matchAll(/'(SMARTFLOW_(?:NFE|DRAFT)_[A-Z_]+)/g)].map((match) => match[1]),
  );
  assert.ok(codes.size >= 25, `codigos encontrados: ${codes.size}`);
  for (const code of codes) {
    const message = smartflowErrorMessage(`${code}${code.endsWith("_") ? "x" : ""}`);
    assert.notEqual(message, code, `sem mensagem: ${code}`);
    assert.doesNotMatch(message, /SMARTFLOW_/, `mensagem com codigo: ${code}`);
  }
  assert.match(smartflowErrorMessage("SMARTFLOW_NFE_IN_OTHER_FREIGHT:FIS2B34"), /FIS2B34/);
  assert.doesNotMatch(smartflowErrorMessage("SMARTFLOW_NFE_IN_OTHER_FREIGHT:-"), /-\)/);
  assert.match(smartflowErrorMessage("SMARTFLOW_NFE_NOT_AUTHORIZED:301"), /301/);
  assert.match(smartflowErrorMessage("SMARTFLOW_NFE_XML_INVALID:chave_divergente"), /chave/);
  assert.match(smartflowErrorMessage("SMARTFLOW_NFE_CHECK_FAILED:sem_chave"), /chave de acesso/);
  // Reclassificacao (Onda 1) continua com a sua mensagem.
  assert.match(smartflowErrorMessage("SMARTFLOW_REASON_REQUIRED"), /reclassifica/);
});

function event(overrides: Partial<DocEvent>): DocEvent {
  return {
    id: "e1",
    freightId: "f1",
    documentId: "n1",
    docType: "nfe",
    eventType: "nfe.aprovada",
    actorKind: "usuario",
    actorLabel: "Operadora Conferente",
    fromStatus: "em_conferencia",
    toStatus: "aprovada",
    message: null,
    integration: null,
    correlationId: null,
    details: {},
    occurredAt: "2026-12-29T12:00:00Z",
    createdAt: "2026-12-29T12:00:00Z",
    ...overrides,
  };
}

test("timeline: reprovacao com motivo, avisos confirmados, remocao, chave e rascunho", () => {
  const rejected = describeDocEvent(
    event({
      eventType: "nfe.reprovada",
      toStatus: "reprovada",
      message: "Valor diferente do pedido",
    }),
  );
  assert.equal(rejected.title, "NF-e reprovada");
  assert.match(rejected.description ?? "", /^Motivo: Valor diferente do pedido\./);
  assert.equal(rejected.tone, "danger");
  assert.equal(rejected.actor, "Operadora Conferente");

  const approved = describeDocEvent(
    event({ details: { avisos: ["Sem protocolo"], numero: "4521", serie: "2" } }),
  );
  assert.match(approved.description ?? "", /Avisos confirmados: Sem protocolo\./);
  assert.match(approved.description ?? "", /Número 4521, série 2\./);

  const attached = describeDocEvent(
    event({
      eventType: "nfe.em_conferencia",
      fromStatus: null,
      toStatus: "em_conferencia",
      details: { arquivo: "nota.xml", formato: "xml", origem: "gestao_central" },
    }),
  );
  assert.equal(attached.title, "NF-e anexada para conferência");
  assert.match(
    attached.description ?? "",
    /Arquivo nota\.xml \(XML, enviado pela Central de Fretes\)\./,
  );

  const removed = describeDocEvent(
    event({ eventType: "nfe.cancelada", toStatus: "cancelada", message: "Nota de outro frete" }),
  );
  assert.equal(removed.title, "NF-e removida do frete");
  assert.match(removed.description ?? "", /^Motivo: Nota de outro frete\./);

  const key = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 9 });
  const informed = describeDocEvent(
    event({ eventType: "nfe.chave_informada", details: { chave: key, numero: "9", serie: "1" } }),
  );
  assert.equal(informed.title, "Chave da NF-e informada");
  assert.match(informed.description ?? "", /Número 9, série 1\./);

  const changed = describeDocEvent(
    event({
      eventType: "rascunho.campo_alterado",
      docType: "cte",
      documentId: null,
      details: {
        documento: "cte",
        campo: "municipio_fim",
        rotulo: "Município de fim",
        antes: { code: "2927408", name: "Salvador", uf: "BA" },
        depois: { code: "2800308", name: "Aracaju", uf: "SE" },
        valor_automatico: { code: "2927408", name: "Salvador", uf: "BA" },
        origem: "override",
      },
    }),
  );
  assert.equal(changed.title, "CT-e: Município de fim alterado");
  assert.match(changed.description ?? "", /Antes: Salvador\/BA\. Depois: Aracaju\/SE\./);
  assert.match(changed.description ?? "", /o cadastro não mudou/);

  const restored = describeDocEvent(
    event({
      eventType: "rascunho.campo_restaurado",
      docType: "mdfe",
      details: { documento: "mdfe", rotulo: "Peso bruto (kg)", antes: 31000, depois: 32000.5 },
    }),
  );
  assert.equal(restored.title, "MDF-e: valor automático de volta");
  assert.match(restored.description ?? "", /Antes: 31\.000\. Depois: 32\.000,5\./);
  assert.equal(draftEventValue(null), "vazio");
  assert.equal(draftEventValue(["SE", "BA"]), "SE, BA");
});

// Rascunho ---------------------------------------------------------------------------------------

function context(): DocumentContext {
  const k1 = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 1 });
  const k2 = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 2 });
  const k3 = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 3 });
  return {
    freight: {
      id: "f1",
      fleetType: "propria",
      lifecycleStatus: "active",
      paymentType: "CIF",
      freightValue: 4500,
      productName: null,
      requirements: { nfe: true, cte: true, ciot: true, mdfe: true, motorista: true },
      streams: { nfe: "aprovada", cte: "pendente", ciot: "pendente", mdfe: "pendente" },
    },
    emitter: {
      cnpj: "14725836000168",
      legalName: "Transportes Teste Ltda",
      stateRegistration: "123456789",
      taxRegime: "3",
      rntrc: "12345678",
      street: "Rua A",
      number: "10",
      district: "Centro",
      postalCode: "49000000",
      municipality: { code: "2800308", name: "Aracaju", uf: "SE", by: "code" },
    },
    integrations: {
      focus: {
        status: "active",
        environment: "homologacao",
        credentialSet: true,
        test: { ok: true },
        ready: true,
      },
      antt: {
        status: "active",
        environment: "homologacao",
        credentialSet: true,
        test: { ok: true, eligible: true, reasons: [] },
        ready: true,
      },
    },
    sender: {
      kind: "sender",
      id: "s1",
      name: "Fazenda Boa Vista",
      taxId: "11.222.333/0001-81",
      stateRegistration: "271234567",
      street: "Rodovia SE-100",
      number: "S/N",
      complement: null,
      district: "Zona Rural",
      postalCode: "49100-000",
      city: "São Cristóvão",
      state: "SE",
      phone: null,
      municipality: { code: "2806701", name: "São Cristóvão", uf: "SE", by: "name" },
    },
    recipient: {
      kind: "recipient",
      id: "r1",
      name: "Armazém Central",
      taxId: "12ABC34501DE35",
      stateRegistration: "ISENTO",
      street: null,
      number: "200",
      complement: null,
      district: "Industrial",
      postalCode: "40000000",
      city: "Salvador",
      state: "BA",
      phone: "(71) 3333-4444",
      municipality: { code: "2927408", name: "Salvador", uf: "BA", by: "code" },
    },
    billingPartner: { id: "b1", name: "Cooperativa Pagadora", taxId: "11444777000161" },
    driver: {
      id: "d1",
      name: "João Motorista",
      cpf: "123.456.789-09",
      cnh: "1",
      ownership: "propria",
    },
    vehicle: {
      id: "v1",
      plate: "fis-2b34",
      renavam: "01234567897",
      tareKg: 8500,
      capacityKg: null,
      capacityM3: null,
      wheelType: "03",
      bodyType: "00",
      licenseUf: "SE",
      axles: 3,
      ownership: "propria",
      owner: null,
    },
    trailers: [
      {
        id: "t1",
        plate: "FIS3C45",
        renavam: null,
        tareKg: 7000,
        capacityKg: 32000,
        capacityM3: 90,
        bodyType: "03",
        licenseUf: "SE",
        axles: 3,
        ownership: "propria",
        owner: null,
      },
    ],
    operation: {
      originUf: "SE",
      destinationUf: "BA",
      taxRate: 12,
      taxRuleSource: "rota",
      paymentTermDays: 30,
      startedAt: "2026-12-29T10:00:00Z",
      loadedAt: "2026-12-30T01:30:00Z",
      active: true,
    },
    nfes: [
      {
        id: "n1",
        status: "aprovada",
        accessKey: k1,
        number: "1",
        series: "1",
        nfe: {
          source: "xml",
          totals: { value: 18000.25 },
          volumes: { grossKg: 30000 },
          items: { count: 2, main: { description: "CALCARIO", value: 15000 } },
          recipient: {
            taxId: RECIPIENT.taxId,
            municipalityCode: "2927408",
            municipalityName: "Salvador",
            uf: "BA",
          },
        },
      },
      {
        id: "n2",
        status: "aprovada",
        accessKey: k2,
        number: "2",
        series: "1",
        nfe: {
          source: "xml",
          totals: { value: 2000 },
          volumes: { grossKg: 2000.5 },
          items: { count: 1, main: { description: "GESSO AGRICOLA", value: 2000 } },
        },
      },
      { id: "n3", status: "em_conferencia", accessKey: k3, number: "3", series: "1", nfe: null },
    ],
    documents: [],
    drafts: {},
    editable: { cte: true, ciot: true, mdfe: true },
  };
}

function field(draft: ResolvedDraft, key: string) {
  const found = draft.fields.find((item) => item.spec.key === key);
  assert.ok(found, `campo ${key} ausente`);
  return found;
}

test("CT-e: automaticos do frete, dos cadastros e das NF-e aprovadas, com a origem", () => {
  const ctx = context();
  const draft = resolveDraft(draftCatalog("cte", ctx), ctx, undefined);
  assert.equal(field(draft, "tomador").value, "remetente");
  assert.equal(field(draft, "tomador").autoSource, "Frete CIF");
  assert.deepEqual(field(draft, "municipio_inicio").value, {
    code: "2806701",
    name: "São Cristóvão",
    uf: "SE",
  });
  assert.equal(field(draft, "cfop").value, "6353");
  assert.equal(field(draft, "remetente.documento").value, "11222333000181");
  assert.equal(field(draft, "remetente.cep").value, "49100000");
  assert.equal(field(draft, "destinatario.documento").value, "12ABC34501DE35");
  // Logradouro sem cadastro e sem NF-e: falta.
  assert.equal(field(draft, "destinatario.logradouro").missing, true);
  assert.equal(field(draft, "destinatario.telefone").value, "7133334444");
  assert.equal(field(draft, "valor_total").value, 4500);
  assert.equal(field(draft, "valor_receber").value, 4500);
  assert.equal(field(draft, "icms.situacao").value, "00");
  assert.equal(field(draft, "icms.aliquota").value, 12);
  assert.equal(field(draft, "icms.valor").value, 540);
  assert.equal(field(draft, "carga.valor").value, 20000.25);
  assert.match(field(draft, "carga.valor").autoSource ?? "", /NF-e aprovadas \(2\)/);
  assert.equal(field(draft, "carga.quantidade").value, 32000.5);
  assert.equal(field(draft, "carga.produto_predominante").value, "CALCARIO");
  assert.deepEqual(field(draft, "documentos.nfe").value, [
    ctx.nfes[0].accessKey,
    ctx.nfes[1].accessKey,
  ]);
  assert.equal(field(draft, "emitente.cnpj").spec.editable, false);
  assert.equal(field(draft, "rntrc").value, "12345678");
  // Tomador "outros" so aparece quando escolhido.
  assert.equal(
    draft.fields.some((item) => item.spec.key === "tomador.documento"),
    false,
  );
  assert.equal(draft.counts.override, 0);
  assert.equal(draft.counts.manual, 0);
});

test("override e manual: valem so no rascunho, recalculam o que depende e acusam o automatico novo", () => {
  const ctx = context();
  ctx.drafts.cte = {
    municipio_fim: {
      value: { code: "2800308", name: "Aracaju", uf: "SE" },
      origin: "override",
      autoValue: { code: "2927408", name: "Salvador", uf: "BA" },
      by: "u1",
      byLabel: "Operadora",
      at: "2026-12-29T12:00:00Z",
    },
    tomador: { value: "outros", origin: "override", autoValue: "remetente" },
    "destinatario.logradouro": { value: "Av. Brasil", origin: "manual" },
    // Campo que nao se troca aqui: o gravado e ignorado.
    "emitente.cnpj": { value: "00000000000000", origin: "override" },
  };
  const draft = resolveDraft(draftCatalog("cte", ctx), ctx, ctx.drafts.cte);
  assert.equal(field(draft, "municipio_fim").origin, "override");
  assert.equal(field(draft, "municipio_fim").autoChanged, false);
  // Inicio e fim em SE: o CFOP sugerido muda junto.
  assert.equal(field(draft, "cfop").value, "5353");
  assert.equal(field(draft, "destinatario.logradouro").origin, "manual");
  assert.equal(field(draft, "destinatario.logradouro").missing, false);
  assert.equal(field(draft, "tomador.documento").value, "11444777000161");
  assert.equal(field(draft, "tomador.documento").autoSource, "Pagador do frete");
  assert.equal(field(draft, "emitente.cnpj").value, "14725836000168");
  assert.equal(field(draft, "emitente.cnpj").origin, "auto");
  assert.equal(draft.counts.override, 2);
  assert.equal(draft.counts.manual, 1);
  // O cadastro e a fonte do automatico: o contexto nao muda.
  assert.equal(ctx.recipient?.municipality?.code, "2927408");

  // O cadastro foi corrigido depois da troca: a tela avisa.
  ctx.recipient!.municipality = { code: "2910800", name: "Feira de Santana", uf: "BA", by: "code" };
  const later = resolveDraft(draftCatalog("cte", ctx), ctx, ctx.drafts.cte);
  assert.equal(field(later, "municipio_fim").autoChanged, true);
  assert.equal(
    field(later, "municipio_fim").value &&
      (field(later, "municipio_fim").value as { code: string }).code,
    "2800308",
  );
});

test("pedido de gravacao: igual ao automatico volta ao automatico; diferente vira troca", () => {
  const ctx = context();
  const draft = resolveDraft(draftCatalog("cte", ctx), ctx, undefined);
  const total = field(draft, "valor_total");
  assert.deepEqual(draftSaveRequest(total, 4500), {
    field: "valor_total",
    value: null,
    autoValue: 4500,
    label: "Valor total da prestação",
    restore: true,
  });
  assert.equal(draftSaveRequest(total, 4800).value, 4800);
  assert.equal(draftSaveRequest(total, 4800).restore, false);
  // Sem automatico: o vazio nao e "voltar ao automatico".
  const street = field(draft, "destinatario.logradouro");
  assert.equal(draftSaveRequest(street, "Av. Brasil").value, "Av. Brasil");
  assert.equal(draftSaveRequest(street, null).restore, false);
});

test("entrada digitada: numero pt-BR, alíquota, documentos, placa, data, lista de UF", () => {
  const spec = (
    kind: DraftFieldSpec["kind"],
    extra: Partial<DraftFieldSpec> = {},
  ): DraftFieldSpec => ({
    key: "x",
    label: "X",
    group: "g",
    kind,
    editable: true,
    required: false,
    auto: () => null,
    ...extra,
  });
  assert.deepEqual(parseDraftInput(spec("money"), "1.234,567"), { ok: true, value: 1234.57 });
  assert.deepEqual(parseDraftInput(spec("decimal"), "32000.5"), { ok: true, value: 32000.5 });
  assert.equal(parseDraftInput(spec("percent"), "120").ok, false);
  assert.equal(parseDraftInput(spec("money"), "-3").ok, false);
  assert.equal(parseDraftInput(spec("cnpj"), "11.222.333/0001-80").ok, false);
  assert.deepEqual(parseDraftInput(spec("taxId"), "12.ABC.345/01DE-35"), {
    ok: true,
    value: "12ABC34501DE35",
  });
  assert.deepEqual(parseDraftInput(spec("plate"), "abc-1d23"), { ok: true, value: "ABC1D23" });
  assert.equal(parseDraftInput(spec("date"), "2026-13-40").ok, false);
  assert.deepEqual(parseDraftInput(spec("ufList"), "pe, al;ba"), {
    ok: true,
    value: ["PE", "AL", "BA"],
  });
  assert.equal(parseDraftInput(spec("ufList"), "PE, XX").ok, false);
  assert.equal(
    parseDraftInput(spec("select", { options: [{ value: "1", label: "Um" }] }), "2").ok,
    false,
  );
  assert.deepEqual(parseDraftInput(spec("text"), "   "), { ok: true, value: null });
  assert.equal(parseDraftInput(spec("text", { maxLength: 3 }), "abcd").ok, false);
  assert.equal(
    parseDraftInput(spec("municipality"), { code: "123", name: "X", uf: "SE" }).ok,
    false,
  );
  assert.equal(formatDraftValue(spec("money"), 1234.5).replace(/\s/g, " "), "R$ 1.234,50");
  assert.equal(formatDraftValue(spec("date"), "2026-12-30"), "30/12/2026");
});

test("CIOT e MDF-e: datas, eixos, reboques, proprietario de terceiro e documentos ja emitidos", () => {
  const ctx = context();
  const ciot = resolveDraft(draftCatalog("ciot", ctx), ctx, undefined);
  assert.equal(field(ciot, "contratante.documento").value, "11222333000181");
  // Carregou 01:30 UTC do dia 30: em Brasilia ainda e dia 29.
  assert.equal(field(ciot, "data_inicio").value, "2026-12-29");
  assert.equal(field(ciot, "veiculo.placa").value, "FIS2B34");
  assert.equal(field(ciot, "reboque_1.eixos").value, 3);
  assert.equal(field(ciot, "piso.eixos").value, 6);
  assert.equal(field(ciot, "pagamento.indicador").value, "1");
  assert.equal(field(ciot, "carga.peso_kg").value, 32000.5);
  assert.equal(field(ciot, "distancia_km").missing, true);

  ctx.vehicle!.ownership = "terceiro";
  ctx.vehicle!.owner = {
    id: "o1",
    taxId: "12345678909",
    name: "José Agregado",
    rntrc: "000123456",
    stateRegistration: null,
    uf: "SE",
    ownerKind: "tac_agregado",
  };
  ctx.documents = [
    {
      id: "c1",
      docType: "cte",
      status: "autorizado",
      accessKey: "CTEKEY",
      number: "10",
      series: "1",
      ciotCode: null,
      protocol: "p",
    },
    {
      id: "i1",
      docType: "ciot",
      status: "gerado",
      accessKey: null,
      number: null,
      series: null,
      ciotCode: "123456789012",
      protocol: null,
    },
  ];
  const mdfe = resolveDraft(draftCatalog("mdfe", ctx), ctx, undefined);
  assert.equal(field(mdfe, "uf_inicio").value, "SE");
  assert.equal(field(mdfe, "uf_fim").value, "BA");
  assert.equal(field(mdfe, "veiculo.tipo_rodado").value, "03");
  assert.equal(field(mdfe, "reboque_1.placa").value, "FIS3C45");
  assert.equal(field(mdfe, "reboque_1.capacidade_kg").value, 32000);
  assert.equal(field(mdfe, "veiculo.proprietario.documento").value, "12345678909");
  assert.equal(field(mdfe, "condutor.cpf").value, "12345678909");
  assert.deepEqual(field(mdfe, "documentos.cte").value, ["CTEKEY"]);
  assert.equal(field(mdfe, "ciot.codigo").value, "123456789012");
  assert.equal(field(mdfe, "seguro.apolice").missing, true);
});

test("disponibilidade: dispensado, CIOT a mao (terceiro sem ANTT) e travado depois do envio", () => {
  const ctx = context();
  ctx.freight.requirements.mdfe = false;
  assert.equal(draftAvailability("mdfe", ctx).available, false);
  assert.equal(draftAvailability("cte", ctx).available, true);
  ctx.integrations.antt = null;
  const ciot = draftAvailability("ciot", ctx);
  assert.equal(ciot.available, false);
  ctx.editable.cte = false;
  const views = buildDraftViews(ctx);
  assert.deepEqual(
    views.map((view) => [view.docType, view.available, view.editable]),
    [
      ["cte", true, false],
      ["ciot", false, true],
      ["mdfe", false, true],
    ],
  );
  assert.ok(views[0].groups.length > 3);
});

test("chaves do catalogo cabem na regra do banco (smartflow_set_draft_field)", () => {
  const pattern = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,3}$/;
  const sql = migration.match(/p_field !~ '([^']+)'/)?.[1];
  assert.equal(sql, pattern.source);
  const ctx = context();
  ctx.vehicle!.ownership = "terceiro";
  ctx.trailers.push({ ...ctx.trailers[0], id: "t2", plate: "FIS4D56" });
  for (const docType of ["cte", "ciot", "mdfe"] as const) {
    const catalog = draftCatalog(docType, ctx);
    const keys = catalog.fields.map((item) => item.key);
    assert.equal(new Set(keys).size, keys.length, `chave repetida em ${docType}`);
    for (const item of catalog.fields) {
      assert.match(item.key, pattern, item.key);
      assert.ok(item.key.length <= 80);
      assert.ok(item.label.length <= 120);
      assert.ok(
        catalog.groups.some((group) => group.id === item.group),
        `${item.key}: grupo ${item.group}`,
      );
    }
  }
});

test("retratos do banco: NF-e e contexto do rascunho", () => {
  const list = nfeListFromRpc(
    {
      freightId: "f1",
      active: true,
      locked: false,
      stream: "em_conferencia",
      documents: [
        {
          id: "n1",
          status: "em_conferencia",
          live: true,
          accessKey: null,
          format: "pdf",
          keySource: null,
          confirmedWarnings: ["x", 3],
          file: {
            bucket: "freight-documents",
            path: "t/f/nota_fiscal/1-a.pdf",
            name: "a.pdf",
            size: "120",
          },
          checks: [{ code: "sem_chave", level: "erro", message: "Sem chave" }, { level: "aviso" }],
          nfe: { source: "key", totals: { value: "100.5" } },
        },
        { status: "aprovada" },
      ],
    },
    "f1",
  );
  assert.equal(list.documents.length, 1);
  assert.equal(list.documents[0].format, "pdf");
  assert.deepEqual(list.documents[0].confirmedWarnings, ["x", "3"]);
  assert.equal(list.documents[0].file?.size, 120);
  assert.equal(list.documents[0].checks.length, 1);
  assert.equal(list.documents[0].nfe?.totals?.value, 100.5);

  const ctx = documentContextFromRpc({
    freight: { id: "f1", paymentType: "FOB", requirements: { cte: true } },
    operation: { taxRate: "7", paymentTermDays: 0, active: true },
    nfes: [{ id: "n1", status: "aprovada", accessKey: "K", nfe: null }],
    documents: [
      { id: "c1", docType: "cte", status: "processando" },
      { id: "x", docType: "nfe" },
    ],
    drafts: {
      cte: {
        cfop: { value: "6352", origin: "override", autoValue: "6353", byLabel: "Ana" },
        lixo: { value: 1, origin: "auto" },
        "carga.valor": { value: 1, origin: "manual" },
      },
      outro: { a: 1 },
    },
    editable: { cte: false, ciot: true },
  });
  assert.equal(ctx.operation.taxRate, 7);
  assert.equal(ctx.operation.paymentTermDays, 0);
  assert.equal(ctx.documents.length, 1);
  assert.deepEqual(Object.keys(ctx.drafts.cte ?? {}), ["cfop", "carga.valor"]);
  assert.equal(ctx.drafts.cte?.cfop.byLabel, "Ana");
  assert.deepEqual(ctx.editable, { cte: false, ciot: true, mdfe: false });
  assert.equal(ctx.freight.paymentType, "FOB");
});

// Casos de uso --------------------------------------------------------------------------------

class FakeRepository implements SmartflowNfeRepository {
  uploads: string[] = [];
  removed: string[] = [];
  links: NfeLinkInput[] = [];
  drafts: DraftFieldInput[] = [];
  reviews: unknown[] = [];
  linkError: string | null = null;

  async listNfes() {
    return { freightId: "f1", active: true, locked: false, stream: "pendente", documents: [] };
  }
  async uploadNfeFile(input: { tenantId: string; freightId: string; name: string }) {
    const path = `${input.tenantId}/${input.freightId}/nota_fiscal/1-${input.name}`;
    this.uploads.push(path);
    return { path };
  }
  async removeNfeFile(path: string) {
    this.removed.push(path);
  }
  async linkNfe(input: NfeLinkInput) {
    this.links.push(input);
    if (this.linkError) throw new Error(this.linkError);
    return {
      documentId: "n1",
      status: "em_conferencia",
      accessKey: input.accessKey,
      stage: "NOTA_EM_CONFERENCIA",
      checks: [],
    };
  }
  async reviewNfe(input: unknown) {
    this.reviews.push(input);
    return { status: "reprovada", stage: "AGUARDANDO_NOTA" };
  }
  async setNfeKey() {}
  async unlinkNfe() {}
  async fileUrl() {
    return "https://example.invalid/file";
  }
  async getDocumentContext() {
    return context();
  }
  async setDraftField(input: DraftFieldInput) {
    this.drafts.push(input);
    return { changed: true };
  }
}

function file(name: string, content: string | Uint8Array, type = "") {
  return new File([content], name, { type });
}

test("anexar: confere antes de enviar e apaga o arquivo se o banco recusar", async () => {
  const repo = new FakeRepository();
  const base = { tenantId: "t1", freightId: "f1" };

  const bad = await attachNfe(repo, { ...base, file: file("planilha.xlsx", "x") });
  assert.equal(bad.ok, false);
  const dtd = await attachNfe(repo, {
    ...base,
    file: file("nota.xml", '<!DOCTYPE a [<!ENTITY b "c">]><a/>'),
  });
  assert.equal(dtd.ok, false);
  const badKey = await attachNfe(repo, {
    ...base,
    file: file("danfe.pdf", "%PDF"),
    accessKey: "123",
  });
  assert.equal(badKey.ok, false);
  assert.equal(repo.uploads.length, 0, "nada sobe quando a tela ja sabe que vai falhar");

  const xml = buildNfeXml({ uf: "28", number: 4521, emitter: EMITTER, recipient: RECIPIENT });
  const ok = await attachNfe(repo, { ...base, file: file("NF 4521.xml", xml, "text/xml") });
  assert.equal(ok.ok, true);
  assert.equal(repo.uploads[0], "t1/f1/nota_fiscal/1-NF-4521.xml");
  assert.equal(repo.links[0].xml, xml);
  assert.equal(repo.links[0].file.mime, "application/xml");
  assert.equal(repo.links[0].accessKey, null);

  const key = nfeKey({ uf: "28", taxId: EMITTER.taxId, number: 5 });
  repo.linkError = "SMARTFLOW_NFE_DUPLICATE";
  const duplicate = await attachNfe(repo, {
    ...base,
    file: file("danfe.pdf", "%PDF", "application/pdf"),
    accessKey: formatAccessKey(key),
    replaces: "old",
  });
  assert.deepEqual(duplicate, { ok: false, message: "Esta NF-e já está neste frete." });
  assert.equal(repo.links[1].accessKey, key);
  assert.equal(repo.links[1].replaces, "old");
  assert.deepEqual(repo.removed, [repo.uploads[1]]);
});

test("reprovar e remover pedem motivo; rascunho so grava campo editavel", async () => {
  const repo = new FakeRepository();
  assert.equal(
    (await rejectNfe(repo, { documentId: "n1", expectedStatus: "em_conferencia", reason: "ruim" }))
      .ok,
    false,
  );
  assert.equal(repo.reviews.length, 0);
  const rejected = await rejectNfe(repo, {
    documentId: "n1",
    expectedStatus: "em_conferencia",
    reason: "  Valor diferente do pedido  ",
  });
  assert.equal(rejected.ok, true);
  assert.deepEqual(repo.reviews[0], {
    documentId: "n1",
    decision: "reprovar",
    reason: "Valor diferente do pedido",
    confirmWarnings: false,
    expectedStatus: "em_conferencia",
  });
  assert.equal((await removeNfe(repo, { documentId: "n1", reason: "curto" })).ok, false);

  const ctx = context();
  const draft = resolveDraft(draftCatalog("cte", ctx), ctx, undefined);
  const locked = await saveDraftField(repo, {
    freightId: "f1",
    docType: "cte",
    field: field(draft, "emitente.cnpj"),
    next: "00000000000000",
  });
  assert.equal(locked.ok, false);
  const restore = await saveDraftField(repo, {
    freightId: "f1",
    docType: "cte",
    field: field(draft, "valor_total"),
    next: 4500,
  });
  assert.deepEqual(restore, { ok: true, value: { changed: true, restored: true } });
  assert.equal(repo.drafts[0].value, null);
  assert.equal(repo.drafts[0].autoValue, 4500);
  const change = await saveDraftField(repo, {
    freightId: "f1",
    docType: "cte",
    field: field(draft, "valor_total"),
    next: 4800,
  });
  assert.deepEqual(change, { ok: true, value: { changed: true, restored: false } });
  assert.equal(repo.drafts[1].value, 4800);
  assert.equal(repo.drafts[1].label, "Valor total da prestação");
});
