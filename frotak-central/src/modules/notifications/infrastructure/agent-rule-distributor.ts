import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { DomainError } from "@/core/domain/domain-error";
import { agentRequest } from "@/core/server/agent-client";
import type {
  DistributionReport,
  ManualNotificationDispatcher,
  ManualNotificationReport,
  NotificationRuleDistributor,
} from "@/modules/notifications/application/ports";
import {
  rulesForTenant,
  type ManualNotificationPayload,
  type NotificationRule,
} from "@/modules/notifications/domain/rule";
import { ruleToSyncRow } from "@/modules/notifications/infrastructure/supabase-notification-rules";

/**
 * Banco por cliente: quem avalia as regras e o banco de cada cliente. Cada um recebe as regras
 * gerais e as dele, pelo agente da VPS de banco. Cliente fora do ar nao impede os outros; fica no
 * relatorio e recebe na proxima gravacao (ou no botao "Reenviar para os clientes").
 */
export class AgentNotificationRuleDistributor implements NotificationRuleDistributor {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async distribute(rules: NotificationRule[]): Promise<DistributionReport> {
    const { data, error } = await this.supabase.from("client_databases").select("slug, tenant_id");
    if (error) throw new Error(error.message);
    const report: DistributionReport = { clients: 0, failures: [] };
    for (const client of (data ?? []) as Array<{ slug: string; tenant_id: string }>) {
      try {
        await agentRequest("POST", `/clients/${client.slug}/notification-rules`, {
          rules: rulesForTenant(rules, client.tenant_id).map(ruleToSyncRow),
        });
        report.clients += 1;
      } catch (reason) {
        report.failures.push({
          client: client.slug,
          message:
            reason instanceof DomainError ? reason.message : "O servidor de bancos não respondeu.",
        });
      }
    }
    return report;
  }
}

/** Banco unico: as regras ja estao no banco que avalia. */
export const sameDatabaseDistributor: NotificationRuleDistributor = {
  distribute: async () => ({ clients: 0, failures: [] }),
};

/** Banco por cliente: envia a notificacao manual para cada cliente via agente da VPS de banco. */
export class AgentManualNotificationDispatcher implements ManualNotificationDispatcher {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async dispatch(input: ManualNotificationPayload): Promise<ManualNotificationReport> {
    let query = this.supabase.from("client_databases").select("slug, tenant_id");
    if (input.tenantId) {
      query = query.eq("tenant_id", input.tenantId);
    }
    const { data, error } = await query;
    if (error) throw new Error(error.message);

    const clients = (data ?? []) as Array<{ slug: string; tenant_id: string }>;
    if (input.tenantId && clients.length === 0) {
      throw new DomainError("NOT_FOUND", "Este cliente não tem banco ativo no servidor.");
    }

    const report: ManualNotificationReport = { clients: 0, recipients: 0, failures: [] };
    for (const client of clients) {
      try {
        const response = await agentRequest<{ ok: boolean; recipients?: number }>(
          "POST",
          `/clients/${client.slug}/notifications/manual`,
          { title: input.title, body: input.body, linkPath: input.linkPath },
        );
        report.clients += 1;
        report.recipients += Number(response.recipients ?? 0);
      } catch (reason) {
        report.failures.push({
          client: client.slug,
          message:
            reason instanceof DomainError ? reason.message : "O servidor de bancos não respondeu.",
        });
      }
    }
    return report;
  }
}

/** Banco unico: chama a RPC no proprio Supabase. */
export class DatabaseManualNotificationDispatcher implements ManualNotificationDispatcher {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async dispatch(input: ManualNotificationPayload): Promise<ManualNotificationReport> {
    const { data, error } = await this.supabase.rpc("master_emit_manual_notification", {
      p_tenant: input.tenantId,
      p_title: input.title,
      p_body: input.body,
      p_link_path: input.linkPath,
    });
    if (error) {
      const pg = error as PostgrestError;
      if (
        pg.code === "42883" ||
        pg.code === "PGRST202" ||
        /master_emit_manual_notification/.test(pg.message ?? "")
      ) {
        throw new DomainError(
          "UNAVAILABLE",
          "Disparo manual indisponível: aplique a migration 202611260002_manual_notifications no banco.",
        );
      }
      throw new Error(error.message);
    }
    return {
      clients: input.tenantId ? 1 : 0,
      recipients: Number(data ?? 0),
      failures: [],
    };
  }
}
