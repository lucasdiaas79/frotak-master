// Ajudas dos cenarios E2E: consulta no banco local, chamada HTTP no TMS do cliente e arquivos no
// armazenamento local.
import { execFileSync } from "node:child_process";
import http from "node:http";
import { apiUrl, clientHost, container, ports, stackDir } from "./config.mjs";

let keysRead = null;

/** Chaves do Supabase local (supabase status). As chaves nao mudam no reset: le uma vez. */
export function stackKeys() {
  if (keysRead) return keysRead;
  const cli = process.env.SUPABASE_CLI ?? "supabase";
  // No Windows, .cmd so roda pelo shell; o comando vai inteiro numa string (sem argumentos soltos).
  const output = execFileSync(`"${cli}" status -o env`, [], {
    cwd: stackDir,
    encoding: "utf8",
    shell: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  const read = (name) => output.match(new RegExp(`^${name}="?([^"\\r\\n]+)"?`, "m"))?.[1];
  const keys = { anonKey: read("ANON_KEY"), serviceRoleKey: read("SERVICE_ROLE_KEY") };
  if (!keys.anonKey || !keys.serviceRoleKey) throw new Error("supabase status sem as chaves");
  keysRead = keys;
  return keys;
}

/** Grava um arquivo no armazenamento local, como o upload da tela (substitui se ja existir). */
export async function uploadObject(bucket, objectPath, body, contentType) {
  const { serviceRoleKey } = stackKeys();
  const encoded = objectPath.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(`${apiUrl}/storage/v1/object/${bucket}/${encoded}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${serviceRoleKey}`,
      apikey: serviceRoleKey,
      "Content-Type": contentType,
      "x-upsert": "true",
    },
    body,
  });
  if (!response.ok) {
    throw new Error(`upload ${bucket}/${objectPath}: ${response.status} ${await response.text()}`);
  }
}

/**
 * PDF de uma pagina com as linhas de texto (Helvetica, WinAnsi). Os deslocamentos da tabela xref
 * sao calculados, entao qualquer leitor abre. So caracteres latin1 nas linhas.
 */
export function samplePdf(lines) {
  const escape = (text) => text.replace(/[\\()]/g, (char) => `\\${char}`);
  const text = lines.map((line) => `(${escape(line)}) Tj T*`).join("\n");
  const content = `BT\n/F1 12 Tf\n16 TL\n72 770 Td\n${text}\nET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    `<< /Length ${Buffer.byteLength(content, "latin1")} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(pdf, "latin1");
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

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
