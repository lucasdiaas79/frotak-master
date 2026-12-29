// Certificados de teste do SmartFlow (so para testes e para o simulador da ANTT): uma AC de teste
// com O=ICP-Brasil, e-CNPJ com o otherName 2.16.76.1.3.3, certificado de servidor e .pfx.
// Nada aqui vale fora dos testes.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import forge from "node-forge";

export type TestKeyPair = { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey };

export type IssueOptions = {
  commonName: string;
  cnpj?: string | null;
  organization?: string;
  notBefore?: Date;
  notAfter?: Date;
  clientAuth?: boolean;
  serverAuth?: boolean;
  dnsNames?: string[];
};

function rsaKey() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
  const key = forge.pki.privateKeyFromPem(pem) as forge.pki.rsa.PrivateKey;
  return { key, publicKey: forge.pki.setRsaPublicKey(key.n, key.e) };
}

/** Serial positivo e sem zero a esquerda (o OpenSSL 3 recusa INTEGER com enchimento). */
function nextSerial() {
  const bytes = randomBytes(9);
  bytes[0] = (bytes[0] & 0x7f) | 0x01;
  return bytes.toString("hex");
}

/** AC de teste. icp: O=ICP-Brasil, como as AC da cadeia oficial. */
export function createTestCa(name: string, icp = true): TestKeyPair {
  const { key, publicKey } = rsaKey();
  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = nextSerial();
  cert.validity.notBefore = new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 86_400_000);
  const attrs = [
    { name: "commonName", value: name },
    { shortName: "OU", value: "Autoridade Certificadora de Teste FrotaK" },
    { name: "organizationName", value: icp ? "ICP-Brasil" : "FrotaK Teste" },
    { name: "countryName", value: "BR" },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: "basicConstraints", cA: true, critical: true },
    { name: "keyUsage", keyCertSign: true, cRLSign: true, critical: true },
  ]);
  cert.sign(key, forge.md.sha256.create());
  return { cert, key };
}

/** otherName [0] { OID 2.16.76.1.3.3, [0] EXPLICIT OCTET STRING cnpj } dentro do subjectAltName. */
function subjectAltName(cnpj: string | null | undefined, dnsNames: string[]) {
  const asn1 = forge.asn1;
  const names = [];
  if (cnpj) {
    names.push(
      asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
        asn1.create(
          asn1.Class.UNIVERSAL,
          asn1.Type.OID,
          false,
          asn1.oidToDer("2.16.76.1.3.3").getBytes(),
        ),
        asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
          asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, cnpj),
        ]),
      ]),
    );
  }
  for (const dns of dnsNames) {
    names.push(asn1.create(asn1.Class.CONTEXT_SPECIFIC, 2, false, dns));
  }
  return asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, names);
}

export function issueCertificate(ca: TestKeyPair, options: IssueOptions): TestKeyPair {
  const { key, publicKey } = rsaKey();
  const cert = forge.pki.createCertificate();
  cert.publicKey = publicKey;
  cert.serialNumber = nextSerial();
  cert.validity.notBefore = options.notBefore ?? new Date(Date.now() - 86_400_000);
  cert.validity.notAfter = options.notAfter ?? new Date(Date.now() + 365 * 86_400_000);
  cert.setSubject([
    { name: "commonName", value: options.commonName },
    { name: "organizationName", value: options.organization ?? "ICP-Brasil" },
    { name: "countryName", value: "BR" },
  ]);
  cert.setIssuer(ca.cert.subject.attributes);
  const extensions: Array<Record<string, unknown>> = [
    { name: "basicConstraints", cA: false },
    { name: "keyUsage", digitalSignature: true, keyEncipherment: true },
  ];
  if (options.clientAuth !== false || options.serverAuth) {
    extensions.push({
      name: "extKeyUsage",
      clientAuth: options.clientAuth !== false,
      serverAuth: options.serverAuth === true,
    });
  }
  if (options.cnpj || options.dnsNames?.length) {
    extensions.push({
      id: "2.5.29.17",
      name: "subjectAltName",
      value: subjectAltName(options.cnpj, options.dnsNames ?? []),
    });
  }
  cert.setExtensions(extensions);
  cert.sign(ca.key, forge.md.sha256.create());
  return { cert, key };
}

/** .pfx com a chave, o certificado e a cadeia. algorithm: aes256 (OpenSSL 3) ou 3des (legado). */
export function toPfx(
  holder: TestKeyPair,
  chain: forge.pki.Certificate[],
  password: string,
  algorithm: "aes256" | "3des" = "aes256",
) {
  const asn1 = forge.pkcs12.toPkcs12Asn1(holder.key, [holder.cert, ...chain], password, {
    algorithm,
    generateLocalKeyId: true,
    friendlyName: "frotak-teste",
  });
  return new Uint8Array(Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary"));
}

export function pem(pair: TestKeyPair) {
  return {
    cert: forge.pki.certificateToPem(pair.cert),
    key: forge.pki.privateKeyToPem(pair.key),
  };
}
