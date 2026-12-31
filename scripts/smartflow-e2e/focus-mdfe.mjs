// Simulador do MDF-e da Focus NF para a E2E da Onda 6 (demandas 30 a 36). Segue a API v2 descrita em
// docs/smartflow/pesquisa: POST /v2/mdfe?ref= responde 202 e a SEFAZ decide depois; GET
// /v2/mdfe/REF devolve a situacao; DELETE cancela; POST /v2/mdfe/REF/encerrar encerra com
// {data, sigla_uf, nome_municipio}. O aviso usa os ganchos cadastrados em /v2/hooks com o evento
// "mdfe" (focus-cte.mjs guarda os ganchos). Os arquivos (XML, DAMDFE, XML do cancelamento e do
// encerramento) ficam em /<amb>/arquivos/.
//
// Como a SEFAZ, recusa outro MDF-e autorizado e nao encerrado com a mesma placa e a mesma UF de fim
// (rejeicao 611) e o encerramento com data antes da autorizacao (615).
//
// Controle para o cenario (sem token): POST /__control/mdfe {emit, cancel, close, delayMs, webhook,
// redeliver, clear, external, closeExternal} e GET /__control/mdfe (estado e avisos entregues).
// external {plate, ufFim, cnpj} registra um MDF-e autorizado por outro sistema (so a SEFAZ conhece);
// closeExternal encerra esse MDF-e, como o cliente faria no outro sistema. O reset geral
// (/__control/reset) tambem limpa o MDF-e.
//   emit: autorizar (padrao) | rejeitar | recusar_envio | limite | sem_resposta_autoriza | nao_chegou
//   cancel: cancelar (padrao) | recusar | sem_resposta_cancela
//   close: encerrar (padrao) | recusar | sem_resposta_encerra
//   webhook: normal (padrao) | sem_ref | desligado
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { logDir } from "./config.mjs";
import { focusHooks } from "./focus-cte.mjs";
import { nfeKey } from "./nfe-fixture.mjs";

export const focusMdfeLog = path.join(logDir, "simulador-focus-mdfe.jsonl");

const REQUIRED = [
  "emitente",
  "data_emissao",
  "uf_inicio",
  "uf_fim",
  "cnpj_emitente",
  "inscricao_estadual_emitente",
  "codigo_municipio_emitente",
  "valor_total_carga",
  "codigo_unidade_medida_peso_bruto",
  "peso_bruto",
];

function fresh() {
  return {
    queue: { emit: [], cancel: [], close: [] },
    delayMs: 1200,
    webhook: "normal",
    mdfes: new Map(),
    deliveries: [],
    number: 0,
  };
}

let state = fresh();

function log(entry) {
  fs.mkdirSync(logDir, { recursive: true });
  fs.appendFileSync(focusMdfeLog, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function nextOutcome(kind, fallback) {
  return state.queue[kind].shift() ?? fallback;
}

function prefix(environment) {
  return environment === "producao" ? "/prd" : "/hml";
}

/** Corpo da consulta (igual ao do aviso). */
function consultBody(mdfe, { withRef = true } = {}) {
  const base = {
    ...(withRef ? { ref: mdfe.ref } : {}),
    status: mdfe.status,
    status_sefaz: mdfe.statusSefaz ?? undefined,
    mensagem_sefaz: mdfe.mensagemSefaz ?? undefined,
    serie: mdfe.serie,
    modelo: "58",
    cnpj_emitente: mdfe.cnpj,
  };
  if (mdfe.chave) {
    base.chave = `MDFe${mdfe.chave}`;
    base.numero = mdfe.numero;
  }
  if (["autorizado", "cancelado", "encerrado", "erro_cancelamento", "erro_encerramento"].includes(mdfe.status)) {
    base.caminho_xml = `${prefix(mdfe.environment)}/arquivos/${mdfe.ref}.xml`;
    base.caminho_damdfe = `${prefix(mdfe.environment)}/arquivos/${mdfe.ref}.pdf`;
    base.protocolo = mdfe.protocolo;
  }
  if (mdfe.status === "cancelado") {
    base.caminho_xml_cancelamento = `${prefix(mdfe.environment)}/arquivos/${mdfe.ref}-can.xml`;
  }
  if (mdfe.status === "encerrado") {
    base.caminho_xml_encerramento = `${prefix(mdfe.environment)}/arquivos/${mdfe.ref}-enc.xml`;
  }
  if (mdfe.status === "erro_autorizacao") {
    base.erros = [{ codigo: mdfe.statusSefaz, mensagem: mdfe.mensagemSefaz }];
  }
  return JSON.parse(JSON.stringify(base));
}

function deliver(mdfe) {
  if (state.webhook === "desligado") return;
  const hooks = focusHooks().filter(
    (hook) =>
      hook.event === "mdfe" &&
      hook.environment === mdfe.environment &&
      hook.token === mdfe.token &&
      hook.cnpj === mdfe.cnpj,
  );
  for (const hook of hooks) {
    const target = new URL(hook.url);
    const body = JSON.stringify(consultBody(mdfe, { withRef: state.webhook !== "sem_ref" }));
    // *.localhost: a conexao vai para 127.0.0.1 e o Host leva o cliente (como o DNS faria).
    const request = http.request(
      {
        host: "127.0.0.1",
        port: Number(target.port || 80),
        path: `${target.pathname}${target.search}`,
        method: "POST",
        headers: {
          Host: target.host,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          [hook.authorization_header]: hook.authorization,
        },
      },
      (response) => {
        let raw = "";
        response.on("data", (chunk) => (raw += chunk));
        response.on("end", () => {
          const entry = {
            hook: hook.id,
            ref: mdfe.ref,
            status: mdfe.status,
            http: response.statusCode,
            answer: raw.slice(0, 300),
            withRef: state.webhook !== "sem_ref",
          };
          state.deliveries.push({ at: new Date().toISOString(), ...entry });
          log({ kind: "aviso", ...entry });
        });
      },
    );
    request.on("error", (error) => {
      state.deliveries.push({ at: new Date().toISOString(), hook: hook.id, ref: mdfe.ref, error: error.message });
    });
    request.end(body);
  }
}

function plateOf(payload) {
  return String(payload?.modal_rodoviario?.placa_veiculo ?? "").toUpperCase();
}

/** Outro MDF-e autorizado e nao encerrado com a mesma placa e UF de fim (F85, rejeicao 611). */
function openForPlate(mdfe) {
  return [...state.mdfes.values()].find(
    (other) =>
      other !== mdfe &&
      other.environment === mdfe.environment &&
      other.cnpj === mdfe.cnpj &&
      ["autorizado", "erro_cancelamento", "erro_encerramento"].includes(other.status) &&
      plateOf(other.payload) === plateOf(mdfe.payload) &&
      other.payload?.uf_fim === mdfe.payload?.uf_fim,
  );
}

/** A SEFAZ decide depois do 202 (processando_autorizacao), como na Focus. */
function decide(mdfe, outcome) {
  setTimeout(() => {
    const open = openForPlate(mdfe);
    if (outcome === "rejeitar") {
      mdfe.status = "erro_autorizacao";
      mdfe.statusSefaz = "580";
      mdfe.mensagemSefaz = "Rejeição: Inscrição estadual do proprietário do veículo inválida";
    } else if (open) {
      mdfe.status = "erro_autorizacao";
      mdfe.statusSefaz = "611";
      mdfe.mensagemSefaz = `Rejeição: Existe MDF-e não encerrado para esta placa, tipo de emitente e UF descarregamento [chMDFe: ${open.chave}]`;
    } else {
      state.number += 1;
      mdfe.numero = String(state.number);
      mdfe.chave = nfeKey({ uf: "28", taxId: mdfe.cnpj, model: "58", number: state.number });
      mdfe.protocolo = `9282600000${String(state.number).padStart(5, "0")}`;
      mdfe.status = "autorizado";
      mdfe.statusSefaz = "100";
      mdfe.mensagemSefaz = "Autorizado o uso do MDF-e";
      mdfe.authorizedAt = new Date().toISOString();
    }
    log({ kind: "sefaz", ref: mdfe.ref, status: mdfe.status, statusSefaz: mdfe.statusSefaz });
    // Como a Focus: o aviso so vai na autorizacao (a rejeicao aparece na consulta).
    if (mdfe.status === "autorizado") deliver(mdfe);
  }, state.delayMs);
}

function missingFields(payload) {
  const missing = REQUIRED.filter((key) => payload[key] === undefined || payload[key] === "");
  if (payload.modal !== undefined) missing.push("modal (não aceito: o MDF-e da Focus é rodoviário)");
  if (!Array.isArray(payload.municipios_carregamento) || payload.municipios_carregamento.length === 0) {
    missing.push("municipios_carregamento");
  }
  const unload = Array.isArray(payload.municipios_descarregamento) ? payload.municipios_descarregamento : [];
  if (unload.length === 0) missing.push("municipios_descarregamento");
  const ctes = unload.flatMap((item) => item?.conhecimentos_transporte ?? []);
  const nfes = unload.flatMap((item) => item?.notas_fiscais ?? []);
  if (payload.emitente === "1") {
    if (nfes.length) missing.push("notas_fiscais (rejeição 638: emitente 1 lista CT-e)");
    if (ctes.length === 0 || ctes.some((item) => !/^\d{44}$/.test(String(item?.chave_cte ?? "")))) {
      missing.push("conhecimentos_transporte.chave_cte");
    }
    if (!Array.isArray(payload.seguros_carga) || payload.seguros_carga.length === 0) {
      missing.push("seguros_carga (rejeição 698)");
    }
    if (!payload.descricao_produto) missing.push("descricao_produto (rejeição 725)");
  } else if (payload.emitente === "2") {
    if (ctes.length) missing.push("conhecimentos_transporte (rejeição 639: emitente 2 lista NF-e)");
    if (nfes.length === 0) missing.push("notas_fiscais.chave_nfe");
  }
  const road = payload.modal_rodoviario ?? {};
  if (!/^[A-Z]{3}\d[A-Z0-9]\d{2}$/.test(plateOf(payload))) missing.push("modal_rodoviario.placa_veiculo");
  if (!/^\d{8}$/.test(String(road.registro_nacional_transporte ?? ""))) {
    missing.push("modal_rodoviario.registro_nacional_transporte");
  }
  if (!Array.isArray(road.condutores) || road.condutores.length === 0) missing.push("modal_rodoviario.condutores");
  if (Array.isArray(road.veiculos_reboque) && road.veiculos_reboque.length > 3) {
    missing.push("modal_rodoviario.veiculos_reboque (até 3)");
  }
  return missing;
}

function emit(res, { environment, token, ref, body }) {
  const key = `${environment}:${ref}`;
  const existing = state.mdfes.get(key);
  if (existing && existing.status === "processando_autorizacao") {
    return json(res, 409, { codigo: "em_processamento", mensagem: "MDF-e em processamento" });
  }
  if (existing && ["autorizado", "cancelado", "encerrado"].includes(existing.status)) {
    return json(res, 409, { codigo: "ja_autorizado", mensagem: "MDF-e já autorizado" });
  }
  const outcome = nextOutcome("emit", "autorizar");
  log({ kind: "emissao", ref, environment, outcome, payloadKeys: Object.keys(body ?? {}).length });
  if (outcome === "limite") {
    return json(res, 429, { codigo: "limite_requisicoes", mensagem: "Limite de requisições atingido" });
  }
  if (outcome === "nao_chegou") return json(res, 503, { mensagem: "Service Unavailable" });
  const missing = missingFields(body ?? {});
  if (outcome === "recusar_envio" || missing.length) {
    const erros = missing.length
      ? missing.map((field) => ({ codigo: "campo_obrigatorio", mensagem: `${field} não informado` }))
      : [{ codigo: "peso_bruto", mensagem: "Peso bruto inválido para a carga informada" }];
    return json(res, 422, { codigo: "requisicao_invalida", mensagem: "Parâmetros inválidos", erros });
  }
  const mdfe = existing ?? {
    ref,
    environment,
    token,
    cnpj: String(body.cnpj_emitente),
    serie: "1",
  };
  mdfe.status = "processando_autorizacao";
  mdfe.statusSefaz = undefined;
  mdfe.mensagemSefaz = undefined;
  mdfe.payload = body;
  state.mdfes.set(key, mdfe);
  decide(mdfe, outcome === "sem_resposta_autoriza" ? "autorizar" : outcome);
  if (outcome === "sem_resposta_autoriza") return json(res, 503, { mensagem: "Service Unavailable" });
  return json(res, 202, { cnpj_emitente: mdfe.cnpj, ref, status: "processando_autorizacao" });
}

function cancel(res, { environment, ref, body }) {
  const mdfe = state.mdfes.get(`${environment}:${ref}`);
  if (!mdfe) return json(res, 404, { codigo: "nao_encontrado", mensagem: "MDF-e não encontrado" });
  if (mdfe.status === "encerrado") {
    return json(res, 422, { codigo: "mdfe_ja_encerrado", mensagem: "MDF-e já encerrado" });
  }
  if (mdfe.status !== "autorizado" && mdfe.status !== "erro_cancelamento" && mdfe.status !== "erro_encerramento") {
    return json(res, 422, { codigo: "nao_autorizado", mensagem: "MDF-e não autorizado" });
  }
  const reason = String(body?.justificativa ?? "");
  if (reason.length < 15 || reason.length > 255) {
    return json(res, 422, { codigo: "requisicao_invalida", mensagem: "Justificativa inválida" });
  }
  const outcome = nextOutcome("cancel", "cancelar");
  log({ kind: "cancelamento", ref, outcome });
  if (outcome === "recusar") {
    mdfe.status = "erro_cancelamento";
    return json(res, 200, {
      status: "erro_cancelamento",
      status_sefaz: "220",
      mensagem_sefaz: "Rejeição: Prazo de Cancelamento superior ao previsto na Legislação",
    });
  }
  mdfe.status = "cancelado";
  mdfe.statusSefaz = "135";
  mdfe.mensagemSefaz = "Evento registrado e vinculado a MDF-e";
  mdfe.justificativa = reason;
  if (outcome === "sem_resposta_cancela") return json(res, 503, { mensagem: "Service Unavailable" });
  return json(res, 200, {
    status: "cancelado",
    status_sefaz: "135",
    mensagem_sefaz: "Evento registrado e vinculado a MDF-e",
    caminho_xml_cancelamento: `${prefix(environment)}/arquivos/${ref}-can.xml`,
  });
}

function close(res, { environment, ref, body }) {
  const mdfe = state.mdfes.get(`${environment}:${ref}`);
  if (!mdfe) return json(res, 404, { codigo: "nao_encontrado", mensagem: "MDF-e não encontrado" });
  if (mdfe.status === "encerrado") {
    return json(res, 422, { codigo: "mdfe_ja_encerrado", mensagem: "MDF-e já encerrado" });
  }
  if (mdfe.status !== "autorizado" && mdfe.status !== "erro_encerramento" && mdfe.status !== "erro_cancelamento") {
    return json(res, 422, { codigo: "nao_autorizado", mensagem: "MDF-e não autorizado" });
  }
  const date = String(body?.data ?? "");
  const uf = String(body?.sigla_uf ?? "");
  const name = String(body?.nome_municipio ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^[A-Z]{2}$/.test(uf) || !name.trim()) {
    return json(res, 422, { codigo: "requisicao_invalida", mensagem: "data, sigla_uf e nome_municipio são obrigatórios" });
  }
  const outcome = nextOutcome("close", "encerrar");
  log({ kind: "encerramento", ref, outcome, data: date, uf, municipio: name });
  mdfe.closeRequests = [...(mdfe.closeRequests ?? []), { data: date, sigla_uf: uf, nome_municipio: name }];
  const authorizedDay = mdfe.authorizedAt
    ? new Date(Date.parse(mdfe.authorizedAt) - 3 * 3600_000).toISOString().slice(0, 10)
    : null;
  if (authorizedDay && date < authorizedDay) {
    mdfe.status = "erro_encerramento";
    return json(res, 200, {
      status: "erro_encerramento",
      status_sefaz: "615",
      mensagem_sefaz: "Rejeição: Data de encerramento anterior à data de autorização do MDF-e",
    });
  }
  if (outcome === "recusar") {
    mdfe.status = "erro_encerramento";
    return json(res, 200, {
      status: "erro_encerramento",
      status_sefaz: "614",
      mensagem_sefaz: "Rejeição: Código de Município diverge da UF de encerramento do MDF-e",
    });
  }
  if (outcome === "sem_resposta_encerra") return json(res, 503, { mensagem: "Service Unavailable" });
  mdfe.status = "encerrado";
  mdfe.statusSefaz = "135";
  mdfe.mensagemSefaz = "Evento registrado e vinculado a MDF-e";
  mdfe.closedIn = { data: date, uf, municipio: name };
  return json(res, 200, {
    status: "encerrado",
    status_sefaz: "135",
    mensagem_sefaz: "Evento registrado e vinculado a MDF-e",
    caminho_xml_encerramento: `${prefix(environment)}/arquivos/${ref}-enc.xml`,
  });
}

function file(res, name) {
  const pdf = name.endsWith(".pdf");
  const ref = name.replace(/(-can|-enc)?\.(xml|pdf)$/, "");
  const known = [...state.mdfes.values()].some((mdfe) => mdfe.ref === ref);
  if (!known) return json(res, 404, { codigo: "nao_encontrado" });
  res.writeHead(200, { "Content-Type": pdf ? "application/pdf" : "application/xml" });
  res.end(
    pdf
      ? `%PDF-1.4\n% DAMDFE de teste ${ref}\n%%EOF\n`
      : `<?xml version="1.0" encoding="UTF-8"?><mdfeProc versao="3.00"><ref>${ref}</ref><arquivo>${name}</arquivo></mdfeProc>`,
  );
}

export function resetFocusMdfe() {
  state = fresh();
}

function control(req, res, body) {
  if (req.method === "GET") {
    return json(res, 200, {
      mdfes: [...state.mdfes.values()].map(({ payload, token, ...rest }) => ({
        ...rest,
        token: `${token.slice(0, 9)}...`,
        plate: plateOf(payload),
        ufFim: payload?.uf_fim ?? null,
        payload,
      })),
      deliveries: state.deliveries,
      queue: state.queue,
    });
  }
  // Comeco de cada cenario: fila vazia, aviso normal e espera padrao, sem apagar os MDF-e emitidos.
  if (body?.clear) {
    state.queue = { emit: [], cancel: [], close: [] };
    state.webhook = "normal";
    state.delayMs = 1200;
  }
  for (const kind of ["emit", "cancel", "close"]) {
    if (body?.[kind]) state.queue[kind].push(...[].concat(body[kind]));
  }
  if (typeof body?.delayMs === "number") state.delayMs = body.delayMs;
  if (typeof body?.webhook === "string") state.webhook = body.webhook;
  if (typeof body?.redeliver === "string") {
    const mdfe = [...state.mdfes.values()].find((item) => item.ref === body.redeliver);
    if (!mdfe) return json(res, 404, { ok: false, message: "ref desconhecida" });
    deliver(mdfe);
  }
  // MDF-e autorizado por outro sistema no mesmo CNPJ: a SEFAZ conhece, o FrotaK nao (611).
  if (body?.external) {
    const { plate, ufFim, cnpj, environment = "homologacao" } = body.external;
    state.number += 1;
    const ref = `EXTERNO${state.number}`;
    const mdfe = {
      ref,
      environment,
      token: "outro-sistema",
      cnpj: String(cnpj),
      serie: "9",
      status: "autorizado",
      numero: String(state.number),
      chave: nfeKey({ uf: "35", taxId: String(cnpj), model: "58", number: 9000 + state.number }),
      protocolo: `9352600000${String(state.number).padStart(5, "0")}`,
      authorizedAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      payload: { uf_fim: ufFim, modal_rodoviario: { placa_veiculo: String(plate).toUpperCase() } },
    };
    state.mdfes.set(`${environment}:${ref}`, mdfe);
    log({ kind: "externo", ref, plate: mdfe.payload.modal_rodoviario.placa_veiculo, ufFim });
    return json(res, 200, { ok: true, ref, chave: mdfe.chave });
  }
  if (typeof body?.closeExternal === "string") {
    const mdfe = [...state.mdfes.values()].find((item) => item.ref === body.closeExternal);
    if (!mdfe) return json(res, 404, { ok: false, message: "ref desconhecida" });
    mdfe.status = "encerrado";
    log({ kind: "externo_encerrado", ref: mdfe.ref });
  }
  return json(res, 200, { ok: true, queue: state.queue, delayMs: state.delayMs, webhook: state.webhook });
}

/** Atende o MDF-e, os arquivos do MDF-e e o controle. Devolve false para o resto. */
export function handleFocusMdfe(req, res, { url, token, environment, accepted, body }) {
  if (url.pathname === "/__control/mdfe") {
    control(req, res, body);
    return true;
  }
  const filesMatch = /^\/(hml|prd)\/arquivos\/(MDFE[A-Za-z0-9]+(-can|-enc)?\.(xml|pdf))$/.exec(url.pathname);
  if (filesMatch && req.method === "GET") {
    file(res, filesMatch[2]);
    return true;
  }
  const emitMatch = /^\/(hml|prd)\/v2\/mdfe$/.exec(url.pathname);
  const docMatch = /^\/(hml|prd)\/v2\/mdfe\/([A-Za-z0-9]+)(\/encerrar)?$/.exec(url.pathname);
  if (!emitMatch && !docMatch) return false;
  if (!accepted) return false;
  // Token sem MDF-e liberado (Onda 2): 422 permissao_negada no envio e nos eventos. A consulta
  // segue para o simulador da Onda 2, que registra o teste da credencial.
  if (token === "token-hml-sem-mdfe" && req.method !== "GET") {
    json(res, 422, { codigo: "permissao_negada", mensagem: "CNPJ sem permissão para MDF-e" });
    return true;
  }
  if (emitMatch && req.method === "POST") {
    const ref = url.searchParams.get("ref") ?? "";
    if (!/^[A-Za-z0-9]{1,50}$/.test(ref)) {
      json(res, 422, { codigo: "requisicao_invalida", mensagem: "ref inválida" });
      return true;
    }
    emit(res, { environment, token, ref, body });
    return true;
  }
  if (docMatch) {
    const ref = docMatch[2];
    if (docMatch[3] && req.method === "POST") {
      close(res, { environment, ref, body });
      return true;
    }
    if (req.method === "DELETE") {
      cancel(res, { environment, ref, body });
      return true;
    }
    if (req.method === "GET") {
      const mdfe = state.mdfes.get(`${environment}:${ref}`);
      // Sem MDF-e com essa referencia: 404, como a consulta da Onda 2 (teste da credencial).
      if (!mdfe) return false;
      log({ kind: "consulta", ref, status: mdfe.status });
      json(res, 200, consultBody(mdfe));
      return true;
    }
  }
  return false;
}

export function focusMdfeState() {
  return state;
}

export const _test = { consultBody, missingFields };
