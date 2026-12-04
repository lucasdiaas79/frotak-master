import type { SupabaseClient } from "@supabase/supabase-js";
import { DomainError } from "@/core/domain/domain-error";
import type {
  IntegrationCredentials,
  IntegrationProviderCode,
} from "@/modules/integrations/domain/integrations";
import type {
  SaveIntegrationInput,
  TenantIntegrationRepository,
} from "@/modules/integrations/application/ports";
import {
  toTenantIntegrations,
  type RawIntegration,
} from "@/modules/integrations/infrastructure/integration-rows";

type IntegrationRow = {
  id: string;
  provider: string;
  status: string;
  config: Record<string, unknown> | null;
  last_synced_at: string | null;
  last_error: string | null;
};

type CredentialRow = {
  integration_id: string;
  credentials: Record<string, unknown> | null;
  updated_at: string | null;
  updated_by: string | null;
};

/**
 * Banco unico: o Central e o TMS usam o mesmo banco, entao grava direto nas tabelas do TMS
 * (service role). A frota e o cursor sao do workspace padrao, como no agente.
 */
export class SupabaseTenantIntegrationRepository implements TenantIntegrationRepository {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async workspaceOf(tenantId: string) {
    const { data, error } = await this.supabase
      .from("workspaces")
      .select("id")
      .eq("tenant_id", tenantId)
      .neq("status", "archived")
      .order("is_default", { ascending: false })
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle<{ id: string }>();
    if (error) throw error;
    if (!data) throw new DomainError("NOT_FOUND", "Cliente sem área de trabalho ativa.");
    return data.id;
  }

  private async credentialsOf(integrationIds: string[]) {
    if (!integrationIds.length) return new Map<string, CredentialRow>();
    const { data, error } = await this.supabase
      .from("workspace_integration_credentials")
      .select("integration_id, credentials, updated_at, updated_by")
      .in("integration_id", integrationIds);
    if (error) throw error;
    return new Map(((data ?? []) as CredentialRow[]).map((row) => [row.integration_id, row]));
  }

  async load(tenantId: string) {
    const workspaceId = await this.workspaceOf(tenantId);
    const [integrations, states, vehicles] = await Promise.all([
      this.supabase
        .from("workspace_integrations")
        .select("id, provider, status, config, last_synced_at, last_error")
        .eq("workspace_id", workspaceId),
      this.supabase
        .from("integration_sync_state")
        .select("integration, synced_at, metadata")
        .eq("tenant_id", tenantId)
        .eq("scope", "positions"),
      this.supabase
        .from("vehicles")
        .select("plate, sascar_id, last_position_at")
        .eq("tenant_id", tenantId),
    ]);
    for (const result of [integrations, states, vehicles]) if (result.error) throw result.error;

    const rows = (integrations.data ?? []) as IntegrationRow[];
    const credentials = await this.credentialsOf(rows.map((row) => row.id));
    const stateByProvider = new Map(
      (
        (states.data ?? []) as Array<{
          integration: string;
          synced_at: string | null;
          metadata: Record<string, unknown> | null;
        }>
      ).map((row) => [row.integration, row]),
    );
    const fleet = (vehicles.data ?? []) as Array<{
      plate: string;
      sascar_id: string | null;
      last_position_at: string | null;
    }>;
    const positions = fleet.map((vehicle) => vehicle.last_position_at).filter(Boolean) as string[];

    return toTenantIntegrations({
      integrations: rows.map((row): RawIntegration => {
        const secret = credentials.get(row.id);
        const state = stateByProvider.get(row.provider);
        return {
          provider: row.provider,
          status: row.status,
          config: row.config,
          lastSyncedAt: row.last_synced_at,
          lastError: row.last_error,
          user: typeof secret?.credentials?.user === "string" ? secret.credentials.user : null,
          hasPassword: Boolean(secret?.credentials?.password),
          credentialsUpdatedAt: secret?.updated_at ?? null,
          credentialsUpdatedBy: secret?.updated_by ?? null,
          syncedAt: state?.synced_at ?? null,
          syncMetadata: state?.metadata ?? null,
        };
      }),
      fleet: {
        plates: fleet.map((vehicle) => vehicle.plate).sort(),
        linked: fleet.filter((vehicle) => vehicle.sascar_id).length,
        withPosition: positions.length,
        lastPositionAt: positions.sort().at(-1) ?? null,
      },
    });
  }

  async save(tenantId: string, input: SaveIntegrationInput) {
    const workspaceId = await this.workspaceOf(tenantId);
    const { data, error } = await this.supabase
      .from("workspace_integrations")
      .upsert(
        {
          workspace_id: workspaceId,
          tenant_id: tenantId,
          provider: input.provider,
          status: input.status,
          config: input.wsdlUrl ? { wsdlUrl: input.wsdlUrl } : {},
          last_error: null,
        },
        { onConflict: "workspace_id,provider" },
      )
      .select("id")
      .single<{ id: string }>();
    if (error) throw error;

    const changes = Object.fromEntries(
      Object.entries(input.credentials).filter(([, value]) => Boolean(value)),
    );
    if (Object.keys(changes).length) {
      const current = (await this.credentialsOf([data.id])).get(data.id);
      const { error: secretError } = await this.supabase
        .from("workspace_integration_credentials")
        .upsert(
          {
            integration_id: data.id,
            tenant_id: tenantId,
            credentials: { ...(current?.credentials ?? {}), ...changes },
            updated_by: input.actorEmail,
          },
          { onConflict: "integration_id" },
        );
      if (secretError) throw secretError;
    }
    return this.load(tenantId);
  }

  async remove(tenantId: string, provider: IntegrationProviderCode) {
    const { error } = await this.supabase
      .from("workspace_integrations")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("provider", provider);
    if (error) throw error;
    const { error: stateError } = await this.supabase
      .from("integration_sync_state")
      .delete()
      .eq("tenant_id", tenantId)
      .eq("integration", provider);
    if (stateError) throw stateError;
    return this.load(tenantId);
  }

  async readCredentials(
    tenantId: string,
    provider: IntegrationProviderCode,
  ): Promise<IntegrationCredentials | null> {
    const workspaceId = await this.workspaceOf(tenantId);
    const { data, error } = await this.supabase
      .from("workspace_integrations")
      .select("id, config")
      .eq("workspace_id", workspaceId)
      .eq("provider", provider)
      .maybeSingle<{ id: string; config: Record<string, unknown> | null }>();
    if (error) throw error;
    if (!data) return null;
    const secret = (await this.credentialsOf([data.id])).get(data.id)?.credentials;
    const user = typeof secret?.user === "string" ? secret.user : "";
    const password = typeof secret?.password === "string" ? secret.password : "";
    const wsdl = data.config?.wsdlUrl;
    return user && password
      ? { user, password, wsdlUrl: typeof wsdl === "string" && wsdl ? wsdl : null }
      : null;
  }

  async syncNow(): Promise<never> {
    throw new DomainError(
      "UNAVAILABLE",
      "No banco único a sincronização roda pelo agendamento a cada minuto. Para forçar agora, use Sincronizar Sascar no Mapa do TMS do cliente.",
    );
  }
}
