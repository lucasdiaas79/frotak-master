import type {
  CadastroCorrectionResult,
  SmartflowFiscalRepository,
} from "@/modules/smartflow-docs/application/ports";
import {
  CADASTRO_FIELDS,
  buildPatch,
  cadastroField,
  validateField,
  type CadastroKind,
  type FieldValues,
} from "@/modules/smartflow-docs/domain/cadastroFields";
import { fiscalInvalidField, smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import { evaluateReadiness } from "@/modules/smartflow-docs/domain/readiness";

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error ?? "");
}

/** Retrato do frete e o checklist calculado pela regra unica (D34). */
export async function loadReadiness(repository: SmartflowFiscalRepository, freightId: string) {
  const snapshot = await repository.getReadiness(freightId);
  return { snapshot, report: evaluateReadiness(snapshot) };
}

export type CorrectionOutcome =
  | { ok: true; result: CadastroCorrectionResult }
  | { ok: false; message: string; problems: Record<string, string> };

/**
 * Correcao explicita do cadastro mestre (demanda 07): so os campos alterados, conferidos aqui e de
 * novo no banco. Campo antigo invalido que o usuario nao mexeu nao trava a correcao dos outros.
 */
export async function saveCadastroCorrection(
  repository: SmartflowFiscalRepository,
  input: {
    kind: CadastroKind;
    id: string | null;
    stored: FieldValues;
    values: FieldValues;
    freightId?: string | null;
    tenantId?: string | null;
  },
): Promise<CorrectionOutcome> {
  const patch = buildPatch(input.kind, input.stored, input.values);
  const creating = input.id === null;
  const checked = creating
    ? CADASTRO_FIELDS[input.kind].map((field) => field.key)
    : Object.keys(patch);
  const problems: Record<string, string> = {};
  for (const key of checked) {
    const field = cadastroField(input.kind, key);
    const problem = field ? validateField(field, input.values[key] ?? "") : null;
    if (problem) problems[key] = problem;
  }
  if (Object.keys(problems).length > 0) {
    return { ok: false, message: "Confira os campos destacados.", problems };
  }
  if (Object.keys(patch).length === 0) {
    return { ok: true, result: { id: input.id ?? "", created: false, changed: [] } };
  }
  try {
    const result = await repository.correctCadastro({
      kind: input.kind,
      id: input.id,
      patch,
      freightId: input.freightId ?? null,
      tenantId: input.tenantId ?? null,
    });
    return { ok: true, result };
  } catch (error) {
    const message = messageOf(error);
    const field = fiscalInvalidField(message);
    return {
      ok: false,
      message: smartflowErrorMessage(message),
      problems: field ? { [field]: "O banco não aceitou este valor." } : {},
    };
  }
}

/** Liga o veiculo ou a carreta ao proprietario (ou desliga, com null). */
export async function linkUnitOwner(
  repository: SmartflowFiscalRepository,
  input: {
    unitKind: "vehicle" | "trailer";
    unitId: string;
    ownerId: string | null;
    freightId?: string | null;
  },
): Promise<CorrectionOutcome> {
  try {
    const result = await repository.correctCadastro({
      kind: input.unitKind,
      id: input.unitId,
      patch: { ownerId: input.ownerId },
      freightId: input.freightId ?? null,
    });
    return { ok: true, result };
  } catch (error) {
    return { ok: false, message: smartflowErrorMessage(messageOf(error)), problems: {} };
  }
}
