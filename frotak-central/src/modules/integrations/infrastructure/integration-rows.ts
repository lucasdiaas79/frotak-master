import {
  isIntegrationProviderCode,
  type IntegrationStatus,
  type TenantIntegration,
  type TenantIntegrations,
} from "@/modules/integrations/domain/integrations";

/** Formato que o agente devolve e que o banco unico monta igual. */
export type RawIntegration = {
  provider: string;
  status: string;
  config: Record<string, unknown> | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  user: string | null;
  hasPassword: boolean | null;
  credentialsUpdatedAt: string | null;
  credentialsUpdatedBy: string | null;
  syncedAt: string | null;
  syncMetadata: Record<string, unknown> | null;
};

export type RawTenantIntegrations = {
  integrations?: RawIntegration[] | null;
  fleet?: {
    plates?: string[] | null;
    linked?: number | null;
    withPosition?: number | null;
    lastPositionAt?: string | null;
  } | null;
};

function numberOrNull(value: unknown) {
  const parsed = Number(value);
  return value === null || value === undefined || !Number.isFinite(parsed) ? null : parsed;
}

function toIntegration(raw: RawIntegration): TenantIntegration | null {
  if (!isIntegrationProviderCode(raw.provider)) return null;
  const metadata = raw.syncMetadata ?? null;
  const wsdl = raw.config?.wsdlUrl;
  return {
    provider: raw.provider,
    status: (["active", "inactive", "error"].includes(raw.status)
      ? raw.status
      : "inactive") as IntegrationStatus,
    wsdlUrl: typeof wsdl === "string" && wsdl ? wsdl : null,
    user: raw.user ?? null,
    hasPassword: Boolean(raw.hasPassword),
    credentialsUpdatedAt: raw.credentialsUpdatedAt ?? null,
    credentialsUpdatedBy: raw.credentialsUpdatedBy ?? null,
    lastSyncedAt: raw.lastSyncedAt ?? null,
    lastError: raw.lastError ?? null,
    syncedAt: raw.syncedAt ?? null,
    sync: metadata
      ? {
          source: typeof metadata.source === "string" ? metadata.source : null,
          trackerVehicles: numberOrNull(metadata.trackerVehicles),
          linkedVehicles: numberOrNull(metadata.linkedVehicles),
          packetsApplied: numberOrNull(metadata.packetsApplied),
          syncedVehicles: numberOrNull(metadata.syncedVehicles),
        }
      : null,
  };
}

export function toTenantIntegrations(raw: RawTenantIntegrations | null): TenantIntegrations {
  const fleet = raw?.fleet;
  return {
    integrations: (raw?.integrations ?? [])
      .map(toIntegration)
      .filter((item): item is TenantIntegration => Boolean(item)),
    fleet: fleet
      ? {
          plates: fleet.plates ?? [],
          linked: Number(fleet.linked ?? 0),
          withPosition: Number(fleet.withPosition ?? 0),
          lastPositionAt: fleet.lastPositionAt ?? null,
        }
      : null,
  };
}
