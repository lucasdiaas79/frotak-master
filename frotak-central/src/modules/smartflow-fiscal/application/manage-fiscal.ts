import { DomainError } from "@/core/domain/domain-error";
import { assertCanOperate, type PlatformActor } from "@/core/domain/platform-actor";
import {
  ANTT_DEFAULT_BASE_URLS,
  CERTIFICATE_PROBLEM_MESSAGE,
  EMITTER_FIELD_LABEL,
  ENVIRONMENT_LABEL,
  FOCUS_OUTCOME_MESSAGE,
  anttBaseUrl,
  anttFleetOf,
  anttRejectionMessage,
  anttTransportMessage,
  anttTransporterOf,
  evaluateAnttEligibility,
  focusProbeOutcome,
  focusSecretKey,
  formatCnpj,
  hasProblems,
  integrationGaps,
  integrationOf,
  isCertificateExpired,
  isUf,
  isValidFocusToken,
  nameKey,
  normalizeAnttBaseUrl,
  normalizeCnpj,
  normalizePlate,
  isValidPlate,
  parseAnttResponse,
  rntrcForAntt,
  validateEmitter,
  type AnttFleetCheck,
  type EmitterDraft,
  type FiscalEnvironment,
  type FiscalOverview,
  type FiscalProvider,
  type FocusOutcome,
  type IntegrationTest,
} from "@/modules/smartflow-fiscal/domain/fiscal";
import type {
  ClientCertificate,
  FiscalDeps,
  HttpReply,
} from "@/modules/smartflow-fiscal/application/ports";

/** Referencia que a FrotaK nunca usa para emitir: a consulta dela so prova o token. */
export const FOCUS_PROBE_REF = "frotakteste0conexao";
/** O DCS nao limita a lista de placas; lotes pequenos evitam pedido grande demais. */
export const ANTT_FLEET_BATCH = 50;

export type FiscalTestOutcome = { overview: FiscalOverview; test: IntegrationTest };

function aad(tenantId: string, provider: FiscalProvider, key: string) {
  return `${tenantId}:${provider}:${key}`;
}

export async function loadFiscal(deps: FiscalDeps, tenantId: string) {
  return deps.repository.load(tenantId);
}

export async function searchMunicipalities(deps: FiscalDeps, query: string, uf: string | null) {
  const trimmed = query.trim();
  if (!/^\d{7}$/.test(trimmed) && nameKey(trimmed).length < 2) return [];
  return deps.municipalities.search(trimmed, isUf(uf) ? uf : null, 20);
}

export async function saveFiscalEmitter(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  draft: EmitterDraft,
) {
  assertCanOperate(actor);
  const overview = await deps.repository.load(tenantId);
  const problems = validateEmitter(draft, overview.tenant.cnpj);
  if (hasProblems(problems)) {
    const [field, message] = Object.entries(problems)[0];
    throw new DomainError(
      "INVALID_INPUT",
      `${EMITTER_FIELD_LABEL[field as keyof EmitterDraft]}: ${message}`,
    );
  }
  const cnpj = normalizeCnpj(draft.cnpj);
  // A auditoria vem antes: sem registro, nada muda.
  await deps.audit.record(actor, tenantId, "emitter_saved", {
    cnpj,
    previous_cnpj: overview.emitter ? normalizeCnpj(overview.emitter.cnpj) : null,
    ibge_city_code: draft.ibgeCityCode.trim(),
    tax_regime: draft.taxRegime,
  });
  return deps.repository.saveEmitter(tenantId, { ...draft, cnpj }, actor.email);
}

// Focus ------------------------------------------------------------------------------------------

/** Grava o token de um ambiente. O teste daquele ambiente deixa de valer (o banco apaga). */
export async function saveFocusToken(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  environment: FiscalEnvironment,
  token: string,
) {
  assertCanOperate(actor);
  const value = token.trim();
  if (!isValidFocusToken(value)) {
    throw new DomainError("INVALID_INPUT", "Cole o token da Focus deste ambiente, sem espaços.");
  }
  const key = focusSecretKey(environment);
  const sealed = deps.secrets.seal(value, aad(tenantId, "focus_nfe", key));
  await deps.audit.record(actor, tenantId, "integration_saved", {
    provider: "focus_nfe",
    change: "token",
    environment,
  });
  return deps.repository.saveIntegration(
    tenantId,
    "focus_nfe",
    { secrets: { [key]: sealed } },
    actor.email,
  );
}

function focusResult(
  outcomes: Array<{ document: string; outcome: FocusOutcome }>,
  environment: FiscalEnvironment,
) {
  const failure = outcomes.find((item) => item.outcome !== "ok");
  if (!failure) {
    return {
      ok: true,
      message: `Token aceito pela Focus em ${ENVIRONMENT_LABEL[environment].toLowerCase()}: CT-e e MDF-e respondem.`,
    };
  }
  const message = FOCUS_OUTCOME_MESSAGE[failure.outcome];
  return {
    ok: false,
    message: failure.outcome === "cnpj_not_enabled" ? `${failure.document}: ${message}` : message,
  };
}

/**
 * Testa o token do ambiente consultando uma referencia que nao existe, no CT-e e no MDF-e. Nada e
 * emitido. O resultado fica gravado: sem teste aprovado no ambiente, a integracao nao ativa.
 */
export async function testFocus(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  environment: FiscalEnvironment,
): Promise<FiscalTestOutcome> {
  assertCanOperate(actor);
  const key = focusSecretKey(environment);
  const stored = (await deps.repository.secrets(tenantId, "focus_nfe"))[key];
  if (!stored) {
    throw new DomainError(
      "INVALID_INPUT",
      `Grave o token de ${ENVIRONMENT_LABEL[environment].toLowerCase()} antes de testar.`,
    );
  }
  const token = deps.secrets.open(stored, aad(tenantId, "focus_nfe", key));
  const started = deps.now().getTime();
  const outcomes: Array<{ document: string; outcome: FocusOutcome }> = [];
  for (const [document, path] of [
    ["CT-e", `/v2/cte/${FOCUS_PROBE_REF}`],
    ["MDF-e", `/v2/mdfe/${FOCUS_PROBE_REF}`],
  ] as const) {
    const reply = await deps.focus.get(environment, token, path);
    const outcome = focusProbeOutcome(reply.status, reply.body);
    outcomes.push({ document, outcome });
    // Token recusado vale para as duas rotas: nao gasta outra consulta.
    if (outcome === "token_refused" || outcome === "rate_limited") break;
  }
  const verdict = focusResult(outcomes, environment);
  const test: IntegrationTest = {
    ...verdict,
    checks: outcomes,
    elapsedMs: deps.now().getTime() - started,
  };
  await deps.audit.record(actor, tenantId, "integration_tested", {
    provider: "focus_nfe",
    environment,
    ok: test.ok,
    checks: outcomes,
  });
  const overview = await deps.repository.saveIntegration(
    tenantId,
    "focus_nfe",
    { test: { environment, result: test } },
    actor.email,
  );
  return { overview, test };
}

// Ambiente e situacao ----------------------------------------------------------------------------

export async function setFiscalEnvironment(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  provider: FiscalProvider,
  environment: FiscalEnvironment,
  confirmProduction: boolean,
) {
  assertCanOperate(actor);
  const overview = await deps.repository.load(tenantId);
  const current = integrationOf(overview, provider);
  const from = current?.environment ?? null;
  if (from === environment) return overview;
  if (environment === "producao" && !confirmProduction) {
    throw new DomainError("INVALID_INPUT", "Confirme a troca para produção.");
  }
  await deps.audit.record(actor, tenantId, "integration_saved", {
    provider,
    change: "environment",
    from,
    environment,
  });
  return deps.repository.saveIntegration(
    tenantId,
    provider,
    { environment, confirmProduction: environment === "producao" },
    actor.email,
  );
}

export async function setFiscalStatus(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  provider: FiscalProvider,
  status: "active" | "inactive",
) {
  assertCanOperate(actor);
  const overview = await deps.repository.load(tenantId);
  const current = integrationOf(overview, provider);
  if (!current) throw new DomainError("NOT_FOUND", "Integração ainda não configurada.");
  if (status === "active") {
    const gaps = integrationGaps(overview, provider, deps.now().getTime());
    if (gaps.length) {
      throw new DomainError("INVALID_INPUT", `Ainda não dá para ativar: ${gaps.join(" ")}`);
    }
  }
  await deps.audit.record(actor, tenantId, "integration_saved", {
    provider,
    change: "status",
    from: current.status,
    status,
    environment: current.environment,
  });
  return deps.repository.saveIntegration(tenantId, provider, { status }, actor.email);
}

export async function removeFiscalIntegration(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  provider: FiscalProvider,
) {
  assertCanOperate(actor);
  await deps.audit.record(actor, tenantId, "integration_removed", { provider });
  return deps.repository.remove(tenantId, provider);
}

// ANTT -------------------------------------------------------------------------------------------

export async function setAnttBaseUrl(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  environment: FiscalEnvironment,
  value: string,
) {
  assertCanOperate(actor);
  const normalized = normalizeAnttBaseUrl(value);
  if ("problem" in normalized) throw new DomainError("INVALID_INPUT", normalized.problem);
  const url = normalized.url === ANTT_DEFAULT_BASE_URLS[environment] ? null : normalized.url;
  await deps.audit.record(actor, tenantId, "integration_saved", {
    provider: "antt_ciot",
    change: "base_url",
    environment,
    base_url: url,
  });
  return deps.repository.saveIntegration(
    tenantId,
    "antt_ciot",
    { baseUrls: { [environment]: url } },
    actor.email,
  );
}

/**
 * Recebe o A1 (.pfx) com a senha, confere validade, ICP-Brasil, autenticacao de cliente e o CNPJ, e
 * guarda o certificado e a chave cifrados. A senha do arquivo nao e guardada: a chave sai do
 * arquivo ja aberta e vai cifrada.
 */
export async function uploadAnttCertificate(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
  pfx: Uint8Array,
  password: string,
) {
  assertCanOperate(actor);
  const overview = await deps.repository.load(tenantId);
  if (!overview.emitter) {
    throw new DomainError(
      "INVALID_INPUT",
      "Cadastre a empresa emitente antes do certificado: o CNPJ dos dois precisa bater.",
    );
  }
  const read = deps.certificates.read(pfx, password);
  if ("problem" in read) {
    throw new DomainError("INVALID_INPUT", CERTIFICATE_PROBLEM_MESSAGE[read.problem]);
  }
  const now = deps.now().getTime();
  const problem = (() => {
    if (Date.parse(read.notAfter) <= now) return "expired" as const;
    if (Date.parse(read.notBefore) > now) return "not_yet_valid" as const;
    if (!read.icpBrasil) return "not_icp" as const;
    if (!read.clientAuth) return "no_client_auth" as const;
    if (!read.cnpj) return "no_cnpj" as const;
    // O e-CNPJ da matriz vale para as filiais: a raiz (8 primeiras posicoes) precisa bater.
    if (
      normalizeCnpj(read.cnpj).slice(0, 8) !==
      normalizeCnpj(overview.emitter?.cnpj ?? "").slice(0, 8)
    ) {
      return "cnpj_mismatch" as const;
    }
    return null;
  })();
  if (problem) {
    const message = CERTIFICATE_PROBLEM_MESSAGE[problem];
    throw new DomainError(
      "INVALID_INPUT",
      problem === "cnpj_mismatch" && read.cnpj
        ? `${message} (certificado: ${formatCnpj(read.cnpj)})`
        : message,
    );
  }
  const sealed = deps.secrets.seal(
    JSON.stringify(read.certificate),
    aad(tenantId, "antt_ciot", "certificate"),
  );
  const certificate = {
    notAfter: read.notAfter,
    notBefore: read.notBefore,
    sha256: read.sha256,
    cnpj: normalizeCnpj(read.cnpj ?? ""),
    subject: read.subject,
    issuer: read.issuer,
  };
  await deps.audit.record(actor, tenantId, "certificate_saved", {
    provider: "antt_ciot",
    sha256: certificate.sha256,
    not_after: certificate.notAfter,
    cnpj: certificate.cnpj,
  });
  return deps.repository.saveIntegration(
    tenantId,
    "antt_ciot",
    { certificate, secrets: { certificate: sealed } },
    actor.email,
  );
}

function openCertificate(
  deps: FiscalDeps,
  tenantId: string,
  sealed: Parameters<FiscalDeps["secrets"]["open"]>[0],
) {
  const raw = deps.secrets.open(sealed, aad(tenantId, "antt_ciot", "certificate"));
  const parsed = JSON.parse(raw) as Partial<ClientCertificate>;
  if (typeof parsed.cert !== "string" || typeof parsed.key !== "string") {
    throw new DomainError("CONFLICT", "O certificado gravado está incompleto. Envie de novo.");
  }
  return {
    cert: parsed.cert,
    key: parsed.key,
    chain: Array.isArray(parsed.chain) ? parsed.chain : [],
  };
}

/** Resposta do DCS ou a mensagem de falha (transporte ou rejeicao). */
function anttOutcome(
  reply: HttpReply,
  baseUrl: string,
): { ok: false; failure: string } | { ok: true; reply: HttpReply } {
  const transport = anttTransportMessage(reply.status, reply.error, baseUrl);
  if (transport && !(reply.body && typeof reply.body === "object")) {
    return { ok: false, failure: transport };
  }
  return { ok: true, reply };
}

async function checkFleet(
  deps: FiscalDeps,
  baseUrl: string,
  certificate: ClientCertificate,
  identity: { cnpj: string; rntrc: string },
  plates: string[],
): Promise<{ fleet: AnttFleetCheck | null; warning: string | null }> {
  const valid = [...new Set(plates.map(normalizePlate).filter(isValidPlate))];
  if (!valid.length)
    return { fleet: { checked: 0, belonging: [], notBelonging: [] }, warning: null };
  const merged: AnttFleetCheck = { checked: 0, belonging: [], notBelonging: [] };
  for (let index = 0; index < valid.length; index += ANTT_FLEET_BATCH) {
    const batch = valid.slice(index, index + ANTT_FLEET_BATCH);
    const reply = await deps.antt.call(
      baseUrl,
      "ConsultarFrotaTransportador",
      {
        CpfCnpjInteressado: identity.cnpj,
        CpfCnpjTransportador: identity.cnpj,
        RNTRCTransportador: identity.rntrc,
        Placas: batch,
      },
      certificate,
    );
    const outcome = anttOutcome(reply, baseUrl);
    if (!outcome.ok) {
      return { fleet: null, warning: `Não deu para conferir as placas: ${outcome.failure}` };
    }
    const parsed = parseAnttResponse(outcome.reply.body);
    if (!parsed.success) {
      return {
        fleet: null,
        warning: `Não deu para conferir as placas: ${anttRejectionMessage(parsed)}`,
      };
    }
    const part = anttFleetOf(parsed, batch);
    merged.checked += part.checked;
    merged.belonging.push(...part.belonging);
    merged.notBelonging.push(...part.notBelonging);
  }
  return { fleet: merged, warning: null };
}

/**
 * Testa a comunicacao com a ANTT no ambiente escolhido: consulta a situacao da propria empresa
 * (RNTRC, categoria, equiparacao ao TAC) e a frota propria cadastrada no TMS. Nada e declarado.
 * ok = a ANTT respondeu e reconheceu a empresa; eligible = pode gerar CIOT direto.
 */
export async function testAntt(
  deps: FiscalDeps,
  actor: PlatformActor,
  tenantId: string,
): Promise<FiscalTestOutcome> {
  assertCanOperate(actor);
  const overview = await deps.repository.load(tenantId);
  const integration = integrationOf(overview, "antt_ciot");
  const emitter = overview.emitter;
  if (!emitter)
    throw new DomainError("INVALID_INPUT", "Cadastre a empresa emitente antes de testar.");
  if (!integration?.certificate || !integration.secretKeys.includes("certificate")) {
    throw new DomainError("INVALID_INPUT", "Envie o certificado A1 antes de testar.");
  }
  const environment = integration.environment;
  const started = deps.now().getTime();
  const save = async (test: IntegrationTest) => {
    await deps.audit.record(actor, tenantId, "integration_tested", {
      provider: "antt_ciot",
      environment,
      ok: test.ok,
      eligible: test.eligible ?? null,
      protocol: test.protocol ?? null,
    });
    const saved = await deps.repository.saveIntegration(
      tenantId,
      "antt_ciot",
      { test: { environment, result: test } },
      actor.email,
    );
    return { overview: saved, test };
  };
  const failed = (message: string) =>
    save({ ok: false, message, elapsedMs: deps.now().getTime() - started });

  if (isCertificateExpired(integration.certificate, started)) {
    return failed("Certificado vencido. Envie o certificado renovado.");
  }
  const stored = (await deps.repository.secrets(tenantId, "antt_ciot")).certificate;
  if (!stored) return failed("O certificado não está gravado. Envie de novo.");
  const certificate = openCertificate(deps, tenantId, stored);
  const baseUrl = anttBaseUrl(integration, environment);
  const identity = { cnpj: normalizeCnpj(emitter.cnpj), rntrc: rntrcForAntt(emitter.rntrc) };

  const reply = await deps.antt.call(
    baseUrl,
    "ConsultarSituacaoTransportador",
    {
      CpfCnpjInteressado: identity.cnpj,
      CpfCnpjTransportador: identity.cnpj,
      RNTRCTransportador: identity.rntrc,
    },
    certificate,
  );
  const outcome = anttOutcome(reply, baseUrl);
  if (!outcome.ok) return failed(outcome.failure);
  const situation = parseAnttResponse(outcome.reply.body);
  if (!situation.success) return failed(anttRejectionMessage(situation));

  const transporter = anttTransporterOf(situation);
  const { fleet, warning } = await checkFleet(
    deps,
    baseUrl,
    certificate,
    identity,
    overview.ownPlates,
  );
  const verdict = evaluateAnttEligibility(transporter, fleet);
  const warnings = warning ? [warning, ...verdict.warnings] : verdict.warnings;
  const label = ENVIRONMENT_LABEL[environment].toLowerCase();
  return save({
    ok: true,
    message: verdict.eligible
      ? `Comunicação com a ANTT confirmada em ${label}. A empresa pode gerar CIOT direto.`
      : `Comunicação com a ANTT confirmada em ${label}, mas a empresa não gera CIOT direto: ${verdict.reasons.join(" ")}`,
    eligible: verdict.eligible,
    reasons: verdict.reasons,
    warnings,
    transporter,
    fleet,
    protocol: situation.protocol,
    elapsedMs: deps.now().getTime() - started,
  });
}
