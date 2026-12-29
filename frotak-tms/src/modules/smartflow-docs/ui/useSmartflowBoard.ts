import { useCallback, useEffect, useRef, useState } from "react";
import {
  getSmartflowAccess,
  smartflowChanges,
  smartflowRepository,
} from "@/modules/smartflow-docs/container";
import type { SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import type { FreightSmartflowState } from "@/modules/smartflow-docs/domain/types";

// O Master liga e desliga o modulo sem deploy: revalida a cada minuto e na volta do foco, como o
// menu do app (AppLayout). Desligado, a Central de Fretes fica exatamente como antes (D2).
const ACCESS_REFRESH_MS = 60_000;

export interface SmartflowBoard {
  /** A primeira verificacao do modulo terminou. */
  ready: boolean;
  enabled: boolean;
  access: SmartflowAccess | null;
  states: ReadonlyMap<string, FreightSmartflowState>;
  stateOf(freightId: string | null | undefined): FreightSmartflowState | undefined;
  reload(): void;
}

const EMPTY = new Map<string, FreightSmartflowState>();

function sameAccess(a: SmartflowAccess | null, b: SmartflowAccess | null) {
  return (
    a?.tenantId === b?.tenantId &&
    a?.workspaceId === b?.workspaceId &&
    a?.moduleEnabled === b?.moduleEnabled &&
    (a?.permissions ?? []).join() === (b?.permissions ?? []).join()
  );
}

export function useSmartflowBoard(): SmartflowBoard {
  const [ready, setReady] = useState(false);
  const [access, setAccess] = useState<SmartflowAccess | null>(null);
  const [states, setStates] = useState<ReadonlyMap<string, FreightSmartflowState>>(EMPTY);
  const [nonce, setNonce] = useState(0);
  const accessRef = useRef<SmartflowAccess | null>(null);

  useEffect(() => {
    let cancelled = false;
    const check = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      getSmartflowAccess()
        .then((next) => {
          if (cancelled) return;
          if (!sameAccess(accessRef.current, next)) {
            accessRef.current = next;
            setAccess(next);
          }
        })
        .catch((error) => {
          console.warn("[smartflow] acesso indisponível", error);
          if (!cancelled && accessRef.current) {
            accessRef.current = null;
            setAccess(null);
          }
        })
        .finally(() => {
          if (!cancelled) setReady(true);
        });
    };
    check();
    const timer = window.setInterval(check, ACCESS_REFRESH_MS);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);

  const tenantId = access?.moduleEnabled ? access.tenantId : "";

  useEffect(() => {
    if (!tenantId) {
      setStates(EMPTY);
      return;
    }
    let cancelled = false;
    const load = () =>
      smartflowRepository
        .listStates(tenantId)
        .then((list) => {
          if (!cancelled) setStates(new Map(list.map((state) => [state.freightId, state])));
        })
        .catch((error) => console.error("[smartflow] falha ao carregar o quadro", error));

    void load();
    const stop = smartflowChanges.watchStates(tenantId, {
      onChange(change) {
        setStates((current) => {
          const next = new Map(current);
          if (change.type === "removed") next.delete(change.freightId);
          else next.set(change.state.freightId, change.state);
          return next;
        });
      },
      onStatus(status) {
        if (status.reconnected) void load();
      },
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [tenantId, nonce]);

  const stateOf = useCallback(
    (freightId: string | null | undefined) => (freightId ? states.get(freightId) : undefined),
    [states],
  );
  const reload = useCallback(() => setNonce((current) => current + 1), []);

  return {
    ready,
    enabled: !!access?.moduleEnabled,
    access,
    states,
    stateOf,
    reload,
  };
}
