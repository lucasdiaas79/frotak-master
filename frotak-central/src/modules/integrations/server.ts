import { createServerFn } from "@tanstack/react-start";
import { platformAuth } from "@/core/auth/platform-auth";
import { DomainError } from "@/core/domain/domain-error";
import { isClientDatabaseMode } from "@/core/server/agent-client";
import { runUseCase } from "@/core/server/run-use-case";
import { getSupabaseAdmin } from "@/core/server/supabase-admin";
import type { IntegrationDeps } from "@/modules/integrations/application/ports";
import {
  listTenantIntegrations,
  removeTenantIntegration,
  saveTenantIntegration,
  syncTenantIntegration,
  testTenantIntegration,
} from "@/modules/integrations/application/manage-integrations";
import {
  isIntegrationProviderCode,
  type IntegrationDraft,
} from "@/modules/integrations/domain/integrations";
import {
  AgentTenantIntegrationRepository,
  SupabaseIntegrationAudit,
} from "@/modules/integrations/infrastructure/agent-integration-repository";
import { SascarProbe } from "@/modules/integrations/infrastructure/sascar-probe";
import { SupabaseTenantIntegrationRepository } from "@/modules/integrations/infrastructure/supabase-integration-repository";

// Integracoes de cada cliente (Sascar e as proximas): a equipe FrotaK cola as credenciais aqui e
// o TMS do cliente passa a usar. A senha vai do formulario ao banco do cliente e nao volta.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function deps(): IntegrationDeps {
  const supabase = getSupabaseAdmin();
  return {
    repository: isClientDatabaseMode()
      ? new AgentTenantIntegrationRepository(supabase)
      : new SupabaseTenantIntegrationRepository(supabase),
    probes: { sascar: new SascarProbe() },
    audit: new SupabaseIntegrationAudit(supabase),
  };
}

function tenantId(value: unknown) {
  if (typeof value === "string" && UUID.test(value)) return value;
  throw new DomainError("INVALID_INPUT", "Cliente inválido.");
}

function provider(value: unknown) {
  if (isIntegrationProviderCode(value)) return value;
  throw new DomainError("INVALID_INPUT", "Integração desconhecida.");
}

function text(value: unknown, max: number) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string" && value.length <= max) return value;
  throw new DomainError("INVALID_INPUT", "Pedido inválido.");
}

function draft(input: Partial<IntegrationDraft> | undefined): IntegrationDraft {
  if (input?.status !== "active" && input?.status !== "inactive") {
    throw new DomainError("INVALID_INPUT", "Situação inválida.");
  }
  return {
    provider: provider(input.provider),
    status: input.status,
    wsdlUrl: text(input.wsdlUrl, 300),
    user: text(input.user, 200),
    password: text(input.password, 200),
  };
}

export const listTenantIntegrationsFn = createServerFn({ method: "GET" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string }) => ({ tenantId: tenantId(input?.tenantId) }))
  .handler(async ({ data }) =>
    runUseCase("integrations.list", () => listTenantIntegrations(deps(), data.tenantId)),
  );

export const testTenantIntegrationFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; draft: IntegrationDraft }) => ({
    tenantId: tenantId(input?.tenantId),
    draft: draft(input?.draft),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("integrations.test", () =>
      testTenantIntegration(deps(), context.actor, data.tenantId, data.draft),
    ),
  );

export const saveTenantIntegrationFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; draft: IntegrationDraft }) => ({
    tenantId: tenantId(input?.tenantId),
    draft: draft(input?.draft),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("integrations.save", () =>
      saveTenantIntegration(deps(), context.actor, data.tenantId, data.draft),
    ),
  );

export const removeTenantIntegrationFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; provider: string }) => ({
    tenantId: tenantId(input?.tenantId),
    provider: provider(input?.provider),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("integrations.remove", () =>
      removeTenantIntegration(deps(), context.actor, data.tenantId, data.provider),
    ),
  );

export const syncTenantIntegrationFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; provider: string }) => ({
    tenantId: tenantId(input?.tenantId),
    provider: provider(input?.provider),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("integrations.sync", () =>
      syncTenantIntegration(deps(), context.actor, data.tenantId, data.provider),
    ),
  );
