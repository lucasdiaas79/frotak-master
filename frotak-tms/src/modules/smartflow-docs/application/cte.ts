import type { Outcome } from "@/modules/smartflow-docs/application/nfe";
import type {
  CteCancelReply,
  CteConsultReply,
  CteCorrectionReply,
  CteEmitReply,
  SmartflowCteRepository,
  SmartflowNfeRepository,
} from "@/modules/smartflow-docs/application/ports";
import { checkCorrection } from "@/modules/smartflow-docs/domain/cteCorrection";
import { buildCteConference, type CteConference } from "@/modules/smartflow-docs/domain/cteMapping";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";

// Casos de uso do CT-e na tela do frete (demandas 12 a 19). A tela confere o que da para conferir
// antes de chamar o servidor; quem decide e o servidor do TMS e o banco, e o erro deles vira a
// mensagem da tela.

export const CTE_CANCEL_REASON_MIN = 15;
export const CTE_CANCEL_REASON_MAX = 255;

function failure(error: unknown): { ok: false; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return { ok: false, message: smartflowErrorMessage(raw) };
}

async function attempt<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return failure(error);
  }
}

export function loadCte(repository: SmartflowCteRepository, freightId: string) {
  return repository.getCte(freightId);
}

/** Conferencia (demanda 12): o mesmo JSON que o servidor monta e envia, com a origem de cada dado. */
export async function loadCteConference(
  repository: SmartflowNfeRepository,
  freightId: string,
  now: Date = new Date(),
): Promise<CteConference> {
  return buildCteConference(await repository.getDocumentContext(freightId), now);
}

/** Emitir ou enviar de novo exatamente o que o operador conferiu (13, 16). */
export function emitCte(
  repository: SmartflowCteRepository,
  input: { freightId: string; conference: CteConference },
): Promise<Outcome<CteEmitReply>> {
  if (!input.conference.ready) {
    return Promise.resolve({
      ok: false,
      message: smartflowErrorMessage("SMARTFLOW_CTE_NOT_READY"),
    });
  }
  return attempt(() =>
    repository.emit({ freightId: input.freightId, fingerprint: input.conference.fingerprint }),
  );
}

export function consultCte(
  repository: SmartflowCteRepository,
  documentId: string,
): Promise<Outcome<CteConsultReply>> {
  return attempt(() => repository.consult(documentId));
}

/** Justificativa como o servidor grava: espacos juntados, de 15 a 255 caracteres. */
export function normalizeCancelReason(raw: string) {
  return raw.replace(/\s+/g, " ").trim();
}

export function cancelReasonProblem(raw: string): string | null {
  const reason = normalizeCancelReason(raw);
  if (reason.length < CTE_CANCEL_REASON_MIN || reason.length > CTE_CANCEL_REASON_MAX) {
    return smartflowErrorMessage("SMARTFLOW_CTE_CANCEL_REASON");
  }
  return null;
}

export function cancelCte(
  repository: SmartflowCteRepository,
  input: { documentId: string; reason: string },
): Promise<Outcome<CteCancelReply>> {
  const problem = cancelReasonProblem(input.reason);
  if (problem) return Promise.resolve({ ok: false, message: problem });
  return attempt(() =>
    repository.cancel({
      documentId: input.documentId,
      reason: normalizeCancelReason(input.reason),
    }),
  );
}

export function correctCte(
  repository: SmartflowCteRepository,
  input: { documentId: string; field: string; value: string },
): Promise<Outcome<CteCorrectionReply>> {
  const check = checkCorrection(input.field, input.value);
  if (!check.ok) return Promise.resolve({ ok: false, message: check.problem });
  return attempt(() =>
    repository.correct({
      documentId: input.documentId,
      field: check.field.field,
      value: check.value,
    }),
  );
}

/** XML, DACTE ou XML do cancelamento guardados no armazenamento do cliente (17). */
export function openCteFile(
  repository: SmartflowCteRepository,
  path: string,
): Promise<Outcome<string>> {
  return attempt(() => repository.fileUrl(path));
}
