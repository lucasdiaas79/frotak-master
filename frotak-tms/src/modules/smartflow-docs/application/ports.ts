import type { SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import type { CadastroKind } from "@/modules/smartflow-docs/domain/cadastroFields";
import type { CiotSnapshot } from "@/modules/smartflow-docs/domain/ciot";
import type { CteSnapshot } from "@/modules/smartflow-docs/domain/cte";
import type {
  DocumentContext,
  DraftDocType,
  DraftValue,
} from "@/modules/smartflow-docs/domain/documentDraft";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import type { MdfeSnapshot } from "@/modules/smartflow-docs/domain/mdfe";
import type { NfeCheck, NfeList } from "@/modules/smartflow-docs/domain/nfe";
import type {
  OwnerSnapshot,
  PartySnapshot,
  ReadinessSnapshot,
  UnitSnapshot,
} from "@/modules/smartflow-docs/domain/readiness";
import type {
  DeliveryChannel,
  PackageChannel,
  ReconcileStep,
  ReleaseOverride,
  TripSnapshot,
} from "@/modules/smartflow-docs/domain/release";
import type { TripSequence } from "@/modules/smartflow-docs/domain/tripSequence";
import type {
  DocEvent,
  FiscalDocument,
  FreightSmartflowState,
} from "@/modules/smartflow-docs/domain/types";

/** Leitura e acoes do SmartFlow no banco do cliente, com a sessao do usuario (RLS). */
export interface SmartflowRepository {
  /** Modulo ligado e permissoes do usuario no workspace aberto. */
  getAccess(workspaceId: string): Promise<SmartflowAccess>;
  listStates(tenantId: string): Promise<FreightSmartflowState[]>;
  listDocuments(freightId: string): Promise<FiscalDocument[]>;
  listEvents(freightId: string, limit: number): Promise<DocEvent[]>;
  /** Trechos do tiro longo do frete (demanda 42); um frete sem tiro longo volta sem trechos. */
  getTripSequence(freightId: string): Promise<TripSequence>;
  reclassify(input: {
    freightId: string;
    fleetType: FleetType;
    reason: string;
  }): Promise<{ fleetType: FleetType; previousFleetType: FleetType }>;
}

export type SmartflowStateChange =
  { type: "saved"; state: FreightSmartflowState } | { type: "removed"; freightId: string };

export interface SmartflowChangeStatus {
  ready: boolean;
  reconnected: boolean;
  lost: boolean;
}

/** Tempo real: o Kanban e o detalhe acompanham sem recarregar. Devolve a funcao que para. */
export interface SmartflowChangeFeed {
  watchStates(
    tenantId: string,
    handlers: {
      onChange(change: SmartflowStateChange): void;
      onStatus?(status: SmartflowChangeStatus): void;
    },
  ): () => void;
  watchFreight(freightId: string, onChange: () => void): () => void;
}

export interface Municipality {
  code: string;
  name: string;
  uf: string;
}

/** Cadastro com os dados fiscais, para a correcao fora do frete (telas de cadastro). */
export type FiscalRecord =
  | { kind: "sender" | "recipient"; party: PartySnapshot }
  | { kind: "driver"; driver: { id: string; name: string | null; cpf: string | null } }
  | { kind: "vehicle" | "trailer"; unit: UnitSnapshot }
  | { kind: "owner"; owner: OwnerSnapshot };

export interface CadastroCorrection {
  kind: CadastroKind;
  /** null so para proprietario novo (com tenantId). */
  id: string | null;
  patch: Record<string, string | null>;
  /** Com o frete, a timeline registra o antes e o depois. */
  freightId?: string | null;
  tenantId?: string | null;
}

export interface CadastroCorrectionResult {
  id: string;
  created: boolean;
  changed: string[];
}

/** Prontidao e correcao de cadastro (Onda 2, demanda 07), com a sessao do usuario. */
export interface SmartflowFiscalRepository {
  getReadiness(freightId: string): Promise<ReadinessSnapshot>;
  loadFiscalRecord(kind: CadastroKind, id: string): Promise<FiscalRecord | null>;
  correctCadastro(input: CadastroCorrection): Promise<CadastroCorrectionResult>;
  searchMunicipalities(query: string, uf: string | null, limit: number): Promise<Municipality[]>;
  findMunicipality(code: string): Promise<Municipality | null>;
  listOwners(tenantId: string): Promise<OwnerSnapshot[]>;
}

export interface NfeLinkInput {
  freightId: string;
  file: { path: string; name: string; mime: string; size: number };
  /** Texto do XML (o banco le a chave e os dados); null para PDF ou foto. */
  xml: string | null;
  /** Chave digitada (PDF ou foto) ou conferida contra o XML. */
  accessKey: string | null;
  /** Versao reprovada ou em conferencia que esta NF-e substitui (reenvio). */
  replaces: string | null;
}

export interface NfeLinkResult {
  documentId: string;
  status: string;
  accessKey: string | null;
  stage: string | null;
  checks: NfeCheck[];
}

export interface NfeReviewInput {
  documentId: string;
  decision: "aprovar" | "reprovar";
  reason: string | null;
  confirmWarnings: boolean;
  /** Situacao que a tela mostrava: se outra pessoa mudou, o banco recusa. */
  expectedStatus: string | null;
}

export interface DraftFieldInput {
  freightId: string;
  docType: DraftDocType;
  field: string;
  /** null volta ao valor automatico. */
  value: DraftValue;
  autoValue: DraftValue;
  label: string;
}

/** NF-e do frete e rascunho dos documentos (Onda 3, demandas 08 a 10), com a sessao do usuario. */
export interface SmartflowNfeRepository {
  listNfes(freightId: string): Promise<NfeList>;
  uploadNfeFile(input: {
    tenantId: string;
    freightId: string;
    file: Blob;
    name: string;
    contentType: string;
  }): Promise<{ path: string }>;
  removeNfeFile(path: string): Promise<void>;
  linkNfe(input: NfeLinkInput): Promise<NfeLinkResult>;
  reviewNfe(input: NfeReviewInput): Promise<{ status: string; stage: string | null }>;
  setNfeKey(documentId: string, accessKey: string): Promise<void>;
  unlinkNfe(documentId: string, reason: string): Promise<void>;
  fileUrl(bucket: string, path: string): Promise<string>;
  getDocumentContext(freightId: string): Promise<DocumentContext>;
  setDraftField(input: DraftFieldInput): Promise<{ changed: boolean }>;
}

export interface CteEmitReply {
  documentId: string;
  status: string;
  reference: string;
  /** Sem resposta da Focus: o CT-e fica em processamento e a consulta resolve. */
  warning: string | null;
}

export interface CteConsultReply {
  documentId: string;
  status: string;
  changed: boolean;
}

export interface CteCancelReply {
  documentId: string;
  status: string;
  refused: boolean;
  message: string | null;
}

export interface CteCorrectionReply {
  correctionId: string;
  status: "autorizada" | "rejeitada";
  sequence: number | null;
  message: string | null;
}

/**
 * CT-e do frete (Onda 4, demandas 13 a 19): leitura com a sessao do usuario (RLS) e acoes pelo
 * servidor do TMS (/api/smartflow/cte/*), que guarda o token da Focus.
 */
export interface SmartflowCteRepository {
  getCte(freightId: string): Promise<CteSnapshot>;
  emit(input: { freightId: string; fingerprint: string }): Promise<CteEmitReply>;
  consult(documentId: string): Promise<CteConsultReply>;
  cancel(input: { documentId: string; reason: string }): Promise<CteCancelReply>;
  correct(input: { documentId: string; field: string; value: string }): Promise<CteCorrectionReply>;
  fileUrl(path: string): Promise<string>;
}

export interface MdfeEmitReply {
  documentId: string;
  status: string;
  reference: string;
  /** Sem resposta da Focus: o MDF-e fica em processamento e a consulta resolve. */
  warning: string | null;
}

export interface MdfeConsultReply {
  documentId: string;
  status: string;
  changed: boolean;
}

export interface MdfeCancelReply {
  documentId: string;
  status: string;
  refused: boolean;
  message: string | null;
}

export interface MdfeCloseReply {
  documentId: string;
  status: string;
  refused: boolean;
  /** Falha tecnica: o FrotaK tenta de novo sozinho. */
  retrying: boolean;
  message: string | null;
  place: { codigo: string; nome: string; uf: string } | null;
  date: string | null;
}

/**
 * MDF-e do frete (Onda 6, demandas 30 a 36): leitura com a sessao do usuario (RLS) e acoes pelo
 * servidor do TMS (/api/smartflow/mdfe/*), que guarda o token da Focus.
 */
export interface SmartflowMdfeRepository {
  getMdfe(freightId: string): Promise<MdfeSnapshot>;
  emit(input: { freightId: string; fingerprint: string }): Promise<MdfeEmitReply>;
  consult(documentId: string): Promise<MdfeConsultReply>;
  cancel(input: { documentId: string; reason: string }): Promise<MdfeCancelReply>;
  close(input: {
    documentId: string;
    place: { codigo: string; uf: string };
    date: string | null;
  }): Promise<MdfeCloseReply>;
  fileUrl(path: string): Promise<string>;
}

export interface CiotValidateReply {
  validationId: string;
  outcome: "liberado" | "bloqueado" | "indisponivel";
  reasons: string[];
  message: string | null;
}

export interface CiotDeclareReply {
  documentId: string;
  status: string;
  reference: string;
  operationId: string | null;
  /** Sem resposta da ANTT: o CIOT fica aguardando e a consulta resolve. */
  warning: string | null;
}

export interface CiotConsultReply {
  documentId: string;
  status: string;
  changed: boolean;
}

export interface CiotRequestReply {
  documentId: string;
  status: string;
  refused: boolean;
  message: string | null;
}

export interface CiotRectifyReply {
  rectificationId: string;
  status: string;
  message: string | null;
}

export interface CiotManualInput {
  freightId: string;
  code: string;
  verifier: string | null;
  institution: string | null;
  responsibleTaxId: string | null;
  note: string | null;
  file: { path: string; name: string; mime: string; size: number };
  /** Troca de um CIOT registrado a mao: o anterior fica cancelado com o motivo. */
  replace: { documentId: string; reason: string } | null;
}

/**
 * CIOT do frete (Onda 5, demandas 20 a 29): leitura com a sessao do usuario (RLS), acoes da ANTT
 * pelo servidor do TMS (/api/smartflow/ciot/*, que guarda o certificado) e registro a mao (U2)
 * direto no banco com a sessao.
 */
export interface SmartflowCiotRepository {
  getCiot(freightId: string): Promise<CiotSnapshot>;
  validate(freightId: string): Promise<CiotValidateReply>;
  declare(input: {
    freightId: string;
    fingerprint: string;
    pisoConfirmed: boolean;
  }): Promise<CiotDeclareReply>;
  contingency(input: {
    freightId: string;
    fingerprint: string;
    justification: string;
    pisoConfirmed: boolean;
  }): Promise<CiotDeclareReply>;
  consult(documentId: string): Promise<CiotConsultReply>;
  cancel(input: { documentId: string; reason: string }): Promise<CiotRequestReply>;
  close(documentId: string): Promise<CiotRequestReply>;
  rectify(input: {
    documentId: string;
    changes: Record<string, string>;
    reason: string;
  }): Promise<CiotRectifyReply>;
  uploadProof(input: {
    tenantId: string;
    freightId: string;
    file: Blob;
    name: string;
    contentType: string;
  }): Promise<{ path: string }>;
  removeProof(path: string): Promise<void>;
  registerManual(input: CiotManualInput): Promise<{ documentId: string; status: string }>;
  cancelManual(input: { documentId: string; reason: string }): Promise<{ status: string }>;
  closeManual(input: { documentId: string; note: string | null }): Promise<{ status: string }>;
  fileUrl(path: string): Promise<string>;
}

/** Qualquer mudanca que muda o checklist do frete: documentos, cadastros e emitente. */
export interface SmartflowReadinessFeed {
  watchReadiness(input: { freightId: string; tenantId: string }, onChange: () => void): () => void;
}

/** Workspace aberto no TMS e se o Master liberou o modulo para ele. */
export interface SmartflowSession {
  workspaceId(): Promise<string | null>;
  moduleEnabled(workspaceId: string): Promise<boolean>;
}

export interface PackageSendReply {
  packageId: string;
  version: number;
  channel: PackageChannel;
  items: number;
}

export interface PackageDeliveryReply {
  packageId: string;
  version: number;
  confirmedAt: string;
}

/**
 * Liberacao da viagem (Onda 7, demandas 37 a 40): pacote documental, entrega registrada pela
 * expedicao, excecao e conciliacao. Tudo pelas funcoes do banco com a sessao do usuario: o banco
 * confere a permissao, monta o pacote e decide a liberacao.
 */
export interface SmartflowReleaseRepository {
  getTrip(freightId: string): Promise<TripSnapshot>;
  sendPackage(input: { freightId: string; note: string | null }): Promise<PackageSendReply>;
  registerDelivery(input: {
    freightId: string;
    channel: DeliveryChannel;
    reason: string;
    occurredAt: string | null;
  }): Promise<PackageDeliveryReply>;
  authorizeOverride(input: { freightId: string; reason: string }): Promise<ReleaseOverride>;
  reconcile(input: {
    freightId: string;
    step: ReconcileStep;
    input: Record<string, unknown>;
  }): Promise<{ id: string }>;
  uploadFile(input: { path: string; file: Blob; contentType: string }): Promise<void>;
  removeFile(path: string): Promise<void>;
  fileUrl(bucket: string, path: string): Promise<string>;
}
