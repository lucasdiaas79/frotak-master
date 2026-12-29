import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  MANUAL_TARGET_OPTIONS,
  currentWorkflowRank,
  legacyManualMoveStatus,
  manualMoveErrorMessage,
  manualMoveRequirements,
  manualTargetByCode,
  manualTargetMacroStage,
  manualTargetsForMacroStage,
  nextDriverStepTarget,
} from "@/modules/fleet-core/domain/freightKanban";
import {
  FREIGHT_MACRO_STAGES,
  FREIGHT_STAGE_ORDER,
  freightMacroStageById,
  freightMacroStagesFor,
  freightStageById,
  macroStageFromFreightStage,
  macroStageOfVehicle,
  macroStageReachedDocumentation,
} from "@/modules/fleet-core/domain/freightWorkflow";
import {
  advanceFreightStage,
  freightCreationErrorMessage,
} from "@/modules/fleet-core/application/freightOperations";
import type { FreightDocument, Vehicle, VehicleFreightStage, VehicleStatus } from "@/lib/types";

const FREIGHT = "f-1";

const vehicle = (freightStage: VehicleFreightStage, status: VehicleStatus) =>
  ({ id: "v1", currentFreightId: FREIGHT, freightStage, status }) as Vehicle;

const doc = (kind: FreightDocument["kind"], status = "anexado", freightId = FREIGHT) =>
  ({ id: `${kind}-${status}`, vehicleId: "v1", freightId, kind, status }) as FreightDocument;

test("tabela de microetapas igual à da migration 202611300001", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const sql = readFileSync(
    resolve(root, "supabase/migrations/202611300001_freight_workflow_corrections.sql"),
    "utf8",
  );
  const rows = [...sql.matchAll(/\('([A-Z_]+)', '([A-Z_]+)', '([a-z-]+)', (\d+), '[^']+'\)/g)].map(
    (match) => ({
      code: match[1],
      freightStage: match[2],
      status: match[3],
      rank: Number(match[4]),
    }),
  );
  assert.deepEqual(
    rows,
    MANUAL_TARGET_OPTIONS.map(({ code, freightStage, status, rank }) => ({
      code,
      freightStage,
      status,
      rank,
    })),
  );
});

test("posição no fluxo espelha o banco", () => {
  assert.equal(currentWorkflowRank(vehicle("DISPONIVEL", "aguardando-motorista")), 0);
  assert.equal(currentWorkflowRank(vehicle("EM_ROTA_CARREGAR", "rota-carregar")), 1);
  assert.equal(currentWorkflowRank(vehicle("EM_ROTA_CARREGAR", "parado-aguardando-carga")), 2);
  assert.equal(currentWorkflowRank(vehicle("ENTREGA_FINALIZADA", "parado-aguardando-comando")), 9);
  assert.equal(currentWorkflowRank(vehicle("ENTREGA_FINALIZADA", "rota-retornando")), 10);
});

test("avançar manualmente exige a nota, e nota reprovada não conta", () => {
  const atOrigin = vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga");
  const review = manualTargetByCode("INVOICE_REVIEW");
  assert.deepEqual(manualMoveRequirements(atOrigin, review, []).missingDocuments, ["nota_fiscal"]);
  assert.deepEqual(
    manualMoveRequirements(atOrigin, review, [doc("nota_fiscal", "rejeitado")]).missingDocuments,
    ["nota_fiscal"],
  );
  assert.deepEqual(
    manualMoveRequirements(atOrigin, review, [doc("nota_fiscal", "em-conferencia", "outro")])
      .missingDocuments,
    ["nota_fiscal"],
    "nota de outro frete não vale",
  );
  assert.deepEqual(
    manualMoveRequirements(atOrigin, review, [doc("nota_fiscal", "em-conferencia")])
      .missingDocuments,
    [],
  );
});

test("CT-e só depois da nota aprovada", () => {
  const atOrigin = vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga");
  const approved = manualTargetByCode("INVOICE_APPROVED");
  const inReview = manualMoveRequirements(atOrigin, approved, [
    doc("nota_fiscal", "em-conferencia"),
  ]);
  assert.equal(inReview.invoiceApprovalRequired, true);
  assert.equal(
    manualMoveRequirements(atOrigin, approved, [doc("nota_fiscal", "aprovado")])
      .invoiceApprovalRequired,
    false,
  );

  const waitingCte = vehicle("NOTA_APROVADA_AG_CTE", "aguardando-cte");
  const delivery = manualTargetByCode("DELIVERY_ROUTE");
  const requirements = manualMoveRequirements(waitingCte, delivery, [
    doc("nota_fiscal", "aprovado"),
  ]);
  assert.deepEqual(requirements.missingDocuments, ["cte_mdfe"]);
  assert.deepEqual(
    manualMoveRequirements(waitingCte, delivery, [doc("nota_fiscal", "aprovado"), doc("cte")])
      .missingDocuments,
    [],
  );
});

test("concluir descarga pede canhoto e toneladas; voltar etapa não exige documento", () => {
  const atDestination = vehicle("ENTREGUE_AG_FINALIZACAO", "parado-descarregando");
  const completed = manualTargetByCode("DELIVERY_COMPLETED");
  const base = [doc("nota_fiscal", "aprovado"), doc("cte_mdfe")];
  const missing = manualMoveRequirements(atDestination, completed, base);
  assert.deepEqual(missing.missingDocuments, ["comprovante_descarga"]);
  assert.equal(missing.unloadedTonsRequired, true);
  assert.deepEqual(
    manualMoveRequirements(atDestination, completed, [...base, doc("canhoto")]).missingDocuments,
    [],
  );

  const back = manualMoveRequirements(atDestination, manualTargetByCode("DELIVERY_ROUTE"), []);
  assert.equal(back.backward, true);
  assert.deepEqual(back.missingDocuments, []);
  assert.equal(back.unloadedTonsRequired, false);
});

test("próximo passo do motorista registrado pela Central", () => {
  assert.equal(
    nextDriverStepTarget(vehicle("DISPONIVEL", "aguardando-motorista"))?.code,
    "LOADING_ROUTE",
  );
  assert.equal(
    nextDriverStepTarget(vehicle("CTE_GERADA_AG_CONFIRMACAO_MOTORISTA", "aguardando-confirmacao"))
      ?.code,
    "DELIVERY_ROUTE",
  );
  assert.equal(
    nextDriverStepTarget(vehicle("ENTREGUE_AG_FINALIZACAO", "parado-descarregando"))?.code,
    "DELIVERY_COMPLETED",
  );
  // Nota, aprovação e CT-e são ações da Central, com botão próprio.
  assert.equal(nextDriverStepTarget(vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga")), null);
  assert.equal(nextDriverStepTarget(vehicle("NOTA_APROVADA_AG_CTE", "aguardando-cte")), null);
  // Depois da descarga quem decide é a Central (retorno ou novo frete).
  assert.equal(
    nextDriverStepTarget(vehicle("ENTREGA_FINALIZADA", "parado-aguardando-comando")),
    null,
  );
  assert.equal(
    nextDriverStepTarget({ freightStage: "DISPONIVEL", status: "disponivel-patio" } as Vehicle),
    null,
    "sem frete não há passo",
  );
});

test("mensagens do banco viram texto para o operador", () => {
  assert.equal(
    manualMoveErrorMessage("MANUAL_MOVE_CTE_REQUIRED"),
    "Anexe o CT-e/MDF-e deste frete antes de avançar.",
  );
  assert.equal(manualMoveErrorMessage("outra falha"), "outra falha");
  // Erro do Supabase chega como objeto com message, não como Error.
  assert.equal(
    freightCreationErrorMessage({ message: "FREIGHT_VEHICLE_BUSY", code: "P0001" }),
    "Este veículo já tem um frete ativo. Encerre-o ou use o tiro longo para adicionar fretes.",
  );
  assert.equal(
    freightCreationErrorMessage(new Error("FREIGHT_FIXED_VALUE_REQUIRED")),
    "Informe o valor do frete.",
  );
  assert.equal(freightCreationErrorMessage(new Error("timeout")), null);
});

test("descarga concluída aguarda comando da Central, sem marcar retorno", async () => {
  assert.equal(freightStageById("ENTREGA_FINALIZADA").legacyStatus, "parado-aguardando-comando");
  const calls: Array<[string, VehicleStatus, VehicleFreightStage | undefined]> = [];
  await advanceFreightStage({
    demand: {
      id: "v1",
      code: "FRT",
      stage: { id: "ENTREGUE_AG_FINALIZACAO" },
      status: "parado-descarregando",
      city: "",
      state: "",
      documents: {},
    },
    setVehicleStatus: async (id, status, stage) => {
      calls.push([id, status, stage]);
    },
  });
  assert.deepEqual(calls, [["v1", "parado-aguardando-comando", "ENTREGA_FINALIZADA"]]);
});

test("banco sem a função nova avança pelo caminho antigo com o motivo no evento", () => {
  assert.deepEqual(
    legacyManualMoveStatus({
      targetCode: "DELIVERY_COMPLETED",
      reason: " Destinatário confirmou ",
      informationSource: "destinatario",
      unloadedTons: 30,
    }),
    {
      status: "parado-aguardando-comando",
      freightStage: "ENTREGA_FINALIZADA",
      description:
        "Etapa ajustada pela expedição: Descarga concluída, aguardando comando. Motivo: Destinatário confirmou (fonte: destinatario). Toneladas informadas: 30.",
    },
  );
});

test("quadro clássico continua igual sem o SmartFlow", () => {
  assert.equal(freightMacroStagesFor(), FREIGHT_MACRO_STAGES);
  assert.equal(freightMacroStagesFor("classic"), FREIGHT_MACRO_STAGES);
  assert.equal(freightMacroStageById("AGUARDANDO_CTE").label, "Aguardando CT-e/MDF-e");
  assert.equal(macroStageFromFreightStage("AGUARDANDO_NOTA"), "INDO_CARREGAR");
  assert.equal(manualTargetMacroStage(manualTargetByCode("WAITING_INVOICE")!), "INDO_CARREGAR");
  assert.ok(
    manualTargetsForMacroStage("INDO_CARREGAR").some((target) => target.code === "WAITING_INVOICE"),
  );
});

test("perfil Documentação: carregado aguardando nota já entra na coluna Documentação", () => {
  const stages = freightMacroStagesFor("documentation");
  assert.deepEqual(
    stages.map((stage) => stage.id),
    FREIGHT_MACRO_STAGES.map((stage) => stage.id),
    "mesmas colunas, na mesma ordem",
  );
  const documentation = freightMacroStageById("AGUARDANDO_CTE", "documentation");
  assert.equal(documentation.label, "Documentação");
  assert.equal(documentation.shortLabel, "Documentação");
  assert.match(documentation.description, /NF-e, CT-e, CIOT, MDF-e/);

  assert.equal(macroStageFromFreightStage("AGUARDANDO_NOTA", "documentation"), "AGUARDANDO_CTE");
  assert.equal(macroStageFromFreightStage("EM_ROTA_CARREGAR", "documentation"), "INDO_CARREGAR");
  // Só a etapa da nota muda de coluna; as outras ficam onde estavam.
  for (const stage of FREIGHT_STAGE_ORDER) {
    if (stage === "AGUARDANDO_NOTA") continue;
    assert.equal(
      macroStageFromFreightStage(stage, "documentation"),
      macroStageFromFreightStage(stage),
      stage,
    );
  }
  assert.equal(
    macroStageOfVehicle(vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga"), "documentation"),
    "AGUARDANDO_CTE",
  );
  assert.equal(
    macroStageOfVehicle(vehicle("AGUARDANDO_NOTA", "parado-aguardando-carga")),
    "INDO_CARREGAR",
  );
});

test("perfil Documentação: cada destino manual cai em uma coluna só", () => {
  const codesOf = (stage: Parameters<typeof manualTargetsForMacroStage>[0]) =>
    manualTargetsForMacroStage(stage, "documentation").map((target) => target.code);
  assert.ok(codesOf("AGUARDANDO_CTE").includes("WAITING_INVOICE"));
  assert.ok(!codesOf("INDO_CARREGAR").includes("WAITING_INVOICE"));
  assert.deepEqual(manualTargetsForMacroStage("DISPONIVEIS", "documentation"), []);
  for (const profile of ["classic", "documentation"] as const) {
    const placed = FREIGHT_MACRO_STAGES.flatMap((stage) =>
      manualTargetsForMacroStage(stage.id, profile).map((target) => target.code),
    );
    assert.deepEqual(
      [...placed].sort(),
      MANUAL_TARGET_OPTIONS.map((target) => target.code).sort(),
      profile,
    );
  }
});

test("o microstatus documental só vale da coluna Documentação em diante", () => {
  const reached = FREIGHT_MACRO_STAGES.filter((stage) =>
    macroStageReachedDocumentation(stage.id),
  ).map((stage) => stage.id);
  assert.deepEqual(reached, ["AGUARDANDO_CTE", "EM_ROTA_ENTREGA", "ROTA_FINALIZADA"]);
  assert.equal(macroStageReachedDocumentation("INDO_CARREGAR"), false);
  assert.equal(macroStageReachedDocumentation("DISPONIVEIS"), false);
});

test("o banco do SmartFlow começa a Documentação nas mesmas etapas da tela (D27)", () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  const sql = readFileSync(
    resolve(root, "supabase/migrations/202612280002_smartflow_documents_base.sql"),
    "utf8",
  );
  const start = sql.indexOf("function private.smartflow_doc_stage_started");
  assert.ok(start >= 0, "funcao smartflow_doc_stage_started nao encontrada na migration");
  const body = sql.slice(start, sql.indexOf("$$;", start));
  const database = [...body.matchAll(/'([A-Z_]+)'/g)].map((match) => match[1]);
  const screen = FREIGHT_STAGE_ORDER.filter((stage) =>
    macroStageReachedDocumentation(macroStageFromFreightStage(stage, "documentation")),
  );
  assert.deepEqual(database, screen);
  assert.ok(!database.includes("EM_ROTA_CARREGAR") && !database.includes("DISPONIVEL"));
});
