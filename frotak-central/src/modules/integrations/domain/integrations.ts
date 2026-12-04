// Integracoes de cada cliente, configuradas pela equipe FrotaK no Central. Hoje: Sascar
// (rastreamento). Um fornecedor novo entra no catalogo abaixo e ganha um adaptador no TMS.

export type IntegrationProviderCode = "sascar";
export type IntegrationStatus = "active" | "inactive" | "error";

export type IntegrationField = {
  key: "wsdlUrl" | "user" | "password";
  label: string;
  secret: boolean;
  placeholder?: string;
  help?: string;
};

export type IntegrationProvider = {
  code: IntegrationProviderCode;
  label: string;
  category: string;
  description: string;
  /** Onde os dados aparecem no TMS do cliente. */
  feeds: string[];
  fields: IntegrationField[];
  defaultWsdlUrl: string;
};

export const SASCAR_DEFAULT_WSDL =
  "https://sasintegra.sascar.com.br/SasIntegra/SasIntegraWSService?wsdl";

export const integrationProviders: IntegrationProvider[] = [
  {
    code: "sascar",
    label: "Sascar · SasIntegra",
    category: "Rastreamento",
    description:
      "Posição dos caminhões a cada minuto. O TMS liga cada veículo da Sascar ao veículo cadastrado com a mesma placa.",
    feeds: [
      "Mapa da frota",
      "Posição e cidade nos veículos e na Central de Fretes",
      "Link do motorista terceiro",
      "Portal do embarcador",
      "Alertas da Frotak IA",
    ],
    defaultWsdlUrl: SASCAR_DEFAULT_WSDL,
    fields: [
      {
        key: "user",
        label: "Usuário integrador",
        secret: false,
        placeholder: "Ex.: INTEGRACAOCLIENTE",
        help: "Fornecido pela Sascar para o cliente autorizar a FrotaK.",
      },
      {
        key: "password",
        label: "Senha",
        secret: true,
        help: "Fica só no banco do cliente e não aparece de novo.",
      },
      {
        key: "wsdlUrl",
        label: "Endereço do serviço (WSDL)",
        secret: false,
        placeholder: SASCAR_DEFAULT_WSDL,
        help: "Deixe em branco para usar o endereço oficial.",
      },
    ],
  },
];

export function providerOf(code: string) {
  return integrationProviders.find((provider) => provider.code === code) ?? null;
}

export function isIntegrationProviderCode(code: unknown): code is IntegrationProviderCode {
  return typeof code === "string" && providerOf(code) !== null;
}

/** Resumo da ultima sincronizacao gravada pelo TMS. */
export type IntegrationSyncSummary = {
  source: string | null;
  trackerVehicles: number | null;
  linkedVehicles: number | null;
  packetsApplied: number | null;
  syncedVehicles: number | null;
};

export type TenantIntegration = {
  provider: IntegrationProviderCode;
  status: IntegrationStatus;
  wsdlUrl: string | null;
  user: string | null;
  hasPassword: boolean;
  credentialsUpdatedAt: string | null;
  credentialsUpdatedBy: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
  syncedAt: string | null;
  sync: IntegrationSyncSummary | null;
};

export type TenantFleetSnapshot = {
  plates: string[];
  linked: number;
  withPosition: number;
  lastPositionAt: string | null;
};

export type TenantIntegrations = {
  integrations: TenantIntegration[];
  fleet: TenantFleetSnapshot | null;
};

export type IntegrationDraft = {
  provider: IntegrationProviderCode;
  status: "active" | "inactive";
  wsdlUrl: string;
  user: string;
  /** Vazio: mantém a senha gravada. */
  password: string;
};

export type IntegrationCredentials = { user: string; password: string; wsdlUrl: string | null };

const HTTPS_URL = /^https:\/\/[A-Za-z0-9.-]+(:\d{2,5})?(\/\S*)?$/;
function hasControlChars(value: string) {
  return [...value].some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

/** Mensagem do primeiro problema do formulario, ou null quando esta tudo certo. */
export function validateIntegrationDraft(
  draft: IntegrationDraft,
  current: TenantIntegration | null,
): string | null {
  if (!providerOf(draft.provider)) return "Integração desconhecida.";
  if (draft.status !== "active" && draft.status !== "inactive") return "Situação inválida.";
  const wsdl = draft.wsdlUrl.trim();
  if (wsdl && (wsdl.length > 300 || !HTTPS_URL.test(wsdl))) {
    return "Endereço do serviço inválido: use um endereço https://.";
  }
  const user = draft.user.trim();
  if (user.length > 200 || hasControlChars(user)) return "Usuário inválido.";
  if (draft.password.length > 200 || hasControlChars(draft.password)) return "Senha inválida.";
  if (!user) return "Informe o usuário integrador.";
  const userChanged = Boolean(current?.user) && current?.user !== user;
  if (!draft.password && (!current?.hasPassword || userChanged)) {
    return userChanged ? "Ao trocar o usuário, informe a senha também." : "Informe a senha.";
  }
  return null;
}

/** Mesma regra do TMS: so letras e numeros, 7 primeiros ("IAN5585-1" vira "IAN5585"). */
export function normalizePlate(plate: string) {
  return plate
    .replace(/[^A-Z0-9]/gi, "")
    .toUpperCase()
    .slice(0, 7);
}

export type PlateComparison = {
  /** Placas da Sascar que já existem no TMS: aparecem no mapa. */
  matched: string[];
  /** Placas da Sascar sem cadastro no TMS: precisam ser cadastradas para aparecer. */
  missingInTms: string[];
  /** Veículos do TMS sem rastreador nesta conta da Sascar. */
  notTracked: string[];
};

export function comparePlates(trackerPlates: string[], fleetPlates: string[]): PlateComparison {
  const tracker = new Set(trackerPlates.map(normalizePlate).filter(Boolean));
  const fleet = new Set(fleetPlates.map(normalizePlate).filter(Boolean));
  const sorted = (values: Iterable<string>) => [...values].sort();
  return {
    matched: sorted([...tracker].filter((plate) => fleet.has(plate))),
    missingInTms: sorted([...tracker].filter((plate) => !fleet.has(plate))),
    notTracked: sorted([...fleet].filter((plate) => !tracker.has(plate))),
  };
}

export type TrackerSample = {
  plate: string;
  recordedAt: string;
  city: string | null;
  state: string | null;
  latitude: number;
  longitude: number;
  speed: number | null;
};

export type IntegrationTestResult = {
  ok: true;
  vehicles: number;
  plates: PlateComparison;
  sample: TrackerSample | null;
  elapsedMs: number;
};

export type IntegrationSyncResult = {
  ok: boolean;
  message: string;
  trackerVehicles: number | null;
  linkedVehicles: number | null;
  packetsApplied: number | null;
  syncedVehicles: number | null;
};

/** Texto da Sascar (em ingles e tecnico) para o operador. */
export function friendlyTrackerError(message: string) {
  if (/user and password don'?t match|password/i.test(message)) {
    return "Usuário ou senha da Sascar não conferem.";
  }
  if (/restri/i.test(message)) return "A Sascar informa restrição neste cliente.";
  if (/simult|concurrent|limit/i.test(message)) {
    return "A Sascar recusou por excesso de consultas ao mesmo tempo. Tente de novo em 1 minuto.";
  }
  if (/timeout|timed out|aborted/i.test(message)) return "A Sascar demorou demais para responder.";
  return `A Sascar respondeu: ${message.slice(0, 200)}`;
}
