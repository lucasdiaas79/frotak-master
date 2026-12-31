import { normalizeCancelReason } from "@/modules/smartflow-docs/application/cte";
import type { Outcome } from "@/modules/smartflow-docs/application/nfe";
import type {
  MdfeCancelReply,
  MdfeCloseReply,
  MdfeConsultReply,
  MdfeEmitReply,
  SmartflowMdfeRepository,
  SmartflowNfeRepository,
} from "@/modules/smartflow-docs/application/ports";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import {
  mdfeCloseProblem,
  type MdfeDocument,
  type MdfePlace,
} from "@/modules/smartflow-docs/domain/mdfe";
import {
  buildMdfeConference,
  type MdfeConference,
} from "@/modules/smartflow-docs/domain/mdfeMapping";

// Casos de uso do MDF-e na tela do frete (demandas 30 a 36). A tela confere o que da para conferir
// antes de chamar o servidor; quem decide e o servidor do TMS e o banco, e o erro deles vira a
// mensagem da tela.

export const MDFE_CANCEL_REASON_MIN = 15;
export const MDFE_CANCEL_REASON_MAX = 255;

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

export function loadMdfe(repository: SmartflowMdfeRepository, freightId: string) {
  return repository.getMdfe(freightId);
}

/** Conferencia (30): o mesmo JSON que o servidor monta e envia, com a origem de cada dado. */
export async function loadMdfeConference(
  repository: SmartflowNfeRepository,
  freightId: string,
  now: Date = new Date(),
): Promise<MdfeConference> {
  return buildMdfeConference(await repository.getDocumentContext(freightId), now);
}

/** Emitir ou enviar de novo exatamente o que o operador conferiu (32). */
export function emitMdfe(
  repository: SmartflowMdfeRepository,
  input: { freightId: string; conference: MdfeConference },
): Promise<Outcome<MdfeEmitReply>> {
  if (!input.conference.ready) {
    return Promise.resolve({
      ok: false,
      message: smartflowErrorMessage("SMARTFLOW_MDFE_NOT_READY"),
    });
  }
  return attempt(() =>
    repository.emit({ freightId: input.freightId, fingerprint: input.conference.fingerprint }),
  );
}

export function consultMdfe(
  repository: SmartflowMdfeRepository,
  documentId: string,
): Promise<Outcome<MdfeConsultReply>> {
  return attempt(() => repository.consult(documentId));
}

export function mdfeCancelReasonProblem(raw: string): string | null {
  const reason = normalizeCancelReason(raw);
  if (reason.length < MDFE_CANCEL_REASON_MIN || reason.length > MDFE_CANCEL_REASON_MAX) {
    return smartflowErrorMessage("SMARTFLOW_MDFE_CANCEL_REASON");
  }
  return null;
}

/** Cancelamento (35): dentro das 24 horas da autorizacao (a tela esconde o botao depois). */
export function cancelMdfe(
  repository: SmartflowMdfeRepository,
  input: { documentId: string; reason: string },
): Promise<Outcome<MdfeCancelReply>> {
  const problem = mdfeCancelReasonProblem(input.reason);
  if (problem) return Promise.resolve({ ok: false, message: problem });
  return attempt(() =>
    repository.cancel({
      documentId: input.documentId,
      reason: normalizeCancelReason(input.reason),
    }),
  );
}

const CLOSE_PROBLEM_CODE = {
  local: "SMARTFLOW_MDFE_CLOSE_PLACE",
  data_futura: "SMARTFLOW_MDFE_CLOSE_DATE",
  data_anterior: "SMARTFLOW_MDFE_CLOSE_DATE",
} as const;

/** Encerramento (36): municipio do IBGE, UF e data entre a autorizacao e hoje. */
export function closeMdfe(
  repository: SmartflowMdfeRepository,
  input: { document: MdfeDocument; place: MdfePlace | null; date: string; today: string },
): Promise<Outcome<MdfeCloseReply>> {
  const problem = mdfeCloseProblem(input.document, input, input.today);
  if (problem) {
    return Promise.resolve({
      ok: false,
      message: smartflowErrorMessage(CLOSE_PROBLEM_CODE[problem]),
    });
  }
  return attempt(() =>
    repository.close({
      documentId: input.document.id,
      place: { codigo: input.place!.codigo, uf: input.place!.uf },
      date: input.date,
    }),
  );
}

/** XML, DAMDFE ou XML do cancelamento e do encerramento guardados no cliente (34). */
export function openMdfeFile(
  repository: SmartflowMdfeRepository,
  path: string,
): Promise<Outcome<string>> {
  return attempt(() => repository.fileUrl(path));
}
