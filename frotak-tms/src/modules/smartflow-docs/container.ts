// Composicao do SmartFlow no navegador: as telas importam daqui, nunca de infrastructure/.
import { getCurrentAccessToken, getCurrentUser, getProfile } from "@/lib/auth";
import { isModuleEnabled } from "@/lib/entitlements";
import { getWorkspaceEntitlements } from "@/lib/entitlementsAccess";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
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
  SmartflowCteRepository,
  SmartflowFiscalRepository,
  SmartflowNfeRepository,
  SmartflowReadinessFeed,
  SmartflowRepository,
  SmartflowSession,
} from "@/modules/smartflow-docs/application/ports";
import {
  linkUnitOwner,
  loadReadiness,
  saveCadastroCorrection,
} from "@/modules/smartflow-docs/application/readiness";
import {
  loadSmartflowAccess,
  reclassifyFreight,
} from "@/modules/smartflow-docs/application/smartflowDocs";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import {
  SupabaseSmartflowChangeFeed,
  SupabaseSmartflowRepository,
} from "@/modules/smartflow-docs/infrastructure/supabaseSmartflow";
import {
  SupabaseSmartflowFiscalRepository,
  SupabaseSmartflowReadinessFeed,
} from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowFiscal";
import { SupabaseSmartflowCteRepository } from "@/modules/smartflow-docs/infrastructure/supabaseSmartflowCte";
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
