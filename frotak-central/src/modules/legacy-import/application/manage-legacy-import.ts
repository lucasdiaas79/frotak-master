import { DomainError } from "@/core/domain/domain-error";
import { assertSuperAdmin, type PlatformActor } from "@/core/domain/platform-actor";
import {
  LEGACY_CHUNK_BYTES,
  validateDumpFile,
  type LegacyImportJob,
  type LegacyImportState,
} from "@/modules/legacy-import/domain/legacy-import";
import type {
  LegacyImportDeps,
  LegacyImportGateway,
} from "@/modules/legacy-import/application/ports";

// O dump do servidor antigo tem dados e senhas de todas as empresas: so o administrador do Master
// envia, ve e importa. A auditoria registra quem, qual arquivo e qual empresa, nunca o conteudo.

function gatewayOf(deps: LegacyImportDeps): LegacyImportGateway {
  if (!deps.gateway) {
    throw new DomainError(
      "UNAVAILABLE",
      "A migração do servidor antigo só existe com banco por cliente.",
    );
  }
  return deps.gateway;
}

export async function getLegacyImport(
  deps: LegacyImportDeps,
  actor: PlatformActor,
  tenantId: string,
): Promise<LegacyImportState> {
  assertSuperAdmin(actor);
  if (!deps.gateway) return { supported: false, job: null };
  return { supported: true, job: await deps.gateway.current(tenantId) };
}

export async function startLegacyImport(
  deps: LegacyImportDeps,
  actor: PlatformActor,
  tenantId: string,
  file: { fileName: string; size: number },
): Promise<LegacyImportJob> {
  assertSuperAdmin(actor);
  const gateway = gatewayOf(deps);
  const problem = validateDumpFile(file.fileName, file.size);
  if (problem) throw new DomainError("INVALID_INPUT", problem);
  const job = await gateway.start(tenantId, { ...file, actor: actor.email });
  await deps.audit.record(actor, tenantId, "started", {
    import_id: job.id,
    file_name: file.fileName,
    size: file.size,
  });
  return job;
}

export async function uploadLegacyChunk(
  deps: LegacyImportDeps,
  actor: PlatformActor,
  tenantId: string,
  importId: string,
  offset: number,
  bytes: Uint8Array,
): Promise<{ received: number }> {
  assertSuperAdmin(actor);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw new DomainError("INVALID_INPUT", "Posição inválida no arquivo.");
  }
  if (!bytes.length || bytes.length > LEGACY_CHUNK_BYTES) {
    throw new DomainError("INVALID_INPUT", "Parte do arquivo vazia ou grande demais.");
  }
  return gatewayOf(deps).upload(tenantId, importId, offset, bytes);
}

export async function analyzeLegacyImport(
  deps: LegacyImportDeps,
  actor: PlatformActor,
  tenantId: string,
  importId: string,
): Promise<LegacyImportJob> {
  assertSuperAdmin(actor);
  return gatewayOf(deps).analyze(tenantId, importId);
}

export async function applyLegacyImport(
  deps: LegacyImportDeps,
  actor: PlatformActor,
  tenantId: string,
  importId: string,
  legacyTenantId: string,
): Promise<LegacyImportJob> {
  assertSuperAdmin(actor);
  const gateway = gatewayOf(deps);
  const current = await gateway.current(tenantId);
  if (!current || current.id !== importId) {
    throw new DomainError("NOT_FOUND", "Importação não encontrada. Comece de novo.");
  }
  const legacy = current.analysis?.tenants.find((tenant) => tenant.id === legacyTenantId);
  if (!legacy) {
    throw new DomainError("INVALID_INPUT", "Escolha uma empresa encontrada no arquivo.");
  }
  // Auditoria antes: a copia roda em segundo plano e pode terminar depois desta resposta.
  await deps.audit.record(actor, tenantId, "applied", {
    import_id: importId,
    file_name: current.fileName,
    legacy_tenant_id: legacy.id,
    legacy_tenant_name: legacy.name,
  });
  return gateway.apply(tenantId, importId, legacyTenantId, actor.email);
}

export async function discardLegacyImport(
  deps: LegacyImportDeps,
  actor: PlatformActor,
  tenantId: string,
  importId: string,
): Promise<void> {
  assertSuperAdmin(actor);
  await gatewayOf(deps).discard(tenantId, importId);
  await deps.audit.record(actor, tenantId, "discarded", { import_id: importId });
}
