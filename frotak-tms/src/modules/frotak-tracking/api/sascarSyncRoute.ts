import { assertWorkspaceModule, isModuleDisabledError } from "@/lib/entitlements";
import {
  syncTrackerPositions,
  trackerErrorMessage,
  type TrackerSyncInput,
} from "../application/syncTrackerPositions.ts";
import type { TrackerSyncSettings } from "../application/ports.ts";
import { SupabaseTrackingRepository } from "../infrastructure/supabaseTrackingRepository.ts";
import { trackerProviders } from "../infrastructure/trackerProviders.ts";
import { getSupabaseAdmin } from "../../../../server/lib/supabase-admin.ts";

function readPositiveIntegerEnv(name: string, fallback: number) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function readBooleanEnv(name: string) {
  const value = process.env[name]?.trim().toLowerCase();
  return Boolean(value) && ["1", "true", "yes", "sim"].includes(value as string);
}

/** Ajustes da sincronizacao, lidos a cada chamada (mesmas variaveis de antes). */
function readSyncSettings(): TrackerSyncSettings {
  return {
    includeCurrentHistoryByDefault: readBooleanEnv("SASCAR_INCLUDE_CURRENT_HISTORY_DEFAULT"),
    currentHistoryConcurrency: readPositiveIntegerEnv("SASCAR_CURRENT_HISTORY_CONCURRENCY", 10),
    currentHistoryStaleMinutes: readPositiveIntegerEnv("SASCAR_CURRENT_HISTORY_STALE_MINUTES", 15),
    currentHistoryLookbackHours: readPositiveIntegerEnv("SASCAR_CURRENT_HISTORY_LOOKBACK_HOURS", 3),
    maxRecoveryPages: readPositiveIntegerEnv("SASCAR_MAX_RECOVERY_PAGES", 2),
  };
}

function jsonResponse(body: unknown, init?: ResponseInit) {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
}

function isSameOriginRequest(request: Request) {
  const url = new URL(request.url);
  const secFetchSite = request.headers.get("sec-fetch-site");
  if (secFetchSite === "same-origin") return true;

  for (const header of ["origin", "referer"]) {
    const value = request.headers.get(header);
    if (!value) continue;
    try {
      if (new URL(value).origin === url.origin) return true;
    } catch {
      // Ignore invalid browser metadata.
    }
  }

  return false;
}

function requireCronTokenOrSameOrigin(request: Request) {
  const syncToken = process.env.SASCAR_SYNC_TOKEN?.trim();
  if (!syncToken) return;

  const authHeader = request.headers.get("authorization") ?? "";
  const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
  const headerToken = request.headers.get("x-sascar-sync-token")?.trim();

  if (bearerToken === syncToken || headerToken === syncToken || isSameOriginRequest(request)) {
    return;
  }

  throw new Error("UNAUTHORIZED");
}

function getBearerToken(request: Request) {
  const authHeader = request.headers.get("authorization") ?? "";
  return authHeader.replace(/^Bearer\s+/i, "").trim();
}

function hasCronToken(request: Request) {
  const syncToken = process.env.SASCAR_SYNC_TOKEN?.trim();
  if (!syncToken) return false;
  const bearerToken = getBearerToken(request);
  const headerToken = request.headers.get("x-sascar-sync-token")?.trim();
  return bearerToken === syncToken || headerToken === syncToken;
}

async function validateWorkspaceMembership(request: Request, workspaceId?: string) {
  if (!workspaceId) {
    throw new Error("WORKSPACE_REQUIRED");
  }

  const accessToken = getBearerToken(request);
  if (!accessToken) throw new Error("UNAUTHORIZED");

  const supabase = getSupabaseAdmin();
  const { data: userData, error: userError } = await supabase.auth.getUser(accessToken);
  if (userError || !userData.user) throw new Error("UNAUTHORIZED");

  const { data: membership, error: membershipError } = await supabase
    .from("workspace_memberships")
    .select("id, status")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userData.user.id)
    .eq("status", "active")
    .maybeSingle();

  if (membershipError) throw membershipError;
  if (!membership) throw new Error("WORKSPACE_FORBIDDEN");
}

function syncInProgressResponse() {
  return {
    ok: true,
    message: "Sincronização Sascar já está em andamento.",
    stats: {
      quantityRequested: 0,
      trackerVehicles: 0,
      vehicleBindingsUpdated: 0,
      packetsFetched: 0,
      packetsApplied: 0,
      currentPositionsChecked: 0,
      currentPositionsApplied: 0,
      currentPositionErrors: 0,
      syncedVehicles: 0,
      skippedPackets: 0,
      oldPositionsDeleted: 0,
      lastPacketIdBefore: null,
      lastPacketIdAfter: null,
      source: "manual",
    },
  };
}

/** POST /api/sascar/sync: sincronizacao manual (navegador) ou agendada (pg_cron com token). */
export async function handleSascarSyncRequest(request: Request) {
  try {
    requireCronTokenOrSameOrigin(request);
    const body = ((await request.json().catch(() => ({}))) ?? {}) as TrackerSyncInput;
    // Toda sincronização é de um cliente: sem isso, a checagem de módulo não teria o que conferir.
    if (!body.workspaceId) throw new Error("WORKSPACE_REQUIRED");
    if (!hasCronToken(request)) {
      await validateWorkspaceMembership(request, body.workspaceId);
    }
    await assertWorkspaceModule(getSupabaseAdmin(), body.workspaceId, "frotak_tracking");
    const result = await syncTrackerPositions(
      {
        repository: new SupabaseTrackingRepository(getSupabaseAdmin()),
        providers: trackerProviders,
        settings: readSyncSettings(),
      },
      body,
    );
    return jsonResponse(result);
  } catch (error) {
    const message = trackerErrorMessage(error) || "Erro ao sincronizar Sascar.";
    const status =
      message === "UNAUTHORIZED"
        ? 401
        : message === "WORKSPACE_REQUIRED" ||
            message === "WORKSPACE_FORBIDDEN" ||
            isModuleDisabledError(error)
          ? 403
          : message.includes("ja esta em andamento")
            ? 202
            : 500;

    if (status === 202) {
      return jsonResponse(syncInProgressResponse(), { status });
    }

    return jsonResponse(
      {
        message:
          status === 401
            ? "Unauthorized"
            : isModuleDisabledError(error)
              ? "Rastreadores nao liberados para esta empresa."
              : message || "Erro ao sincronizar Sascar.",
      },
      { status },
    );
  }
}
