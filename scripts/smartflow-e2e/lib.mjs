// Ajudas dos cenarios E2E: consulta no banco local e chamada HTTP no TMS do cliente.
import { execFileSync } from "node:child_process";
import http from "node:http";
import { clientHost, container, ports } from "./config.mjs";

/** Consulta no banco local; devolve as linhas como listas de texto. */
export function sql(query) {
  const output = execFileSync(
    "docker",
    ["exec", "-i", container, "psql", "-X", "-A", "-t", "-q", "-F", "\t", "-v", "ON_ERROR_STOP=1",
      "-U", "postgres", "-d", "postgres"],
    { encoding: "utf8", input: query },
  );
  return output.split(/\r?\n/).filter((line) => line.length > 0).map((line) => line.split("\t"));
}

/** Primeiro valor da primeira linha, ou null. */
export function sqlValue(query) {
  return sql(query)[0]?.[0] ?? null;
}

/** Chamada HTTP no TMS pelo endereco do cliente (o Node nao resolve *.localhost no Windows). */
export function tmsRequest(slug, method, pathname, { headers = {}, body } = {}) {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        host: "127.0.0.1",
        port: ports.proxy,
        method,
        path: pathname,
        headers: {
          host: clientHost(slug),
          ...(payload ? { "content-type": "application/json" } : {}),
          ...headers,
        },
      },
      (response) => {
        let raw = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => (raw += chunk));
        response.on("end", () => {
          let json = null;
          try {
            json = raw ? JSON.parse(raw) : null;
          } catch {
            json = null;
          }
          resolve({ status: response.statusCode ?? 0, body: json, text: raw });
        });
      },
    );
    request.on("error", reject);
    if (payload) request.write(payload);
    request.end();
  });
}
