import { createHash } from "node:crypto";
import forge from "node-forge";
import type { CertificateProblem } from "@/modules/smartflow-fiscal/domain/fiscal";
import type {
  CertificateInfo,
  CertificateReader,
} from "@/modules/smartflow-fiscal/application/ports";

/** otherName da ICP-Brasil com o CNPJ do titular do e-CNPJ. */
export const ICP_CNPJ_OID = "2.16.76.1.3.3";

type AltName = { type: number; value: unknown };
type Asn1Node = { value: unknown; type?: number };

function describe(name: forge.pki.Certificate["subject"]) {
  return name.attributes
    .map((attribute) => `${attribute.shortName ?? attribute.name}=${String(attribute.value)}`)
    .join(", ");
}

function organizationsOf(name: forge.pki.Certificate["subject"]) {
  return name.attributes
    .filter((attribute) => attribute.shortName === "O" || attribute.name === "organizationName")
    .map((attribute) => String(attribute.value));
}

/** CNPJ do otherName 2.16.76.1.3.3; sem ele, o final do CN ("RAZAO SOCIAL:12345678000199"). */
export function cnpjOfCertificate(cert: forge.pki.Certificate): string | null {
  const san = cert.getExtension("subjectAltName") as { altNames?: AltName[] } | null;
  for (const alt of san?.altNames ?? []) {
    if (alt.type !== 0 || !Array.isArray(alt.value) || alt.value.length < 2) continue;
    try {
      const [oidNode, wrapped] = alt.value as [Asn1Node, Asn1Node];
      if (forge.asn1.derToOid(String(oidNode.value)) !== ICP_CNPJ_OID) continue;
      const inner = Array.isArray(wrapped.value) ? (wrapped.value[0] as Asn1Node) : wrapped;
      const raw = typeof inner?.value === "string" ? inner.value : "";
      const cnpj = raw.toUpperCase().replace(/[^0-9A-Z]/g, "");
      if (/^[0-9A-Z]{12}\d{2}$/.test(cnpj)) return cnpj;
    } catch {
      continue;
    }
  }
  const commonName = cert.subject.getField("CN") as { value?: string } | null;
  const match = /:([0-9A-Z]{12}\d{2})\s*$/i.exec(String(commonName?.value ?? ""));
  return match ? match[1].toUpperCase() : null;
}

function binary(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("binary");
}

/** Le o A1 (.pfx/.p12) com node-forge. So chave RSA, como os certificados da ICP-Brasil. */
export class ForgeCertificateReader implements CertificateReader {
  read(pfx: Uint8Array, password: string): CertificateInfo | { problem: CertificateProblem } {
    let p12: forge.pkcs12.Pkcs12Pfx;
    try {
      const asn1 = forge.asn1.fromDer(binary(pfx));
      p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      return {
        problem: /password|MAC could not be verified/i.test(message) ? "password" : "format",
      };
    }

    const keys = [
      ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
        forge.pki.oids.pkcs8ShroudedKeyBag
      ] ?? []),
      ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] ?? []),
    ]
      .map((bag) => bag.key as forge.pki.rsa.PrivateKey | undefined)
      .filter((key): key is forge.pki.rsa.PrivateKey => Boolean(key));
    if (!keys.length) return { problem: "no_key" };

    const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
      .map((bag) => bag.cert)
      .filter((cert): cert is forge.pki.Certificate => Boolean(cert));
    if (!certs.length) return { problem: "format" };

    // O certificado do titular e o que tem a mesma chave publica da chave privada.
    let leaf: forge.pki.Certificate | null = null;
    let key: forge.pki.rsa.PrivateKey | null = null;
    for (const candidate of keys) {
      const match = certs.find((cert) => {
        const publicKey = cert.publicKey as forge.pki.rsa.PublicKey;
        return (
          Boolean(publicKey?.n) &&
          publicKey.n.equals(candidate.n) &&
          publicKey.e.equals(candidate.e)
        );
      });
      if (match) {
        leaf = match;
        key = candidate;
        break;
      }
    }
    if (!leaf || !key) return { problem: "no_key" };

    const chain = certs.filter((cert) => cert !== leaf);
    const der = forge.asn1.toDer(forge.pki.certificateToAsn1(leaf)).getBytes();
    const eku = leaf.getExtension("extKeyUsage") as { clientAuth?: boolean } | null;
    const icpBrasil = [leaf.issuer, ...chain.map((cert) => cert.subject)].some((name) =>
      organizationsOf(name).includes("ICP-Brasil"),
    );
    return {
      certificate: {
        cert: forge.pki.certificateToPem(leaf),
        key: forge.pki.privateKeyToPem(key),
        chain: chain.map((cert) => forge.pki.certificateToPem(cert)),
      },
      notBefore: leaf.validity.notBefore.toISOString(),
      notAfter: leaf.validity.notAfter.toISOString(),
      sha256: createHash("sha256").update(Buffer.from(der, "binary")).digest("hex"),
      cnpj: cnpjOfCertificate(leaf),
      subject: describe(leaf.subject),
      issuer: describe(leaf.issuer),
      icpBrasil,
      clientAuth: eku?.clientAuth === true,
    };
  }
}
