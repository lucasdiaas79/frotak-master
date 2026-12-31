import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformActor } from "@/core/domain/platform-actor";
import { DomainError, isDomainError } from "@/core/domain/domain-error";
import { agentRequest } from "@/core/server/agent-client";
import type { EntitlementRepository } from "@/modules/entitlements/application/entitlement-repository";
import type {
  ModuleRecord,
  OperationsAuditAction,
  OperationsRepository,
} from "@/modules/smartflow-fiscal/application/ports";
import { fiscalDomainError } from "@/modules/smartflow-fiscal/infrastructure/fiscal-rows";
import {
  toActivationOutcome,
  toActivationReport,
  toMonitorSnapshot,
  toTraceResult,
} from "@/modules/smartflow-fiscal/infrastructure/operations-rows";

/** Banco por cliente: o agente da VPS de banco chama as funções no banco do cliente. */
export class AgentOperationsRepository implements OperationsRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async slugOf(tenantId: string) {
    const { data, error } = await this.supabase
      .from("client_databases")
      .select("slug")
      .eq("tenant_id", tenantId)
      .maybeSingle<{ slug: string }>();
    if (error) throw error;
    if (!data) throw new DomainError("NOT_FOUND", "Banco deste cliente não encontrado.");
    return data.slug;
  }

  private async request(method: string, tenantId: string, path: string, body?: unknown) {
    const slug = await this.slugOf(tenantId);
    try {
      return await agentRequest<unknown>(method, `/clients/${slug}/smartflow${path}`, body);
    } catch (error) {
      if (isDomainError(error)) throw fiscalDomainError(error.message) ?? error;
      throw error;
    }
  }

  async activation(tenantId: string) {
    return toActivationReport(await this.request("GET", tenantId, "/activation"));
  }

  async activate(tenantId: string, actorLabel: string) {
    return toActivationOutcome(
      await this.request("POST", tenantId, "/activate", { actor: actorLabel }),
    );
  }

  async deactivate(tenantId: string, actorLabel: string) {
    return toActivationOutcome(
      await this.request("POST", tenantId, "/deactivate", { actor: actorLabel }),
    );
  }

  async monitor(tenantId: string, hours: number) {
    return toMonitorSnapshot(await this.request("GET", tenantId, `/monitor?hours=${hours}`));
  }

  async trace(tenantId: string, query: string) {
    return toTraceResult(
      await this.request("GET", tenantId, `/trace?q=${encodeURIComponent(query)}`),
    );
  }

  async resolveAlert(tenantId: string, alertId: string, actorEmail: string) {
    await this.request("POST", tenantId, `/alerts/${alertId}/resolve`, { actor: actorEmail });
  }
}

/** Banco único: as mesmas funções, direto com service_role. */
export class SupabaseOperationsRepository implements OperationsRepository {
  private readonly supabase: SupabaseClient;
  private readonly actorUserId: string;

  /** O banco liga o módulo em nome de quem pediu (master_set_tenant_module confere o papel). */
  constructor(supabase: SupabaseClient, actorUserId: string) {
    this.supabase = supabase;
    this.actorUserId = actorUserId;
  }

  private async rpc(name: string, args: Record<string, unknown>) {
    const { data, error } = await this.supabase.rpc(name, args);
    if (error) {
      const known = fiscalDomainError(error.message ?? "");
      if (known) throw known;
      if ((error.message ?? "").includes("ACTOR_FORBIDDEN")) {
        throw new DomainError("FORBIDDEN", "Seu papel no Master não permite ligar o SmartFlow.");
      }
      throw new Error(`${name}: ${error.message}`);
    }
    return data as unknown;
  }

  async activation(tenantId: string) {
    return toActivationReport(
      await this.rpc("smartflow_admin_activation", { p_tenant_id: tenantId }),
    );
  }

  async activate(tenantId: string, actorLabel: string) {
    return toActivationOutcome(
      await this.rpc("smartflow_admin_activate", {
        p_tenant_id: tenantId,
        p_actor: actorLabel,
        p_actor_user_id: this.actorUserId,
      }),
    );
  }

  async deactivate(tenantId: string, actorLabel: string) {
    return toActivationOutcome(
      await this.rpc("smartflow_admin_deactivate", {
        p_tenant_id: tenantId,
        p_actor: actorLabel,
        p_actor_user_id: this.actorUserId,
      }),
    );
  }

  async monitor(tenantId: string, hours: number) {
    return toMonitorSnapshot(
      await this.rpc("smartflow_admin_monitor", { p_tenant_id: tenantId, p_hours: hours }),
    );
  }

  async trace(tenantId: string, query: string) {
    return toTraceResult(
      await this.rpc("smartflow_admin_trace", { p_tenant_id: tenantId, p_query: query }),
    );
  }

  async resolveAlert(tenantId: string, alertId: string, actorEmail: string) {
    await this.rpc("smartflow_admin_resolve_alert", {
      p_tenant_id: tenantId,
      p_alert_id: alertId,
      p_actor: actorEmail,
    });
  }
}

/**
 * Catálogo do Central. Banco por cliente: o banco do cliente já ligou o módulo, aqui a ficha
 * passa a mostrar o mesmo. Banco único: a função do banco já gravou na mesma tabela.
 */
export class CentralModuleRecord implements ModuleRecord {
  private readonly central: Pick<EntitlementRepository, "findByTenant" | "setModule">;
  private readonly mirror: boolean;

  /** central: as liberações gravadas no banco do Central (SupabaseEntitlementRepository). */
  constructor(central: Pick<EntitlementRepository, "findByTenant" | "setModule">, mirror: boolean) {
    this.central = central;
    this.mirror = mirror;
  }

  async modules(tenantId: string) {
    const current = await this.central.findByTenant(tenantId);
    return current ? { products: [...current.products], modules: [...current.modules] } : null;
  }

  async setSmartflow(tenantId: string, enabled: boolean, actorUserId: string) {
    if (!this.mirror) return;
    await this.central.setModule({ tenantId, module: "smartflow_docs", enabled, actorUserId });
  }
}

/** A auditoria fica no Central nos dois modos. */
export class SupabaseOperationsAudit {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async record(
    actor: PlatformActor,
    tenantId: string,
    action: OperationsAuditAction,
    metadata: Record<string, unknown>,
  ) {
    const { error } = await this.supabase.from("audit_logs").insert({
      actor_user_id: actor.userId,
      tenant_id: tenantId,
      action: `master.${action}`,
      entity_type: "tenant",
      entity_id: tenantId,
      metadata: { ...metadata, actor_email: actor.email, actor_role: actor.role },
    });
    if (error) throw new Error(error.message);
  }
}
