import { nfeKey } from "../../scripts/smartflow-e2e/nfe-fixture.mjs";
import type { DocumentContext, StoredDraft } from "@/modules/smartflow-docs/domain/documentDraft";

// Frete de teste do CT-e (Onda 4), usado pelos testes do dominio e do servidor.

export const NOW = new Date("2026-12-30T15:20:05Z");
export const FOCUS = "https://homologacao.focusnfe.com.br";

export function context(): DocumentContext {
  const k1 = nfeKey({ uf: "28", taxId: "11222333000181", number: 1 });
  const k2 = nfeKey({ uf: "28", taxId: "11222333000181", number: 2 });
  return {
    freight: {
      id: "f1",
      fleetType: "propria",
      lifecycleStatus: "active",
      paymentType: "CIF",
      freightValue: 4500,
      productName: null,
      requirements: { nfe: true, cte: true, ciot: false, mdfe: true, motorista: true },
      streams: { nfe: "aprovada", cte: "pendente", mdfe: "pendente" },
    },
    emitter: {
      cnpj: "14725836000168",
      legalName: "Transportes Teste Ltda",
      stateRegistration: "123456789",
      taxRegime: "3",
      rntrc: "012345678",
      street: "Rua A",
      number: "10",
      district: "Centro",
      postalCode: "49000-000",
      municipality: { code: "2800308", name: "Aracaju", uf: "SE", by: "code" },
    },
    integrations: {
      focus: {
        status: "active",
        environment: "homologacao",
        credentialSet: true,
        test: { ok: true },
        ready: true,
      },
      antt: null,
    },
    sender: {
      kind: "sender",
      id: "s1",
      name: "Fazenda Boa Vista",
      taxId: "11.222.333/0001-81",
      stateRegistration: "271234567",
      street: "Rodovia SE-100",
      number: "S/N",
      complement: null,
      district: "Zona Rural",
      postalCode: "49100-000",
      city: "São Cristóvão",
      state: "SE",
      phone: "(79) 3333-1111",
      municipality: { code: "2806701", name: "São Cristóvão", uf: "SE", by: "name" },
    },
    recipient: {
      kind: "recipient",
      id: "r1",
      name: "Armazém Central",
      taxId: "12ABC34501DE35",
      stateRegistration: "ISENTO",
      street: null,
      number: "200",
      complement: null,
      district: "Industrial",
      postalCode: "40000000",
      city: "Salvador",
      state: "BA",
      phone: null,
      municipality: { code: "2927408", name: "Salvador", uf: "BA", by: "code" },
    },
    billingPartner: { id: "b1", name: "Cooperativa Pagadora", taxId: "11444777000161" },
    driver: { id: "d1", name: "João", cpf: "12345678909", cnh: "1", ownership: "propria" },
    vehicle: null,
    trailers: [],
    operation: {
      originUf: "SE",
      destinationUf: "BA",
      taxRate: 12,
      taxRuleSource: "rota",
      paymentTermDays: 30,
      startedAt: null,
      loadedAt: null,
      active: true,
    },
    nfes: [
      {
        id: "n1",
        status: "aprovada",
        accessKey: k1,
        number: "1",
        series: "1",
        nfe: {
          source: "xml",
          totals: { value: 18000.25 },
          volumes: { grossKg: 30000 },
          items: { count: 1, main: { description: "CALCARIO", value: 18000.25 } },
        },
      },
      {
        id: "n2",
        status: "aprovada",
        accessKey: k2,
        number: "2",
        series: "1",
        nfe: {
          source: "xml",
          totals: { value: 2000 },
          volumes: { grossKg: 2000.5 },
          items: { count: 1, main: { description: "GESSO", value: 2000 } },
        },
      },
    ],
    documents: [],
    drafts: {},
    editable: { cte: true, ciot: true, mdfe: true },
  };
}

export function manual(value: StoredDraft[string]["value"], by = "Operadora Emissora") {
  return { value, origin: "manual" as const, by: "u1", byLabel: by, at: "2026-12-30T12:00:00Z" };
}

export function override(
  value: StoredDraft[string]["value"],
  autoValue: StoredDraft[string]["value"],
) {
  return { ...manual(value), origin: "override" as const, autoValue };
}

/** Contexto pronto: so falta o logradouro do destinatario, digitado no rascunho. */
export function ready(): DocumentContext {
  const ctx = context();
  ctx.drafts.cte = { "destinatario.logradouro": manual("Av. Portuaria") };
  return ctx;
}
