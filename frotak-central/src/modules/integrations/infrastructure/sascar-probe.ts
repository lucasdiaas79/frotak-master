import {
  normalizePlate,
  SASCAR_DEFAULT_WSDL,
  type IntegrationCredentials,
  type TrackerSample,
} from "@/modules/integrations/domain/integrations";
import type { TrackerProbe, TrackerProbeResult } from "@/modules/integrations/application/ports";

// Teste da conta Sascar (SasIntegra SOAP). So usa metodos que nao mexem na fila de posicoes:
// getVehiclesJSON (lista de veiculos) e obterPacotePosicaoHistorico (historico de um veiculo).
// A fila (getPositionPacketWithLicensePlateJSON) fica so com a sincronizacao do TMS.

const SOAP_NS = "http://webservice.web.integracao.sascar.com.br/";
const VEHICLE_PAGE = 1000;
const HISTORY_HOURS = 6;
const HISTORY_ATTEMPTS = 3;
const TIMEOUT_MS = 45_000;

function escapeXml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function decodeXml(value: string) {
  return value
    .replace(/^<!\[CDATA\[|\]\]>$/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function envelope(method: string, params: Record<string, string | number>) {
  const body = Object.entries(params)
    .map(([key, value]) => `<${key}>${escapeXml(String(value))}</${key}>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:web="${SOAP_NS}"><soapenv:Header/><soapenv:Body><web:${method}>${body}</web:${method}></soapenv:Body></soapenv:Envelope>`;
}

async function callSoap(
  credentials: IntegrationCredentials,
  method: string,
  params: Record<string, string | number>,
) {
  const url = (credentials.wsdlUrl || SASCAR_DEFAULT_WSDL).replace(/\?wsdl$/i, "");
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: '""' },
    body: envelope(method, params),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const xml = await response.text();
  const fault = /<faultstring>([\s\S]*?)<\/faultstring>/.exec(xml);
  if (fault) throw new Error(decodeXml(fault[1]).replace(/^(Warning:\s*)+/i, ""));
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return xml;
}

function returnBlocks(xml: string) {
  return [...xml.matchAll(/<return>([\s\S]*?)<\/return>/g)].map((match) => match[1]);
}

function field(block: string, name: string) {
  const match = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block);
  return match ? decodeXml(match[1]).trim() : null;
}

async function listVehicles(credentials: IntegrationCredentials) {
  const vehicles: Array<{ id: string; plate: string }> = [];
  let cursor = 0;
  // Pagina pelo id do veiculo; para em pagina incompleta ou cursor que nao anda.
  for (let page = 0; page < 50; page += 1) {
    const xml = await callSoap(credentials, "getVehiclesJSON", {
      user: credentials.user,
      password: credentials.password,
      quantity: VEHICLE_PAGE,
      vehicleId: cursor,
    });
    const rows = returnBlocks(xml)
      .map((block) => {
        try {
          return JSON.parse(decodeXml(block)) as { vehicleId?: number; licensePlate?: string };
        } catch {
          return null;
        }
      })
      .filter((row): row is { vehicleId: number; licensePlate: string } =>
        Boolean(row?.vehicleId && row.licensePlate),
      );
    vehicles.push(...rows.map((row) => ({ id: String(row.vehicleId), plate: row.licensePlate })));
    const last = rows.at(-1)?.vehicleId ?? 0;
    if (rows.length < VEHICLE_PAGE || last <= cursor) break;
    cursor = last;
  }
  return vehicles;
}

/** A API de historico recebe e devolve data e hora de Sao Paulo (sem horario de verao). */
function saoPauloDateTime(date: Date) {
  const shifted = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 19).replace("T", " ");
}

function toIsoFromSaoPaulo(value: string) {
  const base = value.replace(" ", "T").slice(0, 19);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(base) ? `${base}-03:00` : value;
}

async function latestPosition(
  credentials: IntegrationCredentials,
  vehicle: { id: string; plate: string },
): Promise<TrackerSample | null> {
  const end = new Date();
  const start = new Date(end.getTime() - HISTORY_HOURS * 60 * 60 * 1000);
  const xml = await callSoap(credentials, "obterPacotePosicaoHistorico", {
    usuario: credentials.user,
    senha: credentials.password,
    dataInicio: saoPauloDateTime(start),
    dataFinal: saoPauloDateTime(end),
    idVeiculo: vehicle.id,
  });
  const points = returnBlocks(xml)
    .map((block) => ({
      recordedAt: field(block, "dataPosicao"),
      latitude: Number(field(block, "latitude")),
      longitude: Number(field(block, "longitude")),
      speed: field(block, "velocidade"),
      city: field(block, "cidade"),
      state: field(block, "uf"),
    }))
    .filter(
      (point) =>
        point.recordedAt &&
        Number.isFinite(point.latitude) &&
        Number.isFinite(point.longitude) &&
        (point.latitude !== 0 || point.longitude !== 0),
    );
  const last = points.at(-1);
  if (!last?.recordedAt) return null;
  const speed = Number(last.speed);
  return {
    plate: normalizePlate(vehicle.plate),
    recordedAt: toIsoFromSaoPaulo(last.recordedAt),
    city: last.city || null,
    state: last.state || null,
    latitude: last.latitude,
    longitude: last.longitude,
    speed: Number.isFinite(speed) ? speed : null,
  };
}

export class SascarProbe implements TrackerProbe {
  async probe(
    credentials: IntegrationCredentials,
    preferredPlates: string[],
  ): Promise<TrackerProbeResult> {
    const vehicles = await listVehicles(credentials);
    const preferred = new Set(preferredPlates.map(normalizePlate));
    const candidates = [
      ...vehicles.filter((vehicle) => preferred.has(normalizePlate(vehicle.plate))),
      ...vehicles.filter((vehicle) => !preferred.has(normalizePlate(vehicle.plate))),
    ].slice(0, HISTORY_ATTEMPTS);

    // Uma consulta de historico por vez: a Sascar recusa consultas simultaneas da mesma conta.
    let sample: TrackerSample | null = null;
    for (const vehicle of candidates) {
      try {
        sample = await latestPosition(credentials, vehicle);
      } catch (error) {
        console.warn("[integrations] historico Sascar indisponivel", error);
      }
      if (sample) break;
    }
    return { vehicles, sample };
  }
}
