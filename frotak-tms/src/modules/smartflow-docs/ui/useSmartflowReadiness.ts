import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  getSmartflowAccess,
  getSmartflowReadiness,
  smartflowReadinessFeed,
} from "@/modules/smartflow-docs/container";
import type { SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import type { ReadinessReport, ReadinessSnapshot } from "@/modules/smartflow-docs/domain/readiness";

export interface SmartflowReadinessState {
  loading: boolean;
  error: string | null;
  snapshot: ReadinessSnapshot | null;
  report: ReadinessReport | null;
  reload(): void;
}

/**
 * Checklist de prontidao do frete (demanda 07), em tempo real: qualquer mudanca de documento,
 * cadastro ou emitente recalcula. Integracoes nao passam pelo tempo real; a volta do foco relê.
 */
export function useSmartflowReadiness(
  freightId: string | null | undefined,
  tenantId: string | null | undefined,
  enabled: boolean,
): SmartflowReadinessState {
  const [state, setState] = useState<Omit<SmartflowReadinessState, "reload">>({
    loading: false,
    error: null,
    snapshot: null,
    report: null,
  });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((current) => current + 1), []);

  useEffect(() => {
    if (!freightId || !tenantId || !enabled) {
      setState({ loading: false, error: null, snapshot: null, report: null });
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const { snapshot, report } = await getSmartflowReadiness(freightId);
        if (!cancelled) setState({ loading: false, error: null, snapshot, report });
      } catch (error) {
        if (!cancelled) {
          setState((current) => ({
            ...current,
            loading: false,
            error: smartflowErrorMessage(error instanceof Error ? error.message : String(error)),
          }));
        }
      }
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), 300);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") schedule();
    };

    setState((current) => ({ ...current, loading: true, error: null }));
    void load();
    const stop = smartflowReadinessFeed.watchReadiness({ freightId, tenantId }, schedule);
    window.addEventListener("focus", schedule);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stop();
      window.removeEventListener("focus", schedule);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [freightId, tenantId, enabled, nonce]);

  return { ...state, reload };
}

const ACCESS_REFRESH_MS = 60_000;

// Um acesso so para a tela inteira: cada linha da tabela de cadastro le o mesmo valor, sem uma
// consulta por linha. A primeira inscricao comeca a conferir; a ultima que sai para.
let sharedAccess: SmartflowAccess | null = null;
let sharedKey = "";
let sharedTimer: number | undefined;
let sharedInflight = false;
const accessListeners = new Set<() => void>();

function publishAccess(next: SmartflowAccess | null) {
  const key = next ? `${next.tenantId}|${next.moduleEnabled}|${next.permissions.join()}` : "";
  if (key === sharedKey) return;
  sharedKey = key;
  sharedAccess = next;
  for (const listener of accessListeners) listener();
}

function refreshAccess() {
  if (sharedInflight || document.visibilityState === "hidden") return;
  sharedInflight = true;
  getSmartflowAccess()
    .then(publishAccess)
    .catch(() => publishAccess(null))
    .finally(() => {
      sharedInflight = false;
    });
}

function subscribeAccess(listener: () => void) {
  accessListeners.add(listener);
  if (accessListeners.size === 1) {
    refreshAccess();
    sharedTimer = window.setInterval(refreshAccess, ACCESS_REFRESH_MS);
    window.addEventListener("focus", refreshAccess);
  }
  return () => {
    accessListeners.delete(listener);
    if (accessListeners.size === 0) {
      window.clearInterval(sharedTimer);
      window.removeEventListener("focus", refreshAccess);
    }
  };
}

/** Acesso ao SmartFlow fora da Central de Fretes (telas de cadastro). null = modulo desligado. */
export function useSmartflowAccess(): SmartflowAccess | null {
  return useSyncExternalStore(
    subscribeAccess,
    () => sharedAccess,
    () => null,
  );
}
