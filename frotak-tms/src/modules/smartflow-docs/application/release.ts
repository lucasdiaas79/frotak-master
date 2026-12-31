import { classifyCiotProof } from "@/modules/smartflow-docs/application/ciot";
import type { Outcome } from "@/modules/smartflow-docs/application/nfe";
import type {
  PackageDeliveryReply,
  PackageSendReply,
  SmartflowReleaseRepository,
} from "@/modules/smartflow-docs/application/ports";
import { smartflowErrorMessage } from "@/modules/smartflow-docs/domain/errors";
import {
  PACKAGE_NOTE_MAX,
  deliveryProblem,
  overrideProblem,
  reconcileAttachmentPath,
  reconcileProblem,
  type DeliveryChannel,
  type PackageItem,
  type ReconcileDraft,
  type ReleaseOverride,
  type TripSnapshot,
} from "@/modules/smartflow-docs/domain/release";

// Casos de uso da liberacao da viagem (Onda 7, demandas 37 a 40). A tela confere o que da para
// conferir; quem decide e o banco (permissao, documentos vigentes, regra da liberacao), e o erro
// dele vira a mensagem da tela.

function failure(error: unknown): { ok: false; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  return { ok: false, message: smartflowErrorMessage(raw) };
}

function refuse(code: string): { ok: false; message: string } {
  return { ok: false, message: smartflowErrorMessage(code) };
}

async function attempt<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    return failure(error);
  }
}

export function loadTrip(repository: SmartflowReleaseRepository, freightId: string) {
  return repository.getTrip(freightId);
}

/** Envia (ou reenvia) o pacote com os documentos vigentes (37). */
export function sendDriverPackage(
  repository: SmartflowReleaseRepository,
  input: { freightId: string; note: string },
): Promise<Outcome<PackageSendReply>> {
  const note = input.note.trim();
  if (note.length > PACKAGE_NOTE_MAX)
    return Promise.resolve(refuse("SMARTFLOW_PACKAGE_NOTE_TOO_LONG"));
  return attempt(() => repository.sendPackage({ freightId: input.freightId, note: note || null }));
}

/** Sem o app: a expedicao registra que entregou e que o motorista recebeu (D16). */
export function registerPackageDelivery(
  repository: SmartflowReleaseRepository,
  input: {
    freightId: string;
    channel: DeliveryChannel | "";
    reason: string;
    occurredAt: string | null;
    sentAt: string;
  },
): Promise<Outcome<PackageDeliveryReply>> {
  const problem = deliveryProblem(input);
  if (problem) return Promise.resolve(refuse(problem));
  return attempt(() =>
    repository.registerDelivery({
      freightId: input.freightId,
      channel: input.channel as DeliveryChannel,
      reason: input.reason.trim(),
      // datetime-local vem sem fuso: o navegador le como hora local e o banco recebe em ISO.
      occurredAt: input.occurredAt ? new Date(Date.parse(input.occurredAt)).toISOString() : null,
    }),
  );
}

/** Excecao (39): permissao propria, motivo, vale uma vez e para as pendencias de agora. */
export function authorizeReleaseOverride(
  repository: SmartflowReleaseRepository,
  input: { freightId: string; reason: string },
): Promise<Outcome<ReleaseOverride>> {
  const problem = overrideProblem(input.reason);
  if (problem) return Promise.resolve(refuse(problem));
  return attempt(() =>
    repository.authorizeOverride({ freightId: input.freightId, reason: input.reason.trim() }),
  );
}

/** Conciliacao manual (40), com o anexo opcional (obrigatorio para dispensar documento oficial). */
export async function reconcileTrip(
  repository: SmartflowReleaseRepository,
  trip: TripSnapshot,
  input: { tenantId: string; draft: ReconcileDraft; file: File | null; now?: number },
): Promise<Outcome<{ id: string }>> {
  const draft = { ...input.draft, hasAttachment: !!input.file };
  const problem = reconcileProblem(trip, draft, input.now);
  if (problem) return refuse(problem);

  let attachment: { path: string; name: string } | null = null;
  if (input.file) {
    const check = classifyCiotProof(input.file);
    if (!check.ok) return { ok: false, message: check.message };
    const path = reconcileAttachmentPath(
      input.tenantId,
      trip.freightId,
      input.file.name,
      input.now ?? Date.now(),
    );
    try {
      await repository.uploadFile({ path, file: input.file, contentType: check.contentType });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? "");
      return {
        ok: false,
        message: /mime|content.?type|size|exceed/i.test(message)
          ? "O armazenamento recusou o arquivo (tipo ou tamanho). Envie um PDF ou imagem de até 20 MB."
          : `Não foi possível enviar o anexo. Tente de novo. (${message})`,
      };
    }
    attachment = { path, name: input.file.name.slice(0, 200) };
  }

  const payload: Record<string, unknown> = {
    source: draft.source,
    occurredAt: new Date(Date.parse(draft.occurredAt)).toISOString(),
    reason: draft.reason.trim(),
  };
  if (draft.step === "exigencia") {
    payload.stream = draft.stream;
    payload.required = draft.required;
  }
  if (draft.step === "consulta_documento") payload.documentId = draft.documentId;
  if (attachment) {
    payload.attachmentPath = attachment.path;
    payload.attachmentName = attachment.name;
  }
  try {
    const value = await repository.reconcile({
      freightId: trip.freightId,
      step: draft.step,
      input: payload,
    });
    return { ok: true, value };
  } catch (error) {
    // O banco recusou: o anexo nao fica solto no armazenamento.
    if (attachment) await repository.removeFile(attachment.path).catch(() => undefined);
    return failure(error);
  }
}

/** Abre um arquivo do pacote (a tela da expedicao confere o que o motorista recebe). */
export function openPackageItem(
  repository: SmartflowReleaseRepository,
  item: Pick<PackageItem, "storageBucket" | "storagePath">,
): Promise<Outcome<string>> {
  if (!item.storageBucket || !item.storagePath) {
    return Promise.resolve({ ok: false, message: "Este item não tem arquivo para abrir." });
  }
  const { storageBucket, storagePath } = item;
  return attempt(() => repository.fileUrl(storageBucket, storagePath));
}

export function openReconcileAttachment(
  repository: SmartflowReleaseRepository,
  path: string,
): Promise<Outcome<string>> {
  return attempt(() => repository.fileUrl("freight-documents", path));
}
