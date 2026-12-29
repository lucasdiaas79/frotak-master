// Composicao do SmartFlow no navegador: as telas importam daqui, nunca de infrastructure/.
import { getCurrentUser, getProfile } from "@/lib/auth";
import { isModuleEnabled } from "@/lib/entitlements";
import { getWorkspaceEntitlements } from "@/lib/entitlementsAccess";
import { hasSupabaseConfig, supabase } from "@/lib/supabase";
import type {
  SmartflowChangeFeed,
  SmartflowRepository,
  SmartflowSession,
} from "@/modules/smartflow-docs/application/ports";
import {
  loadSmartflowAccess,
  reclassifyFreight,
} from "@/modules/smartflow-docs/application/smartflowDocs";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import {
  SupabaseSmartflowChangeFeed,
  SupabaseSmartflowRepository,
} from "@/modules/smartflow-docs/infrastructure/supabaseSmartflow";

export const smartflowRepository: SmartflowRepository = new SupabaseSmartflowRepository(supabase);
export const smartflowChanges: SmartflowChangeFeed = new SupabaseSmartflowChangeFeed(supabase);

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
