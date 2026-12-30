// Certificados A1 de teste da Onda 2, gerados a cada subida do serve.mjs em ../smartflow-qa/certs
// (fora do Git). AC de teste com O=ICP-Brasil: so valem neste ambiente.
//
// a1-valido.pfx         e-CNPJ do cliente de teste (11.222.333/0001-81), AC aceita pelo simulador
// a1-vencido.pfx        o mesmo CNPJ, vencido
// a1-outro-cnpj.pfx     e-CNPJ de outra empresa (11.444.777/0001-61)
// a1-nao-cadastrado.pfx CNPJ certo, de uma AC que o simulador da ANTT nao aceita (regra C1)
// a1-sem-icp.pfx        CNPJ certo, de uma AC fora da ICP-Brasil
import fs from "node:fs";
import path from "node:path";
import { certDir, repo } from "./config.mjs";

const certs = await import(
  new URL(`file:///${path.join(repo, "frotak-central/scripts/smartflow-certs.ts").replace(/\\/g, "/")}`).href
);

export const PFX_PASSWORD = "Senha#A1-2026";
export const TENANT_CNPJ = "11222333000181";
export const OTHER_CNPJ = "11444777000161";

export const certFiles = {
  valid: path.join(certDir, "a1-valido.pfx"),
  expired: path.join(certDir, "a1-vencido.pfx"),
  otherCnpj: path.join(certDir, "a1-outro-cnpj.pfx"),
  unregistered: path.join(certDir, "a1-nao-cadastrado.pfx"),
  notIcp: path.join(certDir, "a1-sem-icp.pfx"),
  // Onda 5: o mesmo A1 valido em PEM ({cert, key, chain}), como o Central grava depois de abrir o
  // PFX. O cenario do CIOT sela este conteudo com a chave do ambiente.
  validPem: path.join(certDir, "a1-valido.json"),
  serverCa: path.join(certDir, "antt-servidor-ac.pem"),
  serverCert: path.join(certDir, "antt-servidor.pem"),
  serverKey: path.join(certDir, "antt-servidor.key"),
  clientCa: path.join(certDir, "antt-clientes-ac.pem"),
};

export function generateCertificates() {
  fs.mkdirSync(certDir, { recursive: true });
  const day = 86_400_000;
  const acceptedCa = certs.createTestCa("AC SmartFlow Teste ICP", true);
  const unknownCa = certs.createTestCa("AC Nao Cadastrada na ANTT", true);
  const plainCa = certs.createTestCa("AC Comum Fora da ICP", false);
  const serverCa = certs.createTestCa("AC Servidor Simulador ANTT", false);
  const holder = (ca, cnpj, extra = {}) =>
    certs.issueCertificate(ca, {
      commonName: `TRANSPORTES SERRA FISCAL LTDA:${cnpj}`,
      cnpj,
      ...extra,
    });
  const write = (file, pair, ca) =>
    fs.writeFileSync(file, certs.toPfx(pair, [ca.cert], PFX_PASSWORD));

  const valid = holder(acceptedCa, TENANT_CNPJ);
  write(certFiles.valid, valid, acceptedCa);
  const validPem = certs.pem(valid);
  fs.writeFileSync(
    certFiles.validPem,
    JSON.stringify({ cert: validPem.cert, key: validPem.key, chain: [certs.pem(acceptedCa).cert] }),
  );
  write(
    certFiles.expired,
    holder(acceptedCa, TENANT_CNPJ, {
      notBefore: new Date(Date.now() - 400 * day),
      notAfter: new Date(Date.now() - 2 * day),
    }),
    acceptedCa,
  );
  write(certFiles.otherCnpj, holder(acceptedCa, OTHER_CNPJ), acceptedCa);
  write(certFiles.unregistered, holder(unknownCa, TENANT_CNPJ), unknownCa);
  write(
    certFiles.notIcp,
    certs.issueCertificate(plainCa, {
      commonName: `TRANSPORTES SERRA FISCAL LTDA:${TENANT_CNPJ}`,
      cnpj: TENANT_CNPJ,
      organization: "Empresa Comum",
    }),
    plainCa,
  );

  const server = certs.issueCertificate(serverCa, {
    commonName: "localhost",
    organization: "Simulador ANTT",
    clientAuth: false,
    serverAuth: true,
    dnsNames: ["localhost"],
  });
  const serverPem = certs.pem(server);
  fs.writeFileSync(certFiles.serverCa, certs.pem(serverCa).cert);
  fs.writeFileSync(certFiles.serverCert, serverPem.cert);
  fs.writeFileSync(certFiles.serverKey, serverPem.key);
  fs.writeFileSync(certFiles.clientCa, certs.pem(acceptedCa).cert);
  return certFiles;
}
