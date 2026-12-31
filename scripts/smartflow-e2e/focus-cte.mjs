// Simulador do CT-e da Focus NF para a E2E da Onda 4 (demandas 13 a 19). Segue a API v2 descrita
// em docs/smartflow/pesquisa: POST /v2/cte?ref= responde 202 e a SEFAZ decide depois; GET
// /v2/cte/REF?completa=1 devolve a situacao; DELETE cancela; POST .../carta_correcao corrige;
// POST /v2/hooks cadastra o aviso, que o simulador entrega como a Focus (POST na URL do cliente com
// o cabecalho combinado). Os arquivos (XML, DACTE) ficam em /<amb>/arquivos/.
//
// Controle para o cenario (sem token): POST /__control/cte {emit, cancel, correction, delayMs,
// webhook, redeliver}, POST /__control/reset e GET /__control/cte (estado e avisos entregues).
//   redeliver: REF entrega de novo o mesmo aviso do CT-e (a Focus repete quando nao recebe 200).
//   clear: true esvazia a fila e volta ao aviso normal, sem apagar os CT-e ja emitidos.
//   emit: autorizar (padrao) | rejeitar | denegar | recusar_envio | limite | sem_resposta_autoriza
//         | nao_chegou
//   cancel: cancelar (padrao) | recusar | sem_resposta_cancela
//   correction: autorizar (padrao) | recusar
//   webhook: normal (padrao) | sem_ref | desligado
import fs from "node:fs";
import http from "node:http";
import { logDir, ports } from "./config.mjs";
import { nfeKey } from "./nfe-fixture.mjs";
import path from "node:path";

export const focusCteLog = path.join(logDir, "simulador-focus-cte.jsonl");

const REQUIRED = [
  "natureza_operacao",
  "cfop",
  "data_emissao",
  "tipo_documento",
  "modal",
  "tipo_servico",
  "codigo_municipio_envio",
  "codigo_municipio_inicio",
  "codigo_municipio_fim",
  "uf_inicio",
  "uf_fim",
  "tomador",
  "cnpj_emitente",
  "inscricao_estadual_emitente",
  "valor_total",
  "valor_receber",
  "icms_situacao_tributaria",
  "valor_total_carga",
  "produto_predominante",
];

function fresh() {
  return {
    queue: { emit: [], cancel: [], correction: [] },
    delayMs: 1200,
    webhook: "normal",
    ctes: new Map(),
    hooks: [],
    deliveries: [],
    number: 100,
    hookSeq: 0,
  };
}

let state = fresh();

function log(entry) {
  fs.mkdirSync(logDir, { recursive: true });
  fs.appendFileSync(focusCteLog, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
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

/** Corpo da consulta completa (igual ao do aviso). */
function consultBody(cte, { withRef = true } = {}) {
  const base = {
    ...(withRef ? { ref: cte.ref } : {}),
    status: cte.status,
    status_sefaz: cte.statusSefaz ?? undefined,
    mensagem_sefaz: cte.mensagemSefaz ?? undefined,
    serie: cte.serie,
    modelo: "57",
    cnpj_emitente: cte.cnpj,
  };
  if (cte.chave) {
    base.chave = `CTe${cte.chave}`;
    base.numero = cte.numero;
  }
  if (cte.status === "autorizado" || cte.status === "cancelado" || cte.status === "erro_cancelamento") {
    base.caminho_xml = `${prefix(cte.environment)}/arquivos/${cte.ref}.xml`;
    base.caminho_dacte = `${prefix(cte.environment)}/arquivos/${cte.ref}.pdf`;
    base.protocolo = cte.protocolo;
  }
  if (cte.status === "cancelado") {
    base.caminho_xml_cancelamento = `${prefix(cte.environment)}/arquivos/${cte.ref}-can.xml`;
  }
  if (cte.status === "erro_autorizacao") {
    base.erros = [{ codigo: cte.statusSefaz, mensagem: cte.mensagemSefaz }];
  }
  return JSON.parse(JSON.stringify(base));
}

function deliver(cte) {
  if (state.webhook === "desligado") return;
  const hooks = state.hooks.filter(
    (hook) =>
      (hook.event === "cte" || !hook.event) &&
      hook.environment === cte.environment &&
      hook.token === cte.token &&
      hook.cnpj === cte.cnpj,
  );
  for (const hook of hooks) {
    const target = new URL(hook.url);
    const body = JSON.stringify(consultBody(cte, { withRef: state.webhook !== "sem_ref" }));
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
            ref: cte.ref,
            status: cte.status,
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
      state.deliveries.push({ at: new Date().toISOString(), hook: hook.id, ref: cte.ref, error: error.message });
    });
    request.end(body);
  }
}

/** A SEFAZ decide depois do 202 (processando_autorizacao), como na Focus. */
function decide(cte, outcome) {
  setTimeout(() => {
    if (outcome === "rejeitar") {
      cte.status = "erro_autorizacao";
      cte.statusSefaz = "209";
      cte.mensagemSefaz = "Rejeição: IE do emitente inválida";
    } else if (outcome === "denegar") {
      state.number += 1;
      cte.numero = String(state.number);
      cte.chave = nfeKey({ uf: "28", taxId: cte.cnpj, model: "57", number: state.number });
      cte.status = "denegado";
      cte.statusSefaz = "301";
      cte.mensagemSefaz = "Uso Denegado: Irregularidade fiscal do emitente";
    } else {
      state.number += 1;
      cte.numero = String(state.number);
      cte.chave = nfeKey({ uf: "28", taxId: cte.cnpj, model: "57", number: state.number });
      cte.protocolo = `3282600000${String(state.number).padStart(5, "0")}`;
      cte.status = "autorizado";
      cte.statusSefaz = "100";
      cte.mensagemSefaz = "Autorizado o uso do CT-e";
    }
    log({ kind: "sefaz", ref: cte.ref, status: cte.status, statusSefaz: cte.statusSefaz });
    // Como a Focus: o aviso so vai na autorizacao (a rejeicao aparece na consulta).
    if (cte.status === "autorizado") deliver(cte);
  }, state.delayMs);
}

function missingFields(payload) {
  const missing = REQUIRED.filter((key) => payload[key] === undefined || payload[key] === "");
  if (!Array.isArray(payload.nfes) || payload.nfes.length === 0) missing.push("nfes");
  else if (payload.nfes.some((item) => !/^\d{44}$/.test(String(item?.chave_nfe ?? "")))) {
    missing.push("nfes.chave_nfe");
  }
  if (!/^\d{8}$/.test(String(payload.modal_rodoviario?.rntrc ?? ""))) missing.push("modal_rodoviario.rntrc");
  return missing;
}

function emit(res, { environment, token, ref, body }) {
  const key = `${environment}:${ref}`;
  const existing = state.ctes.get(key);
  if (existing && existing.status === "processando_autorizacao") {
    return json(res, 409, { codigo: "cte_em_processamento", mensagem: "CT-e em processamento" });
  }
  if (existing && (existing.status === "autorizado" || existing.status === "cancelado")) {
    return json(res, 409, { codigo: "cte_ja_autorizado", mensagem: "CT-e já autorizado" });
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
      : [{ codigo: "cfop", mensagem: "CFOP inválido para a operação" }];
    return json(res, 400, { codigo: "requisicao_invalida", mensagem: "Parâmetros inválidos", erros });
  }
  const cte = existing ?? {
    ref,
    environment,
    token,
    cnpj: String(body.cnpj_emitente),
    serie: "1",
    cces: [],
  };
  cte.status = "processando_autorizacao";
  cte.statusSefaz = undefined;
  cte.mensagemSefaz = undefined;
  cte.payload = body;
  state.ctes.set(key, cte);
  decide(cte, outcome === "sem_resposta_autoriza" ? "autorizar" : outcome);
  if (outcome === "sem_resposta_autoriza") return json(res, 503, { mensagem: "Service Unavailable" });
  return json(res, 202, { cnpj_emitente: cte.cnpj, ref, status: "processando_autorizacao" });
}

function cancel(res, { environment, ref, body }) {
  const cte = state.ctes.get(`${environment}:${ref}`);
  if (!cte) return json(res, 404, { codigo: "nao_encontrado", mensagem: "CT-e não encontrado" });
  if (cte.status !== "autorizado" && cte.status !== "erro_cancelamento") {
    return json(res, 400, { codigo: "nao_autorizado", mensagem: "CT-e não autorizado" });
  }
  const reason = String(body?.justificativa ?? "");
  if (reason.length < 15 || reason.length > 255) {
    return json(res, 400, { codigo: "requisicao_invalida", mensagem: "Justificativa inválida" });
  }
  const outcome = nextOutcome("cancel", "cancelar");
  log({ kind: "cancelamento", ref, outcome });
  if (outcome === "recusar") {
    cte.status = "erro_cancelamento";
    return json(res, 200, {
      status: "erro_cancelamento",
      status_sefaz: "220",
      mensagem_sefaz: "Rejeição: Prazo de cancelamento superior ao previsto na legislação",
    });
  }
  cte.status = "cancelado";
  cte.statusSefaz = "135";
  cte.mensagemSefaz = "Evento registrado e vinculado ao CT-e";
  cte.justificativa = reason;
  if (outcome === "sem_resposta_cancela") return json(res, 503, { mensagem: "Service Unavailable" });
  return json(res, 200, {
    status: "cancelado",
    status_sefaz: "135",
    mensagem_sefaz: "Evento registrado e vinculado ao CT-e",
    caminho_xml: `${prefix(environment)}/arquivos/${ref}-can.xml`,
  });
}

function correction(res, { environment, ref, body }) {
  const cte = state.ctes.get(`${environment}:${ref}`);
  if (!cte) return json(res, 404, { codigo: "nao_encontrado", mensagem: "CT-e não encontrado" });
  if (cte.status !== "autorizado") {
    return json(res, 400, { codigo: "nao_autorizado", mensagem: "CT-e não autorizado" });
  }
  const outcome = nextOutcome("correction", "autorizar");
  log({ kind: "carta_correcao", ref, outcome, campo: body?.campo_corrigido });
  if (outcome === "recusar") {
    return json(res, 400, {
      codigo: "requisicao_invalida",
      erros: [
        {
          numero_correcao: cte.cces.length + 1,
          erros: [{ codigo: "999", mensagem: "Rejeição: grupo alterado inválido para o campo informado" }],
        },
      ],
    });
  }
  const number = cte.cces.length + 1;
  cte.cces.push({ number, campo: body?.campo_corrigido, valor: body?.valor_corrigido });
  return json(res, 200, {
    status: "autorizado",
    status_sefaz: "135",
    mensagem_sefaz: "Evento registrado e vinculado ao CT-e",
    numero_carta_correcao: number,
    caminho_xml: `${prefix(environment)}/arquivos/${ref}-cce-${number}.xml`,
  });
}

function file(res, name) {
  const pdf = name.endsWith(".pdf");
  const ref = name.replace(/(-can|-cce-\d+)?\.(xml|pdf)$/, "");
  const known = [...state.ctes.values()].some((cte) => cte.ref === ref);
  if (!known) return json(res, 404, { codigo: "nao_encontrado" });
  res.writeHead(200, { "Content-Type": pdf ? "application/pdf" : "application/xml" });
  res.end(
    pdf
      ? `%PDF-1.4\n% DACTE de teste ${ref}\n%%EOF\n`
      : `<?xml version="1.0" encoding="UTF-8"?><cteProc versao="4.00"><ref>${ref}</ref><arquivo>${name}</arquivo></cteProc>`,
  );
}

function control(req, res, url, body) {
  if (url.pathname === "/__control/reset") {
    state = fresh();
    return json(res, 200, { ok: true });
  }
  if (req.method === "GET") {
    return json(res, 200, {
      ctes: [...state.ctes.values()].map(({ payload, token, ...rest }) => ({
        ...rest,
        token: `${token.slice(0, 9)}...`,
        payloadKeys: Object.keys(payload ?? {}).length,
      })),
      hooks: state.hooks.map(({ authorization, token, ...rest }) => ({
        ...rest,
        token: `${token.slice(0, 9)}...`,
        authorizationLength: authorization.length,
      })),
      deliveries: state.deliveries,
      queue: state.queue,
    });
  }
  // Comeco de cada cenario: fila vazia, aviso normal e espera padrao, sem apagar os CT-e emitidos.
  if (body?.clear) {
    state.queue = { emit: [], cancel: [], correction: [] };
    state.webhook = "normal";
    state.delayMs = 1200;
  }
  for (const kind of ["emit", "cancel", "correction"]) {
    if (body?.[kind]) state.queue[kind].push(...[].concat(body[kind]));
  }
  if (typeof body?.delayMs === "number") state.delayMs = body.delayMs;
  if (typeof body?.webhook === "string") state.webhook = body.webhook;
  // Mesmo aviso de novo (a Focus repete quando nao recebe 200 a tempo).
  if (typeof body?.redeliver === "string") {
    const cte = [...state.ctes.values()].find((item) => item.ref === body.redeliver);
    if (!cte) return json(res, 404, { ok: false, message: "ref desconhecida" });
    deliver(cte);
  }
  return json(res, 200, { ok: true, queue: state.queue, delayMs: state.delayMs, webhook: state.webhook });
}

/**
 * Atende o CT-e, os avisos, os arquivos e o controle. Devolve false para o resto (o simulador da
 * Onda 2 continua respondendo as consultas de teste da credencial).
 */
export function handleFocusCte(req, res, { url, token, environment, accepted, body }) {
  if (url.pathname.startsWith("/__control/")) {
    control(req, res, url, body);
    return true;
  }
  const filesMatch = /^\/(hml|prd)\/arquivos\/([A-Za-z0-9-]+\.(xml|pdf))$/.exec(url.pathname);
  if (filesMatch && req.method === "GET") {
    file(res, filesMatch[2]);
    return true;
  }
  const hooksMatch = /^\/(hml|prd)\/v2\/hooks$/.exec(url.pathname);
  const emitMatch = /^\/(hml|prd)\/v2\/cte$/.exec(url.pathname);
  const docMatch = /^\/(hml|prd)\/v2\/cte\/([A-Za-z0-9]+)(\/carta_correcao)?$/.exec(url.pathname);
  if (!hooksMatch && !emitMatch && !docMatch) return false;
  if (!accepted) return false;
  if (hooksMatch && req.method === "POST") {
    state.hookSeq += 1;
    const hook = {
      id: `hook-${state.hookSeq}`,
      environment,
      token,
      cnpj: String(body?.cnpj ?? ""),
      event: String(body?.event ?? ""),
      url: String(body?.url ?? ""),
      authorization: String(body?.authorization ?? ""),
      authorization_header: String(body?.authorization_header ?? "Authorization"),
    };
    state.hooks = state.hooks.filter(
      (item) => !(item.environment === environment && item.cnpj === hook.cnpj && item.event === hook.event),
    );
    state.hooks.push(hook);
    log({ kind: "aviso_cadastrado", id: hook.id, url: hook.url, cnpj: hook.cnpj });
    json(res, 200, { id: hook.id, cnpj: hook.cnpj, event: hook.event, url: hook.url });
    return true;
  }
  if (emitMatch && req.method === "POST") {
    const ref = url.searchParams.get("ref") ?? "";
    if (!/^[A-Za-z0-9]{1,50}$/.test(ref)) {
      json(res, 400, { codigo: "requisicao_invalida", mensagem: "ref inválida" });
      return true;
    }
    emit(res, { environment, token, ref, body });
    return true;
  }
  if (docMatch) {
    const ref = docMatch[2];
    if (docMatch[3] && req.method === "POST") {
      correction(res, { environment, ref, body });
      return true;
    }
    if (req.method === "DELETE") {
      cancel(res, { environment, ref, body });
      return true;
    }
    if (req.method === "GET") {
      const cte = state.ctes.get(`${environment}:${ref}`);
      // Sem CT-e com essa referencia: 404, como a consulta da Onda 2 (teste da credencial).
      if (!cte) return false;
      log({ kind: "consulta", ref, status: cte.status });
      json(res, 200, consultBody(cte));
      return true;
    }
  }
  return false;
}

/** Ganchos cadastrados em /v2/hooks (CT-e e MDF-e), para o simulador do MDF-e entregar o aviso. */
export function focusHooks() {
  return state.hooks;
}

export function focusCteState() {
  return state;
}

export const _test = { consultBody, missingFields, ports };
