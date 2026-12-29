import { useCallback, useEffect, useRef, useState } from "react";
import { smartflowReadinessFeed } from "@/modules/smartflow-docs/container";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";

export interface SmartflowLiveState<T> {
  loading: boolean;
  error: string | null;
  data: T | null;
  reload(): void;
}

/**
 * Le um retrato do frete e le de novo a cada mudanca de documento, rascunho ou cadastro (mesmo
 * feed do checklist), e na volta do foco. Usado pela secao de NF-e e pelo rascunho (Onda 3).
 */
export function useSmartflowLive<T>(
  freightId: string | null | undefined,
  tenantId: string | null | undefined,
  enabled: boolean,
  loader: (freightId: string) => Promise<T>,
): SmartflowLiveState<T> {
  const [state, setState] = useState<Omit<SmartflowLiveState<T>, "reload">>({
    loading: false,
    error: null,
    data: null,
  });
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((current) => current + 1), []);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    if (!freightId || !tenantId || !enabled) {
      setState({ loading: false, error: null, data: null });
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let sequence = 0;
    const load = async () => {
      const mine = ++sequence;
      try {
        const data = await loaderRef.current(freightId);
        if (!cancelled && mine === sequence) setState({ loading: false, error: null, data });
      } catch (error) {
        if (!cancelled && mine === sequence) {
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
      timer = window.setTimeout(() => void load(), 250);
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
