import type { CteCrypto, SealedSecret } from "@/modules/smartflow-docs/application/cteServer";

// Cifra do SmartFlow no servidor do TMS com WebCrypto (sem modulos do Node). Abre o envelope
// AES-256-GCM gravado pelo Central (D29: mesma chave SMARTFLOW_SECRETS_KEY, mesmo AAD) e gera o
// segredo do aviso da Focus de cada cliente (HMAC-SHA256 da chave do servidor).

function readEnv(name: string) {
  const value = typeof process !== "undefined" ? process.env[name] : undefined;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - (normalized.length % 4)) % 4));
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToBase64Url(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const encoder = new TextEncoder();

export class WebCryptoCte implements CteCrypto {
  private keyBytes(): Uint8Array<ArrayBuffer> {
    const raw = readEnv("SMARTFLOW_SECRETS_KEY");
    if (!raw) throw new Error("SMARTFLOW_SERVER_NOT_CONFIGURED");
    let key: Uint8Array<ArrayBuffer>;
    try {
      key = base64ToBytes(raw);
    } catch {
      throw new Error("SMARTFLOW_SERVER_NOT_CONFIGURED");
    }
    if (key.length !== 32) throw new Error("SMARTFLOW_SERVER_NOT_CONFIGURED");
    return key;
  }

  async sha256Hex(data: Uint8Array | string) {
    // Copia para um ArrayBuffer proprio: o WebCrypto nao aceita SharedArrayBuffer.
    const bytes = typeof data === "string" ? encoder.encode(data) : new Uint8Array(data);
    return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
  }

  async open(envelope: SealedSecret, aad: string) {
    const key = this.keyBytes();
    if (envelope.v !== 1 || envelope.alg !== "A256GCM") throw new Error("SMARTFLOW_SECRET_INVALID");
    const kid = (await this.sha256Hex(key)).slice(0, 16);
    if (envelope.kid !== kid) throw new Error("SMARTFLOW_SECRET_OTHER_KEY");
    const imported = await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["decrypt"]);
    const data = base64ToBytes(envelope.data);
    const tag = base64ToBytes(envelope.tag);
    const sealed = new Uint8Array(data.length + tag.length);
    sealed.set(data, 0);
    sealed.set(tag, data.length);
    const plain = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: base64ToBytes(envelope.iv),
        additionalData: encoder.encode(aad),
        tagLength: 128,
      },
      imported,
      sealed,
    );
    return new TextDecoder().decode(plain);
  }

  async webhookSecret(tenantId: string) {
    const imported = await crypto.subtle.importKey(
      "raw",
      this.keyBytes(),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const signature = await crypto.subtle.sign(
      "HMAC",
      imported,
      encoder.encode(`frotak:focus-webhook:v1:${tenantId}`),
    );
    return bytesToBase64Url(new Uint8Array(signature));
  }
}
