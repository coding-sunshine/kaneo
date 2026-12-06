import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  type HeadObjectCommandOutput,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createId } from "@paralleldrive/cuid2";
import { config } from "dotenv-mono";
import { resolveFileSecret } from "../utils/file-secret";
import { describeStorageError } from "./describe-storage-error";
import {
  headUploadedObject,
  isMissingObjectError,
} from "./head-uploaded-object";

config();

const DEFAULT_MAX_IMAGE_UPLOAD_BYTES = 50 * 1024 * 1024;
const DEFAULT_PRESIGN_TTL_SECONDS = 300;

const allowedImageMimeTypes = new Set([
  "image/apng",
  "image/avif",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export function isImageContentType(contentType: string) {
  return allowedImageMimeTypes.has(contentType.toLowerCase());
}

type UploadSurface = "description" | "comment" | "attachment";

type StorageConfig = {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl?: string;
  keyPrefix: string;
  forcePathStyle: boolean;
  maxImageUploadBytes: number;
  presignTtlSeconds: number;
};

type TaskImageUploadContext = {
  workspaceId: string;
  projectId: string;
  taskId: string;
  surface: UploadSurface;
  filename: string;
  contentType: string;
};

type TaskImageUploadUrl = {
  key: string;
  uploadUrl: string;
  headers: Record<string, string>;
};

type ProjectBackgroundUploadContext = {
  workspaceId: string;
  projectId: string;
  contentType: string;
  size: number;
};

type ProjectBackgroundUploadUrl = {
  key: string;
  uploadUrl: string;
  version: string;
  headers: Record<string, string>;
};

type AssetObject = {
  body: unknown;
  contentType: string | undefined;
  contentLength: number | undefined;
  etag: string | undefined;
  lastModified: Date | undefined;
};

let clientCache:
  | {
      cacheKey: string;
      client: S3Client;
    }
  | undefined;

function env(name: string) {
  return process.env[name]?.trim() || "";
}

export function parseBoolean(value: string | undefined, fallback: boolean) {
  if (value === undefined || value.trim() === "") return fallback;
  return value.trim().toLowerCase() === "true";
}

export function parsePositiveInt(value: string | undefined, fallback: number) {
  const parsed = Number.parseInt(value?.trim() || "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

/**
 * Resolves static S3 credentials from the access key pair.
 *
 * Returns the explicit credentials only when BOTH the access key id and secret
 * are provided. When neither is set, returns `undefined` so the AWS SDK falls
 * back to its default credential provider chain (EC2 instance profile, ECS task
 * role, EKS IRSA, environment variables, or shared config), enabling
 * IAM-role-based access without static keys.
 *
 * Throws when exactly one of the two is set, since that is almost always a
 * misconfiguration rather than an intentional fallback.
 */
export function resolveS3Credentials(
  accessKeyId: string,
  secretAccessKey: string,
): { accessKeyId: string; secretAccessKey: string } | undefined {
  const hasAccessKeyId = Boolean(accessKeyId);
  const hasSecretAccessKey = Boolean(secretAccessKey);

  if (hasAccessKeyId !== hasSecretAccessKey) {
    throw new Error(
      "Incomplete S3 credentials. Set both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither to use the default AWS credential provider chain (IAM role / IRSA / environment).",
    );
  }

  if (hasAccessKeyId && hasSecretAccessKey) {
    return { accessKeyId, secretAccessKey };
  }

  return undefined;
}

// Upload routes return this error to clients, so keep the file path out of it.
function storageSecret(name: string) {
  try {
    return resolveFileSecret(name)?.trim() || "";
  } catch {
    throw new Error(`S3 uploads are not configured. ${name}_FILE is invalid.`);
  }
}

function getStorageConfig(): StorageConfig {
  const endpoint = env("S3_ENDPOINT");
  const bucket = env("S3_BUCKET");
  if (!endpoint || !bucket) {
    throw new Error(
      "S3 uploads are not configured. Set S3_ENDPOINT and S3_BUCKET (and either both S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY, or neither to use the default AWS credential provider chain / IAM role).",
    );
  }

  const accessKeyId = storageSecret("S3_ACCESS_KEY_ID");
  const secretAccessKey = storageSecret("S3_SECRET_ACCESS_KEY");

  // Validate the access key pair early so misconfiguration surfaces here rather
  // than as an opaque signing error later.
  resolveS3Credentials(accessKeyId, secretAccessKey);

  return {
    endpoint,
    region: env("S3_REGION") || "us-east-1",
    bucket,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl: env("S3_PUBLIC_BASE_URL") || undefined,
    keyPrefix: env("S3_KEY_PREFIX"),
    forcePathStyle: parseBoolean(process.env.S3_FORCE_PATH_STYLE, true),
    maxImageUploadBytes: parsePositiveInt(
      process.env.S3_MAX_IMAGE_UPLOAD_BYTES,
      DEFAULT_MAX_IMAGE_UPLOAD_BYTES,
    ),
    presignTtlSeconds: parsePositiveInt(
      process.env.S3_PRESIGN_TTL_SECONDS,
      DEFAULT_PRESIGN_TTL_SECONDS,
    ),
  };
}

function getMaxImageUploadBytes() {
  return parsePositiveInt(
    process.env.S3_MAX_IMAGE_UPLOAD_BYTES,
    DEFAULT_MAX_IMAGE_UPLOAD_BYTES,
  );
}

function getClient(config: StorageConfig) {
  const cacheKey = JSON.stringify({
    endpoint: config.endpoint,
    region: config.region,
    accessKeyId: config.accessKeyId,
    bucket: config.bucket,
    forcePathStyle: config.forcePathStyle,
  });

  if (clientCache?.cacheKey === cacheKey) {
    return clientCache.client;
  }

  const clientConfig: S3ClientConfig = {
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: config.forcePathStyle,
    // Avoid auto-injecting checksum params for presigned PUT URLs. Some
    // S3-compatible providers (e.g. Garage/R2) reject mismatched hoisted CRCs.
    requestChecksumCalculation: "WHEN_REQUIRED",
  };

  const credentials = resolveS3Credentials(
    config.accessKeyId,
    config.secretAccessKey,
  );

  // Only pin explicit credentials when both keys are provided. Otherwise leave
  // `credentials` unset so the AWS SDK resolves them from its default provider
  // chain (EC2 instance profile, ECS task role, EKS IRSA, env, shared config),
  // which is how IAM-role-based access works.
  if (credentials) {
    clientConfig.credentials = credentials;
  }

  const client = new S3Client(clientConfig);
  clientCache = { cacheKey, client };
  return client;
}

export function sanitizePathSegment(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^-+|-+$/g, "") || "file"
  );
}

export function getFileExtension(filename: string) {
  const normalized = filename.trim();
  const extension = normalized.includes(".")
    ? normalized.split(".").pop() || ""
    : "";

  return sanitizePathSegment(extension).slice(0, 12);
}

export function buildObjectKeyPrefix(
  context: Omit<TaskImageUploadContext, "filename" | "contentType">,
) {
  const surfaceFolder = {
    comment: "comments",
    attachment: "attachments",
    description: "descriptions",
  }[context.surface];

  return [
    "workspace",
    sanitizePathSegment(context.workspaceId),
    "project",
    sanitizePathSegment(context.projectId),
    "task",
    sanitizePathSegment(context.taskId),
    surfaceFolder,
  ].join("/");
}

function buildObjectFileName(filename: string) {
  const extension = getFileExtension(filename);
  const timestamp = Date.now();
  const randomId = createId();

  const baseName = sanitizePathSegment(
    filename.replace(/\.[^/.]+$/, "") || "image",
  ).slice(0, 64);

  return extension
    ? `${baseName}-${timestamp}-${randomId}.${extension}`
    : `${baseName}-${timestamp}-${randomId}`;
}

export function buildObjectKey(context: TaskImageUploadContext) {
  return `${buildObjectKeyPrefix(context)}/${buildObjectFileName(context.filename)}`;
}

type DocumentFileContext = { workspaceId: string; documentId: string };

/** No team or issue in the key: a document moves between them. */
function buildDocumentFileObjectKeyPrefix(context: DocumentFileContext) {
  return [
    "workspace",
    sanitizePathSegment(context.workspaceId),
    "document",
    sanitizePathSegment(context.documentId),
  ].join("/");
}

type ChatFileContext = { workspaceId: string; channelId: string };

function buildChatFileObjectKeyPrefix(context: ChatFileContext) {
  return [
    "workspace",
    sanitizePathSegment(context.workspaceId),
    "chat",
    sanitizePathSegment(context.channelId),
  ].join("/");
}

export function buildProjectBackgroundObjectKey(
  context: Pick<ProjectBackgroundUploadContext, "workspaceId" | "projectId">,
) {
  const objectKeyPrefix = buildProjectBackgroundObjectKeyPrefix(context);
  const version = createId();

  const fileName = `background-${version}`;

  return {
    rawKey: `${objectKeyPrefix}/${fileName}`,
    version,
  };
}

export function buildProjectBackgroundObjectKeyPrefix(
  context: Pick<ProjectBackgroundUploadContext, "workspaceId" | "projectId">,
) {
  return [
    "workspace",
    sanitizePathSegment(context.workspaceId),
    "project",
    sanitizePathSegment(context.projectId),
    "backgrounds",
  ].join("/");
}

export function buildWorkspaceEmojiObjectKeyPrefix(workspaceId: string) {
  return ["workspace", sanitizePathSegment(workspaceId), "emoji"].join("/");
}

export function applyKeyPrefix(prefix: string, key: string) {
  if (!prefix) return key;
  const trimmed = prefix.replace(/\/+$/, "");
  return `${trimmed}/${key}`;
}

export function validateTaskAssetUploadInput(
  contentType: string,
  size: number,
) {
  const maxImageUploadBytes = getMaxImageUploadBytes();

  if (!contentType.trim()) {
    throw new Error("A valid content type is required.");
  }

  if (!Number.isSafeInteger(size) || size <= 0) {
    throw new Error("Upload size must be a positive safe integer.");
  }

  if (size > maxImageUploadBytes) {
    throw new Error(
      `Upload exceeds the maximum upload size of ${Math.floor(maxImageUploadBytes / (1024 * 1024))}MB.`,
    );
  }
}

export function validateProjectBackgroundUploadInput(
  contentType: string,
  size: number,
) {
  const maxImageUploadBytes = getMaxImageUploadBytes();

  if (!contentType.trim()) {
    throw new Error("A valid content type is required.");
  }

  if (!isImageContentType(contentType)) {
    throw new Error(
      `Unsupported content type "${contentType}". Upload a supported image.`,
    );
  }

  if (size <= 0) {
    throw new Error("Upload size must be greater than zero.");
  }

  if (size > maxImageUploadBytes) {
    throw new Error(
      `Upload exceeds the maximum upload size of ${Math.floor(maxImageUploadBytes / (1024 * 1024))}MB.`,
    );
  }
}

export async function createTaskImageUploadUrl(
  context: TaskImageUploadContext & { size: number },
): Promise<TaskImageUploadUrl> {
  validateTaskAssetUploadInput(context.contentType, context.size);
  return presignUpload(buildObjectKey(context), context);
}

export async function createDocumentFileUploadUrl(
  context: DocumentFileContext & {
    filename: string;
    contentType: string;
    size: number;
  },
): Promise<TaskImageUploadUrl> {
  validateTaskAssetUploadInput(context.contentType, context.size);
  return presignUpload(
    `${buildDocumentFileObjectKeyPrefix(context)}/${buildObjectFileName(context.filename)}`,
    context,
  );
}

export async function createChatFileUploadUrl(
  context: ChatFileContext & {
    filename: string;
    contentType: string;
    size: number;
  },
): Promise<TaskImageUploadUrl> {
  validateTaskAssetUploadInput(context.contentType, context.size);
  return presignUpload(
    `${buildChatFileObjectKeyPrefix(context)}/${buildObjectFileName(context.filename)}`,
    context,
  );
}

async function presignUpload(
  rawKey: string,
  context: { contentType: string; size: number },
): Promise<TaskImageUploadUrl> {
  const config = getStorageConfig();
  const client = getClient(config);
  const key = applyKeyPrefix(config.keyPrefix, rawKey);

  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    ContentType: context.contentType,
    ContentLength: context.size,
  });

  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: config.presignTtlSeconds,
    signableHeaders: new Set(["content-length", "content-type"]),
  });

  return {
    key,
    uploadUrl,
    headers: {
      // The browser supplies Content-Length from the File body. It is signed,
      // but must not be set by JS because it is a forbidden request header.
      "Content-Type": context.contentType,
    },
  };
}

export async function createProjectBackgroundUploadUrl(
  context: ProjectBackgroundUploadContext,
): Promise<ProjectBackgroundUploadUrl> {
  validateProjectBackgroundUploadInput(context.contentType, context.size);
  const config = getStorageConfig();
  const client = getClient(config);
  const { rawKey, version } = buildProjectBackgroundObjectKey(context);
  const key = applyKeyPrefix(config.keyPrefix, rawKey);

  const command = new PutObjectCommand({
    Bucket: config.bucket,
    Key: key,
    ContentType: context.contentType,
    ContentLength: context.size,
  });

  const uploadUrl = await getSignedUrl(client, command, {
    expiresIn: config.presignTtlSeconds,
    signableHeaders: new Set(["content-length", "content-type"]),
  });

  return {
    key,
    uploadUrl,
    version,
    headers: {
      "Content-Type": context.contentType,
    },
  };
}

/** Presigned PUT for a workspace custom emoji image; the caller validates input. */
export async function createWorkspaceEmojiUploadUrl(context: {
  workspaceId: string;
  contentType: string;
  size: number;
}) {
  const config = getStorageConfig();
  const client = getClient(config);
  const version = createId();
  const rawKey = `${buildWorkspaceEmojiObjectKeyPrefix(context.workspaceId)}/emoji-${version}`;
  const key = applyKeyPrefix(config.keyPrefix, rawKey);

  const uploadUrl = await getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      ContentType: context.contentType,
      ContentLength: context.size,
    }),
    {
      expiresIn: config.presignTtlSeconds,
      signableHeaders: new Set(["content-length", "content-type"]),
    },
  );

  return {
    key,
    uploadUrl,
    version,
    headers: { "Content-Type": context.contentType },
  };
}

export function assertWorkspaceEmojiKeyMatchesContext(
  key: string,
  context: { workspaceId: string; version: string },
) {
  const config = getStorageConfig();
  const prefix = applyKeyPrefix(
    config.keyPrefix,
    buildWorkspaceEmojiObjectKeyPrefix(context.workspaceId),
  );
  // Exact match, not a prefix test: a traversal suffix must not reach
  // another workspace's objects.
  return (
    /^[A-Za-z0-9_-]+$/.test(context.version) &&
    key === `${prefix}/emoji-${context.version}`
  );
}

export class InvalidUploadedAssetError extends Error {}

/** Call only after checking the object's task/workspace key prefix. */
export async function verifyTaskAssetUpload(
  key: string,
  expected: { size: number; contentType: string },
) {
  const config = getStorageConfig();
  const client = getClient(config);
  const abortSignal = AbortSignal.timeout(10_000);
  let object: HeadObjectCommandOutput;
  try {
    object = await headUploadedObject(client, config.bucket, key, abortSignal);
  } catch (error) {
    if (isMissingObjectError(error)) {
      throw new InvalidUploadedAssetError("Uploaded object was not found.");
    }
    // Provider errors may include endpoints, signed URLs or other secrets.
    console.error(
      "Unable to verify uploaded object:",
      describeStorageError(error),
    );
    throw new Error("Unable to verify uploaded object.");
  }

  const size = object.ContentLength;
  if (typeof size === "number" && size > config.maxImageUploadBytes) {
    // Also remove oversized objects made with a still-valid older upload URL.
    // Invalid client size claims never cause deletion of an in-limit object.
    try {
      await client.send(
        new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
        { abortSignal },
      );
    } catch (error) {
      console.error(
        "Unable to remove oversized uploaded object:",
        describeStorageError(error),
      );
      throw new Error("Unable to remove oversized uploaded object.");
    }
    throw new InvalidUploadedAssetError(
      "Uploaded object exceeds the maximum upload size.",
    );
  }
  if (
    !Number.isSafeInteger(size) ||
    !size ||
    size !== expected.size ||
    !object.ContentType ||
    object.ContentType.toLowerCase() !== expected.contentType.toLowerCase()
  ) {
    throw new InvalidUploadedAssetError(
      "Uploaded object does not match the declared size and content type.",
    );
  }
  return { size, contentType: object.ContentType };
}

export function assertStorageConfigured() {
  return getStorageConfig();
}

export function isStorageConfigured() {
  try {
    getStorageConfig();
    return true;
  } catch {
    return false;
  }
}

/** Check that the bucket answers with the configured credentials. */
export async function headStorageBucket(abortSignal: AbortSignal) {
  const config = getStorageConfig();
  await getClient(config).send(
    new HeadBucketCommand({ Bucket: config.bucket }),
    {
      abortSignal,
    },
  );
}

export function assertTaskImageKeyMatchesContext(
  key: string,
  context: Omit<TaskImageUploadContext, "filename" | "contentType">,
) {
  return isObjectDirectlyUnder(key, buildObjectKeyPrefix(context));
}

/** True for a key issued for a file of this document, and for no other key. */
export function isDocumentFileKey(key: string, context: DocumentFileContext) {
  return isObjectDirectlyUnder(key, buildDocumentFileObjectKeyPrefix(context));
}

/** True for a key issued for a file of this chat channel, and for no other key. */
export function isChatFileKey(key: string, context: ChatFileContext) {
  return isObjectDirectlyUnder(key, buildChatFileObjectKeyPrefix(context));
}

function isObjectDirectlyUnder(key: string, objectPrefix: string) {
  const config = getStorageConfig();
  const fullPrefix = `${applyKeyPrefix(config.keyPrefix, objectPrefix)}/`;

  if (!key.startsWith(fullPrefix)) {
    return false;
  }

  // The prefix alone is not enough: gateways that normalize paths would let
  // a traversal suffix walk back out into another workspace's objects.
  const suffix = key.slice(fullPrefix.length);
  return /^[A-Za-z0-9._-]+$/.test(suffix) && !suffix.startsWith(".");
}

export function assertProjectBackgroundKeyMatchesContext(
  key: string,
  context: Pick<ProjectBackgroundUploadContext, "workspaceId" | "projectId"> & {
    version: string;
  },
) {
  const config = getStorageConfig();
  const objectPrefix = buildProjectBackgroundObjectKeyPrefix(context);
  const fullPrefix = `${applyKeyPrefix(config.keyPrefix, objectPrefix)}/`;

  if (!key.startsWith(fullPrefix)) {
    return false;
  }

  // The prefix alone is not enough: gateways that normalize paths would let
  // a traversal suffix walk back out into another workspace's objects.
  if (!/^[A-Za-z0-9_-]+$/.test(context.version)) {
    return false;
  }
  const suffix = key.slice(fullPrefix.length);
  return suffix === `background-${context.version}`;
}

export async function getPrivateObject(key: string): Promise<AssetObject> {
  const config = getStorageConfig();
  const client = getClient(config);
  const response = await client.send(
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: key,
    }),
  );

  if (!response.Body) {
    throw new Error("Storage object body is missing.");
  }

  const body =
    "transformToWebStream" in response.Body
      ? response.Body.transformToWebStream()
      : Readable.toWeb(response.Body as Readable);

  return {
    body,
    contentType: response.ContentType,
    contentLength: response.ContentLength,
    etag: response.ETag,
    lastModified: response.LastModified,
  };
}

export async function copyTaskAssetObject({
  sourceKey,
  destination,
}: {
  sourceKey: string;
  destination: TaskImageUploadContext;
}): Promise<string> {
  const config = getStorageConfig();
  const client = getClient(config);
  const key = applyKeyPrefix(config.keyPrefix, buildObjectKey(destination));

  await client.send(
    new CopyObjectCommand({
      Bucket: config.bucket,
      CopySource: [config.bucket, ...sourceKey.split("/")]
        .map(encodeURIComponent)
        .join("/"),
      Key: key,
    }),
  );

  return key;
}

/**
 * Copies a stored object into a document's own files. The copy is stored as
 * `contentType`, whatever the source was stored as: the asset route serves the
 * stored type first.
 */
export async function copyToDocumentFile({
  sourceKey,
  filename,
  contentType,
  ...context
}: DocumentFileContext & {
  sourceKey: string;
  filename: string;
  contentType: string;
}): Promise<string> {
  const config = getStorageConfig();
  const client = getClient(config);
  const key = applyKeyPrefix(
    config.keyPrefix,
    `${buildDocumentFileObjectKeyPrefix(context)}/${buildObjectFileName(filename)}`,
  );

  await client.send(
    new CopyObjectCommand({
      Bucket: config.bucket,
      CopySource: [config.bucket, ...sourceKey.split("/")]
        .map(encodeURIComponent)
        .join("/"),
      Key: key,
      ContentType: contentType,
      MetadataDirective: "REPLACE",
    }),
  );

  return key;
}

/** Stores bytes the API received itself as one of a document's files. */
export async function putDocumentFile({
  filename,
  contentType,
  body,
  ...context
}: DocumentFileContext & {
  filename: string;
  contentType: string;
  body: Uint8Array;
}): Promise<string> {
  const config = getStorageConfig();
  const key = applyKeyPrefix(
    config.keyPrefix,
    `${buildDocumentFileObjectKeyPrefix(context)}/${buildObjectFileName(filename)}`,
  );
  await getClient(config).send(
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: key,
      Body: body,
      ContentType: contentType,
      ContentLength: body.byteLength,
    }),
  );
  return key;
}

type TaskFileContext = Omit<
  TaskImageUploadContext,
  "filename" | "contentType"
> & {
  userId: string;
  idempotencyKey: string;
};

/**
 * The key of a file an assistant stores on a task. It comes from the caller's
 * idempotency key, not from a random id, so a retry with the same key finds
 * the row the first call made (`asset.object_key` is unique).
 */
export function taskFileObjectKey(
  context: TaskFileContext & { filename: string },
) {
  const config = getStorageConfig();
  const hash = createHash("sha256")
    .update(`${context.userId}:${context.taskId}:${context.idempotencyKey}`)
    .digest("hex");
  const extension = getFileExtension(context.filename);
  return applyKeyPrefix(
    config.keyPrefix,
    `${buildObjectKeyPrefix(context)}/${extension ? `${hash}.${extension}` : hash}`,
  );
}

/** Stores bytes the API received itself as a file of a task. */
export async function putTaskFile({
  filename,
  contentType,
  body,
  ...context
}: TaskFileContext & {
  filename: string;
  contentType: string;
  body: Uint8Array;
}): Promise<string> {
  const config = getStorageConfig();
  const key = taskFileObjectKey({ filename, ...context });
  try {
    await getClient(config).send(
      new PutObjectCommand({
        Bucket: config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.byteLength,
        // The key holds one idempotency key's file: a second writer must not
        // replace it.
        IfNoneMatch: "*",
      }),
    );
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } })
      .$metadata?.httpStatusCode;
    // 412 PreconditionFailed (SeaweedFS, S3) or 409 ConditionalRequestConflict
    // (S3 while a concurrent write to the key is in flight): already stored.
    if (status !== 412 && status !== 409) throw error;
  }
  return key;
}

export async function deleteS3Object(key: string): Promise<void> {
  const config = getStorageConfig();
  const client = getClient(config);
  await client.send(
    new DeleteObjectCommand({
      Bucket: config.bucket,
      Key: key,
    }),
  );
}
