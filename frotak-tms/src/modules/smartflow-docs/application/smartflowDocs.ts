import type {
  SmartflowRepository,
  SmartflowSession,
} from "@/modules/smartflow-docs/application/ports";
import { reclassifyProblem, type SmartflowAccess } from "@/modules/smartflow-docs/domain/access";
import {
  isSmartflowUnavailable,
  smartflowErrorMessage,
} from "@/modules/smartflow-docs/domain/errors";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error ?? "");
}

/**
 * Acesso do usuario ao SmartFlow do workspace aberto. null quando o modulo esta desligado, o
 * banco ainda nao tem o SmartFlow ou nao ha workspace: a tela fica como sem o modulo (D2).
 */
export async function loadSmartflowAccess(deps: {
  session: SmartflowSession;
  repository: SmartflowRepository;
}): Promise<SmartflowAccess | null> {
  const workspaceId = await deps.session.workspaceId();
  if (!workspaceId) return null;
  if (!(await deps.session.moduleEnabled(workspaceId))) return null;
  try {
    const access = await deps.repository.getAccess(workspaceId);
    return access.moduleEnabled ? access : null;
  } catch (error) {
    if (isSmartflowUnavailable(messageOf(error))) return null;
    throw error;
  }
}

export type ReclassifyOutcome =
  { ok: true; fleetType: FleetType; previousFleetType: FleetType } | { ok: false; message: string };

/** Reclassificacao auditada (D3): confere antes de chamar; o banco confere de novo e registra. */
export async function reclassifyFreight(
  repository: SmartflowRepository,
  input: { freightId: string; current: FleetType; next: FleetType; reason: string },
): Promise<ReclassifyOutcome> {
  const problem = reclassifyProblem(input.current, input.next, input.reason);
  if (problem) return { ok: false, message: smartflowErrorMessage(problem) };
  try {
    const result = await repository.reclassify({
      freightId: input.freightId,
      fleetType: input.next,
      reason: input.reason.trim(),
    });
    return { ok: true, ...result };
  } catch (error) {
    return { ok: false, message: smartflowErrorMessage(messageOf(error)) };
  }
}

/** Trechos do tiro longo do frete (demanda 42, D79). */
export function loadTripSequence(repository: SmartflowRepository, freightId: string) {
  return repository.getTripSequence(freightId);
}
