import {
  BODY_TYPES,
  WHEEL_TYPES,
  formatTaxId,
  isBodyType,
  isOwnerKind,
  isUf,
  isValidCnpj,
  isValidCpf,
  isValidPlate,
  isValidPostalCode,
  isValidRenavam,
  isValidRntrc,
  isValidTaxId,
  isWheelType,
  labelOf,
  normalizeTaxId,
  rntrcForCte,
} from "@/modules/smartflow-docs/domain/fiscal";
import type { FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import type { DocType } from "@/modules/smartflow-docs/domain/microstatus";
import type { DocRequirements } from "@/modules/smartflow-docs/domain/types";

// Prontidao documental (demanda 07, D34). Uma regra so, sobre o retrato de
// public.get_smartflow_readiness: cada item diz o campo, se falta ou esta invalido, e quais
// documentos ele segura. A emissao (Ondas 4 a 6) chama assertCanIssue com o mesmo retrato, lido
// no servidor, entao a tela e o envio nunca discordam. Corrigir e sempre explicito, no cadastro
// mestre; a emissao nao altera cadastro.

// Retrato vindo do banco ----------------------------------------------------------------------

export interface MunicipalitySnapshot {
  code: string;
  name: string;
  uf: string;
  by: "code" | "name" | null;
}

export interface PartySnapshot {
  kind: "sender" | "recipient";
  id: string;
  name: string | null;
  taxId: string | null;
  stateRegistration: string | null;
  street: string | null;
  number: string | null;
  complement: string | null;
  district: string | null;
  postalCode: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  municipality: MunicipalitySnapshot | null;
}

export interface OwnerSnapshot {
  id: string;
  taxId: string | null;
  name: string | null;
  rntrc: string | null;
  stateRegistration: string | null;
  uf: string | null;
  ownerKind: string | null;
}

export interface UnitSnapshot {
  id: string;
  plate: string | null;
  renavam: string | null;
  tareKg: number | null;
  capacityKg: number | null;
  capacityM3: number | null;
  /** So o veiculo de tracao tem tipo de rodado. */
  wheelType?: string | null;
  bodyType: string | null;
  licenseUf: string | null;
  axles: number | null;
  ownership: string | null;
  owner: OwnerSnapshot | null;
}

export interface IntegrationTestResult {
  ok: boolean;
  at?: string | null;
  by?: string | null;
  message?: string | null;
  /** Teste da ANTT: a empresa pode gerar CIOT direto (D32). */
  eligible?: boolean | null;
  reasons?: string[] | null;
}

export interface IntegrationSnapshot {
  status: string;
  environment: string | null;
  credentialSet: boolean;
  test: IntegrationTestResult | null;
  ready: boolean;
  certificate?: { notAfter?: string | null; cnpj?: string | null } | null;
}

export interface EmitterSnapshot {
  cnpj: string;
  legalName: string;
  stateRegistration: string | null;
  taxRegime: string | null;
  rntrc: string | null;
  street: string | null;
  number: string | null;
  district: string | null;
  postalCode: string | null;
  municipality: MunicipalitySnapshot | null;
}

export interface ReadinessSnapshot {
  freight: {
    id: string;
    fleetType: FleetType | null;
    lifecycleStatus: string | null;
    paymentType: string | null;
    freightValue: number | null;
    productName: string | null;
    requirements: Partial<DocRequirements>;
    streams: Partial<Record<DocType, string>>;
  };
  emitter: EmitterSnapshot | null;
  integrations: { focus: IntegrationSnapshot | null; antt: IntegrationSnapshot | null };
  sender: PartySnapshot | null;
  recipient: PartySnapshot | null;
  billingPartner: { id: string; name: string | null; taxId: string | null } | null;
  driver: {
    id: string;
    name: string | null;
    cpf: string | null;
    cnh: string | null;
    ownership: string | null;
  } | null;
  vehicle: UnitSnapshot | null;
  trailers: UnitSnapshot[];
}

// Resultado -----------------------------------------------------------------------------------

export type IssuableDoc = "cte" | "ciot" | "mdfe";
export const ISSUABLE_DOCS: readonly IssuableDoc[] = ["cte", "ciot", "mdfe"];

export const ISSUABLE_LABEL: Record<IssuableDoc, string> = {
  cte: "CT-e",
  ciot: "CIOT",
  mdfe: "MDF-e",
};

/**
 * ok: valido. missing: falta. invalid: preenchido, mas errado. pending: espera algo que nao e
 * cadastro (teste da integracao, documento anterior). warning: recomendacao que nao bloqueia.
 */
export type ReadinessStatus = "ok" | "missing" | "invalid" | "pending" | "warning";

export type ReadinessGroup =
  | "sequencia"
  | "emitente"
  | "integracoes"
  | "operacao"
  | "remetente"
  | "destinatario"
  | "motorista"
  | "veiculo"
  | "carreta"
  | "proprietario";

export const GROUP_LABEL: Record<ReadinessGroup, string> = {
  sequencia: "Ordem dos documentos",
  emitente: "Empresa emitente",
  integracoes: "Integrações",
  operacao: "Operação",
  remetente: "Remetente",
  destinatario: "Destinatário",
  motorista: "Motorista",
  veiculo: "Veículo",
  carreta: "Carreta",
  proprietario: "Proprietário",
};

/** Onde corrigir. "central" fica com o administrador da FrotaK; o resto abre o cadastro. */
export type CorrectionTarget =
  | { kind: "central"; area: "emitter" | "focus" | "antt" }
  | { kind: "freight" }
  | { kind: "sender" | "recipient" | "driver" | "vehicle" | "trailer"; id: string }
  | { kind: "owner"; unitKind: "vehicle" | "trailer"; unitId: string; ownerId: string | null };

export interface ReadinessItem {
  /** Estavel entre leituras: grupo, unidade e campo ("trailer:<id>.tareKg"). */
  id: string;
  group: ReadinessGroup;
  /** Rotulo do grupo com o nome da parte ou a placa ("Carreta ABC1D23"). */
  subject: string;
  label: string;
  status: ReadinessStatus;
  message: string;
  /** Documentos que dependem deste dado (ja filtrados pelos exigidos no frete). */
  docs: IssuableDoc[];
  /** missing, invalid e pending seguram a emissao; ok e warning nao. */
  blocking: boolean;
  target: CorrectionTarget | null;
  field: string | null;
}

export type CiotRoute =
  { mode: "not_required" } | { mode: "direct" } | { mode: "manual"; ipef: boolean; reason: string };

export interface DocReadiness {
  required: boolean;
  canIssue: boolean;
  blockers: ReadinessItem[];
}

export interface ReadinessReport {
  items: ReadinessItem[];
  docs: Record<IssuableDoc, DocReadiness>;
  ciotRoute: CiotRoute;
  counts: Record<ReadinessStatus, number>;
}

// Regra ----------------------------------------------------------------------------------------

type Draft = Omit<ReadinessItem, "blocking">;

const BLOCKING: ReadonlySet<ReadinessStatus> = new Set(["missing", "invalid", "pending"]);
const CENTRAL_HINT = "Peça ao administrador da FrotaK para ajustar no Central.";

function blank(value: string | number | null | undefined) {
  return value === null || value === undefined || String(value).trim() === "";
}

function positive(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

class Collector {
  readonly drafts: Draft[] = [];

  add(draft: Draft) {
    this.drafts.push(draft);
  }

  /** Item de campo: ausente, invalido ou ok, com a mensagem de cada caso. */
  field(
    base: Omit<Draft, "status" | "message">,
    value: string | number | null | undefined,
    valid: boolean,
    messages: { missing: string; invalid: string; ok?: string },
  ) {
    if (blank(value)) this.add({ ...base, status: "missing", message: messages.missing });
    else if (!valid) this.add({ ...base, status: "invalid", message: messages.invalid });
    else this.add({ ...base, status: "ok", message: messages.ok ?? "Preenchido." });
  }
}

function plateLabel(unit: UnitSnapshot) {
  return unit.plate ? unit.plate.toUpperCase() : "sem placa";
}

function checkSequence(snapshot: ReadinessSnapshot, out: Collector) {
  const { requirements, streams } = snapshot.freight;
  const nfe = streams.nfe ?? "pendente";
  if (requirements.nfe !== false) {
    out.add({
      id: "sequencia.nfe",
      group: "sequencia",
      subject: GROUP_LABEL.sequencia,
      label: "NF-e aprovada",
      status: nfe === "aprovada" ? "ok" : nfe === "reprovada" ? "invalid" : "pending",
      message:
        nfe === "aprovada"
          ? "Nota fiscal aprovada na conferência."
          : nfe === "reprovada"
            ? "A NF-e foi reprovada: o CT-e e o MDF-e esperam uma nota nova."
            : "O CT-e e o MDF-e saem depois da conferência da NF-e.",
      docs: ["cte", "mdfe"],
      target: null,
      field: null,
    });
  }
  const cte = streams.cte ?? "pendente";
  if (requirements.cte !== false) {
    const done = cte === "autorizado" || cte === "encerrado";
    out.add({
      id: "sequencia.cte",
      group: "sequencia",
      subject: GROUP_LABEL.sequencia,
      label: "CT-e autorizado",
      status: done ? "ok" : "pending",
      message: done ? "CT-e autorizado." : "O MDF-e sai depois do CT-e autorizado.",
      docs: ["mdfe"],
      target: null,
      field: null,
    });
  }
  const ciot = streams.ciot ?? "pendente";
  if (requirements.ciot !== false) {
    // Em contingencia (29) o identificador da operacao ja vale para seguir com o MDF-e.
    const done = ciot === "gerado" || ciot === "encerrado" || ciot === "contingencia";
    out.add({
      id: "sequencia.ciot",
      group: "sequencia",
      subject: GROUP_LABEL.sequencia,
      label: "CIOT gerado",
      status: done ? "ok" : "pending",
      message: done
        ? ciot === "contingencia"
          ? "CIOT em contingência: o FrotaK transmite para a ANTT quando ela voltar."
          : "CIOT gerado."
        : "O MDF-e leva o CIOT, então ele vem antes.",
      docs: ["mdfe"],
      target: null,
      field: null,
    });
  }
}

function checkEmitter(snapshot: ReadinessSnapshot, out: Collector) {
  const emitter = snapshot.emitter;
  const base = {
    id: "emitente.dados",
    group: "emitente" as const,
    subject: GROUP_LABEL.emitente,
    label: "Dados fiscais da empresa",
    docs: ["cte", "mdfe", "ciot"] as IssuableDoc[],
    target: { kind: "central" as const, area: "emitter" as const },
    field: null,
  };
  if (!emitter) {
    out.add({
      ...base,
      status: "missing",
      message: `CNPJ, inscrição estadual, regime, RNTRC e endereço do emitente não foram cadastrados. ${CENTRAL_HINT}`,
    });
    return;
  }
  if (!isValidCnpj(emitter.cnpj) || !isValidRntrc(emitter.rntrc)) {
    out.add({
      ...base,
      status: "invalid",
      message: `O CNPJ ou o RNTRC do emitente não conferem. ${CENTRAL_HINT}`,
    });
    return;
  }
  out.add({
    ...base,
    status: "ok",
    message: `${emitter.legalName} · CNPJ ${formatTaxId(emitter.cnpj)}${
      emitter.municipality ? ` · ${emitter.municipality.name}/${emitter.municipality.uf}` : ""
    }`,
  });
}

function integrationMessage(name: string, integration: IntegrationSnapshot | null) {
  if (!integration) return { status: "missing" as const, text: `${name} não configurada.` };
  const env = integration.environment === "producao" ? "produção" : "homologação";
  if (!integration.credentialSet) {
    return { status: "missing" as const, text: `${name}: falta a credencial de ${env}.` };
  }
  if (integration.test && integration.test.ok === false) {
    const detail = integration.test.message ? ` (${integration.test.message})` : "";
    return {
      status: "invalid" as const,
      text: `${name}: o teste de conexão em ${env} falhou${detail}.`,
    };
  }
  if (!integration.ready) {
    return {
      status: "pending" as const,
      text: `${name}: falta um teste de conexão aprovado em ${env}.`,
    };
  }
  if (integration.status !== "active") {
    return { status: "pending" as const, text: `${name}: testada, mas ainda não foi ativada.` };
  }
  return { status: "ok" as const, text: `${name} ativa em ${env}.` };
}

function checkFocus(snapshot: ReadinessSnapshot, out: Collector) {
  const result = integrationMessage("Focus NF", snapshot.integrations.focus);
  out.add({
    id: "integracoes.focus",
    group: "integracoes",
    subject: GROUP_LABEL.integracoes,
    label: "Focus NF (CT-e e MDF-e)",
    status: result.status,
    message: result.status === "ok" ? result.text : `${result.text} ${CENTRAL_HINT}`,
    docs: ["cte", "mdfe"],
    target: { kind: "central", area: "focus" },
    field: null,
  });
}

export function ciotRouteOf(snapshot: ReadinessSnapshot): CiotRoute {
  if (snapshot.freight.requirements.ciot === false) return { mode: "not_required" };
  if (snapshot.freight.fleetType === "terceiro") {
    return {
      mode: "manual",
      ipef: true,
      reason:
        "Frete com terceiro: o CIOT é gerado pela instituição de pagamento (IPEF) e registrado aqui.",
    };
  }
  const antt = snapshot.integrations.antt;
  if (!antt) {
    return {
      mode: "manual",
      ipef: false,
      reason: "A integração com a ANTT não está configurada; registre o CIOT à mão.",
    };
  }
  const state = integrationMessage("Integração ANTT", antt);
  if (state.status !== "ok") {
    return { mode: "manual", ipef: false, reason: `${state.text} Registre o CIOT à mão.` };
  }
  if (antt.test?.eligible === false) {
    const reasons = (antt.test.reasons ?? []).filter(Boolean);
    return {
      mode: "manual",
      ipef: false,
      reason: `A empresa não pode gerar CIOT direto${
        reasons.length ? `: ${reasons.join("; ")}` : ""
      }. Registre o CIOT à mão.`,
    };
  }
  return { mode: "direct" };
}

function checkOperation(snapshot: ReadinessSnapshot, out: Collector) {
  const { freight } = snapshot;
  const base = { group: "operacao" as const, subject: GROUP_LABEL.operacao };
  const target = { kind: "freight" as const };
  const payment = (freight.paymentType ?? "").toUpperCase();
  out.field(
    {
      ...base,
      id: "operacao.paymentType",
      label: "Tipo de frete (tomador)",
      docs: ["cte"],
      target,
      field: "paymentType",
    },
    freight.paymentType,
    payment === "CIF" || payment === "FOB",
    {
      missing: "Informe CIF ou FOB: define quem é o tomador do CT-e.",
      invalid: "O tipo de frete precisa ser CIF ou FOB.",
      ok: payment === "CIF" ? "CIF: o remetente é o tomador." : "FOB: o destinatário é o tomador.",
    },
  );
  out.field(
    {
      ...base,
      id: "operacao.freightValue",
      label: "Valor do frete",
      docs: ["cte", "ciot"],
      target,
      field: "freightValue",
    },
    freight.freightValue,
    positive(freight.freightValue),
    {
      missing: "Informe o valor do frete.",
      invalid: "O valor do frete precisa ser maior que zero.",
    },
  );
  out.field(
    {
      ...base,
      id: "operacao.product",
      label: "Produto predominante",
      docs: ["cte", "mdfe"],
      target,
      field: "productId",
    },
    freight.productName,
    true,
    { missing: "Escolha o produto do frete; ele vai no CT-e e no MDF-e.", invalid: "" },
  );
  const tomador =
    payment === "FOB" ? snapshot.recipient : payment === "CIF" ? snapshot.sender : null;
  const partner = snapshot.billingPartner;
  if (tomador && partner && partner.taxId && tomador.taxId) {
    const same = normalizeTaxId(partner.taxId) === normalizeTaxId(tomador.taxId);
    out.add({
      ...base,
      id: "operacao.tomador",
      label: "Pagador do frete",
      status: same ? "ok" : "warning",
      message: same
        ? `O pagador do frete é o tomador (${partner.name ?? formatTaxId(partner.taxId)}).`
        : `O pagador cadastrado (${partner.name ?? formatTaxId(partner.taxId)}) não é o ${
            payment === "FOB" ? "destinatário" : "remetente"
          }; o CT-e sai com o ${payment === "FOB" ? "destinatário" : "remetente"} como tomador.`,
      docs: ["cte"],
      target,
      field: "paymentType",
    });
  }
}

function checkParty(
  party: PartySnapshot | null,
  kind: "sender" | "recipient",
  route: CiotRoute,
  out: Collector,
) {
  const group: ReadinessGroup = kind === "sender" ? "remetente" : "destinatario";
  const title = GROUP_LABEL[group];
  if (!party) {
    out.add({
      id: `${group}.cadastro`,
      group,
      subject: title,
      label: title,
      status: "missing",
      message: `O frete não tem ${kind === "sender" ? "remetente" : "destinatário"}.`,
      docs: ["cte", "mdfe", "ciot"],
      target: { kind: "freight" },
      field: kind === "sender" ? "senderId" : "recipientId",
    });
    return;
  }
  const subject = party.name ? `${title} · ${party.name}` : title;
  const target = { kind, id: party.id } as const;
  const base = (field: string, label: string, docs: IssuableDoc[]) => ({
    id: `${group}.${field}`,
    group,
    subject,
    label,
    docs,
    target,
    field,
  });
  const ciotDirect: IssuableDoc[] = route.mode === "direct" ? ["ciot"] : [];

  out.field(
    base("taxId", "CNPJ ou CPF", ["cte", ...(kind === "recipient" ? ciotDirect : [])]),
    party.taxId,
    isValidTaxId(party.taxId),
    {
      missing: "Informe o CNPJ ou o CPF.",
      invalid: "O CNPJ ou o CPF não confere (dígito verificador).",
      ok: formatTaxId(party.taxId),
    },
  );
  out.field(base("street", "Logradouro", ["cte"]), party.street, true, {
    missing: "Informe a rua ou avenida.",
    invalid: "",
  });
  out.field(base("number", "Número", ["cte"]), party.number, true, {
    missing: "Informe o número (ou S/N).",
    invalid: "",
  });
  out.field(base("district", "Bairro", ["cte"]), party.district, true, {
    missing: "Informe o bairro.",
    invalid: "",
  });

  const municipality = party.municipality;
  const ufMismatch =
    municipality !== null && !blank(party.state) && party.state!.toUpperCase() !== municipality.uf;
  if (blank(party.city) && !municipality) {
    out.add({
      ...base("city", "Município (IBGE)", ["cte", "mdfe", ...ciotDirect]),
      status: "missing",
      message: "Informe a cidade e a UF.",
    });
  } else if (!municipality) {
    out.add({
      ...base("city", "Município (IBGE)", ["cte", "mdfe", ...ciotDirect]),
      status: "invalid",
      message: `"${party.city ?? ""}${party.state ? `/${party.state}` : ""}" não foi encontrado na tabela do IBGE. Escolha o município na lista.`,
    });
  } else if (ufMismatch) {
    out.add({
      ...base("city", "Município (IBGE)", ["cte", "mdfe", ...ciotDirect]),
      status: "invalid",
      message: `A UF do cadastro (${party.state}) não é a do município ${municipality.name}/${municipality.uf}.`,
    });
  } else {
    out.add({
      ...base("city", "Município (IBGE)", ["cte", "mdfe", ...ciotDirect]),
      status: "ok",
      message: `${municipality.name}/${municipality.uf} · código ${municipality.code}`,
    });
  }

  if (blank(party.postalCode)) {
    out.add({
      ...base("postalCode", "CEP", route.mode === "direct" ? ciotDirect : ["cte"]),
      status: route.mode === "direct" ? "missing" : "warning",
      message:
        route.mode === "direct"
          ? "Informe o CEP: o CIOT direto usa o CEP de origem e de destino."
          : "Sem CEP. O CT-e sai sem ele, mas vale completar o cadastro.",
    });
  } else {
    out.field(
      base("postalCode", "CEP", ["cte", ...ciotDirect]),
      party.postalCode,
      isValidPostalCode(party.postalCode),
      {
        missing: "",
        invalid: "O CEP precisa ter 8 dígitos.",
      },
    );
  }

  if (blank(party.stateRegistration)) {
    out.add({
      ...base("stateRegistration", "Inscrição estadual", ["cte"]),
      status: "warning",
      message:
        "Sem inscrição estadual: no CT-e a parte vai como não contribuinte. Se for isenta, informe ISENTO.",
    });
  } else {
    out.add({
      ...base("stateRegistration", "Inscrição estadual", ["cte"]),
      status: "ok",
      message: party.stateRegistration === "ISENTO" ? "Isenta." : party.stateRegistration!,
    });
  }
}

function checkDriver(snapshot: ReadinessSnapshot, out: Collector) {
  const driver = snapshot.driver;
  if (!driver) {
    out.add({
      id: "motorista.cadastro",
      group: "motorista",
      subject: GROUP_LABEL.motorista,
      label: "Motorista",
      status: "missing",
      message: "O frete não tem motorista.",
      docs: ["mdfe", "ciot"],
      target: { kind: "freight" },
      field: "driverId",
    });
    return;
  }
  out.field(
    {
      id: "motorista.cpf",
      group: "motorista",
      subject: driver.name ? `${GROUP_LABEL.motorista} · ${driver.name}` : GROUP_LABEL.motorista,
      label: "CPF",
      docs: ["mdfe"],
      target: { kind: "driver", id: driver.id },
      field: "cpf",
    },
    driver.cpf,
    isValidCpf(driver.cpf),
    {
      missing: "Informe o CPF do motorista: ele vai no MDF-e.",
      invalid: "O CPF do motorista não confere (dígito verificador).",
      ok: formatTaxId(driver.cpf),
    },
  );
}

function checkOwner(
  unit: UnitSnapshot,
  unitKind: "vehicle" | "trailer",
  subject: string,
  out: Collector,
) {
  if (unit.ownership !== "terceiro") return;
  const target = {
    kind: "owner" as const,
    unitKind,
    unitId: unit.id,
    ownerId: unit.owner?.id ?? null,
  };
  const prefix = `${unitKind}:${unit.id}.owner`;
  const ownerSubject = `${GROUP_LABEL.proprietario} · ${subject}`;
  const owner = unit.owner;
  if (!owner) {
    out.add({
      id: prefix,
      group: "proprietario",
      subject: ownerSubject,
      label: "Proprietário do veículo",
      status: "missing",
      message:
        "Veículo de terceiro: informe o proprietário (CPF ou CNPJ, RNTRC, nome e UF). Ele vai no MDF-e.",
      docs: ["mdfe"],
      target,
      field: "ownerId",
    });
    return;
  }
  const base = (field: string, label: string) => ({
    id: `${prefix}.${field}`,
    group: "proprietario" as const,
    subject: owner.name ? `${ownerSubject} · ${owner.name}` : ownerSubject,
    label,
    docs: ["mdfe"] as IssuableDoc[],
    target,
    field,
  });
  out.field(base("taxId", "CPF ou CNPJ"), owner.taxId, isValidTaxId(owner.taxId), {
    missing: "Informe o CPF ou o CNPJ do proprietário.",
    invalid: "O CPF ou o CNPJ do proprietário não confere.",
    ok: formatTaxId(owner.taxId),
  });
  out.field(
    base("rntrc", "RNTRC"),
    owner.rntrc,
    isValidRntrc(owner.rntrc) && rntrcForCte(owner.rntrc).length === 8,
    {
      missing: "Informe o RNTRC do proprietário.",
      invalid: "O RNTRC precisa ter 8 dígitos (ou 9, começando com zero).",
    },
  );
  out.field(base("uf", "UF"), owner.uf, isUf(owner.uf), {
    missing: "Informe a UF do proprietário.",
    invalid: "UF inválida.",
  });
  out.field(
    base("ownerKind", "Tipo de proprietário"),
    owner.ownerKind,
    isOwnerKind(owner.ownerKind),
    {
      missing: "Informe se é TAC agregado, TAC independente ou outros.",
      invalid: "Tipo de proprietário inválido.",
    },
  );
}

function checkUnit(
  unit: UnitSnapshot,
  unitKind: "vehicle" | "trailer",
  route: CiotRoute,
  out: Collector,
) {
  const group: ReadinessGroup = unitKind === "vehicle" ? "veiculo" : "carreta";
  const subject = `${GROUP_LABEL[group]} ${plateLabel(unit)}`;
  const target = { kind: unitKind, id: unit.id } as const;
  const base = (field: string, label: string, docs: IssuableDoc[]) => ({
    id: `${unitKind}:${unit.id}.${field}`,
    group,
    subject,
    label,
    docs,
    target,
    field,
  });

  out.field(base("plate", "Placa", ["mdfe", "ciot"]), unit.plate, isValidPlate(unit.plate), {
    missing: "Informe a placa.",
    invalid: "A placa precisa estar no padrão antigo (ABC1234) ou Mercosul (ABC1D23).",
  });
  if (!blank(unit.renavam) && !isValidRenavam(unit.renavam)) {
    out.add({
      ...base("renavam", "RENAVAM", ["mdfe"]),
      status: "warning",
      message: "O RENAVAM não confere (dígito verificador); o MDF-e sai sem ele.",
    });
  }
  out.field(base("tareKg", "Tara (kg)", ["mdfe"]), unit.tareKg, positive(unit.tareKg), {
    missing: "Informe a tara em kg.",
    invalid: "A tara precisa ser maior que zero.",
    ok: `${unit.tareKg} kg`,
  });
  if (unitKind === "trailer") {
    out.field(
      base("capacityKg", "Capacidade (kg)", ["mdfe"]),
      unit.capacityKg,
      positive(unit.capacityKg),
      {
        missing: "Informe a capacidade em kg; o MDF-e exige para carretas.",
        invalid: "A capacidade precisa ser maior que zero.",
        ok: `${unit.capacityKg} kg`,
      },
    );
  } else {
    out.field(
      base("wheelType", "Tipo de rodado", ["mdfe"]),
      unit.wheelType,
      isWheelType(unit.wheelType),
      {
        missing: "Escolha o tipo de rodado (truck, toco, cavalo mecânico…).",
        invalid: "Tipo de rodado inválido.",
        ok: labelOf(WHEEL_TYPES, unit.wheelType) ?? undefined,
      },
    );
  }
  out.field(
    base("bodyType", "Tipo de carroceria", ["mdfe"]),
    unit.bodyType,
    isBodyType(unit.bodyType),
    {
      missing: "Escolha o tipo de carroceria.",
      invalid: "Tipo de carroceria inválido.",
      ok: labelOf(BODY_TYPES, unit.bodyType) ?? undefined,
    },
  );
  out.field(
    base("licenseUf", "UF de licenciamento", ["mdfe"]),
    unit.licenseUf,
    isUf(unit.licenseUf),
    {
      missing: "Informe a UF de licenciamento.",
      invalid: "UF inválida.",
    },
  );
  if (route.mode === "direct") {
    const min = unitKind === "vehicle" ? 2 : 1;
    const axles = unit.axles;
    out.field(
      base("axles", "Eixos", ["ciot"]),
      axles,
      typeof axles === "number" && axles >= min && axles <= 4,
      {
        missing: "Informe a quantidade de eixos; o CIOT direto exige.",
        invalid:
          unitKind === "vehicle"
            ? "Para a ANTT, o veículo trator tem de 2 a 4 eixos."
            : "Para a ANTT, a carreta tem de 1 a 4 eixos.",
        ok: `${axles} eixos`,
      },
    );
  }
  checkOwner(unit, unitKind, subject, out);
}

function checkVehicles(snapshot: ReadinessSnapshot, route: CiotRoute, out: Collector) {
  if (!snapshot.vehicle) {
    out.add({
      id: "veiculo.cadastro",
      group: "veiculo",
      subject: GROUP_LABEL.veiculo,
      label: "Veículo",
      status: "missing",
      message: "O frete não tem veículo.",
      docs: ["mdfe", "ciot"],
      target: { kind: "freight" },
      field: "vehicleId",
    });
  } else {
    checkUnit(snapshot.vehicle, "vehicle", route, out);
  }
  for (const trailer of snapshot.trailers) checkUnit(trailer, "trailer", route, out);
}

function requiredDocs(snapshot: ReadinessSnapshot): Set<IssuableDoc> {
  const required = new Set<IssuableDoc>();
  for (const doc of ISSUABLE_DOCS) {
    if (snapshot.freight.requirements[doc] !== false) required.add(doc);
  }
  return required;
}

export function evaluateReadiness(snapshot: ReadinessSnapshot): ReadinessReport {
  const route = ciotRouteOf(snapshot);
  const out = new Collector();
  checkSequence(snapshot, out);
  checkEmitter(snapshot, out);
  checkFocus(snapshot, out);
  checkOperation(snapshot, out);
  checkParty(snapshot.sender, "sender", route, out);
  checkParty(snapshot.recipient, "recipient", route, out);
  checkDriver(snapshot, out);
  checkVehicles(snapshot, route, out);

  // So conta o documento exigido no frete; e o CIOT so pede cadastro na rota direta (o registro
  // manual, pela IPEF ou a mao, nao depende destes dados).
  const required = requiredDocs(snapshot);
  const relevant = (doc: IssuableDoc) =>
    required.has(doc) && (doc !== "ciot" || route.mode === "direct");
  const items: ReadinessItem[] = [];
  for (const draft of out.drafts) {
    const docs = draft.docs.filter(relevant);
    if (docs.length === 0) continue;
    items.push({ ...draft, docs, blocking: BLOCKING.has(draft.status) });
  }

  const docs = {} as Record<IssuableDoc, DocReadiness>;
  for (const doc of ISSUABLE_DOCS) {
    const blockers = items.filter((item) => item.blocking && item.docs.includes(doc));
    docs[doc] = {
      required: required.has(doc),
      canIssue: required.has(doc) && blockers.length === 0,
      blockers,
    };
  }

  const counts: Record<ReadinessStatus, number> = {
    ok: 0,
    missing: 0,
    invalid: 0,
    pending: 0,
    warning: 0,
  };
  for (const item of items) counts[item.status] += 1;
  return { items, docs, ciotRoute: route, counts };
}

/** Itens que o cadastro resolve (falta ou invalido), sem a ordem dos documentos nem integracoes. */
export function cadastroIssues(report: ReadinessReport) {
  return report.items.filter(
    (item) =>
      (item.status === "missing" || item.status === "invalid") && item.group !== "sequencia",
  );
}

export class ReadinessBlockedError extends Error {
  readonly doc: IssuableDoc;
  readonly blockers: ReadinessItem[];

  constructor(doc: IssuableDoc, blockers: ReadinessItem[]) {
    super(readinessBlockMessage(doc, blockers));
    this.name = "ReadinessBlockedError";
    this.doc = doc;
    this.blockers = blockers;
  }
}

export function readinessBlockMessage(doc: IssuableDoc, blockers: readonly ReadinessItem[]) {
  const label = ISSUABLE_LABEL[doc];
  if (blockers.length === 0) return `${label} liberado para emissão.`;
  const names = blockers.slice(0, 3).map((item) => `${item.label} (${item.subject})`);
  const more = blockers.length > 3 ? ` e mais ${blockers.length - 3}` : "";
  return `Não dá para emitir o ${label}: ${names.join(", ")}${more}. Corrija no checklist de documentação.`;
}

/** A emissao chama antes de enviar (demanda 07: pendencia impeditiva nao vai para a Sefaz). */
export function assertCanIssue(report: ReadinessReport, doc: IssuableDoc) {
  const state = report.docs[doc];
  if (!state.required) throw new Error(`Este frete não exige ${ISSUABLE_LABEL[doc]}.`);
  if (doc === "ciot" && report.ciotRoute.mode !== "direct") {
    throw new Error(
      report.ciotRoute.mode === "manual" ? report.ciotRoute.reason : "Este frete não exige CIOT.",
    );
  }
  if (!state.canIssue) throw new ReadinessBlockedError(doc, state.blockers);
}
