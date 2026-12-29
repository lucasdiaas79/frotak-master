import type { DocType } from "@/modules/smartflow-docs/domain/microstatus";
import type { FiscalDocument, FiscalProvider } from "@/modules/smartflow-docs/domain/types";

// Documento que vale em cada frente: o mais recente que nao foi substituido. Cancelado so aparece
// se nao houver outro (o historico completo fica na timeline). Mesma regra de
// private.smartflow_stream_status, que ignora cancelados e substituidos.

const CANCELLED = new Set(["cancelada", "cancelado"]);

export function currentDocumentOf(
  documents: readonly FiscalDocument[],
  docType: DocType,
): FiscalDocument | null {
  const ofType = documents.filter((document) => document.docType === docType);
  const replaced = new Set(
    ofType.map((document) => document.replacesDocumentId).filter(Boolean) as string[],
  );
  const live = ofType
    .filter((document) => !replaced.has(document.id))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return live.find((document) => !CANCELLED.has(document.status)) ?? live[0] ?? null;
}

/** Quantas tentativas o frete ja teve neste tipo de documento (substituidas incluidas). */
export function documentAttempts(documents: readonly FiscalDocument[], docType: DocType) {
  return documents.filter((document) => document.docType === docType).length;
}

export const PROVIDER_LABEL: Record<FiscalProvider, string> = {
  upload: "Arquivo enviado",
  focus_nfe: "Focus NF",
  antt: "ANTT",
  ipef: "Registro manual (IPEF)",
};

// Data de emissao no detalhe (demanda 04). CT-e, CIOT e MDF-e so contam como emitidos depois de
// valer (autorizado ou gerado, mesmo que encerrado ou cancelado depois); em processamento, em
// contingencia, rejeitado ou denegado, a data e a do envio. A NF-e chega emitida pelo remetente, e a
// conferencia da expedicao nao muda isso. Pendente ainda nao saiu.
const SENT_ONLY = new Set(["processando", "contingencia", "rejeitado", "denegado"]);

export function issuedAtLabel(docType: DocType, status: string): string | null {
  if (status === "pendente") return null;
  if (docType !== "nfe" && SENT_ONLY.has(status)) return "Enviado em";
  return "Emitido em";
}

/** Chave de 44 digitos em blocos de 4, como no DACTE e no DAMDFE. */
export function formatAccessKey(key: string | null): string | null {
  if (!key) return null;
  // CNPJ alfanumerico (2026): a chave pode ter letras nas posicoes do emitente.
  const compact = key.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  if (compact.length !== 44) return key;
  return compact.replace(/(.{4})(?=.)/g, "$1 ");
}
