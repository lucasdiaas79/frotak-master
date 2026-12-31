import { useCallback, useEffect, useRef, useState } from "react";
import {
  loadSmartflowPackage,
  SMARTFLOW_OFF,
  type SmartflowPackageState,
} from "@/lib/smartflowPackage";

/**
 * Pacote documental do SmartFlow na etapa CT-e / MDF-e. O motorista nao le as tabelas do pacote
 * pelo realtime, entao o app consulta a cada 10 s, ao voltar para o app e quando a viagem muda.
 */
export function useSmartflowPackage(active: boolean, refreshKey: string | null) {
  const [state, setState] = useState<SmartflowPackageState>(SMARTFLOW_OFF);
  const [loaded, setLoaded] = useState(false);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++request.current;
    try {
      const next = await loadSmartflowPackage();
      if (request.current === id) setState(next);
      return next;
    } finally {
      if (request.current === id) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!active) {
      request.current += 1;
      setState(SMARTFLOW_OFF);
      setLoaded(false);
      return;
    }
    const safe = () => {
      if (document.visibilityState === "hidden") return;
      void refresh().catch(() => undefined);
    };
    safe();
    const interval = window.setInterval(safe, 10000);
    window.addEventListener("focus", safe);
    document.addEventListener("visibilitychange", safe);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", safe);
      document.removeEventListener("visibilitychange", safe);
    };
  }, [active, refreshKey, refresh]);

  return { state, loaded, refresh };
}
