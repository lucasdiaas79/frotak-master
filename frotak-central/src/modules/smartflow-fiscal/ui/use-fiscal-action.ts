import { useState } from "react";
import { toast } from "sonner";
import { formatDateTime, toEpoch } from "@/modules/control-panel/ui/format";

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

/** Uma acao por vez em cada secao, com aviso de erro. */
export function useFiscalAction() {
  const [busy, setBusy] = useState<string | null>(null);
  async function run<T>(kind: string, work: () => Promise<T>, fallback: string) {
    setBusy(kind);
    try {
      return await work();
    } catch (error) {
      toast.error(errorText(error, fallback));
      return null;
    } finally {
      setBusy(null);
    }
  }
  return { busy, run };
}

/** "29/12/2026 10:00 por fulano@frotak.com" */
export function when(at: string | null | undefined, by?: string | null) {
  if (!at) return "";
  return `${formatDateTime(toEpoch(at))}${by ? ` por ${by}` : ""}`;
}
