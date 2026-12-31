// Configuracao fiscal do SmartFlow por cliente (demandas 05 e 06): empresa emitente do CT-e e do
// MDF-e, Focus NF (CT-e e MDF-e) e ANTT (CIOT direto pela ETC). A equipe FrotaK configura no
// Central; os segredos sao cifrados no servidor e nunca voltam para a tela.

export type FiscalProvider = "focus_nfe" | "antt_ciot";
export type FiscalEnvironment = "homologacao" | "producao";
export type FiscalIntegrationStatus = "active" | "inactive" | "error";

export const FISCAL_PROVIDERS: FiscalProvider[] = ["focus_nfe", "antt_ciot"];
export const FISCAL_ENVIRONMENTS: FiscalEnvironment[] = ["homologacao", "producao"];

export const PROVIDER_LABEL: Record<FiscalProvider, string> = {
  focus_nfe: "Focus NF · CT-e e MDF-e",
  antt_ciot: "ANTT · CIOT direto",
};

export const ENVIRONMENT_LABEL: Record<FiscalEnvironment, string> = {
  homologacao: "Homologação",
  producao: "Produção",
};

export function isFiscalProvider(value: unknown): value is FiscalProvider {
  return value === "focus_nfe" || value === "antt_ciot";
}

export function isFiscalEnvironment(value: unknown): value is FiscalEnvironment {
  return value === "homologacao" || value === "producao";
}

/** Endereco da API da Focus em cada ambiente. */
export const FOCUS_BASE_URLS: Record<FiscalEnvironment, string> = {
  homologacao: "https://homologacao.focusnfe.com.br",
  producao: "https://api.focusnfe.com.br",
};

/**
 * Enderecos do DCS PEF v1.1 (pagina 66). O proprio DCS manda pedir host e contexto a ANTT, por
 * isso o Central deixa trocar o endereco de cada ambiente.
 */
export const ANTT_DEFAULT_BASE_URLS: Record<FiscalEnvironment, string> = {
  homologacao: "https://appservices-hml.antt.gov.br/pefServices",
  producao: "https://appservices.antt.gov.br/pefServices",
};

export const TAX_REGIMES = [
  { code: "1", label: "Simples Nacional" },
  { code: "2", label: "Simples Nacional, excesso de sublimite" },
  { code: "3", label: "Regime normal" },
  { code: "4", label: "MEI" },
] as const;

// Validadores (iguais aos do banco e do TMS) -------------------------------------------------------

export function onlyDigits(value: string) {
  return value.replace(/\D/g, "");
}

/** CNPJ com letras (IN RFB 2.229/2024) ou so numeros: 12 posicoes alfanumericas e 2 digitos. */
export function normalizeCnpj(value: string) {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

export function isValidCnpj(value: string) {
  const cnpj = normalizeCnpj(value);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(cnpj) || /^(.)\1{13}$/.test(cnpj)) return false;
  const values = cnpj.split("").map((char) => char.charCodeAt(0) - 48);
  const digit = (weights: number[]) => {
    const rest = weights.reduce((sum, weight, index) => sum + values[index] * weight, 0) % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  return digit(w1) === values[12] && digit([6, ...w1]) === values[13];
}

export function formatCnpj(value: string) {
  const cnpj = normalizeCnpj(value);
  if (cnpj.length !== 14) return value;
  return `${cnpj.slice(0, 2)}.${cnpj.slice(2, 5)}.${cnpj.slice(5, 8)}/${cnpj.slice(8, 12)}-${cnpj.slice(12)}`;
}

/** RNTRC de 8 digitos ou de 9 comecando com zero (o DCS completa o zero a esquerda). */
export function isValidRntrc(value: string) {
  const digits = onlyDigits(value);
  return /^\d{8}$/.test(digits) || /^0\d{8}$/.test(digits);
}

export function rntrcForAntt(value: string) {
  const digits = onlyDigits(value);
  return digits.length === 8 ? `0${digits}` : digits;
}

export const UFS = [
  "AC",
  "AL",
  "AM",
  "AP",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MG",
  "MS",
  "MT",
  "PA",
  "PB",
  "PE",
  "PI",
  "PR",
  "RJ",
  "RN",
  "RO",
  "RR",
  "RS",
  "SC",
  "SE",
  "SP",
  "TO",
] as const;

export function isUf(value: unknown): value is (typeof UFS)[number] {
  return typeof value === "string" && (UFS as readonly string[]).includes(value);
}

/** Igual a private.smartflow_name_key e ao TMS: sem acento, minusculo, so letras e numeros. */
export function nameKey(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export type Municipality = { code: string; name: string; uf: string };

export function normalizePlate(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidPlate(value: string) {
  return /^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(normalizePlate(value));
}

// Empresa emitente ---------------------------------------------------------------------------------

export type EmitterDraft = {
  cnpj: string;
  legalName: string;
  tradeName: string;
  stateRegistration: string;
  taxRegime: string;
  rntrc: string;
  addressStreet: string;
  addressNumber: string;
  addressComplement: string;
  addressDistrict: string;
  postalCode: string;
  ibgeCityCode: string;
  phone: string;
  email: string;
};

export type Emitter = EmitterDraft & {
  cityName: string;
  uf: string;
  updatedBy: string | null;
  updatedAt: string | null;
};

export const EMITTER_FIELD_LABEL: Record<keyof EmitterDraft, string> = {
  cnpj: "CNPJ",
  legalName: "Razão social",
  tradeName: "Nome fantasia",
  stateRegistration: "Inscrição estadual",
  taxRegime: "Regime tributário",
  rntrc: "RNTRC",
  addressStreet: "Logradouro",
  addressNumber: "Número",
  addressComplement: "Complemento",
  addressDistrict: "Bairro",
  postalCode: "CEP",
  ibgeCityCode: "Município",
  phone: "Telefone",
  email: "E-mail",
};

export type FieldProblems = Partial<Record<keyof EmitterDraft, string>>;

export const EMPTY_EMITTER: EmitterDraft = {
  cnpj: "",
  legalName: "",
  tradeName: "",
  stateRegistration: "",
  taxRegime: "",
  rntrc: "",
  addressStreet: "",
  addressNumber: "",
  addressComplement: "",
  addressDistrict: "",
  postalCode: "",
  ibgeCityCode: "",
  phone: "",
  email: "",
};

/**
 * As mesmas regras de public.smartflow_admin_save_emitter, para a tela mostrar o problema em cada
 * campo antes de ir ao banco. tenantCnpj: o emitente e o cliente ou uma filial dele.
 */
export function validateEmitter(draft: EmitterDraft, tenantCnpj: string | null): FieldProblems {
  const problems: FieldProblems = {};
  const text = (key: keyof EmitterDraft, required: boolean) => {
    const value = draft[key].trim();
    if (required && !value) problems[key] = "Obrigatório.";
    else if (value.length > 60) problems[key] = "Até 60 caracteres.";
  };
  text("legalName", true);
  text("tradeName", false);
  text("addressStreet", true);
  text("addressNumber", true);
  text("addressComplement", false);
  text("addressDistrict", true);

  const cnpj = normalizeCnpj(draft.cnpj);
  const tenantRoot = normalizeCnpj(tenantCnpj ?? "");
  if (!cnpj) problems.cnpj = "Obrigatório.";
  else if (!isValidCnpj(cnpj)) problems.cnpj = "CNPJ inválido: confira os dígitos.";
  else if (tenantRoot.length === 14 && tenantRoot.slice(0, 8) !== cnpj.slice(0, 8)) {
    problems.cnpj = `O emitente precisa ser o cliente ou uma filial dele (CNPJ ${formatCnpj(tenantRoot).slice(0, 10)}...).`;
  }

  const ie = onlyDigits(draft.stateRegistration);
  if (!ie) problems.stateRegistration = "Obrigatório para emitir CT-e e MDF-e.";
  else if (!/^\d{2,14}$/.test(ie)) problems.stateRegistration = "De 2 a 14 dígitos.";

  if (!TAX_REGIMES.some((regime) => regime.code === draft.taxRegime)) {
    problems.taxRegime = "Escolha o regime.";
  }
  if (!onlyDigits(draft.rntrc)) problems.rntrc = "Obrigatório: vai no CT-e e no CIOT.";
  else if (!isValidRntrc(draft.rntrc)) problems.rntrc = "8 dígitos, ou 9 começando com 0.";

  const cep = onlyDigits(draft.postalCode);
  if (!cep) problems.postalCode = "Obrigatório.";
  else if (cep.length !== 8) problems.postalCode = "8 dígitos.";

  if (!/^\d{7}$/.test(draft.ibgeCityCode.trim())) problems.ibgeCityCode = "Escolha o município.";

  const phone = onlyDigits(draft.phone);
  if (phone && !/^\d{10,11}$/.test(phone)) problems.phone = "DDD e número: 10 ou 11 dígitos.";

  const email = draft.email.trim();
  if (email && (email.length > 120 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) {
    problems.email = "E-mail inválido.";
  }
  return problems;
}

export function hasProblems(problems: FieldProblems) {
  return Object.keys(problems).length > 0;
}

// Integracoes --------------------------------------------------------------------------------------

export type CertificateMeta = {
  notAfter: string;
  notBefore: string;
  sha256: string;
  cnpj: string;
  subject: string;
  issuer: string;
  setAt?: string;
  setBy?: string;
};

export type AnttTransporter = {
  taxId: string;
  rntrc: string;
  name: string;
  rntrcActive: boolean;
  kind: string;
  equiparadoTac: boolean;
};

export type AnttFleetCheck = {
  checked: number;
  belonging: string[];
  notBelonging: string[];
};

/** Resultado do ultimo teste de um ambiente (gravado em config.tests[ambiente]). */
export type IntegrationTest = {
  ok: boolean;
  message: string;
  at?: string;
  by?: string;
  /** ANTT: a empresa pode gerar CIOT direto? */
  eligible?: boolean;
  reasons?: string[];
  warnings?: string[];
  transporter?: AnttTransporter;
  fleet?: AnttFleetCheck | null;
  /** Focus: o que cada rota respondeu. */
  checks?: Array<{ document: string; outcome: string }>;
  protocol?: string | null;
  elapsedMs?: number;
};

export type FiscalIntegration = {
  provider: FiscalProvider;
  status: FiscalIntegrationStatus;
  environment: FiscalEnvironment;
  tests: Partial<Record<FiscalEnvironment, IntegrationTest>>;
  baseUrls: Partial<Record<FiscalEnvironment, string | null>>;
  certificate: CertificateMeta | null;
  lastError: string | null;
  updatedAt: string | null;
  /** So os nomes: o valor nunca sai do servidor. */
  secretKeys: string[];
  credentialsUpdatedAt: string | null;
  credentialsUpdatedBy: string | null;
  ready: boolean;
};

export type FiscalOverview = {
  tenant: { legalName: string; tradeName: string | null; cnpj: string | null };
  workspaceId: string | null;
  moduleEnabled: boolean;
  emitter: Emitter | null;
  integrations: FiscalIntegration[];
  ownPlates: string[];
};

export function integrationOf(overview: FiscalOverview, provider: FiscalProvider) {
  return overview.integrations.find((item) => item.provider === provider) ?? null;
}

/**
 * Fornecedores que tinham teste e ficaram sem ele ao salvar o emitente: o teste da ANTT vale para o
 * CNPJ e o RNTRC de antes, o da Focus para o CNPJ de antes (o banco apaga os dois na troca).
 */
export function retestAfterEmitterChange(
  before: FiscalOverview,
  after: FiscalOverview,
): FiscalProvider[] {
  return FISCAL_PROVIDERS.filter((provider) => {
    const was = integrationOf(before, provider);
    const now = integrationOf(after, provider);
    return (
      was !== null &&
      now !== null &&
      Object.keys(was.tests).length > 0 &&
      Object.keys(now.tests).length === 0
    );
  });
}

export function anttBaseUrl(integration: FiscalIntegration | null, environment: FiscalEnvironment) {
  return integration?.baseUrls[environment] || ANTT_DEFAULT_BASE_URLS[environment];
}

export function focusSecretKey(environment: FiscalEnvironment) {
  return `token_${environment}` as const;
}

/** Situacao resumida para a tela. */
export function integrationSummary(integration: FiscalIntegration | null): {
  label: string;
  tone: "neutral" | "warning" | "danger" | "success";
} {
  if (!integration) return { label: "Não configurada", tone: "neutral" };
  const test = integration.tests[integration.environment];
  if (integration.status === "active" && integration.ready) {
    return {
      label: `Ativa em ${ENVIRONMENT_LABEL[integration.environment].toLowerCase()}`,
      tone: "success",
    };
  }
  if (test && !test.ok) return { label: "Teste recusado", tone: "danger" };
  if (integration.ready) return { label: "Pronta, desativada", tone: "warning" };
  return { label: "Incompleta", tone: "warning" };
}

/** Dias ate o certificado vencer (negativo: vencido). */
export function certificateDaysLeft(certificate: CertificateMeta | null, now = Date.now()) {
  if (!certificate) return null;
  const end = Date.parse(certificate.notAfter);
  if (Number.isNaN(end)) return null;
  return Math.floor((end - now) / 86_400_000);
}

export function isCertificateExpired(certificate: CertificateMeta | null, now = Date.now()) {
  if (!certificate) return false;
  const end = Date.parse(certificate.notAfter);
  return Number.isNaN(end) || end <= now;
}

/**
 * O que falta para ativar a integracao no ambiente escolhido. Vazio: pode ativar. A mesma regra de
 * private.smartflow_integration_ready, mais a empresa emitente e a elegibilidade da ANTT.
 */
export function integrationGaps(
  overview: FiscalOverview,
  provider: FiscalProvider,
  now = Date.now(),
): string[] {
  const gaps: string[] = [];
  const integration = integrationOf(overview, provider);
  if (!overview.emitter) gaps.push("Cadastre a empresa emitente.");
  if (!integration) {
    gaps.push(provider === "focus_nfe" ? "Grave o token da Focus." : "Envie o certificado A1.");
    return gaps;
  }
  const environment = integration.environment;
  const label = ENVIRONMENT_LABEL[environment].toLowerCase();
  if (provider === "focus_nfe" && !integration.secretKeys.includes(focusSecretKey(environment))) {
    gaps.push(`Grave o token de ${label}.`);
  }
  if (provider === "antt_ciot") {
    if (!integration.secretKeys.includes("certificate") || !integration.certificate) {
      gaps.push("Envie o certificado A1.");
    } else if (isCertificateExpired(integration.certificate, now)) {
      gaps.push("O certificado venceu: envie o renovado.");
    }
  }
  const test = integration.tests[environment];
  if (!test) gaps.push(`Teste a conexão em ${label}.`);
  else if (!test.ok) gaps.push(`O último teste em ${label} foi recusado: ${test.message}`);
  else if (provider === "antt_ciot" && test.eligible === false) {
    gaps.push(
      `A ANTT não libera CIOT direto para esta empresa: ${(test.reasons ?? []).join(" ") || "sem motivo informado."}`,
    );
  }
  return gaps;
}

/** Token da Focus: sem espacos, de 8 a 200 caracteres. */
export function isValidFocusToken(value: string) {
  return /^\S{8,200}$/.test(value.trim());
}

const BASE_URL = /^https:\/\/[A-Za-z0-9.-]+(:[0-9]{2,5})?(\/[A-Za-z0-9._~/-]*)?$/;

/** Endereco da ANTT informado pela equipe: https, sem barra no fim. Vazio volta ao do DCS. */
export function normalizeAnttBaseUrl(value: string): { url: string | null } | { problem: string } {
  const url = value.trim().replace(/\/+$/, "");
  if (!url) return { url: null };
  if (url.length > 300 || !BASE_URL.test(url)) {
    return { problem: "Use um endereço https completo, como https://host/contexto." };
  }
  return { url };
}

// Focus: teste de conexao sem efeito -------------------------------------------------------------

export type FocusOutcome =
  "ok" | "token_refused" | "cnpj_not_enabled" | "rate_limited" | "unavailable" | "unexpected";

/**
 * O teste consulta uma referencia que nao existe (GET /v2/cte/<ref> e /v2/mdfe/<ref>): nao emite
 * nada. 404 nao_encontrado prova que o token vale e que a rota do documento responde.
 */
export function focusProbeOutcome(status: number, body: unknown): FocusOutcome {
  const code =
    typeof body === "object" && body !== null ? (body as { codigo?: unknown }).codigo : undefined;
  if (status === 404 && code === "nao_encontrado") return "ok";
  if (status === 200) return "ok";
  if (status === 401 || status === 403) return "token_refused";
  if (status === 422 && code === "permissao_negada") return "cnpj_not_enabled";
  if (status === 429) return "rate_limited";
  if (status === 0 || status >= 500) return "unavailable";
  return "unexpected";
}

export const FOCUS_OUTCOME_MESSAGE: Record<FocusOutcome, string> = {
  ok: "Token aceito.",
  token_refused: "A Focus recusou o token. Confira se é o token deste ambiente.",
  cnpj_not_enabled:
    "A Focus não liberou este CNPJ para o documento. Peça à Focus para habilitar CT-e e MDF-e na empresa.",
  rate_limited: "A Focus limitou as consultas agora (100 por minuto). Tente de novo em um minuto.",
  unavailable: "A Focus não respondeu. Tente de novo em alguns minutos.",
  unexpected: "A Focus respondeu de um jeito inesperado. Tente de novo ou fale com o suporte.",
};

// ANTT: respostas do DCS PEF ---------------------------------------------------------------------

export type AnttResponse = {
  /** Codigos devolvidos (o DCS diz que Codigo e Mensagem sao listas; as vezes vem texto). */
  codes: string[];
  messages: string[];
  success: boolean;
  protocol: string | null;
  /** Leitura do campo sem diferenciar maiusculas (CPFCNPJ, CpfCnpj...). */
  field(name: string): unknown;
};

const ANTT_SUCCESS = new Set(["110", "111"]);

function asList(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [];
  if (Array.isArray(value)) return value.flatMap(asList);
  return [String(value).trim()].filter(Boolean);
}

export function parseAnttResponse(raw: unknown): AnttResponse {
  const source = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {};
  const map = new Map<string, unknown>();
  for (const [key, value] of Object.entries(source)) map.set(key.toLowerCase(), value);
  const field = (name: string) => map.get(name.toLowerCase());
  const codes = asList(field("Codigo"));
  const messages = asList(field("Mensagem"));
  const protocol = field("Protocolo");
  return {
    codes,
    messages,
    success: codes.length > 0 && codes.every((code) => ANTT_SUCCESS.has(code)),
    protocol: typeof protocol === "string" && protocol ? protocol : null,
    field,
  };
}

function asBoolean(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value === 1;
  if (typeof value === "string")
    return ["true", "1", "s", "sim"].includes(value.trim().toLowerCase());
  return false;
}

export function anttTransporterOf(response: AnttResponse): AnttTransporter {
  const text = (name: string) => {
    const value = response.field(name);
    return typeof value === "string"
      ? value.trim()
      : value === undefined || value === null
        ? ""
        : String(value);
  };
  return {
    taxId: text("CpfCnpjTransportador"),
    rntrc: text("RNTRCTransportador"),
    name: text("NomeRazaoSocialTransportador"),
    rntrcActive: asBoolean(response.field("RNTRCAtivo")),
    kind: text("TipoTransportador").toUpperCase(),
    equiparadoTac: asBoolean(response.field("EquiparadoTAC")),
  };
}

export function anttFleetOf(response: AnttResponse, asked: string[]): AnttFleetCheck {
  const rows = response.field("Frota");
  const belonging = new Set<string>();
  const seen = new Set<string>();
  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (typeof row !== "object" || row === null) continue;
      const item = parseAnttResponse(row);
      const plate = normalizePlate(String(item.field("PlacaVeiculo") ?? ""));
      if (!plate) continue;
      seen.add(plate);
      if (asBoolean(item.field("SituacaoVeiculoFrotaTransportador"))) belonging.add(plate);
    }
  }
  const askedPlates = [...new Set(asked.map(normalizePlate))];
  return {
    checked: askedPlates.length,
    belonging: askedPlates.filter((plate) => belonging.has(plate)),
    // Placa que a ANTT nao devolveu tambem nao conta como da frota.
    notBelonging: askedPlates.filter((plate) => !belonging.has(plate)),
  };
}

/**
 * Falha de transporte na chamada a ANTT (sem resposta do DCS). error vem do adaptador:
 * tls_rejected, tls_reset, server_untrusted, unreachable, timeout, network, invalid_json.
 */
export function anttTransportMessage(status: number, error: string | undefined, baseUrl: string) {
  if (error === "tls_rejected" || status === 401 || status === 403) {
    return "A ANTT recusou o certificado na conexão. Ele precisa estar cadastrado na ANTT para este ambiente (regra C1).";
  }
  if (error === "tls_reset") {
    return "A ANTT encerrou a conexão segura antes de responder. Em geral é o certificado ainda não cadastrado na ANTT para este ambiente (regra C1); confira também o host e o contexto.";
  }
  if (error === "server_untrusted") {
    return `O servidor em ${baseUrl} não apresentou um certificado confiável. Confira o endereço com a ANTT.`;
  }
  if (error === "unreachable") {
    return `A ANTT não abriu a conexão em ${baseUrl}. Ela só atende servidores liberados: confirme com a ANTT (pef@antt.gov.br) o endereço deste ambiente e a liberação do servidor do FrotaK, e teste de novo.`;
  }
  if (error === "timeout") return `A ANTT não respondeu a tempo em ${baseUrl}. Tente de novo.`;
  if (error === "network") {
    return `Não deu para conectar em ${baseUrl}. Confira o host e o contexto informados pela ANTT.`;
  }
  if (status === 404) {
    return `O serviço não existe em ${baseUrl}. Confira o host e o contexto informados pela ANTT.`;
  }
  if (status >= 500) return "O serviço da ANTT está fora do ar agora. Tente de novo mais tarde.";
  if (error === "invalid_json" || status === 0) {
    return "A ANTT respondeu de um jeito inesperado. Confira o endereço do ambiente.";
  }
  return null;
}

/** Mensagem do DCS para o operador: codigo e texto, sem detalhe tecnico. */
export function anttRejectionMessage(response: AnttResponse) {
  const parts = response.codes.map((code, index) => {
    const message = response.messages[index] ?? response.messages[0] ?? "";
    return message ? `${code}: ${message}` : code;
  });
  if (!parts.length && response.messages.length) parts.push(...response.messages);
  return parts.length
    ? `A ANTT recusou a consulta (${parts.join("; ")}).`
    : "A ANTT recusou a consulta.";
}

/**
 * Quem gera CIOT direto na ANTT (MP 1.343/2026, Portaria SUROC 6/2026): a ETC com RNTRC ativo e
 * mais de tres veiculos, que a ANTT nao equipara ao TAC. TAC, ETC equiparada e CTC registram o CIOT
 * por uma instituicao de pagamento (IPEF). Placa da frota propria fora do RNTRC nao impede a
 * empresa, mas a declaracao com ela seria recusada (regra B15): vira aviso.
 */
export function evaluateAnttEligibility(
  transporter: AnttTransporter,
  fleet: AnttFleetCheck | null,
): { eligible: boolean; reasons: string[]; warnings: string[] } {
  const reasons: string[] = [];
  const warnings: string[] = [];
  if (!transporter.rntrcActive) reasons.push("O RNTRC da empresa não está ativo na ANTT.");
  if (transporter.kind !== "ETC") {
    const kind = transporter.kind || "sem categoria";
    reasons.push(
      `A ANTT classifica a empresa como ${kind}. Só ETC gera CIOT direto; os demais registram por uma IPEF.`,
    );
  } else if (transporter.equiparadoTac) {
    reasons.push(
      "A ANTT equipara a empresa ao TAC (até três veículos no RNTRC): o CIOT sai por uma IPEF.",
    );
  }
  if (fleet && fleet.notBelonging.length) {
    warnings.push(
      `${fleet.notBelonging.length} placa(s) da frota própria não aparecem no RNTRC da empresa: ${fleet.notBelonging.join(", ")}. Um CIOT com elas seria recusado.`,
    );
  }
  if (fleet && fleet.checked === 0) {
    warnings.push("Nenhuma placa de frota própria cadastrada no TMS para conferir na ANTT.");
  }
  return { eligible: reasons.length === 0, reasons, warnings };
}

// Certificado ------------------------------------------------------------------------------------

export type CertificateProblem =
  | "password"
  | "format"
  | "no_key"
  | "expired"
  | "not_yet_valid"
  | "not_icp"
  | "no_client_auth"
  | "no_cnpj"
  | "cnpj_mismatch";

export const CERTIFICATE_PROBLEM_MESSAGE: Record<CertificateProblem, string> = {
  password: "Senha do certificado incorreta.",
  format: "Arquivo não é um certificado A1 (.pfx ou .p12) válido.",
  no_key: "O arquivo não traz a chave privada do certificado.",
  expired: "Certificado vencido. Peça ao cliente o certificado renovado.",
  not_yet_valid: "O certificado ainda não começou a valer.",
  not_icp: "O certificado não é da ICP-Brasil.",
  no_client_auth: "O certificado não permite autenticação de cliente (exigida pela ANTT).",
  no_cnpj: "O certificado não traz CNPJ (e-CNPJ). A ANTT exige o e-CNPJ da empresa.",
  cnpj_mismatch: "O certificado é de outro CNPJ. Use o e-CNPJ da empresa emitente.",
};

// Erros do banco (SMARTFLOW_<CODIGO>[:campo]) -----------------------------------------------------

const SQL_FIELD_LABEL: Record<string, string> = {
  ...EMITTER_FIELD_LABEL,
  cnpjRoot: "CNPJ (raiz do cliente)",
  length: "tamanho de nome fantasia ou complemento",
  environment: "ambiente",
  baseUrls: "endereço da ANTT",
  baseUrl: "endereço da ANTT",
  certificate: "certificado",
  secrets: "credenciais",
  secretKey: "credenciais",
  envelope: "credenciais",
  test: "resultado do teste",
  status: "situação",
  patch: "pedido",
  emitter: "empresa emitente",
};

/** Codigo do banco para mensagem do operador; null quando nao e um erro conhecido. */
export function fiscalErrorMessage(raw: string): { message: string; field: string | null } | null {
  const match = /SMARTFLOW_([A-Z_]+)(?::([A-Za-z0-9]+))?/.exec(raw);
  if (!match) {
    if (/MODULE_DISABLED/.test(raw)) {
      return { message: "O SmartFlow não está liberado para este cliente.", field: null };
    }
    return null;
  }
  const [, code, field] = match;
  switch (code) {
    case "FISCAL_INVALID":
      if (field === "cnpjRoot") {
        return { message: "O emitente precisa ser o cliente ou uma filial dele.", field: "cnpj" };
      }
      return {
        message: `Confira ${SQL_FIELD_LABEL[field ?? ""] ?? "os dados"}: o valor não foi aceito.`,
        field: field && field in EMITTER_FIELD_LABEL ? field : null,
      };
    case "PRODUCTION_CONFIRM":
      return { message: "Confirme a troca para produção.", field: null };
    case "INTEGRATION_NOT_READY":
      return {
        message: "Para ativar, grave a credencial e passe no teste do ambiente escolhido.",
        field: null,
      };
    case "TENANT_NOT_FOUND":
      return { message: "Cliente não encontrado.", field: null };
    case "PROVIDER_UNKNOWN":
      return { message: "Integração desconhecida.", field: null };
    // Onda 8 (D81, D82)
    case "ACTIVATION_BLOCKED":
      return {
        message: "O SmartFlow não foi ligado: resolva as pendências da ativação.",
        field: null,
      };
    case "ALERT_NOT_FOUND":
      return { message: "Este alerta já foi encerrado.", field: null };
    case "TRACE_QUERY_INVALID":
      return { message: "Busque com 3 a 120 caracteres.", field: null };
    default:
      return { message: "O banco do cliente recusou a configuração.", field: null };
  }
}
