import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";

// Permissoes do modulo smartflow_docs (migration 202612280001). A tela mostra so as acoes
// permitidas; quem garante e o banco, em cada funcao e policy.

export type SmartflowPermission =
  | "smartflow.documents.read"
  | "smartflow.documents.prepare"
  | "smartflow.documents.issue"
  | "smartflow.documents.correct"
  | "smartflow.documents.cancel"
  | "smartflow.documents.close"
  | "smartflow.freights.reclassify"
  | "smartflow.reconcile"
  | "smartflow.release.override"
  | "smartflow.audit.read";

export const SMARTFLOW_PERMISSIONS: readonly SmartflowPermission[] = [
  "smartflow.documents.read",
  "smartflow.documents.prepare",
  "smartflow.documents.issue",
  "smartflow.documents.correct",
  "smartflow.documents.cancel",
  "smartflow.documents.close",
  "smartflow.freights.reclassify",
  "smartflow.reconcile",
  "smartflow.release.override",
  "smartflow.audit.read",
];

export interface SmartflowAccess {
  workspaceId: string;
  tenantId: string;
  moduleEnabled: boolean;
  permissions: SmartflowPermission[];
}

export function isSmartflowPermission(value: unknown): value is SmartflowPermission {
  return SMARTFLOW_PERMISSIONS.includes(value as SmartflowPermission);
}

export function canSmartflow(
  access: SmartflowAccess | null | undefined,
  permission: SmartflowPermission,
): boolean {
  return !!access?.moduleEnabled && access.permissions.includes(permission);
}

/** Mesmo minimo da funcao public.smartflow_reclassify_freight. */
export const RECLASSIFY_MIN_REASON = 8;

export type ReclassifyProblem = "SMARTFLOW_REASON_REQUIRED" | "SMARTFLOW_FLEET_TYPE_UNCHANGED";

/** Confere antes de chamar o banco; o banco repete a conferencia. */
export function reclassifyProblem(
  current: FleetType,
  next: FleetType,
  reason: string,
): ReclassifyProblem | null {
  if (current === next) return "SMARTFLOW_FLEET_TYPE_UNCHANGED";
  if (reason.trim().length < RECLASSIFY_MIN_REASON) return "SMARTFLOW_REASON_REQUIRED";
  return null;
}
