import { DomainError } from "@/core/domain/domain-error";
import { assertCanOperate, type PlatformActor } from "@/core/domain/platform-actor";
import {
  comparePlates,
  friendlyTrackerError,
  validateIntegrationDraft,
  type IntegrationCredentials,
  type IntegrationDraft,
  type IntegrationProviderCode,
  type IntegrationTestResult,
  type TenantIntegrations,
} from "@/modules/integrations/domain/integrations";
import type { IntegrationDeps } from "@/modules/integrations/application/ports";

export async function listTenantIntegrations(
  deps: IntegrationDeps,
  tenantId: string,
): Promise<TenantIntegrations> {
  return deps.repository.load(tenantId);
}

function currentOf(state: TenantIntegrations, provider: IntegrationProviderCode) {
  return state.integrations.find((item) => item.provider === provider) ?? null;
}

/** Senha digitada ou, sem ela, a gravada. O usuario e o endereco vem sempre do formulario. */
async function effectiveCredentials(
  deps: IntegrationDeps,
  tenantId: string,
  draft: IntegrationDraft,
): Promise<IntegrationCredentials> {
  const user = draft.user.trim();
  const wsdlUrl = draft.wsdlUrl.trim() || null;
  if (draft.password) return { user, password: draft.password, wsdlUrl };
  const stored = await deps.repository.readCredentials(tenantId, draft.provider);
  if (!stored?.password) throw new DomainError("INVALID_INPUT", "Informe a senha.");
  return { user, password: stored.password, wsdlUrl };
}

async function runProbe(
  deps: IntegrationDeps,
  draft: IntegrationDraft,
  credentials: IntegrationCredentials,
  fleetPlates: string[],
): Promise<IntegrationTestResult> {
  const probe = deps.probes[draft.provider];
  if (!probe) throw new DomainError("INVALID_INPUT", "Esta integração não tem teste.");
  const started = Date.now();
  try {
    const result = await probe.probe(credentials, fleetPlates);
    return {
      ok: true,
      vehicles: result.vehicles.length,
      plates: comparePlates(
        result.vehicles.map((vehicle) => vehicle.plate),
        fleetPlates,
      ),
      sample: result.sample,
      elapsedMs: Date.now() - started,
    };
  } catch (error) {
    throw new DomainError(
      "INVALID_INPUT",
      friendlyTrackerError(error instanceof Error ? error.message : String(error)),
    );
  }
}

/**
 * Testa as credenciais no fornecedor sem gravar nada: quantos veiculos a conta tem, quais placas
 * casam com a frota do cliente e a ultima posicao de um deles.
 */
export async function testTenantIntegration(
  deps: IntegrationDeps,
  actor: PlatformActor,
  tenantId: string,
  draft: IntegrationDraft,
): Promise<IntegrationTestResult> {
  assertCanOperate(actor);
  const state = await deps.repository.load(tenantId);
  const problem = validateIntegrationDraft(draft, currentOf(state, draft.provider));
  if (problem) throw new DomainError("INVALID_INPUT", problem);
  const credentials = await effectiveCredentials(deps, tenantId, draft);
  return runProbe(deps, draft, credentials, state.fleet?.plates ?? []);
}

/**
 * Grava a integracao no banco do cliente. Para ativar, as credenciais passam antes pelo teste:
 * credencial errada ativa nao chega ao agendamento de cada minuto.
 */
export async function saveTenantIntegration(
  deps: IntegrationDeps,
  actor: PlatformActor,
  tenantId: string,
  draft: IntegrationDraft,
): Promise<{ state: TenantIntegrations; test: IntegrationTestResult | null }> {
  assertCanOperate(actor);
  const state = await deps.repository.load(tenantId);
  const current = currentOf(state, draft.provider);
  const problem = validateIntegrationDraft(draft, current);
  if (problem) throw new DomainError("INVALID_INPUT", problem);

  let test: IntegrationTestResult | null = null;
  if (draft.status === "active") {
    const credentials = await effectiveCredentials(deps, tenantId, draft);
    test = await runProbe(deps, draft, credentials, state.fleet?.plates ?? []);
  }

  const user = draft.user.trim();
  const credentials: { user?: string; password?: string } = { user };
  if (draft.password) credentials.password = draft.password;

  // A auditoria vem antes: sem registro, nada muda. A senha nunca entra no registro.
  await deps.audit.record(actor, tenantId, "saved", {
    provider: draft.provider,
    status: draft.status,
    user,
    password_changed: Boolean(draft.password),
    wsdl_url: draft.wsdlUrl.trim() || null,
  });
  const saved = await deps.repository.save(tenantId, {
    provider: draft.provider,
    status: draft.status,
    wsdlUrl: draft.wsdlUrl.trim(),
    credentials,
    actorEmail: actor.email,
  });
  return { state: saved, test };
}

export async function removeTenantIntegration(
  deps: IntegrationDeps,
  actor: PlatformActor,
  tenantId: string,
  provider: IntegrationProviderCode,
): Promise<TenantIntegrations> {
  assertCanOperate(actor);
  await deps.audit.record(actor, tenantId, "removed", { provider });
  return deps.repository.remove(tenantId, provider);
}

export async function syncTenantIntegration(
  deps: IntegrationDeps,
  actor: PlatformActor,
  tenantId: string,
  provider: IntegrationProviderCode,
) {
  assertCanOperate(actor);
  const state = await deps.repository.load(tenantId);
  const current = currentOf(state, provider);
  if (!current) throw new DomainError("NOT_FOUND", "Integração ainda não configurada.");
  if (current.status !== "active") {
    throw new DomainError("CONFLICT", "Ative a integração antes de sincronizar.");
  }
  const result = await deps.repository.syncNow(tenantId, provider);
  await deps.audit.record(actor, tenantId, "synced", { provider, ok: result.ok });
  return { result, state: await deps.repository.load(tenantId) };
}
