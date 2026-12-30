#!/usr/bin/env node
// Sobe o TMS e o App Motorista como na VPS, na maquina local e com o banco frotak-sf:
// - agente falso: o GET /resolve do deploy/db/agent/frotak_agent.py, com a mesma resposta;
// - proxy igual ao Caddy: /app-motorista* vai para o App Motorista, o resto para o TMS;
// - TMS e App Motorista em build de producao, no modo banco por cliente.
//
//   node scripts/smartflow-e2e/serve.mjs [--build]
//
// Cliente de teste: http://sf-teste.localhost:57580 (o Chrome resolve *.localhost sozinho).
// Variaveis: SUPABASE_CLI, SMARTFLOW_STACK_DIR, SMARTFLOW_LOG_DIR.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {
  agentToken,
  anttUrl,
  apiUrl,
  centralUrl,
  clientHost,
  clientUrl,
  container,
  cronToken,
  focusUrl,
  logDir,
  ports,
  repo,
  secretsKey,
  syncIntervalMs,
} from "./config.mjs";
import { generateCertificates } from "./certs.mjs";
import { stackKeys } from "./lib.mjs";
import { startSimulators } from "./simulators.mjs";

const isWindows = process.platform === "win32";

// No Windows, .cmd so roda pelo shell; o comando vai inteiro numa string (sem argumentos soltos).
function runCommand(command, options) {
  return execFileSync(command, [], { ...options, shell: true });
}

function clientsFromDatabase() {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "psql", "-X", "-A", "-t", "-F", "|", "-U", "postgres", "-d", "postgres"],
    {
      encoding: "utf8",
      input:
        "select t.slug, coalesce(t.trade_name, t.legal_name), t.id, w.id from public.tenants t " +
        "join public.workspaces w on w.tenant_id = t.id and w.is_default;",
    },
  );
  const clients = new Map();
  for (const line of output.split(/\r?\n/).filter(Boolean)) {
    const [slug, name, tenantId, workspaceId] = line.split("|");
    clients.set(slug, { slug, name, tenantId, workspaceId });
  }
  return clients;
}

// O run.mjs recria o banco antes de cada onda (stack.sh reset) e o id do cliente muda: o agente
// rele os clientes a cada poucos segundos, como o agente da VPS le o registro a cada chamada.
function clientSource() {
  let clients = clientsFromDatabase();
  let readAt = Date.now();
  return () => {
    if (Date.now() - readAt > 3000) {
      try {
        clients = clientsFromDatabase();
        readAt = Date.now();
      } catch {
        // Banco reiniciando: fica com a ultima leitura.
      }
    }
    return clients;
  };
}

function send(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function startAgent(keys, clientsNow) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://agent");
    if (url.pathname === "/health") return send(res, 200, { ok: true });
    if (req.headers.authorization !== `Bearer ${agentToken}`) {
      return send(res, 401, { error: "UNAUTHORIZED" });
    }
    if (url.pathname === "/resolve" && req.method === "GET") {
      const host = (url.searchParams.get("host") ?? "").toLowerCase().replace(/\.$/, "");
      const slug = host.endsWith(".localhost") ? host.slice(0, -".localhost".length) : "";
      const client = clientsNow().get(slug);
      if (!client) return send(res, 404, { error: "UNKNOWN_HOST" });
      return send(res, 200, {
        ...client,
        internalUrl: apiUrl,
        publicUrl: apiUrl,
        anonKey: keys.anonKey,
        serviceRoleKey: keys.serviceRoleKey,
        hosts: [host],
        clientUrl: clientUrl(slug),
      });
    }
    return send(res, 404, { error: "NOT_FOUND" });
  });
  return new Promise((resolve) => server.listen(ports.agent, "127.0.0.1", () => resolve(server)));
}

function startProxy() {
  const server = http.createServer((req, res) => {
    const target = (req.url ?? "").startsWith("/app-motorista") ? ports.motorista : ports.tms;
    const upstream = http.request(
      {
        host: "127.0.0.1",
        port: target,
        method: req.method,
        path: req.url,
        headers: {
          ...req.headers,
          "x-forwarded-for": req.socket.remoteAddress ?? "127.0.0.1",
          "x-forwarded-proto": "http",
          "x-forwarded-host": req.headers.host ?? "",
        },
      },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", (error) => {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      res.end(`proxy: ${error.message}`);
    });
    req.pipe(upstream);
  });
  return new Promise((resolve) => server.listen(ports.proxy, "127.0.0.1", () => resolve(server)));
}

function buildEnv(keys) {
  return {
    ...process.env,
    NITRO_PRESET: "node-server",
    VITE_SUPABASE_URL: apiUrl,
    VITE_SUPABASE_ANON_KEY: keys.anonKey,
    VITE_FROTAK_HIDE_PROTOTYPES: "true",
    VITE_FROTAK_MULTI_DB: "true",
    VITE_FROTAK_CONTROL_PANEL: "true",
  };
}

function build(app, keys) {
  console.log(`[serve] construindo ${app}`);
  const log = fs.openSync(path.join(logDir, `build-${app}.log`), "w");
  runCommand(isWindows ? "npm.cmd run build" : "npm run build", {
    cwd: path.join(repo, app),
    env: buildEnv(keys),
    stdio: ["ignore", log, log],
  });
}

function startApp(app, port, extraEnv) {
  const log = fs.openSync(path.join(logDir, `${app}.log`), "a");
  const child = spawn(process.execPath, [path.join(repo, app, ".output/server/index.mjs")], {
    cwd: path.join(repo, app),
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), ...extraEnv },
    stdio: ["ignore", log, log],
  });
  child.on("exit", (code) => console.log(`[serve] ${app} saiu com codigo ${code}`));
  return child;
}

async function waitFor(url, headers = {}) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const ok = await new Promise((resolve) => {
      const request = http.get(url, { headers }, (response) => {
        response.resume();
        resolve((response.statusCode ?? 500) < 500);
      });
      request.on("error", () => resolve(false));
    });
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`sem resposta de ${url}`);
}

/**
 * Como o dispatch_tick do agente da VPS (D10): chama a consulta agendada do CT-e no TMS de cada
 * cliente, pelo proxy e com o Host do cliente. Grava so as chamadas que fizeram algo.
 */
function startSyncLoop(clientsNow) {
  const file = path.join(logDir, "agendador-smartflow.jsonl");
  const running = new Set();
  const tick = () => {
    for (const slug of clientsNow().keys()) {
      if (running.has(slug)) continue;
      running.add(slug);
      const request = http.request(
        {
          host: "127.0.0.1",
          port: ports.proxy,
          path: "/api/smartflow/sync",
          method: "POST",
          headers: {
            Host: clientHost(slug),
            "Content-Type": "application/json",
            "x-smartflow-sync-token": cronToken,
          },
        },
        (response) => {
          let raw = "";
          response.on("data", (chunk) => (raw += chunk));
          response.on("end", () => {
            running.delete(slug);
            let body = null;
            try {
              body = JSON.parse(raw);
            } catch {
              body = raw.slice(0, 200);
            }
            if (response.statusCode !== 200 || (body && body.due > 0)) {
              fs.appendFileSync(
                file,
                `${JSON.stringify({ at: new Date().toISOString(), slug, http: response.statusCode, body })}\n`,
              );
            }
          });
        },
      );
      request.on("error", () => running.delete(slug));
      request.end("{}");
    }
  };
  const timer = setInterval(tick, syncIntervalMs);
  return () => clearInterval(timer);
}

async function main() {
  fs.mkdirSync(logDir, { recursive: true });
  const keys = stackKeys();
  if (process.argv.includes("--build")) {
    build("frotak-central", keys);
    build("frotak-tms", keys);
    build("frotak-motorista", keys);
  }
  // Onda 2: certificados de teste e simuladores da Focus NF e da ANTT.
  const files = generateCertificates();
  await startSimulators();
  const clientsNow = clientSource();
  await startAgent(keys, clientsNow);
  await startProxy();
  const children = [
    // O Central fala direto com o banco local (modo banco unico): o cliente de teste esta nele.
    startApp("frotak-central", ports.central, {
      SUPABASE_URL: apiUrl,
      SUPABASE_SERVICE_ROLE_KEY: keys.serviceRoleKey,
      SMARTFLOW_SECRETS_KEY: secretsKey,
      SMARTFLOW_FOCUS_URL_HOMOLOGACAO: `${focusUrl}/hml`,
      SMARTFLOW_FOCUS_URL_PRODUCAO: `${focusUrl}/prd`,
      SMARTFLOW_ANTT_EXTRA_CA_FILE: files.serverCa,
    }),
    startApp("frotak-tms", ports.tms, {
      FROTAK_AGENT_URL: `http://127.0.0.1:${ports.agent}`,
      FROTAK_AGENT_TOKEN: agentToken,
      FROTAK_CLIENT_BASE_DOMAIN: "localhost",
      // Onda 4: o TMS abre o token da Focus (mesma chave do Central), fala com o simulador e
      // aceita a consulta agendada do "agente" abaixo.
      SMARTFLOW_SECRETS_KEY: secretsKey,
      SMARTFLOW_FOCUS_URL_HOMOLOGACAO: `${focusUrl}/hml`,
      SMARTFLOW_FOCUS_URL_PRODUCAO: `${focusUrl}/prd`,
      FROTAK_PUSH_CRON_TOKEN: cronToken,
      // Onda 5: o TMS confia na AC do simulador da ANTT e usa o identificador simulado (D55); o
      // gerador simulado recusa qualquer endereco oficial da ANTT.
      SMARTFLOW_ANTT_EXTRA_CA_FILE: files.serverCa,
      SMARTFLOW_ANTT_ID_GENERATOR: "simulador",
    }),
    startApp("frotak-motorista", ports.motorista, {}),
  ];
  const stop = () => {
    for (const child of children) child.kill();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  await waitFor(`http://127.0.0.1:${ports.tms}/__frotak/health`);
  await waitFor(`http://127.0.0.1:${ports.motorista}/app-motorista/`);
  await waitFor(`${centralUrl}/login`);
  startSyncLoop(clientsNow);
  console.log(`[serve] clientes: ${[...clientsNow().keys()].join(", ") || "nenhum"}`);
  console.log(`[serve] simuladores: Focus ${focusUrl}, ANTT ${anttUrl}`);
  console.log(`[serve] Central: ${centralUrl}`);
  console.log(`[serve] pronto: ${clientUrl("sf-teste")}`);
}

main().catch((error) => {
  console.error(`[serve] ${error.stack ?? error}`);
  process.exit(1);
});
