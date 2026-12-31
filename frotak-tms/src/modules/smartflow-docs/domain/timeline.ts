import { docStatusWord, integrationLabel } from "@/modules/smartflow-docs/domain/events";
import { DOC_STREAM_LABEL, type DocType } from "@/modules/smartflow-docs/domain/microstatus";
import type { DocEvent, FiscalDocument } from "@/modules/smartflow-docs/domain/types";

// Histórico documental com filtro por documento (demanda 43, D80): quem fez, quando, de onde veio
// (integração) e o antes e o depois de cada documento. O histórico não muda; a tela só filtra.

export type TimelineFilter = "todos" | DocType | "frete";

const DOC_ORDER: readonly DocType[] = ["nfe", "cte", "ciot", "mdfe"];

function isDocType(value: string): value is DocType {
  return (DOC_ORDER as readonly string[]).includes(value);
}

/** Documento a que o evento pertence; liberação, pacote e ativação ficam em "Frete". */
export function eventDocType(event: Pick<DocEvent, "docType" | "eventType">): DocType | null {
  if (event.docType) return event.docType;
  const prefix = event.eventType.split(".")[0] ?? "";
  return isDocType(prefix) ? prefix : null;
}

export interface TimelineFilterOption {
  id: TimelineFilter;
  label: string;
  count: number;
}

/** Todos, cada documento que tem evento e Frete, com a contagem de cada um. */
export function timelineFilters(events: readonly DocEvent[]): TimelineFilterOption[] {
  const counts = new Map<TimelineFilter, number>();
  for (const event of events) {
    const key: TimelineFilter = eventDocType(event) ?? "frete";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const options: TimelineFilterOption[] = [{ id: "todos", label: "Todos", count: events.length }];
  for (const type of DOC_ORDER) {
    const count = counts.get(type) ?? 0;
    if (count > 0) options.push({ id: type, label: DOC_STREAM_LABEL[type], count });
  }
  const freight = counts.get("frete") ?? 0;
  if (freight > 0) options.push({ id: "frete", label: "Frete", count: freight });
  return options;
}

export function parseTimelineFilter(value: string): TimelineFilter | null {
  if (value === "todos" || value === "frete") return value;
  return isDocType(value) ? value : null;
}

export function filterDocEvents(events: readonly DocEvent[], filter: TimelineFilter): DocEvent[] {
  if (filter === "todos") return [...events];
  return events.filter((event) => (eventDocType(event) ?? "frete") === filter);
}

/** Documento do evento como o operador reconhece: "CT-e nº 501", "CIOT 260000000501". */
export function eventDocumentLabel(
  event: Pick<DocEvent, "documentId" | "docType" | "eventType">,
  documents: readonly FiscalDocument[],
): string | null {
  if (!event.documentId) return null;
  const document = documents.find((item) => item.id === event.documentId);
  const type = document?.docType ?? eventDocType(event);
  if (!type) return null;
  const name = DOC_STREAM_LABEL[type];
  if (!document) return name;
  if (type === "ciot") return `CIOT ${document.ciotCode ?? document.reference}`;
  return document.number ? `${name} nº ${document.number}` : `${name} ${document.reference}`;
}

/** "pendente → autorizado" quando o evento mudou a situação de um documento. */
export function eventStatusChange(
  event: Pick<DocEvent, "docType" | "eventType" | "fromStatus" | "toStatus">,
): string | null {
  const type = eventDocType(event);
  if (!type || !event.fromStatus || !event.toStatus || event.fromStatus === event.toStatus) {
    return null;
  }
  return `${docStatusWord(type, event.fromStatus)} → ${docStatusWord(type, event.toStatus)}`;
}

/** Integração de onde veio o evento, quando quem aparece não é a própria integração. */
export function eventIntegration(
  event: Pick<DocEvent, "actorKind" | "integration">,
): string | null {
  if (event.actorKind === "integracao") return null;
  return integrationLabel(event.integration);
}
