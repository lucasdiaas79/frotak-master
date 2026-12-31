import { createServerFn } from "@tanstack/react-start";
import { platformAuth } from "@/core/auth/platform-auth";
import { DomainError } from "@/core/domain/domain-error";
import { isClientDatabaseMode } from "@/core/server/agent-client";
import { runUseCase } from "@/core/server/run-use-case";
import { getSupabaseAdmin } from "@/core/server/supabase-admin";
import type { FiscalDeps, OperationsDeps } from "@/modules/smartflow-fiscal/application/ports";
import {
  activateSmartflow,
  deactivateSmartflow,
  loadActivation,
  loadMonitor,
  resolveSmartflowAlert,
  traceSmartflow,
} from "@/modules/smartflow-fiscal/application/manage-operations";
import { isMonitorWindow } from "@/modules/smartflow-fiscal/domain/operations";
import { SupabaseEntitlementRepository } from "@/modules/entitlements/infrastructure/supabase-entitlement-repository";
import {
  AgentOperationsRepository,
  CentralModuleRecord,
  SupabaseOperationsAudit,
  SupabaseOperationsRepository,
} from "@/modules/smartflow-fiscal/infrastructure/operations-repositories";
import {
  loadFiscal,
  removeFiscalIntegration,
  saveFiscalEmitter,
  saveFocusToken,
  searchMunicipalities,
  setAnttBaseUrl,
  setFiscalEnvironment,
  setFiscalStatus,
  testAntt,
  testFocus,
  uploadAnttCertificate,
} from "@/modules/smartflow-fiscal/application/manage-fiscal";
import {
  EMPTY_EMITTER,
  isFiscalEnvironment,
  isFiscalProvider,
  type EmitterDraft,
} from "@/modules/smartflow-fiscal/domain/fiscal";
import {
  AgentFiscalRepository,
  SupabaseFiscalAudit,
  SupabaseFiscalRepository,
} from "@/modules/smartflow-fiscal/infrastructure/fiscal-repositories";
import { ForgeCertificateReader } from "@/modules/smartflow-fiscal/infrastructure/forge-certificate-reader";
import {
  HttpFocusProbe,
  HttpsAnttProbe,
} from "@/modules/smartflow-fiscal/infrastructure/fiscal-probes";
import { EnvSecretBox } from "@/modules/smartflow-fiscal/infrastructure/node-secret-box";
import { SupabaseMunicipalityDirectory } from "@/modules/smartflow-fiscal/infrastructure/supabase-municipalities";

// Configuracao fiscal do SmartFlow (empresa emitente, Focus NF e ANTT) de cada cliente. Os
// segredos sao cifrados aqui no servidor e gravados no banco do cliente; a tela so ve os nomes.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Um A1 tem poucos KB; 64 KB de folga. */
const MAX_PFX_BYTES = 64 * 1024;

function deps(): FiscalDeps {
  const supabase = getSupabaseAdmin();
  return {
    repository: isClientDatabaseMode()
      ? new AgentFiscalRepository(supabase)
      : new SupabaseFiscalRepository(supabase),
    municipalities: new SupabaseMunicipalityDirectory(supabase),
    secrets: new EnvSecretBox(),
    focus: new HttpFocusProbe(),
    antt: new HttpsAnttProbe(),
    certificates: new ForgeCertificateReader(),
    audit: new SupabaseFiscalAudit(supabase),
    now: () => new Date(),
  };
}

function invalid(): never {
  throw new DomainError("INVALID_INPUT", "Pedido inválido.");
}

function tenantId(value: unknown) {
  if (typeof value === "string" && UUID.test(value)) return value;
  throw new DomainError("INVALID_INPUT", "Cliente inválido.");
}

function provider(value: unknown) {
  if (isFiscalProvider(value)) return value;
  throw new DomainError("INVALID_INPUT", "Integração desconhecida.");
}

function environment(value: unknown) {
  if (isFiscalEnvironment(value)) return value;
  throw new DomainError("INVALID_INPUT", "Ambiente inválido.");
}

function text(value: unknown, max: number) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string" && value.length <= max) return value;
  return invalid();
}

function emitter(value: unknown): EmitterDraft {
  if (typeof value !== "object" || value === null) return invalid();
  const input = value as Record<string, unknown>;
  const draft = { ...EMPTY_EMITTER };
  for (const key of Object.keys(EMPTY_EMITTER) as Array<keyof EmitterDraft>) {
    draft[key] = text(input[key], 200);
  }
  return draft;
}

function pfxBase64(value: unknown) {
  if (typeof value !== "string" || !value || value.length > Math.ceil(MAX_PFX_BYTES / 3) * 4 + 4) {
    throw new DomainError("INVALID_INPUT", "Envie o arquivo .pfx do certificado (até 64 KB).");
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) invalid();
  return value;
}

export const loadSmartflowFiscalFn = createServerFn({ method: "GET" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string }) => ({ tenantId: tenantId(input?.tenantId) }))
  .handler(async ({ data }) =>
    runUseCase("smartflow-fiscal.load", () => loadFiscal(deps(), data.tenantId)),
  );

export const searchFiscalMunicipalitiesFn = createServerFn({ method: "GET" })
  .middleware([platformAuth])
  .validator((input: { query: string; uf?: string | null }) => ({
    query: text(input?.query, 80),
    uf: text(input?.uf, 2) || null,
  }))
  .handler(async ({ data }) =>
    runUseCase("smartflow-fiscal.municipalities", () =>
      searchMunicipalities(deps(), data.query, data.uf),
    ),
  );

export const saveSmartflowEmitterFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; emitter: EmitterDraft }) => ({
    tenantId: tenantId(input?.tenantId),
    emitter: emitter(input?.emitter),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.emitter", () =>
      saveFiscalEmitter(deps(), context.actor, data.tenantId, data.emitter),
    ),
  );

export const saveFocusTokenFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; environment: string; token: string }) => ({
    tenantId: tenantId(input?.tenantId),
    environment: environment(input?.environment),
    token: text(input?.token, 300),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.focus-token", () =>
      saveFocusToken(deps(), context.actor, data.tenantId, data.environment, data.token),
    ),
  );

export const testFocusFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; environment: string }) => ({
    tenantId: tenantId(input?.tenantId),
    environment: environment(input?.environment),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.focus-test", () =>
      testFocus(deps(), context.actor, data.tenantId, data.environment),
    ),
  );

export const setFiscalEnvironmentFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator(
    (input: {
      tenantId: string;
      provider: string;
      environment: string;
      confirmProduction?: boolean;
    }) => ({
      tenantId: tenantId(input?.tenantId),
      provider: provider(input?.provider),
      environment: environment(input?.environment),
      confirmProduction: input?.confirmProduction === true,
    }),
  )
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.environment", () =>
      setFiscalEnvironment(
        deps(),
        context.actor,
        data.tenantId,
        data.provider,
        data.environment,
        data.confirmProduction,
      ),
    ),
  );

export const setFiscalStatusFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; provider: string; status: string }) => {
    if (input?.status !== "active" && input?.status !== "inactive") invalid();
    return {
      tenantId: tenantId(input?.tenantId),
      provider: provider(input?.provider),
      status: input.status as "active" | "inactive",
    };
  })
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.status", () =>
      setFiscalStatus(deps(), context.actor, data.tenantId, data.provider, data.status),
    ),
  );

export const removeFiscalIntegrationFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; provider: string }) => ({
    tenantId: tenantId(input?.tenantId),
    provider: provider(input?.provider),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.remove", () =>
      removeFiscalIntegration(deps(), context.actor, data.tenantId, data.provider),
    ),
  );

export const setAnttBaseUrlFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; environment: string; url: string }) => ({
    tenantId: tenantId(input?.tenantId),
    environment: environment(input?.environment),
    url: text(input?.url, 400),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.antt-url", () =>
      setAnttBaseUrl(deps(), context.actor, data.tenantId, data.environment, data.url),
    ),
  );

export const uploadAnttCertificateFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; pfxBase64: string; password: string }) => ({
    tenantId: tenantId(input?.tenantId),
    pfxBase64: pfxBase64(input?.pfxBase64),
    password: text(input?.password, 200),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.antt-certificate", () =>
      uploadAnttCertificate(
        deps(),
        context.actor,
        data.tenantId,
        new Uint8Array(Buffer.from(data.pfxBase64, "base64")),
        data.password,
      ),
    ),
  );

export const testAnttFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string }) => ({ tenantId: tenantId(input?.tenantId) }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.antt-test", () => testAntt(deps(), context.actor, data.tenantId)),
  );

// Ativação conferida e monitoramento (Onda 8, D81 a D83) ------------------------------------------

function operations(actorUserId: string): OperationsDeps {
  const supabase = getSupabaseAdmin();
  const perClient = isClientDatabaseMode();
  return {
    repository: perClient
      ? new AgentOperationsRepository(supabase)
      : new SupabaseOperationsRepository(supabase, actorUserId),
    catalog: new CentralModuleRecord(new SupabaseEntitlementRepository(supabase), perClient),
    audit: new SupabaseOperationsAudit(supabase),
  };
}

export const loadSmartflowActivationFn = createServerFn({ method: "GET" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string }) => ({ tenantId: tenantId(input?.tenantId) }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.activation", () =>
      loadActivation(operations(context.actor.userId), data.tenantId),
    ),
  );

export const activateSmartflowFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string }) => ({ tenantId: tenantId(input?.tenantId) }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.activate", () =>
      activateSmartflow(operations(context.actor.userId), context.actor, data.tenantId),
    ),
  );

export const deactivateSmartflowFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string }) => ({ tenantId: tenantId(input?.tenantId) }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.deactivate", () =>
      deactivateSmartflow(operations(context.actor.userId), context.actor, data.tenantId),
    ),
  );

export const loadSmartflowMonitorFn = createServerFn({ method: "GET" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; hours: number }) => {
    if (!isMonitorWindow(input?.hours)) invalid();
    return { tenantId: tenantId(input?.tenantId), hours: input.hours };
  })
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.monitor", () =>
      loadMonitor(operations(context.actor.userId), data.tenantId, data.hours),
    ),
  );

export const traceSmartflowFn = createServerFn({ method: "GET" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; query: string }) => ({
    tenantId: tenantId(input?.tenantId),
    query: text(input?.query, 200),
  }))
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.trace", () =>
      traceSmartflow(operations(context.actor.userId), data.tenantId, data.query),
    ),
  );

export const resolveSmartflowAlertFn = createServerFn({ method: "POST" })
  .middleware([platformAuth])
  .validator((input: { tenantId: string; alertId: string }) => {
    if (typeof input?.alertId !== "string" || !UUID.test(input.alertId)) invalid();
    return { tenantId: tenantId(input?.tenantId), alertId: input.alertId };
  })
  .handler(async ({ data, context }) =>
    runUseCase("smartflow-fiscal.resolve-alert", () =>
      resolveSmartflowAlert(
        operations(context.actor.userId),
        context.actor,
        data.tenantId,
        data.alertId,
      ),
    ),
  );
