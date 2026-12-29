import { useEffect, useState } from "react";
import { smartflowChanges, smartflowRepository } from "@/modules/smartflow-docs/container";
import { sortDocEvents } from "@/modules/smartflow-docs/domain/events";
import type { DocEvent, FiscalDocument } from "@/modules/smartflow-docs/domain/types";

const EVENT_LIMIT = 200;

export interface SmartflowFreightDetail {
  loading: boolean;
  error: string | null;
  documents: FiscalDocument[];
  events: DocEvent[];
}

/** Documentos e timeline de um frete, em tempo real (demandas 04 e 43). */
export function useSmartflowFreight(
  freightId: string | null | undefined,
  canRead: boolean,
): SmartflowFreightDetail {
  const [detail, setDetail] = useState<SmartflowFreightDetail>({
    loading: false,
    error: null,
    documents: [],
    events: [],
  });

  useEffect(() => {
    if (!freightId || !canRead) {
      setDetail({ loading: false, error: null, documents: [], events: [] });
      return;
    }
    let cancelled = false;
    let timer: number | undefined;

    const load = async () => {
      try {
        const [documents, events] = await Promise.all([
          smartflowRepository.listDocuments(freightId),
          smartflowRepository.listEvents(freightId, EVENT_LIMIT),
        ]);
        if (!cancelled) {
          setDetail({ loading: false, error: null, documents, events: sortDocEvents(events) });
        }
      } catch (error) {
        if (!cancelled) {
          setDetail((current) => ({
            ...current,
            loading: false,
            error: error instanceof Error ? error.message : "Falha ao carregar os documentos.",
          }));
        }
      }
    };

    setDetail({ loading: true, error: null, documents: [], events: [] });
    void load();
    // Varias mudancas chegam juntas (documento, evento, microstatus): recarrega uma vez so.
    const stop = smartflowChanges.watchFreight(freightId, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 250);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stop();
    };
  }, [freightId, canRead]);

  return detail;
}
