const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export class Base64FileError extends Error {
  constructor(
    readonly kind: "invalid" | "oversize",
    message: string,
  ) {
    super(message);
    this.name = "Base64FileError";
  }
}

/**
 * Checks and decodes a base64 file body. `label` starts the oversize message,
 * such as "A file sent from a chat". Callers map Base64FileError to the status
 * their route answers with.
 */
export function decodeBase64File(
  contentBase64: string,
  options: { maxBytes: number; label: string },
) {
  // Buffer.from skips what is not base64, so a broken text would be stored
  // as a shorter file.
  if (!BASE64.test(contentBase64)) {
    throw new Base64FileError("invalid", "The file is not valid base64.");
  }
  const bytes = Buffer.from(contentBase64, "base64");
  if (bytes.byteLength > options.maxBytes) {
    throw new Base64FileError(
      "oversize",
      `${options.label} can be at most ${options.maxBytes.toLocaleString("en-US")} bytes.`,
    );
  }
  return bytes;
}
