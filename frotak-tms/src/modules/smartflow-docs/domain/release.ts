import type { DocTone } from "@/modules/smartflow-docs/domain/microstatus";
import { safeStorageName } from "@/modules/smartflow-docs/domain/nfe";

// Liberacao da viagem (Onda 7, demandas 37 a 40): o que public.get_smartflow_trip devolve e o que a
// tela mostra. O banco monta o pacote, decide a liberacao (gatilho em vehicles) e confere cada acao;
// a tela so mostra as acoes permitidas e confere o que da para conferir antes de chamar.

export type PackageItemKind = "dacte" | "damdfe" | "ciot" | "nfe" | "anexo";

export const PACKAGE_ITEM_KIND_LABEL: Record<PackageItemKind, string> = {
  dacte: "DACTE",
  damdfe: "DAMDFE",
  ciot: "CIOT",
  nfe: "NF-e",
  anexo: "Anexo",
};

export interface PackageItem {
  key: string;
  kind: PackageItemKind;
  documentId: string | null;
  label: string;
  detail: string | null;
  /** Aviso da ANTT ao transportador, no CIOT (37). */
  notice: string | null;
  storageBucket: string | null;
  storagePath: string | null;
  fileName: string | null;
  mimeType: string | null;
}

export type PackageChannel = "app" | "expedicao";

/** Canal da entrega registrada pela expedicao (D16). */
export type DeliveryChannel =
  "whatsapp" | "email" | "impresso" | "presencial" | "telefone" | "outro";

export const DELIVERY_CHANNELS: readonly DeliveryChannel[] = [
  "whatsapp",
  "email",
  "impresso",
  "presencial",
  "telefone",
  "outro",
];

export const DELIVERY_CHANNEL_LABEL: Record<DeliveryChannel, string> = {
  whatsapp: "WhatsApp",
  email: "E-mail",
  impresso: "Impresso, em mãos",
  presencial: "Na expedição, em pessoa",
  telefone: "Telefone",
  outro: "Outro",
};

export type ConfirmSource = "app" | "expedicao" | "conciliacao";

export const CONFIRM_SOURCE_LABEL: Record<ConfirmSource, string> = {
  app: "pelo App Motorista",
  expedicao: "registrado pela expedição",
  conciliacao: "por conciliação",
};

export interface DriverPackage {
  id: string;
  version: number;
  status: "enviado" | "substituido";
  items: PackageItem[];
  fingerprint: string;
  channel: PackageChannel;
  note: string | null;
  sentAt: string;
  sentByLabel: string | null;
  viewedAt: string | null;
  /** Primeira abertura de cada arquivo pelo motorista, pela chave do item. */
  views: Record<string, string>;
  confirmedAt: string | null;
  confirmedSource: ConfirmSource | null;
  confirmedByLabel: string | null;
  confirmChannel: DeliveryChannel | null;
  confirmReason: string | null;
  supersededAt: string | null;
}

export interface ReleaseIssue {
  code: string;
  stream: string;
  message: string;
}

export interface ReleaseOverride {
  at: string;
  byLabel: string | null;
  reason: string;
  codes: string[];
  blockers: ReleaseIssue[];
  expiresAt: string;
}

export type ReconcileStep =
  "motorista_confirmou" | "motorista_pendente" | "exigencia" | "consulta_documento";

export const RECONCILE_STEP_LABEL: Record<ReconcileStep, string> = {
  motorista_confirmou: "Motorista confirmou o recebimento",
  motorista_pendente: "Confirmação do motorista não vale",
  exigencia: "Exigência de documento",
  consulta_documento: "Divergência em documento oficial",
};

export type ReconcileSource =
  "telefone" | "whatsapp" | "email" | "presencial" | "portal_oficial" | "sistema_externo" | "outro";

export const RECONCILE_SOURCES: readonly ReconcileSource[] = [
  "telefone",
  "whatsapp",
  "email",
  "presencial",
  "portal_oficial",
  "sistema_externo",
  "outro",
];

export const RECONCILE_SOURCE_LABEL: Record<ReconcileSource, string> = {
  telefone: "Telefone",
  whatsapp: "WhatsApp",
  email: "E-mail",
  presencial: "Em pessoa",
  portal_oficial: "Portal oficial (SEFAZ ou ANTT)",
  sistema_externo: "Outro sistema",
  outro: "Outro",
};

/** Frentes que a exigencia liga ou desliga (40). */
export type RequirementStream = "nfe" | "cte" | "ciot" | "mdfe" | "motorista";

export const REQUIREMENT_STREAM_LABEL: Record<RequirementStream, string> = {
  nfe: "NF-e",
  cte: "CT-e",
  ciot: "CIOT",
  mdfe: "MDF-e",
  motorista: "Confirmação do motorista",
};

export const REQUIREMENT_STREAMS: readonly RequirementStream[] = [
  "nfe",
  "cte",
  "ciot",
  "mdfe",
  "motorista",
];

/** Dispensar um documento oficial pede o anexo que justifica (40). */
export const OFFICIAL_STREAMS: ReadonlySet<RequirementStream> = new Set(["cte", "ciot", "mdfe"]);

export interface Reconciliation {
  id: string;
  step: ReconcileStep;
  source: ReconcileSource;
  occurredAt: string;
  reason: string;
  attachmentPath: string | null;
  attachmentName: string | null;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  createdByLabel: string | null;
  createdAt: string;
}

export interface TripSnapshot {
  freightId: string;
  active: boolean;
  preview: { items: PackageItem[]; fingerprint: string; pendencias: ReleaseIssue[] };
  packages: DriverPackage[];
  outdated: boolean;
  driver: { name: string; app: boolean } | null;
  driverConfirmedAt: string | null;
  confirmationRequired: boolean;
  requirements: Partial<Record<RequirementStream, boolean>>;
  release: {
    blockers: ReleaseIssue[];
    warnings: ReleaseIssue[];
    releasedAt: string | null;
    mode: "regular" | "excecao" | null;
    override: ReleaseOverride | null;
  };
  reconciliations: Reconciliation[];
  /** CT-e, CIOT e MDF-e vigentes das integracoes: a conciliacao so pede consulta nova (D15). */
  officialDocuments: OfficialDocument[];
  can: { send: boolean; override: boolean; reconcile: boolean };
}

export interface OfficialDocument {
  id: string;
  docType: "cte" | "ciot" | "mdfe";
  status: string;
  number: string | null;
  ciotCode: string | null;
  reference: string;
}

const OFFICIAL_DOC_LABEL: Record<OfficialDocument["docType"], string> = {
  cte: "CT-e",
  ciot: "CIOT",
  mdfe: "MDF-e",
};

export function officialDocumentLabel(doc: OfficialDocument): string {
  const id = doc.docType === "ciot" ? doc.ciotCode : doc.number;
  return `${OFFICIAL_DOC_LABEL[doc.docType]}${id ? ` ${id}` : ""} · ${doc.status} · ref. ${doc.reference}`;
}

export const PACKAGE_NOTE_MAX = 500;
export const DELIVERY_REASON_MIN = 10;
export const RELEASE_REASON_MIN = 15;
export const RECONCILE_REASON_MIN = 15;
export const REASON_MAX = 500;

export function currentPackage(trip: TripSnapshot | null): DriverPackage | null {
  return trip?.packages.find((item) => item.status === "enviado") ?? null;
}

export function previousPackages(trip: TripSnapshot | null): DriverPackage[] {
  return trip?.packages.filter((item) => item.status === "substituido") ?? [];
}

// ------------------------------------------------------------------ liberacao (39)

export type ReleaseState = "liberada" | "liberada_excecao" | "pronta" | "bloqueada";

export interface ReleaseView {
  state: ReleaseState;
  title: string;
  hint: string;
  tone: DocTone;
}

export function releaseView(trip: TripSnapshot): ReleaseView {
  const { release } = trip;
  if (release.releasedAt && release.mode === "excecao") {
    return {
      state: "liberada_excecao",
      title: "Viagem liberada com exceção",
      hint: "Saiu para a Descarga com pendências, pela exceção autorizada. O histórico guarda quem autorizou e por quê.",
      tone: "warning",
    };
  }
  if (release.releasedAt) {
    return {
      state: "liberada",
      title: "Viagem liberada",
      hint: "Documentos prontos e o motorista confirmou: o frete seguiu para a Descarga.",
      tone: "success",
    };
  }
  if (release.blockers.length === 0) {
    return {
      state: "pronta",
      title: "Pronta para liberar",
      hint: "Nada segura a viagem: o motorista já pode seguir para a entrega.",
      tone: "success",
    };
  }
  return {
    state: "bloqueada",
    title: "Viagem bloqueada",
    hint: "O frete só vai para a Descarga quando estas pendências forem resolvidas.",
    tone: "danger",
  };
}

/** A excecao vigente cobre todas as pendencias de agora? (39: so as do momento da autorizacao.) */
export function overrideCovers(trip: TripSnapshot): boolean {
  const override = trip.release.override;
  if (!override) return false;
  return trip.release.blockers.every((blocker) => override.codes.includes(blocker.code));
}

/** Pendencias que apareceram depois da excecao e que ela nao cobre. */
export function uncoveredBlockers(trip: TripSnapshot): ReleaseIssue[] {
  const override = trip.release.override;
  if (!override) return trip.release.blockers;
  return trip.release.blockers.filter((blocker) => !override.codes.includes(blocker.code));
}

// ------------------------------------------------------------------ pacote (37 e 38)

export type PackageState =
  "sem_documentos" | "pronto" | "enviado" | "visto" | "confirmado" | "desatualizado";

export interface PackageView {
  state: PackageState;
  title: string;
  hint: string;
  tone: DocTone;
}

export function packageView(trip: TripSnapshot): PackageView {
  const current = currentPackage(trip);
  if (current && trip.outdated) {
    return {
      state: "desatualizado",
      title: `Pacote desatualizado (versão ${current.version})`,
      hint: "Os documentos mudaram depois do envio. Envie o pacote de novo para o motorista confirmar a versão certa.",
      tone: "warning",
    };
  }
  if (current?.confirmedAt) {
    return {
      state: "confirmado",
      title: `Recebimento confirmado (versão ${current.version})`,
      hint: current.confirmedSource
        ? `Confirmação ${CONFIRM_SOURCE_LABEL[current.confirmedSource]}.`
        : "O motorista confirmou o recebimento.",
      tone: "success",
    };
  }
  if (current) {
    const viewed = Object.keys(current.views).length;
    return {
      state: viewed > 0 ? "visto" : "enviado",
      title: `Pacote enviado (versão ${current.version})`,
      hint:
        current.channel === "app"
          ? viewed > 0
            ? `O motorista abriu ${viewed} de ${current.items.length} arquivos no App Motorista e ainda não confirmou.`
            : "Aguardando o motorista abrir e confirmar no App Motorista."
          : "O motorista não usa o App Motorista: entregue os arquivos e registre a entrega.",
      tone: "info",
    };
  }
  if (trip.preview.pendencias.length > 0) {
    return {
      state: "sem_documentos",
      title: "Pacote ainda não pode sair",
      hint: "O pacote sai quando o CT-e, o CIOT e o MDF-e obrigatórios estiverem prontos.",
      tone: "muted",
    };
  }
  return {
    state: "pronto",
    title: "Pacote pronto para enviar",
    hint: trip.driver?.app
      ? "Envie o pacote: o motorista recebe no App Motorista e confirma o recebimento."
      : "Envie o pacote e registre a entrega ao motorista (WhatsApp, e-mail ou impresso).",
    tone: "info",
  };
}

export interface TripActions {
  send: boolean;
  /** "Enviar" na primeira vez; "Reenviar" quando o pacote ficou desatualizado. */
  sendLabel: string;
  deliver: boolean;
  override: boolean;
  reconcile: boolean;
}

export function tripActions(trip: TripSnapshot | null): TripActions {
  const none: TripActions = {
    send: false,
    sendLabel: "Enviar pacote",
    deliver: false,
    override: false,
    reconcile: false,
  };
  if (!trip || !trip.active) return none;
  const current = currentPackage(trip);
  const ready = trip.preview.pendencias.length === 0;
  const released = !!trip.release.releasedAt;
  return {
    send: trip.can.send && ready && (!current || trip.outdated),
    sendLabel: current
      ? `Reenviar pacote (versão ${current.version + 1})`
      : "Enviar pacote ao motorista",
    deliver: trip.can.send && !!current && !current.confirmedAt && !trip.outdated,
    override:
      trip.can.override && !released && trip.release.blockers.length > 0 && !overrideCovers(trip),
    reconcile: trip.can.reconcile,
  };
}

/** Quanto do pacote o motorista ja abriu. */
export function itemViewedAt(pkg: DriverPackage, item: PackageItem): string | null {
  return pkg.views[item.key] ?? null;
}

// ------------------------------------------------------------------ validacao na tela

function length(value: string) {
  return value.trim().length;
}

export function deliveryProblem(input: {
  channel: string;
  reason: string;
  occurredAt: string | null;
  sentAt: string;
  now?: number;
}): string | null {
  if (!DELIVERY_CHANNELS.includes(input.channel as DeliveryChannel)) {
    return "SMARTFLOW_PACKAGE_CHANNEL_INVALID";
  }
  if (length(input.reason) < DELIVERY_REASON_MIN || length(input.reason) > REASON_MAX) {
    return "SMARTFLOW_PACKAGE_REASON_REQUIRED";
  }
  if (input.occurredAt) {
    const when = Date.parse(input.occurredAt);
    const now = input.now ?? Date.now();
    if (Number.isNaN(when) || when > now + 5 * 60_000 || when < Date.parse(input.sentAt) - 60_000) {
      return "SMARTFLOW_PACKAGE_DATE_INVALID";
    }
  }
  return null;
}

export function overrideProblem(reason: string): string | null {
  return length(reason) < RELEASE_REASON_MIN || length(reason) > REASON_MAX
    ? "SMARTFLOW_RELEASE_REASON_REQUIRED"
    : null;
}

export interface ReconcileDraft {
  step: ReconcileStep;
  source: ReconcileSource | "";
  occurredAt: string;
  reason: string;
  stream?: RequirementStream | "";
  required?: boolean;
  documentId?: string;
  hasAttachment: boolean;
}

/** Exigencia atual de cada frente (sem registro = exigida). */
export function isRequired(trip: TripSnapshot, stream: RequirementStream): boolean {
  return trip.requirements[stream] ?? true;
}

export function reconcileProblem(
  trip: TripSnapshot,
  draft: ReconcileDraft,
  now = Date.now(),
): string | null {
  if (!RECONCILE_SOURCES.includes(draft.source as ReconcileSource)) {
    return "SMARTFLOW_RECONCILE_SOURCE_INVALID";
  }
  const when = Date.parse(draft.occurredAt);
  if (Number.isNaN(when) || when > now + 5 * 60_000) return "SMARTFLOW_RECONCILE_DATE_INVALID";
  if (length(draft.reason) < RECONCILE_REASON_MIN || length(draft.reason) > REASON_MAX) {
    return "SMARTFLOW_RECONCILE_REASON_REQUIRED";
  }
  switch (draft.step) {
    case "motorista_confirmou":
      return trip.driverConfirmedAt ? "SMARTFLOW_RECONCILE_UNCHANGED" : null;
    case "motorista_pendente":
      return trip.driverConfirmedAt ? null : "SMARTFLOW_RECONCILE_UNCHANGED";
    case "exigencia": {
      if (!draft.stream || draft.required === undefined)
        return "SMARTFLOW_RECONCILE_STREAM_INVALID";
      if (isRequired(trip, draft.stream) === draft.required) return "SMARTFLOW_RECONCILE_UNCHANGED";
      if (!draft.required && OFFICIAL_STREAMS.has(draft.stream) && !draft.hasAttachment) {
        return "SMARTFLOW_RECONCILE_ATTACHMENT_REQUIRED";
      }
      return null;
    }
    case "consulta_documento":
      return draft.documentId ? null : "SMARTFLOW_RECONCILE_DOCUMENT_INVALID";
  }
}

const RECONCILE_FIELD_LABEL: Record<string, string> = {
  ...REQUIREMENT_STREAM_LABEL,
  documento: "Documento",
  situacao: "Situação",
  consulta: "Consulta",
};

const RECONCILE_VALUE_LABEL: Record<string, string> = { cte: "CT-e", ciot: "CIOT", mdfe: "MDF-e" };

/** Antes e depois da conciliacao em uma linha (40). */
export function reconciliationChange(item: Pick<Reconciliation, "before" | "after">): string {
  const keys = [...new Set([...Object.keys(item.before), ...Object.keys(item.after)])].filter(
    (key) => key !== "confirmadoEm",
  );
  const show = (value: unknown) =>
    value === null || value === undefined || value === ""
      ? "-"
      : (RECONCILE_VALUE_LABEL[String(value)] ?? String(value));
  return keys
    .map((key) => {
      const before = show(item.before[key]);
      const after = show(item.after[key]);
      const label = RECONCILE_FIELD_LABEL[key] ?? key;
      return before === after ? `${label}: ${after}` : `${label}: ${before} → ${after}`;
    })
    .join(" · ");
}

/** Pasta do anexo da conciliacao: o banco so aceita este caminho (40). */
export function reconcileAttachmentPath(
  tenantId: string,
  freightId: string,
  fileName: string,
  stamp: number,
): string {
  return `${tenantId}/${freightId}/smartflow/conciliacao/${stamp}-${safeStorageName(fileName)}`;
}
