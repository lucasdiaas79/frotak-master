import type { PlatformActor } from "@/core/domain/platform-actor";
import type { LegacyImportJob } from "@/modules/legacy-import/domain/legacy-import";

/** Importacao no servidor de bancos (agente da VPS de banco), uma por cliente. */
export interface LegacyImportGateway {
  current(tenantId: string): Promise<LegacyImportJob | null>;
  start(
    tenantId: string,
    input: { fileName: string; size: number; actor: string },
  ): Promise<LegacyImportJob>;
  upload(
    tenantId: string,
    importId: string,
    offset: number,
    bytes: Uint8Array,
  ): Promise<{ received: number }>;
  analyze(tenantId: string, importId: string): Promise<LegacyImportJob>;
  apply(
    tenantId: string,
    importId: string,
    legacyTenantId: string,
    actor: string,
  ): Promise<LegacyImportJob>;
  discard(tenantId: string, importId: string): Promise<void>;
}

export type LegacyImportAuditAction = "started" | "applied" | "discarded";

export interface LegacyImportAudit {
  record(
    actor: PlatformActor,
    tenantId: string,
    action: LegacyImportAuditAction,
    metadata: Record<string, unknown>,
  ): Promise<void>;
}

export type LegacyImportDeps = {
  /** null no banco unico: nao ha banco do cliente para receber a importacao. */
  gateway: LegacyImportGateway | null;
  audit: LegacyImportAudit;
};
