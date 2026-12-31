import type { PlatformActor } from "@/core/domain/platform-actor";
import type {
  CertificateMeta,
  CertificateProblem,
  EmitterDraft,
  FiscalEnvironment,
  FiscalOverview,
  FiscalProvider,
  IntegrationTest,
  Municipality,
} from "@/modules/smartflow-fiscal/domain/fiscal";
import type {
  ActivationOutcome,
  ActivationReport,
  MonitorSnapshot,
  TraceResult,
} from "@/modules/smartflow-fiscal/domain/operations";

/** Segredo cifrado (AES-256-GCM), no formato que o banco aceita (D29). */
export type SealedSecret = {
  v: 1;
  alg: "A256GCM";
  kid: string;
  iv: string;
  tag: string;
  data: string;
};

/** Mudanca em uma integracao; so as chaves presentes mudam (smartflow_admin_save_integration). */
export type IntegrationPatch = {
  environment?: FiscalEnvironment;
  confirmProduction?: boolean;
  status?: "active" | "inactive";
  baseUrls?: Partial<Record<FiscalEnvironment, string | null>>;
  certificate?: Omit<CertificateMeta, "setAt" | "setBy"> | null;
  secrets?: Record<string, SealedSecret | null>;
  test?: { environment: FiscalEnvironment; result: IntegrationTest };
};

/**
 * Configuracao fiscal gravada no banco do cliente. Banco por cliente: pelo agente da VPS de banco.
 * Banco unico: as funcoes smartflow_admin_* direto, com service_role.
 */
export interface FiscalRepository {
  load(tenantId: string): Promise<FiscalOverview>;
  saveEmitter(tenantId: string, emitter: EmitterDraft, actorEmail: string): Promise<FiscalOverview>;
  saveIntegration(
    tenantId: string,
    provider: FiscalProvider,
    patch: IntegrationPatch,
    actorEmail: string,
  ): Promise<FiscalOverview>;
  /** Envelopes cifrados gravados; so no servidor. */
  secrets(tenantId: string, provider: FiscalProvider): Promise<Record<string, SealedSecret>>;
  remove(tenantId: string, provider: FiscalProvider): Promise<FiscalOverview>;
}

/**
 * Cifra no servidor do Central. O AAD prende o envelope ao cliente, ao fornecedor e a chave:
 * copiar o envelope para outro cliente nao abre.
 */
export interface SecretBox {
  seal(plain: string, aad: string): SealedSecret;
  open(sealed: SealedSecret, aad: string): string;
}

export type HttpReply = { status: number; body: unknown; error?: string };

/** Consulta de uma referencia inexistente na Focus: prova o token sem emitir nada. */
export interface FocusProbe {
  get(environment: FiscalEnvironment, token: string, path: string): Promise<HttpReply>;
}

export type ClientCertificate = { cert: string; key: string; chain: string[] };

/** Chamada a um servico do DCS PEF por TLS mutuo com o certificado A1 da empresa. */
export interface AnttProbe {
  call(
    baseUrl: string,
    service: string,
    body: Record<string, unknown>,
    certificate: ClientCertificate,
  ): Promise<HttpReply>;
}

export type CertificateInfo = {
  certificate: ClientCertificate;
  notBefore: string;
  notAfter: string;
  sha256: string;
  cnpj: string | null;
  subject: string;
  issuer: string;
  icpBrasil: boolean;
  clientAuth: boolean;
};

export interface CertificateReader {
  /** Le o .pfx/.p12; devolve o problema quando nao da para usar. */
  read(pfx: Uint8Array, password: string): CertificateInfo | { problem: CertificateProblem };
}

export type FiscalAuditAction =
  | "emitter_saved"
  | "integration_saved"
  | "integration_tested"
  | "integration_removed"
  | "certificate_saved";

export interface FiscalAudit {
  record(
    actor: PlatformActor,
    tenantId: string,
    action: FiscalAuditAction,
    metadata: Record<string, unknown>,
  ): Promise<void>;
}

/** Tabela do IBGE (a mesma em todos os bancos). */
export interface MunicipalityDirectory {
  search(query: string, uf: string | null, limit: number): Promise<Municipality[]>;
}

export type FiscalDeps = {
  repository: FiscalRepository;
  municipalities: MunicipalityDirectory;
  secrets: SecretBox;
  focus: FocusProbe;
  antt: AnttProbe;
  certificates: CertificateReader;
  audit: FiscalAudit;
  now: () => Date;
};

// Ativação conferida e monitoramento (Onda 8, D81 a D83) ------------------------------------------

/**
 * Funções smartflow_admin_* da Onda 8 no banco do cliente: pelo agente (banco por cliente) ou
 * direto com service_role (banco único).
 */
export interface OperationsRepository {
  activation(tenantId: string): Promise<ActivationReport>;
  activate(tenantId: string, actorLabel: string): Promise<ActivationOutcome>;
  deactivate(tenantId: string, actorLabel: string): Promise<ActivationOutcome>;
  monitor(tenantId: string, hours: number): Promise<MonitorSnapshot>;
  trace(tenantId: string, query: string): Promise<TraceResult>;
  resolveAlert(tenantId: string, alertId: string, actorEmail: string): Promise<void>;
}

/** Catálogo do Central: o módulo smartflow_docs aparece ligado ou desligado na ficha. */
export interface ModuleRecord {
  modules(tenantId: string): Promise<{ products: string[]; modules: string[] } | null>;
  setSmartflow(tenantId: string, enabled: boolean, actorUserId: string): Promise<void>;
}

export type OperationsAuditAction =
  "smartflow_activated" | "smartflow_deactivated" | "smartflow_alert_resolved";

export type OperationsDeps = {
  repository: OperationsRepository;
  catalog: ModuleRecord;
  audit: {
    record(
      actor: PlatformActor,
      tenantId: string,
      action: OperationsAuditAction,
      metadata: Record<string, unknown>,
    ): Promise<void>;
  };
};
