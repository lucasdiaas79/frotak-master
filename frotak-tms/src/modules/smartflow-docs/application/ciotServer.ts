import {
  CteServerError,
  type CteActor,
  type CteCrypto,
  type CteUserGate,
  type SealedSecret,
} from "@/modules/smartflow-docs/application/cteServer";
import {
  currentCiot,
  validValidation,
  type CiotDocument,
  type CiotSnapshot,
} from "@/modules/smartflow-docs/domain/ciot";
import {
  anttDate,
  cancelBody,
  closeBody,
  consultBody,
  interpretCancel,
  interpretClose,
  interpretConsult,
  interpretDeclaration,
  interpretFleet,
  interpretRectification,
  interpretTransporter,
  rectificationBody,
  validationVerdict,
  type AnttCall,
  type AnttFleet,
  type AnttTransporter,
  type AttemptOutcome,
  type CiotApplyResult,
} from "@/modules/smartflow-docs/domain/ciotAntt";
import {
  buildCiotConference,
  ciotDeclarationDate,
  finalizeCiotPayload,
  type CiotConference,
  type CiotPayload,
} from "@/modules/smartflow-docs/domain/ciotMapping";
import type { DocumentContext } from "@/modules/smartflow-docs/domain/documentDraft";
import { rntrcForAntt } from "@/modules/smartflow-docs/domain/fiscal";
import { pisoRecord } from "@/modules/smartflow-docs/domain/piso";

// Servidor do CIOT (demandas 20 a 29, D54 a D65). Roda so no servidor do TMS (rotas
// /api/smartflow/ciot/*): confere a sessao e o perfil no banco do cliente, abre o certificado A1
// com a chave do servidor, chama a ANTT com TLS mutuo e registra cada chamada com a service_role.
// O navegador nunca ve o certificado nem fala com a ANTT.

export type AnttEnvironment = "homologacao" | "producao";

export interface ClientCertificate {
  cert: string;
  key: string;
  chain: string[];
}

export interface AnttAccess {
  tenantId: string;
  moduleEnabled: boolean;
  configured: boolean;
  status: string | null;
  environment: AnttEnvironment | null;
  ready: boolean;
  eligible: boolean;
  baseUrl: string | null;
  certificate: SealedSecret | undefined;
  certificateNotAfter: string | null;
  emitter: { cnpj: string; rntrc: string; legalName: string } | null;
}

export interface CiotAttemptRecord {
  operation:
    | "validacao_transportador"
    | "validacao_frota"
    | "declaracao"
    | "consulta"
    | "cancelamento"
    | "encerramento"
    | "retificacao";
  environment: AnttEnvironment | null;
  correlationId: string;
  method?: string;
  endpoint?: string;
  request?: unknown;
  status?: number | null;
  response?: unknown;
  outcome: AttemptOutcome;
  errorCode?: string | null;
  errorMessage?: string | null;
  latencyMs?: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface CiotValidationRecord {
  environment: AnttEnvironment;
  outcome: "liberado" | "bloqueado" | "indisponivel";
  plates: string[];
  transporter: AnttTransporter | null;
  fleet: AnttFleet | null;
  reasons: string[];
  warnings: string[];
  protocol: string | null;
  message: string | null;
}

export interface CiotDueJob {
  documentId: string;
  tenantId: string;
  freightId: string;
  reference: string;
  environment: AnttEnvironment | null;
  status: string;
  job: "consultar" | "transmitir" | "encerrar";
  operationId: string | null;
  operationYear: number | null;
  attempts: number;
  payload: CiotPayload | null;
}

export interface CiotTicket {
  documentId: string;
  tenantId: string;
  freightId: string;
  reference: string;
  environment: AnttEnvironment | null;
  code: string | null;
  verifier: string | null;
  operationId: string | null;
  operationYear: number | null;
}

export interface CloseTicket extends CiotTicket {
  operationType: string | null;
  weight: string | null;
  attempts: number;
}

export interface RectifyTicket extends CiotTicket {
  rectificationId: string;
  after: Record<string, string | null>;
}

export interface FinishResult {
  outcome: string;
  codes?: string[];
  message?: string | null;
  protocol?: string | null;
  closedAt?: string | null;
  cancelledAt?: string | null;
}

/** Banco do cliente com a service_role (funcoes da migration 202612300002). */
export interface CiotServerStore {
  documentContext(freightId: string): Promise<DocumentContext>;
  snapshot(freightId: string): Promise<CiotSnapshot>;
  freightOf(documentId: string): Promise<string | null>;
  anttAccess(tenantId: string): Promise<AnttAccess>;
  reserve(tenantId: string, year: number): Promise<number>;
  saveValidation(
    freightId: string,
    actorId: string,
    correlationId: string,
    result: CiotValidationRecord,
  ): Promise<{ validationId: string; outcome: string; checkedAt: string }>;
  begin(input: {
    freightId: string;
    actorId: string;
    payload: CiotPayload;
    origins: Record<string, unknown>;
    fingerprint: string;
    environment: AnttEnvironment;
    correlationId: string;
    extras: Record<string, unknown>;
  }): Promise<{
    documentId: string;
    status: string;
    reference: string;
    operationId: string;
    operationYear: number;
  }>;
  attempt(
    freightId: string,
    documentId: string | null,
    actorId: string | null,
    attempt: CiotAttemptRecord,
  ): Promise<void>;
  apply(
    documentId: string,
    result: CiotApplyResult,
    source: "emissao" | "agendada" | "operador",
    actorId: string | null,
    correlationId?: string | null,
  ): Promise<{ status: string; applied: boolean; code: string | null; verifier: string | null }>;
  due(limit: number): Promise<CiotDueJob[]>;
  reschedule(documentId: string, message: string | null): Promise<void>;
  beginClose(
    documentId: string,
    actorId: string | null,
    correlationId: string,
  ): Promise<CloseTicket>;
  finishClose(
    documentId: string,
    actorId: string | null,
    result: FinishResult,
  ): Promise<{ status: string }>;
  beginCancel(
    documentId: string,
    actorId: string,
    reason: string,
  ): Promise<CiotTicket & { reason: string }>;
  finishCancel(
    documentId: string,
    actorId: string,
    result: FinishResult,
  ): Promise<{ status: string }>;
  beginRectification(input: {
    documentId: string;
    actorId: string;
    changes: Record<string, string>;
    reason: string;
    correlationId: string;
  }): Promise<RectifyTicket>;
  finishRectification(
    rectificationId: string,
    actorId: string,
    result: FinishResult,
  ): Promise<{ status: string }>;
}

export interface AnttGateway {
  baseUrl(environment: AnttEnvironment, configured: string | null): string;
  call(
    baseUrl: string,
    service: string,
    body: Record<string, unknown>,
    certificate: ClientCertificate,
  ): Promise<AnttCall>;
}

/** Gerador do identificador da operacao (D55): o oficial da ANTT ou o simulado dos testes. */
export interface CiotIdGenerator {
  generate(input: {
    cnpj: string;
    year: number;
    sequence: number;
    baseUrl: string;
  }): Promise<string>;
}

export interface CiotServerDeps {
  store: CiotServerStore;
  gate: CteUserGate;
  antt: AnttGateway;
  ids: CiotIdGenerator;
  crypto: Pick<CteCrypto, "open">;
  now: () => Date;
  uuid: () => string;
}

export const CIOT_CONSULT_MIN_INTERVAL_MS = 15_000;

function sanitizeResponse(body: unknown) {
  if (body === null || body === undefined) return null;
  if (typeof body === "string") return { texto: body.slice(0, 500) };
  const text = JSON.stringify(body);
  return text.length > 20_000 ? { texto: text.slice(0, 20_000) } : body;
}

/**
 * A mesma trava do banco (smartflow_ciot_begin), antes de validar na ANTT ou reservar um
 * identificador: frete com CIOT gerado ou encerrado nao declara de novo; aguardando a ANTT, so a
 * contingencia segue (com o mesmo identificador).
 */
function assertNoOpenCiot(snapshot: CiotSnapshot, contingency: boolean) {
  const current = currentCiot(snapshot);
  if (!current) return;
  if (current.status === "gerado" || current.status === "encerrado") {
    throw new CteServerError("SMARTFLOW_CIOT_ALREADY_GENERATED", 409);
  }
  if (current.status === "contingencia" || (current.status === "processando" && !contingency)) {
    throw new CteServerError("SMARTFLOW_CIOT_IN_PROGRESS", 409);
  }
}

/** Dados bancarios e Pix nao vao para o registro de tentativas (so o que foi declarado). */
function maskPayload(body: Record<string, unknown>) {
  const copy: Record<string, unknown> = { ...body };
  if (Array.isArray(copy.InfPagamento)) {
    copy.InfPagamento = (copy.InfPagamento as Record<string, unknown>[]).map((item) => {
      const masked: Record<string, unknown> = { ...item };
      for (const key of ["NumeroAgencia", "NumeroConta", "ChavePix", "IdentificadorPix"]) {
        if (typeof masked[key] === "string" && masked[key]) masked[key] = "***";
      }
      return masked;
    });
  }
  return copy;
}

function callAttempt(
  operation: CiotAttemptRecord["operation"],
  environment: AnttEnvironment | null,
  correlationId: string,
  call: AnttCall,
  outcome: AttemptOutcome,
  extra: { request?: unknown; errorCode?: string | null; errorMessage?: string | null } = {},
): CiotAttemptRecord {
  return {
    operation,
    environment,
    correlationId,
    method: call.method,
    endpoint: call.endpoint,
    request: extra.request,
    status: call.status,
    response: sanitizeResponse(call.body),
    outcome,
    errorCode: extra.errorCode ?? (call.error ? `antt_${call.error}` : null),
    errorMessage: extra.errorMessage ?? null,
    latencyMs: call.latencyMs,
    startedAt: call.startedAt,
    finishedAt: call.finishedAt,
  };
}

function normalizeReason(raw: string) {
  return raw.replace(/\s+/g, " ").trim();
}

function brasiliaYear(now: Date) {
  return Number(ciotDeclarationDate(now).slice(0, 4));
}

export function createCiotServer(deps: CiotServerDeps) {
  const { store, gate, antt, ids, crypto } = deps;

  async function readyAccess(tenantId: string) {
    const access = await store.anttAccess(tenantId);
    if (!access.ready || access.status !== "active" || !access.environment || !access.eligible) {
      throw new CteServerError("SMARTFLOW_CIOT_ANTT_NOT_READY", 409);
    }
    return access as AnttAccess & { environment: AnttEnvironment };
  }

  async function certificateOf(access: AnttAccess): Promise<ClientCertificate> {
    if (!access.certificate) throw new CteServerError("SMARTFLOW_CIOT_ANTT_NOT_READY", 409);
    if (
      access.certificateNotAfter &&
      Date.parse(access.certificateNotAfter) <= deps.now().getTime()
    ) {
      throw new CteServerError("SMARTFLOW_CIOT_CERTIFICATE_EXPIRED", 409);
    }
    try {
      const raw = await crypto.open(access.certificate, `${access.tenantId}:antt_ciot:certificate`);
      const parsed = JSON.parse(raw) as Partial<ClientCertificate>;
      if (typeof parsed.cert !== "string" || typeof parsed.key !== "string") throw new Error("bad");
      return {
        cert: parsed.cert,
        key: parsed.key,
        chain: Array.isArray(parsed.chain)
          ? parsed.chain.filter((item) => typeof item === "string")
          : [],
      };
    } catch (error) {
      if (error instanceof Error && error.message.includes("SMARTFLOW_SERVER_NOT_CONFIGURED"))
        throw error;
      throw new CteServerError("SMARTFLOW_CIOT_ANTT_NOT_READY", 409);
    }
  }

  function baseUrlOf(access: AnttAccess, environment: AnttEnvironment) {
    return antt.baseUrl(environment, access.environment === environment ? access.baseUrl : null);
  }

  async function conferenceOf(freightId: string) {
    const context = await store.documentContext(freightId);
    return { context, conference: buildCiotConference(context, deps.now()) };
  }

  function assertConference(
    conference: CiotConference,
    fingerprint: string,
    pisoConfirmed: boolean,
  ) {
    if (!conference.ready) {
      throw new CteServerError("SMARTFLOW_CIOT_NOT_READY", 409, {
        pendencias: conference.pendencias.map((item) => ({
          label: item.label,
          message: item.message,
        })),
      });
    }
    if (conference.fingerprint !== fingerprint)
      throw new CteServerError("SMARTFLOW_CIOT_CHANGED", 409);
    if (conference.pisoConfirmation && !pisoConfirmed) {
      throw new CteServerError("SMARTFLOW_CIOT_PISO_CONFIRMATION", 409);
    }
  }

  function originsOf(conference: CiotConference) {
    return Object.fromEntries(
      conference.fields.map((field) => [field.key, { origem: field.origin, fonte: field.source }]),
    );
  }

  /** Transportador e frota na ANTT (20). Nunca muda o cadastro; so registra o resultado. */
  async function runValidation(input: {
    access: AnttAccess & { environment: AnttEnvironment };
    certificate: ClientCertificate;
    actor: CteActor;
    plates: string[];
    contractor: { cnpj: string; rntrc: string };
    correlationId: string;
  }) {
    const { access, certificate, actor, plates, contractor, correlationId } = input;
    const baseUrl = baseUrlOf(access, access.environment);
    const interested = access.emitter?.cnpj ?? contractor.cnpj;
    const identity = {
      CpfCnpjInteressado: interested,
      CpfCnpjTransportador: contractor.cnpj,
      RNTRCTransportador: rntrcForAntt(contractor.rntrc),
    };
    const save = (record: Omit<CiotValidationRecord, "environment" | "plates">) =>
      store.saveValidation(actor.freightId, actor.userId, correlationId, {
        environment: access.environment,
        plates,
        ...record,
      });

    const first = await antt.call(baseUrl, "ConsultarSituacaoTransportador", identity, certificate);
    const transporter = interpretTransporter(first, baseUrl);
    await store.attempt(
      actor.freightId,
      null,
      actor.userId,
      callAttempt(
        "validacao_transportador",
        access.environment,
        correlationId,
        first,
        transporter.outcome,
        {
          request: identity,
          errorCode: transporter.kind === "indisponivel" ? transporter.code : null,
          errorMessage: transporter.kind === "ok" ? null : transporter.message,
        },
      ),
    );
    if (transporter.kind === "indisponivel") {
      const saved = await save({
        outcome: "indisponivel",
        transporter: null,
        fleet: null,
        reasons: [],
        warnings: [],
        protocol: null,
        message: transporter.message,
      });
      return {
        ...saved,
        outcome: "indisponivel" as const,
        reasons: [],
        message: transporter.message,
      };
    }
    if (transporter.kind === "recusado") {
      const reasons = [`A ANTT recusou a consulta do transportador (${transporter.message}).`];
      const saved = await save({
        outcome: "bloqueado",
        transporter: null,
        fleet: null,
        reasons,
        warnings: [],
        protocol: transporter.protocol,
        message: reasons[0],
      });
      return { ...saved, outcome: "bloqueado" as const, reasons, message: reasons[0] };
    }

    const fleetBody = { ...identity, Placas: plates };
    const second = await antt.call(baseUrl, "ConsultarFrotaTransportador", fleetBody, certificate);
    const fleet = interpretFleet(second, baseUrl, plates);
    await store.attempt(
      actor.freightId,
      null,
      actor.userId,
      callAttempt("validacao_frota", access.environment, correlationId, second, fleet.outcome, {
        request: fleetBody,
        errorCode: fleet.kind === "indisponivel" ? fleet.code : null,
        errorMessage: fleet.kind === "ok" ? null : fleet.message,
      }),
    );
    if (fleet.kind === "indisponivel") {
      const saved = await save({
        outcome: "indisponivel",
        transporter: transporter.value,
        fleet: null,
        reasons: [],
        warnings: [],
        protocol: transporter.protocol,
        message: fleet.message,
      });
      return { ...saved, outcome: "indisponivel" as const, reasons: [], message: fleet.message };
    }
    if (fleet.kind === "recusado") {
      const reasons = [`A ANTT recusou a consulta da frota (${fleet.message}).`];
      const saved = await save({
        outcome: "bloqueado",
        transporter: transporter.value,
        fleet: null,
        reasons,
        warnings: [],
        protocol: fleet.protocol,
        message: reasons[0],
      });
      return { ...saved, outcome: "bloqueado" as const, reasons, message: reasons[0] };
    }
    const verdict = validationVerdict(transporter.value, fleet.value);
    const message =
      verdict.outcome === "liberado"
        ? `Transportador e ${plates.length} placa(s) conferidos na ANTT.`
        : verdict.reasons.join(" ");
    const saved = await save({
      outcome: verdict.outcome,
      transporter: transporter.value,
      fleet: fleet.value,
      reasons: verdict.reasons,
      warnings: [],
      protocol: fleet.protocol ?? transporter.protocol,
      message,
    });
    return { ...saved, outcome: verdict.outcome, reasons: verdict.reasons, message };
  }

  /** Consulta o CIOT pelo identificador (25). Nunca declara de novo. */
  async function consultDocument(
    doc: CiotDocument,
    tenantId: string,
    freightId: string,
    source: "emissao" | "agendada" | "operador",
    actorId: string | null,
    correlationId: string = deps.uuid(),
  ) {
    if (!doc.environment || !doc.operationId || !doc.operationYear) {
      throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
    }
    const access = await store.anttAccess(tenantId);
    const certificate = await certificateOf(access);
    const baseUrl = baseUrlOf(access, doc.environment);
    const body = consultBody(doc.operationId, doc.operationYear);
    const call = await antt.call(baseUrl, "ConsultarCIOTGerado", body, certificate);
    const interpretation = interpretConsult(call, baseUrl);
    await store.attempt(
      freightId,
      doc.id,
      actorId,
      callAttempt("consulta", doc.environment, correlationId, call, interpretation.outcome, {
        request: body,
        errorCode:
          interpretation.kind === "encontrado"
            ? null
            : interpretation.kind === "indisponivel"
              ? interpretation.code
              : "220",
        errorMessage: interpretation.kind === "encontrado" ? null : interpretation.message,
      }),
    );
    if (interpretation.kind === "encontrado") {
      const applied = await store.apply(
        doc.id,
        {
          status: "gerado",
          code: interpretation.code,
          verifier: interpretation.verifier,
          operation: "consulta",
          observedAt: call.startedAt,
        },
        source,
        actorId,
        correlationId,
      );
      return {
        status: applied.status,
        unavailable: null as string | null,
        verifier: applied.verifier,
      };
    }
    if (interpretation.kind === "nao_encontrado") {
      if (doc.status === "processando") {
        const applied = await store.apply(
          doc.id,
          {
            status: "pendente",
            errorCode: "220",
            errorMessage: interpretation.message,
            operation: "consulta",
            observedAt: call.startedAt,
          },
          source,
          actorId,
          correlationId,
        );
        return { status: applied.status, unavailable: null, verifier: null };
      }
      return { status: doc.status, unavailable: null, verifier: doc.verifier };
    }
    if (source === "agendada" && doc.status === "processando") {
      await store.reschedule(doc.id, interpretation.message);
    }
    return { status: doc.status, unavailable: interpretation.message, verifier: doc.verifier };
  }

  /** Envia a declaracao e aplica a resposta (22 a 24). 219 (ja existe) vira consulta. */
  async function transmit(input: {
    documentId: string;
    tenantId: string;
    freightId: string;
    environment: AnttEnvironment;
    payload: CiotPayload;
    source: "emissao" | "agendada";
    actorId: string | null;
    correlationId: string;
    contingency: boolean;
  }) {
    const access = await store.anttAccess(input.tenantId);
    const certificate = await certificateOf(access);
    const baseUrl = baseUrlOf(access, input.environment);
    const call = await antt.call(
      baseUrl,
      "DeclaracaoOperacaoTransporte",
      input.payload,
      certificate,
    );
    const interpretation = interpretDeclaration(call, baseUrl);
    await store.attempt(
      input.freightId,
      input.documentId,
      input.actorId,
      callAttempt(
        "declaracao",
        input.environment,
        input.correlationId,
        call,
        interpretation.outcome,
        {
          request: maskPayload(input.payload),
          errorCode:
            interpretation.kind === "indisponivel"
              ? interpretation.code
              : interpretation.kind === "existente"
                ? "219"
                : interpretation.kind === "rejeitado"
                  ? (interpretation.result.errorCode ?? null)
                  : null,
          errorMessage:
            interpretation.kind === "gerado"
              ? null
              : interpretation.kind === "rejeitado"
                ? (interpretation.result.errorMessage ?? null)
                : interpretation.message,
        },
      ),
    );
    const operation = input.contingency ? ("transmissao" as const) : ("declaracao" as const);
    if (interpretation.kind === "gerado") {
      const applied = await store.apply(
        input.documentId,
        { ...interpretation.result, operation, observedAt: call.startedAt },
        input.source,
        input.actorId,
        input.correlationId,
      );
      return { status: applied.status, warning: null as string | null };
    }
    if (interpretation.kind === "rejeitado") {
      const applied = await store.apply(
        input.documentId,
        { ...interpretation.result, operation, observedAt: call.startedAt },
        input.source,
        input.actorId,
        input.correlationId,
      );
      return { status: applied.status, warning: null };
    }
    if (interpretation.kind === "existente") {
      const snapshot = await store.snapshot(input.freightId);
      const doc = snapshot.documents.find((item) => item.id === input.documentId);
      if (doc) {
        const consulted = await consultDocument(
          doc,
          input.tenantId,
          input.freightId,
          input.source,
          input.actorId,
          input.correlationId,
        );
        return { status: consulted.status, warning: consulted.unavailable };
      }
      return { status: "processando", warning: interpretation.message };
    }
    // Falha tecnica: o CIOT fica aguardando (consulta agendada) ou segue em contingencia (29).
    const applied = await store.apply(
      input.documentId,
      {
        status: input.contingency ? "contingencia" : "processando",
        errorCode: interpretation.code,
        errorMessage: interpretation.message,
        errorKind: "tecnico",
        operation,
        observedAt: call.startedAt,
      },
      input.source,
      input.actorId,
      input.correlationId,
    );
    return { status: applied.status, warning: interpretation.message };
  }

  /** Codigo verificador que faltava (CIOT recuperado sem ele): a consulta devolve os 16. */
  async function verifierOf(
    ticket: CiotTicket,
    actorId: string | null,
    correlationId: string,
  ): Promise<string | null> {
    if (ticket.verifier) return ticket.verifier;
    const snapshot = await store.snapshot(ticket.freightId);
    const doc = snapshot.documents.find((item) => item.id === ticket.documentId);
    if (!doc) return null;
    const consulted = await consultDocument(
      doc,
      ticket.tenantId,
      ticket.freightId,
      actorId ? "operador" : "agendada",
      actorId,
      correlationId,
    );
    return consulted.verifier;
  }

  async function newOperationId(
    access: AnttAccess & { environment: AnttEnvironment },
    cnpj: string,
  ) {
    const year = brasiliaYear(deps.now());
    const sequence = await store.reserve(access.tenantId, year);
    const operationId = await ids.generate({
      cnpj,
      year,
      sequence,
      baseUrl: baseUrlOf(access, access.environment),
    });
    if (!/^[0-9A-Za-z]{12}$/.test(operationId)) {
      throw new CteServerError("SMARTFLOW_CIOT_ID_GENERATOR_MISSING", 503);
    }
    return { operationId, year };
  }

  /** Encerra na ANTT (28): pelo operador ou pelo agendador quando a viagem termina. */
  async function closeDocument(documentId: string, actorId: string | null) {
    const correlationId = deps.uuid();
    const ticket = await store.beginClose(documentId, actorId, correlationId);
    if (!ticket.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
    let call: AnttCall | null = null;
    try {
      const verifier = await verifierOf(ticket, actorId, correlationId);
      if (!ticket.code || !verifier) {
        await store.finishClose(documentId, actorId, {
          outcome: "erro",
          message: "Não foi possível ler o código verificador do CIOT na ANTT.",
        });
        return {
          status: "gerado",
          refused: false,
          message: "Não foi possível ler o código verificador do CIOT na ANTT.",
        };
      }
      const access = await store.anttAccess(ticket.tenantId);
      const certificate = await certificateOf(access);
      const baseUrl = baseUrlOf(access, ticket.environment);
      const body = closeBody(ticket.code, verifier, ticket.operationType, ticket.weight);
      call = await antt.call(baseUrl, "EncerramentoOperacaoTransporte", body, certificate);
      const interpretation = interpretClose(call, baseUrl);
      await store.attempt(
        ticket.freightId,
        documentId,
        actorId,
        callAttempt(
          "encerramento",
          ticket.environment,
          correlationId,
          call,
          interpretation.outcome,
          {
            request: body,
            errorCode:
              interpretation.kind === "erro"
                ? interpretation.code
                : interpretation.kind === "recusado"
                  ? (interpretation.codes[0] ?? null)
                  : null,
            errorMessage: interpretation.kind === "encerrado" ? null : interpretation.message,
          },
        ),
      );
      if (interpretation.kind === "encerrado") {
        const finished = await store.finishClose(documentId, actorId, {
          outcome: "encerrado",
          codes: interpretation.codes,
          protocol: interpretation.protocol,
          closedAt: anttDate(interpretation.at),
          message: interpretation.message,
        });
        return { status: finished.status, refused: false, message: null as string | null };
      }
      await store.finishClose(documentId, actorId, {
        outcome: interpretation.kind,
        codes: interpretation.kind === "recusado" ? interpretation.codes : [],
        protocol: interpretation.kind === "recusado" ? interpretation.protocol : null,
        message: interpretation.message,
      });
      return {
        status: "gerado",
        refused: interpretation.kind === "recusado",
        message: interpretation.message,
      };
    } catch (error) {
      if (!call) {
        await store
          .finishClose(documentId, actorId, {
            outcome: "erro",
            message: error instanceof CteServerError ? error.code : "Falha ao falar com a ANTT.",
          })
          .catch(() => undefined);
      }
      throw error;
    }
  }

  return {
    /** Valida transportador e frota na ANTT (20), sem declarar nada. */
    async validate(input: { accessToken: string; freightId: string }) {
      const actor = await gate.actor(
        input.accessToken,
        input.freightId,
        "smartflow.documents.issue",
      );
      const { conference } = await conferenceOf(input.freightId);
      if (conference.route.mode !== "direct")
        throw new CteServerError("SMARTFLOW_CIOT_MANUAL_ONLY", 409);
      if (!conference.plates.length) {
        throw new CteServerError("SMARTFLOW_CIOT_NOT_READY", 409, {
          pendencias: [{ label: "Placa do cavalo", message: "Falta preencher." }],
        });
      }
      const access = await readyAccess(actor.tenantId);
      const certificate = await certificateOf(access);
      const contractor = {
        cnpj: String(conference.payload.CpfCnpjContratado ?? access.emitter?.cnpj ?? ""),
        rntrc: String(conference.payload.RNTRCContratado ?? access.emitter?.rntrc ?? ""),
      };
      const result = await runValidation({
        access,
        certificate,
        actor,
        plates: conference.plates,
        contractor,
        correlationId: deps.uuid(),
      });
      return {
        validationId: result.validationId,
        outcome: result.outcome,
        reasons: result.reasons,
        message: result.message,
      };
    },

    /** Declara o CIOT exatamente como o operador conferiu (22 a 24). */
    async declare(input: {
      accessToken: string;
      freightId: string;
      fingerprint: string;
      pisoConfirmed: boolean;
    }) {
      const actor = await gate.actor(
        input.accessToken,
        input.freightId,
        "smartflow.documents.issue",
      );
      const { conference } = await conferenceOf(input.freightId);
      if (conference.route.mode !== "direct")
        throw new CteServerError("SMARTFLOW_CIOT_MANUAL_ONLY", 409);
      assertConference(conference, input.fingerprint, input.pisoConfirmed);
      const access = await readyAccess(actor.tenantId);
      if (access.environment !== conference.environment)
        throw new CteServerError("SMARTFLOW_CIOT_CHANGED", 409);
      const certificate = await certificateOf(access);
      const correlationId = deps.uuid();

      // Validacao liberada de ate 12 horas com as mesmas placas; senao, valida agora (D56).
      const snapshot = await store.snapshot(input.freightId);
      assertNoOpenCiot(snapshot, false);
      let validation = validValidation(snapshot, {
        environment: access.environment,
        plates: conference.plates,
        now: deps.now().getTime(),
      });
      if (!validation) {
        const result = await runValidation({
          access,
          certificate,
          actor,
          plates: conference.plates,
          contractor: {
            cnpj: String(conference.payload.CpfCnpjContratado ?? ""),
            rntrc: String(conference.payload.RNTRCContratado ?? ""),
          },
          correlationId,
        });
        if (result.outcome === "indisponivel") {
          throw new CteServerError("SMARTFLOW_ANTT_UNAVAILABLE", 503, { message: result.message });
        }
        if (result.outcome !== "liberado") {
          throw new CteServerError("SMARTFLOW_CIOT_VALIDATION_BLOCKED", 409, {
            reasons: result.reasons,
          });
        }
        validation = {
          id: result.validationId,
          environment: access.environment,
          outcome: "liberado",
          plates: conference.plates,
          reasons: [],
          warnings: [],
          protocol: null,
          message: null,
          checkedBy: actor.label,
          checkedAt: result.checkedAt,
        };
      }

      // Mesmo identificador depois de falha tecnica (a ANTT pode ter registrado); novo depois de
      // rejeicao de negocio (D55).
      const current = currentCiot(snapshot);
      const reuse =
        current &&
        current.provider === "antt" &&
        current.status === "pendente" &&
        current.lastErrorKind !== "negocio" &&
        current.operationId &&
        current.operationYear;
      const identity = reuse
        ? { operationId: current.operationId as string, year: current.operationYear as number }
        : await newOperationId(access, String(conference.payload.CpfCnpjContratado ?? ""));
      const payload = finalizeCiotPayload(conference.payload, {
        operationId: identity.operationId,
        declaredAt: deps.now(),
      });
      const piso = pisoRecord(
        conference.piso,
        conference.pisoConfirmation
          ? { by: actor.userId, label: actor.label, at: deps.now().toISOString() }
          : null,
      );
      const begun = await store.begin({
        freightId: input.freightId,
        actorId: actor.userId,
        payload,
        origins: originsOf(conference),
        fingerprint: conference.fingerprint,
        environment: access.environment,
        correlationId,
        extras: {
          operationId: identity.operationId,
          operationYear: identity.year,
          validationId: validation.id,
          piso,
        },
      });
      const sent = await transmit({
        documentId: begun.documentId,
        tenantId: actor.tenantId,
        freightId: input.freightId,
        environment: access.environment,
        payload,
        source: "emissao",
        actorId: actor.userId,
        correlationId,
        contingency: false,
      });
      return {
        documentId: begun.documentId,
        status: sent.status,
        reference: begun.reference,
        operationId: identity.operationId,
        warning: sent.warning,
      };
    },

    /** Contingencia (29): so com falha tecnica recente da ANTT; mesmo identificador; 168 horas. */
    async contingency(input: {
      accessToken: string;
      freightId: string;
      fingerprint: string;
      justification: string;
      pisoConfirmed: boolean;
    }) {
      const actor = await gate.actor(
        input.accessToken,
        input.freightId,
        "smartflow.documents.issue",
      );
      const justification = normalizeReason(input.justification);
      if (justification.length < 15 || justification.length > 255) {
        throw new CteServerError("SMARTFLOW_CIOT_CONTINGENCY_REASON", 400);
      }
      const { conference } = await conferenceOf(input.freightId);
      if (conference.route.mode !== "direct")
        throw new CteServerError("SMARTFLOW_CIOT_MANUAL_ONLY", 409);
      assertConference(conference, input.fingerprint, input.pisoConfirmed);
      const access = await readyAccess(actor.tenantId);
      if (access.environment !== conference.environment)
        throw new CteServerError("SMARTFLOW_CIOT_CHANGED", 409);
      const snapshot = await store.snapshot(input.freightId);
      assertNoOpenCiot(snapshot, true);
      if (!snapshot.contingencySince)
        throw new CteServerError("SMARTFLOW_CIOT_CONTINGENCY_NOT_ALLOWED", 409);
      const current = currentCiot(snapshot);
      const reuse =
        current &&
        current.provider === "antt" &&
        (current.status === "processando" ||
          (current.status === "pendente" && current.lastErrorKind !== "negocio")) &&
        current.operationId &&
        current.operationYear;
      const identity = reuse
        ? { operationId: current.operationId as string, year: current.operationYear as number }
        : await newOperationId(access, String(conference.payload.CpfCnpjContratado ?? ""));
      const payload = finalizeCiotPayload(conference.payload, {
        operationId: identity.operationId,
        declaredAt: deps.now(),
        contingency: justification,
      });
      const begun = await store.begin({
        freightId: input.freightId,
        actorId: actor.userId,
        payload,
        origins: originsOf(conference),
        fingerprint: conference.fingerprint,
        environment: access.environment,
        correlationId: deps.uuid(),
        extras: {
          operationId: identity.operationId,
          operationYear: identity.year,
          piso: pisoRecord(
            conference.piso,
            conference.pisoConfirmation
              ? { by: actor.userId, label: actor.label, at: deps.now().toISOString() }
              : null,
          ),
          contingency: { justificativa: justification },
        },
      });
      return {
        documentId: begun.documentId,
        status: begun.status,
        reference: begun.reference,
        operationId: identity.operationId,
      };
    },

    /** "Consultar agora" (25): no maximo uma vez a cada 15 segundos por documento. */
    async consult(input: { accessToken: string; documentId: string }) {
      const freightId = await store.freightOf(input.documentId);
      if (!freightId) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(input.accessToken, freightId, "smartflow.documents.issue");
      const snapshot = await store.snapshot(freightId);
      const doc = snapshot.documents.find((item) => item.id === input.documentId);
      if (!doc || doc.provider !== "antt")
        throw new CteServerError("SMARTFLOW_CIOT_NOT_DIRECT", 409);
      if (
        doc.lastSyncSource === "operador" &&
        doc.lastSyncedAt &&
        deps.now().getTime() - Date.parse(doc.lastSyncedAt) < CIOT_CONSULT_MIN_INTERVAL_MS
      ) {
        throw new CteServerError("SMARTFLOW_CIOT_CONSULT_TOO_SOON", 429);
      }
      const consulted = await consultDocument(
        doc,
        actor.tenantId,
        freightId,
        "operador",
        actor.userId,
      );
      if (consulted.unavailable) {
        throw new CteServerError("SMARTFLOW_ANTT_UNAVAILABLE", 503, {
          message: consulted.unavailable,
        });
      }
      return {
        documentId: doc.id,
        status: consulted.status,
        changed: consulted.status !== doc.status,
      };
    },

    /** Cancelamento (27): ate 24 horas do inicio da viagem, com motivo; recusa mantem o CIOT. */
    async cancel(input: { accessToken: string; documentId: string; reason: string }) {
      const freightId = await store.freightOf(input.documentId);
      if (!freightId) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(input.accessToken, freightId, "smartflow.documents.cancel");
      const reason = normalizeReason(input.reason);
      if (reason.length < 15 || reason.length > 255) {
        throw new CteServerError("SMARTFLOW_CIOT_CANCEL_REASON", 400);
      }
      const correlationId = deps.uuid();
      const ticket = await store.beginCancel(input.documentId, actor.userId, reason);
      if (!ticket.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      let called = false;
      try {
        const verifier = await verifierOf(ticket, actor.userId, correlationId);
        if (!ticket.code || !verifier) {
          const message =
            "Não foi possível ler o código verificador do CIOT na ANTT. Tente de novo.";
          await store.finishCancel(input.documentId, actor.userId, { outcome: "erro", message });
          return { documentId: input.documentId, status: "gerado", refused: false, message };
        }
        const access = await store.anttAccess(ticket.tenantId);
        const certificate = await certificateOf(access);
        const baseUrl = baseUrlOf(access, ticket.environment);
        const body = cancelBody(ticket.code, verifier, ticket.reason);
        const call = await antt.call(baseUrl, "CancelamentoOperacaoTransporte", body, certificate);
        called = true;
        const interpretation = interpretCancel(call, baseUrl);
        await store.attempt(
          freightId,
          input.documentId,
          actor.userId,
          callAttempt(
            "cancelamento",
            ticket.environment,
            correlationId,
            call,
            interpretation.outcome,
            {
              request: body,
              errorCode:
                interpretation.kind === "erro"
                  ? interpretation.code
                  : interpretation.kind === "recusado"
                    ? (interpretation.codes[0] ?? null)
                    : null,
              errorMessage: interpretation.kind === "cancelado" ? null : interpretation.message,
            },
          ),
        );
        if (interpretation.kind === "cancelado") {
          await store.finishCancel(input.documentId, actor.userId, {
            outcome: "cancelado",
            codes: interpretation.codes,
            protocol: interpretation.protocol,
            cancelledAt: anttDate(interpretation.at),
            message: interpretation.message,
          });
          return {
            documentId: input.documentId,
            status: "cancelado",
            refused: false,
            message: null,
          };
        }
        await store.finishCancel(input.documentId, actor.userId, {
          outcome: interpretation.kind,
          codes: interpretation.kind === "recusado" ? interpretation.codes : [],
          protocol: interpretation.kind === "recusado" ? interpretation.protocol : null,
          message: interpretation.message,
        });
        return {
          documentId: input.documentId,
          status: "gerado",
          refused: interpretation.kind === "recusado",
          message: interpretation.message,
        };
      } catch (error) {
        if (!called) {
          await store
            .finishCancel(input.documentId, actor.userId, {
              outcome: "erro",
              message: "Não foi possível falar com a ANTT.",
            })
            .catch(() => undefined);
        }
        throw error;
      }
    },

    /** Encerrar agora (28): so depois do fim da viagem; o agendador faz o mesmo sozinho. */
    async close(input: { accessToken: string; documentId: string }) {
      const freightId = await store.freightOf(input.documentId);
      if (!freightId) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(input.accessToken, freightId, "smartflow.documents.close");
      const result = await closeDocument(input.documentId, actor.userId);
      return { documentId: input.documentId, ...result };
    },

    /** Retificacao (26): so carga fracionada; o antes e o depois ficam gravados. */
    async rectify(input: {
      accessToken: string;
      documentId: string;
      changes: Record<string, string>;
      reason: string;
    }) {
      const freightId = await store.freightOf(input.documentId);
      if (!freightId) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      const actor = await gate.actor(input.accessToken, freightId, "smartflow.documents.correct");
      const correlationId = deps.uuid();
      const ticket = await store.beginRectification({
        documentId: input.documentId,
        actorId: actor.userId,
        changes: input.changes,
        reason: normalizeReason(input.reason),
        correlationId,
      });
      if (!ticket.environment) throw new CteServerError("SMARTFLOW_DOCUMENT_NOT_FOUND", 404);
      let called = false;
      try {
        const verifier = await verifierOf(ticket, actor.userId, correlationId);
        if (!ticket.code || !verifier) {
          const message =
            "Não foi possível ler o código verificador do CIOT na ANTT. Tente de novo.";
          await store.finishRectification(ticket.rectificationId, actor.userId, {
            outcome: "erro",
            message,
          });
          return { rectificationId: ticket.rectificationId, status: "erro", message };
        }
        const access = await store.anttAccess(ticket.tenantId);
        const certificate = await certificateOf(access);
        const baseUrl = baseUrlOf(access, ticket.environment);
        const body = rectificationBody(ticket.code, verifier, ticket.after);
        const call = await antt.call(baseUrl, "RetificacaoOperacaoTransporte", body, certificate);
        called = true;
        const interpretation = interpretRectification(call, baseUrl);
        await store.attempt(
          freightId,
          input.documentId,
          actor.userId,
          callAttempt(
            "retificacao",
            ticket.environment,
            correlationId,
            call,
            interpretation.outcome,
            {
              request: body,
              errorCode:
                interpretation.kind === "erro"
                  ? interpretation.code
                  : interpretation.kind === "recusada"
                    ? (interpretation.codes[0] ?? null)
                    : null,
              errorMessage: interpretation.kind === "retificada" ? null : interpretation.message,
            },
          ),
        );
        const finished = await store.finishRectification(ticket.rectificationId, actor.userId, {
          outcome: interpretation.kind,
          codes: interpretation.kind === "erro" ? [] : interpretation.codes,
          protocol: interpretation.kind === "erro" ? null : interpretation.protocol,
          message: interpretation.message,
        });
        return {
          rectificationId: ticket.rectificationId,
          status: finished.status,
          message: interpretation.kind === "retificada" ? null : interpretation.message,
        };
      } catch (error) {
        if (!called) {
          await store
            .finishRectification(ticket.rectificationId, actor.userId, {
              outcome: "erro",
              message: "Não foi possível falar com a ANTT.",
            })
            .catch(() => undefined);
        }
        throw error;
      }
    },

    /** Agendador (D10, D60, D63, D64): consultas, transmissoes da contingencia e encerramentos. */
    async syncDue(input: { limit?: number; budgetMs?: number } = {}) {
      const started = deps.now().getTime();
      const jobs = await store.due(input.limit ?? 20);
      const stats = { due: jobs.length, consulted: 0, transmitted: 0, closed: 0, failed: 0 };
      for (const job of jobs) {
        if (deps.now().getTime() - started > (input.budgetMs ?? 45_000)) break;
        try {
          if (job.job === "encerrar") {
            await closeDocument(job.documentId, null);
            stats.closed += 1;
          } else if (job.job === "transmitir" && job.payload && job.environment) {
            await transmit({
              documentId: job.documentId,
              tenantId: job.tenantId,
              freightId: job.freightId,
              environment: job.environment,
              payload: job.payload,
              source: "agendada",
              actorId: null,
              correlationId: deps.uuid(),
              contingency: true,
            });
            stats.transmitted += 1;
          } else {
            const snapshot = await store.snapshot(job.freightId);
            const doc = snapshot.documents.find((item) => item.id === job.documentId);
            if (doc) await consultDocument(doc, job.tenantId, job.freightId, "agendada", null);
            stats.consulted += 1;
          }
        } catch {
          stats.failed += 1;
          if (job.job !== "encerrar") {
            await store
              .reschedule(job.documentId, "Falha ao falar com a ANTT.")
              .catch(() => undefined);
          }
        }
      }
      return stats;
    },
  };
}

export type CiotServer = ReturnType<typeof createCiotServer>;
