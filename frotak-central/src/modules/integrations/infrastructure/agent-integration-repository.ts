import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlatformActor } from "@/core/domain/platform-actor";
import { DomainError } from "@/core/domain/domain-error";
import { agentRequest } from "@/core/server/agent-client";
import {
  friendlyTrackerError,
  type IntegrationCredentials,
  type IntegrationProviderCode,
  type IntegrationSyncResult,
} from "@/modules/integrations/domain/integrations";
import type {
  IntegrationAudit,
  SaveIntegrationInput,
  TenantIntegrationRepository,
} from "@/modules/integrations/application/ports";
import {
  toTenantIntegrations,
  type RawTenantIntegrations,
} from "@/modules/integrations/infrastructure/integration-rows";

type SyncStats = {
  trackerVehicles?: number;
  linkedVehicles?: number;
  packetsApplied?: number;
  currentPositionsApplied?: number;
  syncedVehicles?: number;
};

/** Resposta do TMS (pelo agente) para a mensagem do operador. */
export function syncResultFrom(
  status: number,
  body: { ok?: boolean; message?: string; stats?: SyncStats } | null,
): IntegrationSyncResult {
  const stats = body?.stats ?? {};
  const counts = {
    trackerVehicles: stats.trackerVehicles ?? null,
    linkedVehicles: stats.linkedVehicles ?? null,
    packetsApplied:
      stats.packetsApplied === undefined
        ? null
        : stats.packetsApplied + (stats.currentPositionsApplied ?? 0),
    syncedVehicles: stats.syncedVehicles ?? null,
  };
  if (status === 202) {
    return { ok: true, message: "Uma sincronização já estava rodando agora.", ...counts };
  }
  if (status === 200 && body?.ok) {
    const message =
      counts.linkedVehicles === 0
        ? "Conexão certa, mas nenhuma placa da Sascar está cadastrada no TMS deste cliente."
        : `Sincronizado: ${counts.syncedVehicles ?? 0} veículo(s) com posição nova.`;
    return { ok: true, message, ...counts };
  }
  if (status === 0) {
    return { ok: false, message: "O TMS do cliente não respondeu.", ...counts };
  }
  if (status === 401) {
    return { ok: false, message: "O TMS recusou o token do agendamento.", ...counts };
  }
  return {
    ok: false,
    message: body?.message ? friendlyTrackerError(body.message) : `O TMS respondeu ${status}.`,
    ...counts,
  };
}

/** Banco por cliente: tudo passa pelo agente, que grava no banco do cliente. */
export class AgentTenantIntegrationRepository implements TenantIntegrationRepository {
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

  async load(tenantId: string) {
    const slug = await this.slugOf(tenantId);
    return toTenantIntegrations(
      await agentRequest<RawTenantIntegrations>("GET", `/clients/${slug}/integrations`),
    );
  }

  async save(tenantId: string, input: SaveIntegrationInput) {
    const slug = await this.slugOf(tenantId);
    return toTenantIntegrations(
      await agentRequest<RawTenantIntegrations>(
        "POST",
        `/clients/${slug}/integrations/${input.provider}`,
        {
          status: input.status,
          config: { wsdlUrl: input.wsdlUrl },
          credentials: input.credentials,
          actor: input.actorEmail,
        },
      ),
    );
  }

  async remove(tenantId: string, provider: IntegrationProviderCode) {
    const slug = await this.slugOf(tenantId);
    return toTenantIntegrations(
      await agentRequest<RawTenantIntegrations>(
        "DELETE",
        `/clients/${slug}/integrations/${provider}`,
      ),
    );
  }

  async readCredentials(
    tenantId: string,
    provider: IntegrationProviderCode,
  ): Promise<IntegrationCredentials | null> {
    const slug = await this.slugOf(tenantId);
    const stored = await agentRequest<Partial<IntegrationCredentials>>(
      "GET",
      `/clients/${slug}/integrations/${provider}/credentials`,
    );
    return stored?.user && stored.password
      ? { user: stored.user, password: stored.password, wsdlUrl: stored.wsdlUrl ?? null }
      : null;
  }

  async syncNow(tenantId: string, provider: IntegrationProviderCode) {
    const slug = await this.slugOf(tenantId);
    const response = await agentRequest<{
      status: number;
      body: { ok?: boolean; message?: string; stats?: SyncStats } | null;
    }>("POST", `/clients/${slug}/integrations/${provider}/sync`);
    return syncResultFrom(response.status, response.body);
  }
}

/** A auditoria fica no Central nos dois modos. A senha nunca entra no registro. */
export class SupabaseIntegrationAudit implements IntegrationAudit {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async record(
    actor: PlatformActor,
    tenantId: string,
    action: "saved" | "removed" | "synced",
    metadata: Record<string, unknown>,
  ) {
    const { error } = await this.supabase.from("audit_logs").insert({
      actor_user_id: actor.userId,
      tenant_id: tenantId,
      action: `master.client_integration_${action}`,
      entity_type: "tenant",
      entity_id: tenantId,
      metadata: { ...metadata, actor_email: actor.email, actor_role: actor.role },
    });
    if (error) throw new Error(error.message);
  }
}
