import { supabase } from "@/lib/supabase";

// Pacote documental do SmartFlow (Onda 7, demandas 37 e 38). O banco entrega so o pacote vigente
// do frete ativo do motorista logado; abrir um arquivo grava a primeira abertura e confirmar grava o
// recebimento. Sem o SmartFlow ligado, o app segue com o CT-e anexado, como antes.

export type SmartflowPackageItem = {
  key: string;
  kind: "dacte" | "damdfe" | "ciot" | "nfe" | "anexo";
  label: string;
  detail: string | null;
  notice: string | null;
  storageBucket: string | null;
  storagePath: string | null;
  fileName: string | null;
};

export type SmartflowPackage = {
  id: string;
  version: number;
  sentAt: string;
  note: string | null;
  viewedAt: string | null;
  views: Record<string, string>;
  confirmedAt: string | null;
  /** Os documentos mudaram depois do envio: a expedicao vai mandar uma versao nova. */
  outdated: boolean;
  items: SmartflowPackageItem[];
};

export type SmartflowPackageState = {
  enabled: boolean;
  freightId: string | null;
  confirmationRequired: boolean;
  package: SmartflowPackage | null;
};

export const SMARTFLOW_OFF: SmartflowPackageState = {
  enabled: false,
  freightId: null,
  confirmationRequired: false,
  package: null,
};

type RawItem = {
  key?: unknown;
  kind?: unknown;
  label?: unknown;
  detail?: unknown;
  notice?: unknown;
  storageBucket?: unknown;
  storagePath?: unknown;
  fileName?: unknown;
};

type RawPackage = {
  id?: unknown;
  version?: unknown;
  sentAt?: unknown;
  note?: unknown;
  viewedAt?: unknown;
  views?: unknown;
  confirmedAt?: unknown;
  items?: unknown;
  outdated?: unknown;
};

type RawState = {
  enabled?: unknown;
  freightId?: unknown;
  confirmationRequired?: unknown;
  package?: unknown;
};

const KINDS = ["dacte", "damdfe", "ciot", "nfe", "anexo"] as const;

function record<T extends object>(value: unknown): T {
  return (value && typeof value === "object" && !Array.isArray(value) ? value : {}) as T;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function item(raw: unknown): SmartflowPackageItem | null {
  const row = record<RawItem>(raw);
  const key = str(row.key);
  const kind = KINDS.find((value) => value === row.kind);
  if (!key || !kind) return null;
  return {
    key,
    kind,
    label: str(row.label) ?? key,
    detail: str(row.detail),
    notice: str(row.notice),
    storageBucket: str(row.storageBucket),
    storagePath: str(row.storagePath),
    fileName: str(row.fileName),
  };
}

export function smartflowPackageFromRpc(raw: unknown): SmartflowPackageState {
  const row = record<RawState>(raw);
  if (row.enabled !== true) return SMARTFLOW_OFF;
  const pkg = record<RawPackage>(row.package);
  const id = str(pkg.id);
  const views: Record<string, string> = {};
  for (const [key, at] of Object.entries(record<Record<string, unknown>>(pkg.views))) {
    if (typeof at === "string") views[key] = at;
  }
  return {
    enabled: true,
    freightId: str(row.freightId),
    confirmationRequired: row.confirmationRequired !== false,
    package: id
      ? {
          id,
          version: typeof pkg.version === "number" ? pkg.version : 0,
          sentAt: str(pkg.sentAt) ?? "",
          note: str(pkg.note),
          viewedAt: str(pkg.viewedAt),
          views,
          confirmedAt: str(pkg.confirmedAt),
          outdated: pkg.outdated === true,
          items: (Array.isArray(pkg.items) ? pkg.items : [])
            .map(item)
            .filter((value): value is SmartflowPackageItem => value !== null),
        }
      : null,
  };
}

// So a mensagem: no bloqueio da liberacao o detalhe traz a lista em JSON, que nao e para o motorista.
function errorText(error: unknown) {
  if (!error) return "";
  if (typeof error === "string") return error;
  const value = error as { message?: unknown };
  return typeof value.message === "string" ? value.message.trim() : "";
}

function missingRpc(error: unknown) {
  const value = error as { code?: string; message?: string } | null;
  return (
    value?.code === "PGRST202" || /could not find the function/i.test(String(value?.message ?? ""))
  );
}

/** Banco sem a Onda 7 ou SmartFlow desligado: o app segue como antes. */
export async function loadSmartflowPackage(): Promise<SmartflowPackageState> {
  const { data, error } = await supabase.rpc("get_driver_smartflow_package");
  if (error) {
    if (missingRpc(error) || errorText(error).includes("MODULE_DISABLED")) return SMARTFLOW_OFF;
    throw new Error(smartflowDriverMessage(error));
  }
  return smartflowPackageFromRpc(data);
}

/** Abre o arquivo e grava a primeira abertura (38). A gravacao nao segura a abertura. */
export async function openSmartflowPackageItem(pkg: SmartflowPackage, entry: SmartflowPackageItem) {
  if (!entry.storageBucket || !entry.storagePath) {
    throw new Error("Este documento não tem arquivo para abrir. Fale com a expedição.");
  }
  const { data, error } = await supabase.storage
    .from(entry.storageBucket)
    .createSignedUrl(entry.storagePath, 60 * 10);
  if (error || !data?.signedUrl) {
    throw new Error("Não foi possível abrir o documento. Tente de novo.");
  }
  void supabase
    .rpc("driver_smartflow_package_viewed", { p_package_id: pkg.id, p_item_key: entry.key })
    .then(() => undefined);
  return data.signedUrl;
}

export async function confirmSmartflowPackage(packageId: string) {
  const { error } = await supabase.rpc("driver_smartflow_package_confirm", {
    p_package_id: packageId,
  });
  if (error) throw new Error(smartflowDriverMessage(error));
}

const RELEASE_BLOCKED = "SMARTFLOW_RELEASE_BLOCKED";

/** Recusas do SmartFlow em texto para o motorista. */
export function smartflowDriverMessage(error: unknown) {
  const text = errorText(error);
  const blocked = text.indexOf(RELEASE_BLOCKED);
  if (blocked >= 0) {
    const reasons = text
      .slice(blocked + RELEASE_BLOCKED.length)
      .replace(/^[:\s]+/, "")
      .trim();
    return reasons
      ? `A viagem ainda não foi liberada. ${reasons}`
      : "A viagem ainda não foi liberada: há documentos pendentes. Fale com a expedição.";
  }
  if (text.includes("SMARTFLOW_PACKAGE_OUTDATED")) {
    return "A expedição está atualizando os documentos da viagem. Aguarde a versão nova para confirmar.";
  }
  if (text.includes("SMARTFLOW_PACKAGE_SUPERSEDED")) {
    return "A expedição mandou uma versão nova do pacote. Confira os documentos e confirme de novo.";
  }
  if (text.includes("SMARTFLOW_PACKAGE_NOT_FOUND")) {
    return "Este pacote não é mais do seu frete. Atualize o app.";
  }
  return text || "Não foi possível falar com a expedição. Tente de novo.";
}
