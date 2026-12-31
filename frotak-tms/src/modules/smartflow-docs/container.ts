// Composicao do SmartFlow no navegador: as telas importam daqui, nunca de infrastructure/.
import { getCurrentAccessToken, getCurrentUser, getProfile } from "@/lib/auth";
import { isModuleEnabled } from "@/lib/entitlements";
import { getWorkspaceEntitlements } from "@/lib/entitlementsAccess";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import {
  cancelCiot,
  cancelManualCiot,
  closeCiot,
  closeManualCiot,
  consultCiot,
  declareCiot,
  declareCiotContingency,
  loadCiot,
  loadCiotConference,
  openCiotFile,
  rectifyCiot,
  registerCiot,
  validateCiot,
} from "@/modules/smartflow-docs/application/ciot";
import {
  cancelCte,
  consultCte,
  correctCte,
  emitCte,
  loadCte,
  loadCteConference,
  openCteFile,
} from "@/modules/smartflow-docs/application/cte";
import {
  cancelMdfe,
  closeMdfe,
  consultMdfe,
  emitMdfe,
  loadMdfe,
  loadMdfeConference,
  openMdfeFile,
} from "@/modules/smartflow-docs/application/mdfe";
import {
  approveNfe,
  attachNfe,
  informNfeKey,
  loadDocumentDrafts,
  loadNfes,
  openNfeFile,
  rejectNfe,
  removeNfe,
  saveDraftField,
  type AttachNfeInput,
} from "@/modules/smartflow-docs/application/nfe";
import type {
  SmartflowChangeFeed,
  SmartflowCiotRepository,
  SmartflowCteRepository,
  SmartflowFiscalRepository,
  SmartflowMdfeRepository,
  SmartflowNfeRepository,
  SmartflowReadinessFeed,
  SmartflowReleaseRepository,
  SmartflowRepository,
  SmartflowSession,
} from "@/modules/smartflow-docs/application/ports";
import {
  linkUnitOwner,
  loadReadiness,
  saveCadastroCorrection,
} from "@/modules/smartflow-docs/application/readiness";
import {
  authorizeReleaseOverride,
  loadTrip,
  openPackageItem,
  openReconcileAttachment,
  reconcileTrip,
  registerPackageDelivery,
  sendDriverPackage,
} from "@/modules/smartflow-docs/application/release";
import {
  loadSmartflowAccess,
  loadTripSequence,
  reclassifyFreight,
} from "@/modules/smartflow-docs/application/smartflowDocs";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import type { TripSnapshot } from "@/modules/smartflow-docs/domain/release";
import {
  SupabaseSmartflowChangeFeed,
  SupabaseSmartflowRepository,
} from "@/modules/smartflow-docs/infrastructure/supabaseSmartflow";
import {
  SupabaseSmartflowFiscalRepository,
  SupabaseSmartflowReadinessFeed,
} from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowFiscal";
import { SupabaseSmartflowCiotRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowCiot";
import { SupabaseSmartflowCteRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowCte";
import { SupabaseSmartflowMdfeRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowMdfe";
import { SupabaseSmartflowReleaseRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowRelease";
import { SupabaseSmartflowNfeRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowNfe";

export const smartflowRepository: SmartflowRepository = new SupabaseSmartflowRepository(supabase);
export const smartflowChanges: SmartflowChangeFeed = new SupabaseSmartflowChangeFeed(supabase);
export const smartflowFiscal: SmartflowFiscalRepository = new SupabaseSmartflowFiscalRepository(
  supabase,
);
export const smartflowReadinessFeed: SmartflowReadinessFeed = new SupabaseSmartflowReadinessFeed(
  supabase,
);

export const smartflowNfe: SmartflowNfeRepository = new SupabaseSmartflowNfeRepository(supabase);

// NF-e (demandas 08 e 09) e rascunho dos documentos (demanda 10).
export function getSmartflowNfes(freightId: string) {
  return loadNfes(smartflowNfe, freightId);
}

export function attachSmartflowNfe(input: AttachNfeInput) {
  return attachNfe(smartflowNfe, input);
}

export function approveSmartflowNfe(input: Parameters<typeof approveNfe>[1]) {
  return approveNfe(smartflowNfe, input);
}

export function rejectSmartflowNfe(input: Parameters<typeof rejectNfe>[1]) {
  return rejectNfe(smartflowNfe, input);
}

export function informSmartflowNfeKey(input: Parameters<typeof informNfeKey>[1]) {
  return informNfeKey(smartflowNfe, input);
}

export function removeSmartflowNfe(input: Parameters<typeof removeNfe>[1]) {
  return removeNfe(smartflowNfe, input);
}

export function openSmartflowNfeFile(file: { bucket: string; path: string }) {
  return openNfeFile(smartflowNfe, file);
}

export function getSmartflowDocumentDrafts(freightId: string) {
  return loadDocumentDrafts(smartflowNfe, freightId);
}

export function saveSmartflowDraftField(input: Parameters<typeof saveDraftField>[1]) {
  return saveDraftField(smartflowNfe, input);
}

// CT-e (Onda 4, demandas 12 a 19): leitura pela sessao, acoes pelo servidor do TMS.
export const smartflowCte: SmartflowCteRepository = new SupabaseSmartflowCteRepository(
  supabase,
  getCurrentAccessToken,
);

export function getSmartflowCte(freightId: string) {
  return loadCte(smartflowCte, freightId);
}

export function getSmartflowCteConference(freightId: string) {
  return loadCteConference(smartflowNfe, freightId);
}

export function emitSmartflowCte(input: Parameters<typeof emitCte>[1]) {
  return emitCte(smartflowCte, input);
}

export function consultSmartflowCte(documentId: string) {
  return consultCte(smartflowCte, documentId);
}

export function cancelSmartflowCte(input: Parameters<typeof cancelCte>[1]) {
  return cancelCte(smartflowCte, input);
}

export function correctSmartflowCte(input: Parameters<typeof correctCte>[1]) {
  return correctCte(smartflowCte, input);
}

export function openSmartflowCteFile(path: string) {
  return openCteFile(smartflowCte, path);
}

// MDF-e (Onda 6, demandas 30 a 36): leitura pela sessao, Focus pelo servidor do TMS.
export const smartflowMdfe: SmartflowMdfeRepository = new SupabaseSmartflowMdfeRepository(
  supabase,
  getCurrentAccessToken,
);

export function getSmartflowMdfe(freightId: string) {
  return loadMdfe(smartflowMdfe, freightId);
}

export function getSmartflowMdfeConference(freightId: string) {
  return loadMdfeConference(smartflowNfe, freightId);
}

export function emitSmartflowMdfe(input: Parameters<typeof emitMdfe>[1]) {
  return emitMdfe(smartflowMdfe, input);
}

export function consultSmartflowMdfe(documentId: string) {
  return consultMdfe(smartflowMdfe, documentId);
}

export function cancelSmartflowMdfe(input: Parameters<typeof cancelMdfe>[1]) {
  return cancelMdfe(smartflowMdfe, input);
}

export function closeSmartflowMdfe(input: Parameters<typeof closeMdfe>[1]) {
  return closeMdfe(smartflowMdfe, input);
}

export function openSmartflowMdfeFile(path: string) {
  return openMdfeFile(smartflowMdfe, path);
}

// Liberacao da viagem (Onda 7, demandas 37 a 40): pacote, excecao e conciliacao pela sessao.
export const smartflowRelease: SmartflowReleaseRepository = new SupabaseSmartflowReleaseRepository(
  supabase,
);

export function getSmartflowTrip(freightId: string) {
  return loadTrip(smartflowRelease, freightId);
}

export function sendSmartflowPackage(input: Parameters<typeof sendDriverPackage>[1]) {
  return sendDriverPackage(smartflowRelease, input);
}

export function registerSmartflowPackageDelivery(
  input: Parameters<typeof registerPackageDelivery>[1],
) {
  return registerPackageDelivery(smartflowRelease, input);
}

export function authorizeSmartflowReleaseOverride(
  input: Parameters<typeof authorizeReleaseOverride>[1],
) {
  return authorizeReleaseOverride(smartflowRelease, input);
}

export function reconcileSmartflowTrip(
  trip: TripSnapshot,
  input: Parameters<typeof reconcileTrip>[2],
) {
  return reconcileTrip(smartflowRelease, trip, input);
}

export function openSmartflowPackageItem(item: Parameters<typeof openPackageItem>[1]) {
  return openPackageItem(smartflowRelease, item);
}

export function openSmartflowReconcileAttachment(path: string) {
  return openReconcileAttachment(smartflowRelease, path);
}

// CIOT (Onda 5, demandas 20 a 29): leitura e registro a mao pela sessao, ANTT pelo servidor do TMS.
export const smartflowCiot: SmartflowCiotRepository = new SupabaseSmartflowCiotRepository(
  supabase,
  getCurrentAccessToken,
);

export function getSmartflowCiot(freightId: string) {
  return loadCiot(smartflowCiot, freightId);
}

export function getSmartflowCiotConference(freightId: string) {
  return loadCiotConference(smartflowNfe, freightId);
}

export function validateSmartflowCiot(freightId: string) {
  return validateCiot(smartflowCiot, freightId);
}

export function declareSmartflowCiot(input: Parameters<typeof declareCiot>[1]) {
  return declareCiot(smartflowCiot, input);
}

export function declareSmartflowCiotContingency(
  input: Parameters<typeof declareCiotContingency>[1],
) {
  return declareCiotContingency(smartflowCiot, input);
}

export function consultSmartflowCiot(documentId: string) {
  return consultCiot(smartflowCiot, documentId);
}

export function cancelSmartflowCiot(input: Parameters<typeof cancelCiot>[1]) {
  return cancelCiot(smartflowCiot, input);
}

export function closeSmartflowCiot(documentId: string) {
  return closeCiot(smartflowCiot, documentId);
}

export function rectifySmartflowCiot(input: Parameters<typeof rectifyCiot>[1]) {
  return rectifyCiot(smartflowCiot, input);
}

export function registerSmartflowCiot(input: Parameters<typeof registerCiot>[1]) {
  return registerCiot(smartflowCiot, input);
}

export function cancelManualSmartflowCiot(input: Parameters<typeof cancelManualCiot>[1]) {
  return cancelManualCiot(smartflowCiot, input);
}

export function closeManualSmartflowCiot(input: Parameters<typeof closeManualCiot>[1]) {
  return closeManualCiot(smartflowCiot, input);
}

export function openSmartflowCiotFile(path: string) {
  return openCiotFile(smartflowCiot, path);
}

export function getSmartflowReadiness(freightId: string) {
  return loadReadiness(smartflowFiscal, freightId);
}

export function saveSmartflowCadastro(input: Parameters<typeof saveCadastroCorrection>[1]) {
  return saveCadastroCorrection(smartflowFiscal, input);
}

export function linkSmartflowUnitOwner(input: Parameters<typeof linkUnitOwner>[1]) {
  return linkUnitOwner(smartflowFiscal, input);
}

const ACTIVE_WORKSPACE_KEY = "frotak-active-workspace-id";

const session: SmartflowSession = {
  async workspaceId() {
    if (!hasSupabaseConfig() || typeof window === "undefined") return null;
    // O app grava o workspace aberto no login (getProfile); sem ele, pergunta de novo.
    const stored = window.localStorage.getItem(ACTIVE_WORKSPACE_KEY)?.trim();
    if (stored) return stored;
    const user = await getCurrentUser();
    if (!user) return null;
    return (await getProfile(user.id))?.workspaceId ?? null;
  },
  async moduleEnabled(workspaceId) {
    return isModuleEnabled(await getWorkspaceEntitlements(workspaceId), "smartflow_docs");
  },
};

export function getSmartflowAccess() {
  return loadSmartflowAccess({ session, repository: smartflowRepository });
}

export function reclassifySmartflowFreight(input: {
  freightId: string;
  current: FleetType;
  next: FleetType;
  reason: string;
}) {
  return reclassifyFreight(smartflowRepository, input);
}

export function getSmartflowTripSequence(freightId: string) {
  return loadTripSequence(smartflowRepository, freightId);
}
