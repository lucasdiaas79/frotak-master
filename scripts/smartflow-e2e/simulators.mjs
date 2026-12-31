// Simuladores da Focus NF e da ANTT para a E2E da Onda 2. Respondem como a documentacao de cada um
// (pesquisa em docs/smartflow/pesquisa) e registram cada chamada em ../smartflow-qa/logs, para o
// cenario conferir o que o Central consultou. Nao emitem nem declaram nada.
//
// Focus (HTTP, Basic com o token como usuario): /hml/v2/... e /prd/v2/... sao os dois ambientes.
//   token-hml-valido      homologacao: 404 nao_encontrado no CT-e e no MDF-e (token aceito)
//   token-hml-sem-mdfe    homologacao: CT-e aceito, MDF-e 422 permissao_negada
//   token-prd-valido      producao: 404 nao_encontrado
//   qualquer outro, ou o token de um ambiente no outro: 401 em HTML, como a Focus
//
// ANTT (HTTPS com TLS mutuo; so aceita o A1 da AC de teste aceita): POST /pefServices/<Servico>
//   ConsultarSituacaoTransportador  RNTRC 012345678: ETC ativa; 087654321: TAC; 011111111: 216
//   ConsultarFrotaTransportador     placas da frota no RNTRC: FROTA_RNTRC abaixo
//   Servicos do CIOT (Onda 5)       antt-ciot.mjs, com o controle em /__control/antt (HTTP)
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { logDir, ports } from "./config.mjs";
import { anttControl, anttDown, handleAnttCiot } from "./antt-ciot.mjs";
import { certFiles } from "./certs.mjs";
import { handleFocusCte } from "./focus-cte.mjs";
import { handleFocusMdfe, resetFocusMdfe } from "./focus-mdfe.mjs";

export const FOCUS_TOKENS = {
  homologacao: ["token-hml-valido", "token-hml-sem-mdfe"],
  producao: ["token-prd-valido"],
};
// Onda 5: os conjuntos dos fretes do CIOT (SFD4D44, SFE5E55 e SFJ0J00 com as carretas). No SFI9I99
// so o cavalo esta no RNTRC, de proposito: a carreta SFR9E99 fica de fora (regra B15).
export const FROTA_RNTRC = [
  "SFA1A11",
  "SFB2B22",
  "SFC3C33",
  "SFD4D44",
  "SFR1E11",
  "SFR2E22",
  "SFR4E44",
  "SFE5E55",
  "SFR5E55",
  "SFJ0J00",
  "SFR0E00",
  "SFI9I99",
];
export const focusLog = path.join(logDir, "simulador-focus.jsonl");
export const anttLog = path.join(logDir, "simulador-antt.jsonl");

function record(file, entry) {
  fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

// Onda 8: a Focus inteira fora do ar (503 em tudo, menos no controle), para os alertas (D81).
let focusDown = false;

function startFocus() {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => answerFocus(req, res, raw));
  });
  return new Promise((resolve) => server.listen(ports.focus, "127.0.0.1", () => resolve(server)));
}

function answerFocus(req, res, raw) {
  {
    const url = new URL(req.url ?? "/", "http://focus");
    const token = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64")
      .toString("utf8")
      .replace(/:$/, "");
    // Onda 4: emissao, consulta, aviso, arquivos e controle do CT-e (focus-cte.mjs).
    const area = /^\/(hml|prd)\//.exec(url.pathname)?.[1];
    const cteEnvironment = area === "prd" ? "producao" : "homologacao";
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }
    // Onda 8: POST /__control/focus {down} liga e desliga a queda; GET devolve o estado.
    if (url.pathname === "/__control/focus") {
      if (req.method === "POST" && typeof body?.down === "boolean") focusDown = body.down;
      return json(res, 200, { down: focusDown });
    }
    if (focusDown && !url.pathname.startsWith("/__control/")) {
      record(focusLog, { method: req.method, path: url.pathname, down: true, status: 503 });
      res.writeHead(503, { "Content-Type": "text/html" });
      return res.end("<html><body>503 Service Unavailable</body></html>");
    }
    // Onda 5: controle do simulador da ANTT (o servidor da ANTT so atende com certificado).
    if (url.pathname === "/__control/antt" || url.pathname.startsWith("/__control/antt/")) {
      anttControl(req, res, url, body);
      return;
    }
    // Onda 6: emissao, consulta, aviso, cancelamento, encerramento e arquivos do MDF-e.
    if (url.pathname === "/__control/reset") {
      resetFocusMdfe();
      focusDown = false;
    }
    const focusInput = {
      url,
      token,
      environment: cteEnvironment,
      accepted: !!area && FOCUS_TOKENS[cteEnvironment].includes(token),
      body,
    };
    if (handleFocusMdfe(req, res, focusInput)) return;
    const handled = handleFocusCte(req, res, focusInput);
    if (handled) return;
    const match = /^\/(hml|prd)\/v2\/(cte|mdfe)\/([A-Za-z0-9]+)$/.exec(url.pathname);
    const environment = match?.[1] === "prd" ? "producao" : "homologacao";
    const accepted = match && FOCUS_TOKENS[environment].includes(token);
    const tokenOk = !!area && FOCUS_TOKENS[cteEnvironment].includes(token);
    let status = 404;
    if (!match) status = area && url.pathname.includes("/v2/") && !tokenOk ? 401 : 404;
    else if (!accepted) status = 401;
    else if (token === "token-hml-sem-mdfe" && match[2] === "mdfe") status = 422;
    record(focusLog, {
      method: req.method,
      path: url.pathname,
      environment,
      // So o comeco: o registro nao guarda o token inteiro.
      token: token ? `${token.slice(0, 9)}...` : "",
      status,
    });
    if (status === 401) {
      res.writeHead(401, { "Content-Type": "text/html" }).end("<html><body>401 Unauthorized</body></html>");
      return;
    }
    if (status === 422) return json(res, 422, { codigo: "permissao_negada", mensagem: "CNPJ do emitente não autorizado." });
    return json(res, 404, { codigo: "nao_encontrado", mensagem: "Nota fiscal não encontrada" });
  }
}

function situation(body) {
  const rntrc = String(body.RNTRCTransportador ?? "");
  const base = {
    CPFCNPJTransportador: body.CpfCnpjTransportador,
    RNTRCTransportador: rntrc,
    Protocolo: `SIM${Date.now()}`.slice(0, 16),
  };
  if (rntrc === "012345678") {
    return {
      ...base,
      NomeRazaoSocialTransportador: "TRANSPORTES SERRA FISCAL LTDA",
      RNTRCAtivo: true,
      TipoTransportador: "ETC",
      EquiparadoTAC: false,
      Codigo: ["111"],
      Mensagem: ["Consulta realizada com sucesso!"],
    };
  }
  if (rntrc === "087654321") {
    return {
      ...base,
      NomeRazaoSocialTransportador: "TRANSPORTES SERRA FISCAL LTDA",
      RNTRCAtivo: true,
      TipoTransportador: "TAC",
      EquiparadoTAC: false,
      Codigo: ["111"],
      Mensagem: ["Consulta realizada com sucesso!"],
    };
  }
  return {
    ...base,
    Codigo: ["216"],
    Mensagem: ["Rejeição: CPF/CNPJ e RNTRC informados não correspondem a um transportador com RNTRC ativo."],
  };
}

function startAntt() {
  const server = https.createServer(
    {
      cert: fs.readFileSync(certFiles.serverCert, "utf8"),
      key: fs.readFileSync(certFiles.serverKey, "utf8"),
      ca: [fs.readFileSync(certFiles.clientCa, "utf8")],
      requestCert: true,
      rejectUnauthorized: true,
      minVersion: "TLSv1.2",
    },
    (req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        let body = {};
        try {
          body = JSON.parse(raw || "{}");
        } catch {
          body = {};
        }
        const service = (req.url ?? "").replace(/^\/pefServices\//, "");
        const peer = req.socket.getPeerCertificate();
        const entry = {
          service,
          client: peer?.subject?.CN ?? null,
          cnpj: body.CpfCnpjTransportador ?? body.CpfCnpjContratado ?? null,
          rntrc: body.RNTRCTransportador ?? body.RNTRCContratado ?? null,
          plates: Array.isArray(body.Placas) ? body.Placas.length : null,
          // CIOT: identificador (declaracao e consulta) ou o CIOT de 16 posicoes (os outros).
          operation: body.IdOperacaoTransporte ?? body.CodigoIdentificacaoOperacao ?? null,
          down: anttDown(),
        };
        if (req.method !== "POST") {
          record(anttLog, entry);
          return json(res, 405, { Codigo: ["405"], Mensagem: ["Use POST."] });
        }
        const ciot = handleAnttCiot(res, service, body, {
          fleet: FROTA_RNTRC,
          log: (extra) => record(anttLog, { ...entry, registered: true, ...extra }),
        });
        if (ciot) {
          record(anttLog, { ...entry, status: res.statusCode });
          return;
        }
        record(anttLog, entry);
        if (anttDown()) {
          res.writeHead(503, { "Content-Type": "text/html" });
          return res.end("<html><body>503 Service Unavailable</body></html>");
        }
        if (service === "ConsultarSituacaoTransportador") return json(res, 200, situation(body));
        if (service === "ConsultarFrotaTransportador") {
          const answer = situation(body);
          if (!answer.Codigo.includes("111")) return json(res, 200, answer);
          return json(res, 200, {
            CpfCnpjTransportador: body.CpfCnpjTransportador,
            RNTRCTransportador: body.RNTRCTransportador,
            NomeRazaoSocialTransportador: answer.NomeRazaoSocialTransportador,
            RNTRCAtivo: true,
            Frota: (Array.isArray(body.Placas) ? body.Placas : []).map((plate) => ({
              PlacaVeiculo: plate,
              SituacaoVeiculoFrotaTransportador: FROTA_RNTRC.includes(plate),
            })),
            Protocolo: answer.Protocolo,
            Codigo: ["111"],
            Mensagem: ["Consulta realizada com sucesso!"],
          });
        }
        return json(res, 404, { Codigo: ["404"], Mensagem: ["Serviço inexistente."] });
      });
    },
  );
  // "localhost": o Central resolve o mesmo endereco (IPv4 ou IPv6) que o servidor escuta.
  return new Promise((resolve) => server.listen(ports.antt, "localhost", () => resolve(server)));
}

export async function startSimulators() {
  fs.mkdirSync(logDir, { recursive: true });
  return Promise.all([startFocus(), startAntt()]);
}
