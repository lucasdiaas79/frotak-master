import {
  DOC_STREAM_LABEL,
  type DocTone,
  type DocType,
} from "@/modules/smartflow-docs/domain/microstatus";
import { docStatusWord } from "@/modules/smartflow-docs/domain/events";

// Sequência do tiro longo (demanda 42, D79): cada trecho é um frete com os seus documentos. A
// tela mostra em que trecho o frete está e o que cada trecho já tem.

export type SegmentLifecycle = "planned" | "active" | "completed" | "cancelled";

export interface SegmentDocument {
  id: string;
  docType: DocType;
  status: string;
  number: string | null;
  accessKey: string | null;
  ciotCode: string | null;
  reference: string;
}

export interface TripSegment {
  freightId: string;
  position: number;
  current: boolean;
  lifecycle: SegmentLifecycle;
  stage: string | null;
  sender: string | null;
  senderPlace: string | null;
  recipient: string | null;
  recipientPlace: string | null;
  product: string | null;
  startedAt: string | null;
  completedAt: string | null;
  releasedAt: string | null;
  releaseMode: "regular" | "excecao" | null;
  legacyFlow: boolean;
  documents: SegmentDocument[];
}

export interface TripSequence {
  freightId: string;
  cycleId: string | null;
  total: number;
  segments: TripSegment[];
}

export const SEGMENT_LIFECYCLE_LABEL: Record<SegmentLifecycle, string> = {
  planned: "Na fila",
  active: "Em andamento",
  completed: "Concluído",
  cancelled: "Cancelado",
};

const SEGMENT_LIFECYCLE_TONE: Record<SegmentLifecycle, DocTone> = {
  planned: "muted",
  active: "info",
  completed: "success",
  cancelled: "muted",
};

const DOC_DONE = new Set(["aprovada", "autorizado", "gerado", "encerrado"]);
const DOC_ERROR = new Set(["reprovada", "rejeitado", "denegado"]);
const DOC_PROCESSING = new Set(["processando", "contingencia", "em_conferencia", "recebida"]);

function docTone(status: string): DocTone {
  if (DOC_DONE.has(status)) return "success";
  if (DOC_ERROR.has(status)) return "danger";
  if (DOC_PROCESSING.has(status)) return "info";
  return "muted";
}

/** "CT-e nº 501 · autorizado", "CIOT 260000000501 · gerado", "MDF-e MDFE-01 · pendente". */
export function segmentDocumentLabel(document: SegmentDocument): string {
  const name = DOC_STREAM_LABEL[document.docType];
  const id =
    document.docType === "ciot"
      ? (document.ciotCode ?? document.reference)
      : document.number
        ? `nº ${document.number}`
        : document.reference;
  return `${name} ${id} · ${docStatusWord(document.docType, document.status)}`;
}

function routeOf(segment: TripSegment): string {
  const from = [segment.sender, segment.senderPlace ? `(${segment.senderPlace})` : null]
    .filter(Boolean)
    .join(" ");
  const to = [segment.recipient, segment.recipientPlace ? `(${segment.recipientPlace})` : null]
    .filter(Boolean)
    .join(" ");
  return [from || "Remetente a definir", to || "Destinatário a definir"].join(" → ");
}

export interface TripSegmentView {
  freightId: string;
  position: number;
  current: boolean;
  title: string;
  route: string;
  product: string | null;
  lifecycle: SegmentLifecycle;
  status: string;
  tone: DocTone;
  release: string | null;
  legacy: boolean;
  documents: { id: string; docType: DocType; label: string; tone: DocTone }[];
}

export interface TripSequenceView {
  title: string;
  hint: string;
  segments: TripSegmentView[];
}

/** null quando o frete não é tiro longo (um trecho só não precisa da sequência). */
export function tripSequenceView(sequence: TripSequence | null): TripSequenceView | null {
  if (!sequence || !sequence.cycleId || sequence.segments.length < 2) return null;
  const current = sequence.segments.find((segment) => segment.current);
  const done = sequence.segments.filter((segment) => segment.lifecycle === "completed").length;
  return {
    title: current
      ? `Tiro longo · trecho ${current.position} de ${sequence.total}`
      : `Tiro longo · ${sequence.total} trechos`,
    hint:
      done === 0
        ? "Cada trecho é um frete com os seus documentos. O próximo começa quando este terminar."
        : `${done} de ${sequence.total} trechos concluídos. Cada trecho tem os seus documentos.`,
    segments: sequence.segments.map((segment) => ({
      freightId: segment.freightId,
      position: segment.position,
      current: segment.current,
      title: `Trecho ${segment.position}${segment.current ? " · este frete" : ""}`,
      route: routeOf(segment),
      product: segment.product,
      lifecycle: segment.lifecycle,
      status: SEGMENT_LIFECYCLE_LABEL[segment.lifecycle],
      tone: SEGMENT_LIFECYCLE_TONE[segment.lifecycle],
      release: segment.releasedAt
        ? segment.releaseMode === "excecao"
          ? "Liberado por exceção"
          : "Viagem liberada"
        : null,
      legacy: segment.legacyFlow,
      documents: segment.documents.map((document) => ({
        id: document.id,
        docType: document.docType,
        label: segmentDocumentLabel(document),
        tone: docTone(document.status),
      })),
    })),
  };
}
