import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { DomainError } from "@/core/domain/domain-error";
import type { SealedSecret, SecretBox } from "@/modules/smartflow-fiscal/application/ports";

/** Chave de 32 bytes em base64 (D29). A mesma chave fica no Central e no TMS. */
export function secretKeyFrom(base64: string) {
  const key = Buffer.from(base64.trim(), "base64");
  if (key.length !== 32) throw new Error("SMARTFLOW_SECRETS_KEY precisa ter 32 bytes em base64.");
  return key;
}

export function keyIdOf(key: Buffer) {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

/** AES-256-GCM com IV de 12 bytes e tag de 16; o AAD prende o envelope ao cliente e a chave. */
export class NodeSecretBox implements SecretBox {
  private readonly key: Buffer;
  private readonly kid: string;

  constructor(key: Buffer) {
    if (key.length !== 32) throw new Error("Chave de cifra com tamanho errado.");
    this.key = key;
    this.kid = keyIdOf(key);
  }

  seal(plain: string, aad: string): SealedSecret {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return {
      v: 1,
      alg: "A256GCM",
      kid: this.kid,
      iv: iv.toString("base64url"),
      tag: cipher.getAuthTag().toString("base64url"),
      data: data.toString("base64url"),
    };
  }

  open(sealed: SealedSecret, aad: string): string {
    if (sealed.kid !== this.kid) {
      throw new DomainError(
        "CONFLICT",
        "A credencial foi cifrada com outra chave do servidor. Grave a credencial de novo.",
      );
    }
    try {
      const decipher = createDecipheriv(
        "aes-256-gcm",
        this.key,
        Buffer.from(sealed.iv, "base64url"),
      );
      decipher.setAAD(Buffer.from(aad, "utf8"));
      decipher.setAuthTag(Buffer.from(sealed.tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(sealed.data, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    } catch {
      throw new DomainError(
        "CONFLICT",
        "Não deu para abrir a credencial gravada. Grave a credencial de novo.",
      );
    }
  }
}

/** Le SMARTFLOW_SECRETS_KEY so quando precisa: sem a chave, a tela abre e so cifrar falha. */
export class EnvSecretBox implements SecretBox {
  private box: NodeSecretBox | null = null;

  private resolve() {
    if (this.box) return this.box;
    const raw = process.env.SMARTFLOW_SECRETS_KEY?.trim();
    if (!raw) {
      throw new DomainError(
        "UNAVAILABLE",
        "O servidor ainda não tem a chave de cifra do SmartFlow. Fale com o suporte técnico.",
      );
    }
    this.box = new NodeSecretBox(secretKeyFrom(raw));
    return this.box;
  }

  seal(plain: string, aad: string) {
    return this.resolve().seal(plain, aad);
  }

  open(sealed: SealedSecret, aad: string) {
    return this.resolve().open(sealed, aad);
  }
}
