import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformActor } from "@/core/domain/platform-actor";
import { DomainError, isDomainError } from "@/core/domain/domain-error";
import { agentRequest } from "@/core/server/agent-client";
import type { EmitterDraft, FiscalProvider } from "@/modules/smartflow-fiscal/domain/fiscal";
import type {
  FiscalAudit,
  FiscalAuditAction,
  FiscalRepository,
  IntegrationPatch,
  SealedSecret,
} from "@/modules/smartflow-fiscal/application/ports";
import {
  fiscalDomainError,
  toFiscalOverview,
} from "@/modules/smartflow-fiscal/infrastructure/fiscal-rows";

function sealedOnly(raw: unknown): Record<string, SealedSecret> {
  const result: Record<string, SealedSecret> = {};
  if (typeof raw !== "object" || raw === null) return result;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === "object" && value !== null && (value as SealedSecret).alg === "A256GCM") {
      result[key] = value as SealedSecret;
    }
  }
  return result;
}

/** Banco por cliente: o agente da VPS de banco chama as funcoes smartflow_admin_* no banco dele. */
export class AgentFiscalRepository implements FiscalRepository {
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

  async load(tenantId: string) {
    return toFiscalOverview(await this.request("GET", tenantId, ""));
  }

  async saveEmitter(tenantId: string, emitter: EmitterDraft, actorEmail: string) {
    return toFiscalOverview(
      await this.request("POST", tenantId, "/emitter", { emitter, actor: actorEmail }),
    );
  }

  async saveIntegration(
    tenantId: string,
    provider: FiscalProvider,
    patch: IntegrationPatch,
    actorEmail: string,
  ) {
    return toFiscalOverview(
      await this.request("POST", tenantId, `/integrations/${provider}`, {
        patch,
        actor: actorEmail,
      }),
    );
  }

  async secrets(tenantId: string, provider: FiscalProvider) {
    return sealedOnly(await this.request("GET", tenantId, `/integrations/${provider}/secrets`));
  }

  async remove(tenantId: string, provider: FiscalProvider) {
    return toFiscalOverview(await this.request("DELETE", tenantId, `/integrations/${provider}`));
  }
}

/** Banco unico: as mesmas funcoes, direto com service_role. */
export class SupabaseFiscalRepository implements FiscalRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async rpc(name: string, args: Record<string, unknown>) {
    const { data, error } = await this.supabase.rpc(name, args);
    if (error) {
      const known = fiscalDomainError(error.message ?? "");
      if (known) throw known;
      throw new Error(`${name}: ${error.message}`);
    }
    return data as unknown;
  }

  async load(tenantId: string) {
    return toFiscalOverview(await this.rpc("smartflow_admin_fiscal", { p_tenant_id: tenantId }));
  }

  async saveEmitter(tenantId: string, emitter: EmitterDraft, actorEmail: string) {
    return toFiscalOverview(
      await this.rpc("smartflow_admin_save_emitter", {
        p_tenant_id: tenantId,
        p_emitter: emitter,
        p_actor: actorEmail,
      }),
    );
  }

  async saveIntegration(
    tenantId: string,
    provider: FiscalProvider,
    patch: IntegrationPatch,
    actorEmail: string,
  ) {
    return toFiscalOverview(
      await this.rpc("smartflow_admin_save_integration", {
        p_tenant_id: tenantId,
        p_provider: provider,
        p_patch: patch,
        p_actor: actorEmail,
      }),
    );
  }

  async secrets(tenantId: string, provider: FiscalProvider) {
    return sealedOnly(
      await this.rpc("smartflow_admin_secrets", { p_tenant_id: tenantId, p_provider: provider }),
    );
  }

  async remove(tenantId: string, provider: FiscalProvider) {
    return toFiscalOverview(
      await this.rpc("smartflow_admin_remove_integration", {
        p_tenant_id: tenantId,
        p_provider: provider,
      }),
    );
  }
}

/** A auditoria fica no Central nos dois modos. Nenhum segredo entra no registro. */
export class SupabaseFiscalAudit implements FiscalAudit {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async record(
    actor: PlatformActor,
    tenantId: string,
    action: FiscalAuditAction,
    metadata: Record<string, unknown>,
  ) {
    const { error } = await this.supabase.from("audit_logs").insert({
      actor_user_id: actor.userId,
      tenant_id: tenantId,
      action: `master.smartflow_${action}`,
      entity_type: "tenant",
      entity_id: tenantId,
      metadata: { ...metadata, actor_email: actor.email, actor_role: actor.role },
    });
    if (error) throw new Error(error.message);
  }
}
