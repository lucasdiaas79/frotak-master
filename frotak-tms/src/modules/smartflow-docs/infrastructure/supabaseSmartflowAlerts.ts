import type { SupabaseClient } from "@supabase/supabase-js";

// Varredura dos alertas do SmartFlow (202612310003, D81): documento parado em processamento,
// encerramento que parou e CIOT em contingência. Roda com a service role, a cada rodada do
// agendador; os alertas por tentativa já abrem sozinhos no banco.

export class SupabaseSmartflowAlertScanner {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  /** Devolve quantos alertas ficaram abertos nos clientes com o SmartFlow ligado. */
  async scan(): Promise<number> {
    const { data, error } = await this.supabase.rpc("smartflow_scan_alerts", {});
    if (error) throw new Error(error.message);
    return typeof data === "number" ? data : Number(data ?? 0) || 0;
  }
}
