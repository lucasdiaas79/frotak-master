import type { SupabaseClient } from "@supabase/supabase-js";
import { DomainError } from "@/core/domain/domain-error";
import type { PlatformActor } from "@/core/domain/platform-actor";
import { agentRequest, agentUpload } from "@/core/server/agent-client";
import type {
  LegacyImportAudit,
  LegacyImportAuditAction,
  LegacyImportGateway,
} from "@/modules/legacy-import/application/ports";
import { toLegacyImportJob } from "@/modules/legacy-import/infrastructure/legacy-import-rows";

/** Banco por cliente: o agente guarda o arquivo, le e copia; o Central so conduz. */
export class AgentLegacyImportGateway implements LegacyImportGateway {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  private async base(tenantId: string) {
    const { data, error } = await this.supabase
      .from("client_databases")
      .select("slug")
      .eq("tenant_id", tenantId)
      .maybeSingle<{ slug: string }>();
    if (error) throw error;
    if (!data) throw new DomainError("NOT_FOUND", "Banco deste cliente não encontrado.");
    return `/clients/${data.slug}/imports`;
  }

  private job(value: unknown) {
    const job = toLegacyImportJob(value);
    if (!job)
      throw new DomainError("UNAVAILABLE", "O servidor de bancos respondeu sem a importação.");
    return job;
  }

  async current(tenantId: string) {
    return toLegacyImportJob(await agentRequest<unknown>("GET", await this.base(tenantId)));
  }

  async start(tenantId: string, input: { fileName: string; size: number; actor: string }) {
    return this.job(await agentRequest<unknown>("POST", await this.base(tenantId), input));
  }

  async upload(tenantId: string, importId: string, offset: number, bytes: Uint8Array) {
    const path = `${await this.base(tenantId)}/${importId}/chunk?offset=${offset}`;
    const response = await agentUpload<{ received?: number }>(path, bytes);
    return { received: Number(response?.received ?? 0) };
  }

  async analyze(tenantId: string, importId: string) {
    return this.job(
      await agentRequest<unknown>("POST", `${await this.base(tenantId)}/${importId}/analyze`),
    );
  }

  async apply(tenantId: string, importId: string, legacyTenantId: string, actor: string) {
    return this.job(
      await agentRequest<unknown>("POST", `${await this.base(tenantId)}/${importId}/apply`, {
        legacyTenantId,
        actor,
      }),
    );
  }

  async discard(tenantId: string, importId: string) {
    await agentRequest<unknown>("DELETE", `${await this.base(tenantId)}/${importId}`);
  }
}

/** Fica no Central: quem enviou, qual arquivo e qual empresa importou. Nada do conteudo. */
export class SupabaseLegacyImportAudit implements LegacyImportAudit {
  private readonly supabase: SupabaseClient;

  constructor(supabase: SupabaseClient) {
    this.supabase = supabase;
  }

  async record(
    actor: PlatformActor,
    tenantId: string,
    action: LegacyImportAuditAction,
    metadata: Record<string, unknown>,
  ) {
    const { error } = await this.supabase.from("audit_logs").insert({
      actor_user_id: actor.userId,
      tenant_id: tenantId,
      action: `master.client_legacy_import_${action}`,
      entity_type: "tenant",
      entity_id: tenantId,
      metadata: { ...metadata, actor_email: actor.email, actor_role: actor.role },
    });
    if (error) throw new Error(error.message);
  }
}
