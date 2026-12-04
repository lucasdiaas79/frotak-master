import { createServerFn } from "@tanstack/react-start";
import { platformAuth } from "@/core/auth/platform-auth";
import { DomainError } from "@/core/domain/domain-error";
import { isClientDatabaseMode } from "@/core/server/agent-client";
import { runUseCase } from "@/core/server/run-use-case";
import { getSupabaseAdmin } from "@/core/server/supabase-admin";
import {
  analyzeLegacyImport,
  applyLegacyImport,
  discardLegacyImport,
  getLegacyImport,
  startLegacyImport,
  uploadLegacyChunk,
} from "@/modules/legacy-import/application/manage-legacy-import";
import type { LegacyImportDeps } from "@/modules/legacy-import/application/ports";
import { LEGACY_CHUNK_BYTES } from "@/modules/legacy-import/domain/legacy-import";
import {
  AgentLegacyImportGateway,
  SupabaseLegacyImportAudit,
} from "@/modules/legacy-import/infrastructure/agent-legacy-import-gateway";

// Migracao do servidor antigo: o navegador manda o dump em partes, o servidor de bancos le e copia
// so a empresa escolhida para o banco do cliente.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMPORT_ID = /^[0-9a-f]{32}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const MAX_BASE64 = Math.ceil(LEGACY_CHUNK_BYTES / 3) * 4;

function deps(): LegacyImportDeps {
  const supabase = getSupabaseAdmin();
  return {
    gateway: isClientDatabaseMode() ? new AgentLegacyImportGateway(supabase) : null,
    audit: new SupabaseLegacyImportAudit(supabase),
  };
}

function tenantId(value: unknown) {
  if (typeof value === "string" && UUID.test(value)) return value;
  throw new DomainError("INVALID_INPUT", "Cliente inválido.");
}

function importId(value: unknown) {
  if (typeof value === "string" && IMPORT_ID.test(value)) return value;
  throw new DomainError("INVALID_INPUT", "Importação inválida.");
}

function chunk(value: unknown) {
  if (typeof value !== "string" || value.length > MAX_BASE64 || !BASE64.test(value)) {
    throw new DomainError("INVALID_INPUT", "Parte do arquivo inválida.");
  }
  return new Uint8Array(Buffer.from(value, "base64"));
}

export const getLegacyImportFn = createServerFn({ method: "GET" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string }) => ({ tenantId: tenantId(input?.tenantId) }))
  .handler(async ({ data, context }) =>
    runUseCase("legacyImport.get", () => getLegacyImport(deps(), context.actor, data.tenantId)),
  );

export const startLegacyImportFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; fileName: string; size: number }) => ({
    tenantId: tenantId(input?.tenantId),
    fileName: typeof input?.fileName === "string" ? input.fileName.slice(0, 200) : "",
    size: Number(input?.size),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("legacyImport.start", () =>
      startLegacyImport(deps(), context.actor, data.tenantId, {
        fileName: data.fileName,
        size: data.size,
      }),
    ),
  );

export const uploadLegacyChunkFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; importId: string; offset: number; data: string }) => ({
    tenantId: tenantId(input?.tenantId),
    importId: importId(input?.importId),
    offset: Number(input?.offset),
    bytes: chunk(input?.data),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("legacyImport.chunk", () =>
      uploadLegacyChunk(
        deps(),
        context.actor,
        data.tenantId,
        data.importId,
        data.offset,
        data.bytes,
      ),
    ),
  );

export const analyzeLegacyImportFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; importId: string }) => ({
    tenantId: tenantId(input?.tenantId),
    importId: importId(input?.importId),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("legacyImport.analyze", () =>
      analyzeLegacyImport(deps(), context.actor, data.tenantId, data.importId),
    ),
  );

export const applyLegacyImportFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; importId: string; legacyTenantId: string }) => ({
    tenantId: tenantId(input?.tenantId),
    importId: importId(input?.importId),
    legacyTenantId:
      typeof input?.legacyTenantId === "string" ? input.legacyTenantId.slice(0, 80) : "",
  }))
  .handler(async ({ data, context }) =>
    runUseCase("legacyImport.apply", () =>
      applyLegacyImport(deps(), context.actor, data.tenantId, data.importId, data.legacyTenantId),
    ),
  );

export const discardLegacyImportFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; importId: string }) => ({
    tenantId: tenantId(input?.tenantId),
    importId: importId(input?.importId),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("legacyImport.discard", () =>
      discardLegacyImport(deps(), context.actor, data.tenantId, data.importId),
    ),
  );
