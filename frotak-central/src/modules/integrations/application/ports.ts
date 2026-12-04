import type { PlatformActor } from "@/core/domain/platform-actor";
import type {
  IntegrationCredentials,
  IntegrationProviderCode,
  IntegrationSyncResult,
  TenantIntegrations,
  TrackerSample,
} from "@/modules/integrations/domain/integrations";

export type SaveIntegrationInput = {
  provider: IntegrationProviderCode;
  status: "active" | "inactive";
  wsdlUrl: string;
  /** So as chaves preenchidas: senha vazia mantém a gravada. */
  credentials: { user?: string; password?: string };
  actorEmail: string;
};

/**
 * Integracoes gravadas no banco do cliente. Banco por cliente: pelo agente da VPS de banco.
 * Banco unico: direto nas tabelas, que sao as mesmas do TMS.
 */
export interface TenantIntegrationRepository {
  load(tenantId: string): Promise<TenantIntegrations>;
  save(tenantId: string, input: SaveIntegrationInput): Promise<TenantIntegrations>;
  remove(tenantId: string, provider: IntegrationProviderCode): Promise<TenantIntegrations>;
  /** Credenciais gravadas, so no servidor (para testar sem pedir a senha de novo). */
  readCredentials(
    tenantId: string,
    provider: IntegrationProviderCode,
  ): Promise<IntegrationCredentials | null>;
  /** Pede ao TMS do cliente uma sincronizacao agora. */
  syncNow(tenantId: string, provider: IntegrationProviderCode): Promise<IntegrationSyncResult>;
}

export type TrackerProbeResult = {
  vehicles: Array<{ id: string; plate: string }>;
  sample: TrackerSample | null;
};

/** Consulta de teste no fornecedor, so com metodos que nao consomem a fila de posicoes. */
export interface TrackerProbe {
  probe(
    credentials: IntegrationCredentials,
    preferredPlates: string[],
  ): Promise<TrackerProbeResult>;
}

export interface IntegrationAudit {
  record(
    actor: PlatformActor,
    tenantId: string,
    action: "saved" | "removed" | "synced",
    metadata: Record<string, unknown>,
  ): Promise<void>;
}

export type IntegrationDeps = {
  repository: TenantIntegrationRepository;
  probes: Partial<Record<IntegrationProviderCode, TrackerProbe>>;
  audit: IntegrationAudit;
};
