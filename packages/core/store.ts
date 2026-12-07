import fs from "node:fs/promises";
import { constants, createWriteStream } from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { capture, restore, safePath } from "./index.ts";
import { publishNoReplace } from "./atomic.ts";
import { throwIfCancelled } from "./processes.ts";
import {
  V2_LIMITS,
  snapshotMetadata,
  validateStreamingManifest,
  visitSnapshotPayloads,
  writeFullSnapshot,
} from "./stream-v2.ts";
import type { CaptureOptions, RestoreOptions, Manifest } from "./types.ts";

type StoreConfig = { format: 1; id: string; salt: string; check: string };
type Store = { root: string; config: StoreConfig; key: Buffer };
type Blob = { size: number; checksum: string };
type Payload = Blob & { open: () => AsyncIterable<Buffer> };
const digest = (value: Buffer | string) =>
  crypto.createHash("sha256").update(value).digest("hex");
const maximumEntries = 100000;
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const isMissing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT";
function validateId(id: string) {
  if (!validId(id))
    throw new Error("Choose a complete 64-character checkpoint or object ID");
}
function blobs(manifest: Manifest): Blob[] {
  return [
    ...manifest.files.filter((file) => file.type === "file"),
    ...manifest.databases,
    ...(manifest.volumes ?? []),
  ] as Blob[];
}
async function directory(file: string) {
  const stat = await fs.lstat(file);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error(
      "Snapshot store directories must be real directories, not symbolic links",
    );
}
async function privateWork(store: Store) {
  await directory(path.join(store.root, "work"));
  const work = await fs.mkdtemp(path.join(store.root, "work", "operation-"));
  await fs.chmod(work, 0o700);
  return work;
}
async function readSmall(file: string, maximum: number) {
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maximum)
      throw new Error("Snapshot store metadata exceeds its permitted size");
    const bytes = Buffer.alloc(stat.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        length,
        bytes.length - length,
        length,
      );
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length > maximum || length !== stat.size)
      throw new Error("Snapshot store metadata changed while reading");
    return bytes.subarray(0, length);
  } finally {
    await handle.close();
  }
}
async function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(
      password,
      Buffer.from(salt, "hex"),
      32,
      { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 ** 2 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
}
function passwordCheck(key: Buffer, id: string) {
  return crypto
    .createHmac("sha256", key)
    .update("devteleport-store-v1:" + id)
    .digest("hex");
}
async function openStore(location: string, password: string): Promise<Store> {
  await directory(path.resolve(location));
  const root = await fs.realpath(location);
  const bytes = await readSmall(path.join(root, "store.json"), 4096);
  let config: StoreConfig;
  try {
    config = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("Invalid snapshot store configuration");
  }
  if (
    !config ||
    config.format !== 1 ||
    typeof config.id !== "string" ||
    typeof config.salt !== "string" ||
    !/^[a-f0-9]{32}$/.test(config.id) ||
    !/^[a-f0-9]{32}$/.test(config.salt) ||
    !validId(config.check)
  )
    throw new Error("Invalid snapshot store configuration");
  const key = await derive(password, config.salt);
  if (
    !crypto.timingSafeEqual(
      Buffer.from(passwordCheck(key, config.id), "hex"),
      Buffer.from(config.check, "hex"),
    )
  ) {
    key.fill(0);
    throw new Error(
      "Incorrect store passphrase or damaged store configuration",
    );
  }
  try {
    for (const name of ["objects", "snapshots", "work"])
      await directory(path.join(root, name));
    return { root, config, key };
  } catch (error) {
    key.fill(0);
    throw error;
  }
}
async function withStore<T>(
  location: string,
  password: string,
  action: (store: Store) => Promise<T>,
) {
  const store = await openStore(location, password);
  try {
    return await action(store);
  } finally {
    store.key.fill(0);
  }
}
async function objectPath(store: Store, id: string, create = false) {
  validateId(id);
  const shard = path.join(store.root, "objects", id.slice(0, 2));
  if (create)
    try {
      await fs.mkdir(shard, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  await directory(path.join(store.root, "objects"));
  await directory(shard);
  return path.join(shard, id.slice(2) + ".dtpo");
}
async function checkpointPath(store: Store, id: string) {
  validateId(id);
  await directory(path.join(store.root, "snapshots"));
  return path.join(store.root, "snapshots", id + ".dtpm");
}
function contentKey(store: Store, kind: string, id: string) {
  return crypto
    .createHmac("sha256", store.key)
    .update(kind + ":" + id)
    .digest();
}
function aad(store: Store, kind: string, id: string, size: number) {
  return Buffer.from(
    JSON.stringify(["devteleport-cas-v1", store.config.id, kind, id, size]),
  );
}
/** Decrypted data is streamed only to private encryption/staging or a bounded metadata buffer. */
async function* decrypt(
  store: Store,
  file: string,
  kind: "object" | "checkpoint",
  id: string,
  expectedSize?: number,
): AsyncGenerator<Buffer> {
  validateId(id);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  const key = contentKey(store, kind, id);
  try {
    const stat = await handle.stat(),
      size = stat.size - 32;
    if (
      !stat.isFile() ||
      size < 0 ||
      size > (kind === "checkpoint" ? V2_LIMITS.metadata : V2_LIMITS.file) ||
      (expectedSize !== undefined && size !== expectedSize)
    )
      throw new Error("Stored content size mismatch");
    const header = Buffer.alloc(16),
      tag = Buffer.alloc(16);
    if (
      (await handle.read(header, 0, 16, 0)).bytesRead !== 16 ||
      (await handle.read(tag, 0, 16, stat.size - 16)).bytesRead !== 16 ||
      header.subarray(0, 4).toString() !== "DTC1"
    )
      throw new Error("Invalid encrypted store content");
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      header.subarray(4),
    );
    decipher.setAAD(aad(store, kind, id, size));
    decipher.setAuthTag(tag);
    const hash = crypto.createHash("sha256");
    let count = 0;
    if (size)
      for await (const chunk of handle.createReadStream({
        start: 16,
        end: 15 + size,
        autoClose: false,
        highWaterMark: V2_LIMITS.chunk,
      })) {
        throwIfCancelled();
        const bytes = decipher.update(chunk);
        hash.update(bytes);
        count += bytes.length;
        yield bytes;
      }
    const final = decipher.final();
    hash.update(final);
    count += final.length;
    if (final.length) yield final;
    if (count !== size || hash.digest("hex") !== id)
      throw new Error("Stored content checksum mismatch");
    const after = await handle.stat();
    if (
      after.size !== stat.size ||
      after.mtimeMs !== stat.mtimeMs ||
      after.ctimeMs !== stat.ctimeMs
    )
      throw new Error("Stored content changed during verification");
  } finally {
    key.fill(0);
    await handle.close();
  }
}
async function verifyInput(blob: Payload) {
  const hash = crypto.createHash("sha256");
  let size = 0;
  for await (const chunk of blob.open()) {
    throwIfCancelled();
    size += chunk.length;
    if (size > blob.size) throw new Error("Archive payload size mismatch");
    hash.update(chunk);
  }
  if (size !== blob.size || hash.digest("hex") !== blob.checksum)
    throw new Error("Archive payload checksum mismatch");
}
async function verifyObject(store: Store, id: string, size?: number) {
  const file = await objectPath(store, id);
  for await (const _chunk of decrypt(store, file, "object", id, size)) {
    /* Verify every authenticated byte. */
  }
}
async function encrypt(
  store: Store,
  kind: "object" | "checkpoint",
  blob: Payload,
  target: string,
  work: string,
) {
  const partial = path.join(work, crypto.randomUUID() + ".encrypted-partial"),
    key = contentKey(store, kind, blob.checksum);
  const header = Buffer.concat([Buffer.from("DTC1"), crypto.randomBytes(12)]);
  try {
    const cipher = crypto.createCipheriv(
      "aes-256-gcm",
      key,
      header.subarray(4),
    );
    cipher.setAAD(aad(store, kind, blob.checksum, blob.size));
    async function* content() {
      const hash = crypto.createHash("sha256");
      let size = 0;
      for await (const chunk of blob.open()) {
        throwIfCancelled();
        size += chunk.length;
        if (size > blob.size) throw new Error("Archive payload size mismatch");
        hash.update(chunk);
        yield chunk;
      }
      if (size !== blob.size || hash.digest("hex") !== blob.checksum)
        throw new Error("Archive payload checksum mismatch");
    }
    const output = createWriteStream(partial, { flags: "wx", mode: 0o600 });
    output.write(header);
    await pipeline(Readable.from(content()), cipher, output);
    await fs.appendFile(partial, cipher.getAuthTag());
    const handle = await fs.open(partial, "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    throwIfCancelled();
    try {
      await publishNoReplace(partial, target);
      return true;
    } catch (error) {
      // Another capture may have published exactly the same content first.
      try {
        for await (const _chunk of decrypt(
          store,
          target,
          kind,
          blob.checksum,
          blob.size,
        )) {
        }
        return false;
      } catch {
        throw error;
      }
    }
  } finally {
    key.fill(0);
    await fs.rm(partial, { force: true });
  }
}
function fullManifest(manifest: Manifest): Manifest {
  const result = structuredClone(manifest);
  result.formatVersion = 2;
  delete result.incremental;
  for (const file of result.files) {
    delete file.inherited;
    if (file.type === "file") file.data = "";
  }
  for (const blob of [...result.databases, ...(result.volumes ?? [])])
    blob.data = "";
  return validateStreamingManifest(result);
}
async function readCheckpoint(store: Store, id: string) {
  const file = await checkpointPath(store, id),
    parts: Buffer[] = [];
  for await (const chunk of decrypt(store, file, "checkpoint", id))
    parts.push(chunk);
  let manifest: Manifest;
  try {
    manifest = JSON.parse(Buffer.concat(parts).toString("utf8"));
    validateStreamingManifest(manifest);
  } catch {
    throw new Error("Invalid checkpoint metadata");
  }
  if (
    manifest.formatVersion !== 2 ||
    blobs(manifest).some((blob) => (blob as { data?: string }).data !== "")
  )
    throw new Error(
      "Checkpoint must contain a full content inventory with external payloads",
    );
  return manifest;
}
async function checkpointIds(
  store: Store,
  problems?: { kind: string; id: string; reason: string }[],
) {
  const entries = await fs.readdir(path.join(store.root, "snapshots"), {
    withFileTypes: true,
  });
  if (entries.length > maximumEntries)
    throw new Error("Snapshot store exceeds the checkpoint scan limit");
  return entries
    .flatMap((entry) => {
      if (
        !entry.isFile() ||
        !entry.name.endsWith(".dtpm") ||
        !validId(entry.name.slice(0, -5))
      ) {
        if (!problems)
          throw new Error(
            "Unexpected file or symbolic link in checkpoint directory",
          );
        problems.push({
          kind: "checkpoint",
          id: entry.name,
          reason: "Unexpected file or symbolic link in checkpoint directory",
        });
        return [];
      }
      return [entry.name.slice(0, -5)];
    })
    .sort();
}
async function saveArchive(
  store: Store,
  file: string,
  password: string,
  base: string | undefined,
  work: string,
  onProgress?: CaptureOptions["onProgress"],
) {
  return visitSnapshotPayloads(
    file,
    password,
    base,
    async (manifest, payloads) => {
      const stats = {
        newObjects: 0,
        newBytes: 0,
        reusedReferences: 0,
        reusedBytes: 0,
      };
      for (const blob of payloads) {
        throwIfCancelled();
        onProgress?.("Storing content " + blob.checksum.slice(0, 12));
        const target = await objectPath(store, blob.checksum, true);
        let exists = false;
        try {
          await fs.lstat(target);
          exists = true;
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
        if (exists) {
          await verifyInput(blob);
          await verifyObject(store, blob.checksum, blob.size);
          stats.reusedReferences++;
          stats.reusedBytes += blob.size;
        } else if (await encrypt(store, "object", blob, target, work)) {
          stats.newObjects++;
          stats.newBytes += blob.size;
        } else {
          stats.reusedReferences++;
          stats.reusedBytes += blob.size;
        }
      }
      const inventory = fullManifest(manifest),
        bytes = Buffer.from(JSON.stringify(inventory));
      if (bytes.length > V2_LIMITS.metadata)
        throw new Error("Checkpoint metadata exceeds limit");
      const checkpoint = digest(bytes);
      const payload = {
        size: bytes.length,
        checksum: checkpoint,
        open: async function* () {
          yield bytes;
        },
      };
      await encrypt(
        store,
        "checkpoint",
        payload,
        await checkpointPath(store, checkpoint),
        work,
      );
      return {
        store: store.root,
        checkpoint,
        name: inventory.name,
        createdAt: inventory.createdAt,
        fileCount: inventory.files.length,
        logicalBytes: blobs(inventory).reduce(
          (sum, blob) => sum + blob.size,
          0,
        ),
        ...stats,
      };
    },
  );
}

export async function initStore(location: string, password: string) {
  if (password.length < 12)
    throw new Error("Use a store passphrase of at least 12 characters.");
  const root = path.resolve(location);
  await fs.mkdir(root, { mode: 0o700 });
  let key: Buffer | undefined;
  try {
    const config: StoreConfig = {
      format: 1,
      id: crypto.randomBytes(16).toString("hex"),
      salt: crypto.randomBytes(16).toString("hex"),
      check: "",
    };
    key = await derive(password, config.salt);
    config.check = passwordCheck(key, config.id);
    for (const name of ["objects", "snapshots", "work"])
      await fs.mkdir(path.join(root, name), { mode: 0o700 });
    const handle = await fs.open(path.join(root, "store.json"), "wx", 0o600);
    try {
      await handle.writeFile(JSON.stringify(config));
      await handle.sync();
    } finally {
      await handle.close();
    }
    return { store: root, format: 1 };
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw error;
  } finally {
    key?.fill(0);
  }
}
export async function captureToStore(
  location: string,
  options: CaptureOptions,
) {
  if (!options.password) throw new Error("Store passphrase required");
  if (options.base)
    throw new Error(
      "Store checkpoints share objects directly; omit the incremental base option",
    );
  return withStore(location, options.password, async (store) => {
    const root = await fs.realpath(options.root ?? "."),
      relative = path.relative(root, store.root);
    if (!relative)
      throw new Error("Choose a project outside the snapshot store");
    const exclusions = [...(options.exclusions ?? [])];
    if (
      relative &&
      !relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative)
    ) {
      const prefix = relative.split(path.sep).join("/");
      safePath(prefix);
      exclusions.push(prefix);
    }
    const settings = {
      ...options,
      root,
      format: 2 as const,
      exclusions,
      base: undefined,
    };
    if (options.dryRun)
      return {
        ...(await capture({ ...settings, output: store.root, dryRun: true })),
        store: store.root,
        storage: "Encrypted content-addressed store",
      };
    const work = await privateWork(store);
    try {
      const result = await capture({ ...settings, output: work });
      if (!("output" in result) || !result.output)
        throw new Error("Capture did not produce an archive");
      return await saveArchive(
        store,
        result.output,
        options.password!,
        undefined,
        work,
        options.onProgress,
      );
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
  });
}
export async function importToStore(
  location: string,
  file: string,
  password: string,
  base?: string,
) {
  return withStore(location, password, async (store) => {
    const work = await privateWork(store);
    try {
      return await saveArchive(store, file, password, base, work);
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
  });
}
export async function listStore(location: string, password: string) {
  return withStore(location, password, async (store) => {
    const checkpoints = [];
    for (const checkpoint of await checkpointIds(store)) {
      const m = await readCheckpoint(store, checkpoint);
      checkpoints.push({
        checkpoint,
        name: m.name,
        createdAt: m.createdAt,
        fileCount: m.files.length,
        logicalBytes: blobs(m).reduce((sum, blob) => sum + blob.size, 0),
      });
    }
    return {
      store: store.root,
      checkpoints: checkpoints.sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      ),
    };
  });
}
export async function exportFromStore(
  location: string,
  id: string,
  output: string,
  password: string,
) {
  return withStore(location, password, async (store) => {
    const manifest = await readCheckpoint(store, id);
    return writeFullSnapshot(
      output,
      manifest,
      password,
      async function* (blob) {
        try {
          yield* decrypt(
            store,
            await objectPath(store, blob.checksum),
            "object",
            blob.checksum,
            blob.size,
          );
        } catch {
          throw new Error(
            "Missing or damaged store object " +
              blob.checksum +
              ". Run fsck on the store before retrying.",
          );
        }
      },
    );
  });
}
export async function restoreFromStore(
  location: string,
  id: string,
  options: RestoreOptions,
) {
  if (!options.password) throw new Error("Store passphrase required");
  // A portable archive lets the established restore engine retain all approvals,
  // target validation, recovery and verification behavior.
  const work = await fs.mkdtemp(
    path.join(os.tmpdir(), "devteleport-store-restore-"),
  );
  await fs.chmod(work, 0o700);
  try {
    const file = path.join(work, "checkpoint.dtp");
    await exportFromStore(location, id, file, options.password);
    return {
      ...(await restore(file, { ...options, base: undefined })),
      store: path.resolve(location),
      checkpoint: id,
    };
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

export async function fsckStore(location: string, password: string) {
  return withStore(location, password, async (store) => {
    const corrupt: { kind: string; id: string; reason: string }[] = [],
      missing: string[] = [],
      references = new Map<string, number>(),
      seen = new Set<string>();
    let checkedSnapshots = 0,
      checkedObjects = 0;
    const unreferenced: string[] = [];
    let ids: string[] = [];
    try {
      ids = await checkpointIds(store, corrupt);
    } catch {
      corrupt.push({
        kind: "directory",
        id: "snapshots",
        reason: "Unexpected checkpoint directory entry",
      });
    }
    for (const id of ids) {
      throwIfCancelled();
      try {
        const m = await readCheckpoint(store, id);
        checkedSnapshots++;
        for (const blob of blobs(m)) {
          const previous = references.get(blob.checksum);
          if (previous !== undefined && previous !== blob.size)
            throw new Error("Conflicting object sizes");
          references.set(blob.checksum, blob.size);
        }
      } catch {
        corrupt.push({
          kind: "checkpoint",
          id,
          reason: "Checkpoint authentication or metadata validation failed",
        });
      }
    }
    const shards = await fs.readdir(path.join(store.root, "objects"), {
      withFileTypes: true,
    });
    for (const shard of shards) {
      if (!shard.isDirectory() || !/^[a-f0-9]{2}$/.test(shard.name)) {
        corrupt.push({
          kind: "directory",
          id: shard.name,
          reason: "Unexpected object directory entry",
        });
        continue;
      }
      const entries = await fs.readdir(
        path.join(store.root, "objects", shard.name),
        { withFileTypes: true },
      );
      for (const entry of entries) {
        throwIfCancelled();
        if (++checkedObjects > maximumEntries)
          throw new Error("Snapshot store exceeds the object scan limit");
        const id = shard.name + entry.name.slice(0, -5);
        if (!entry.isFile() || !entry.name.endsWith(".dtpo") || !validId(id)) {
          corrupt.push({
            kind: "object",
            id: shard.name + "/" + entry.name,
            reason: "Unexpected object entry or symbolic link",
          });
          continue;
        }
        seen.add(id);
        try {
          await verifyObject(store, id, references.get(id));
          if (!references.has(id)) unreferenced.push(id);
        } catch {
          corrupt.push({
            kind: "object",
            id,
            reason: "Object authentication, size or checksum validation failed",
          });
        }
      }
    }
    for (const id of references.keys()) if (!seen.has(id)) missing.push(id);
    await directory(path.join(store.root, "work"));
    const pending = await fs.readdir(path.join(store.root, "work"));
    return {
      store: store.root,
      ok: corrupt.length === 0 && missing.length === 0,
      checkedSnapshots,
      checkedObjects,
      referencedObjects: references.size,
      missing: missing.sort(),
      corrupt,
      unreferencedObjects: unreferenced.sort(),
      pendingOperations: pending.length,
      warnings: [
        ...(unreferenced.length
          ? [
              "Unreferenced objects remain stored. They may belong to an interrupted or concurrent capture.",
            ]
          : []),
        ...(pending.length
          ? [
              "Temporary operation directories exist. A capture/export may be active or may have been interrupted.",
            ]
          : []),
      ],
      note: "Integrity checking is read-only. Retain a separate backup of the store and its passphrase.",
    };
  });
}
export async function fsckSnapshot(
  file: string,
  password: string,
  base?: string,
) {
  try {
    const m = await snapshotMetadata(file, password, base);
    return {
      ok: true,
      file: path.resolve(file),
      formatVersion: m.formatVersion,
      fileCount: m.files.length,
      errors: [] as string[],
    };
  } catch {
    return {
      ok: false,
      file: path.resolve(file),
      errors: [
        "Archive could not be authenticated or validated. Check the passphrase, archive integrity and any required incremental base.",
      ],
    };
  }
}
