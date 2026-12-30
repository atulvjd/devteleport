import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

export class StoreConflict extends Error {
  readonly code = "STORE_BUSY";
  readonly retryable = true;
}
/** Acquisitions serialize through the gate. Release removes only the unique owned file.
 * Abandoned gates/leases fail closed; elapsed time alone never proves ownership dead.
 */
export async function acquireStoreLease(root: string, exclusive = false) {
  const gate = path.join(root, ".operation-gate");
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.mkdir(gate, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST" && attempt < 25) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        continue;
      }
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new StoreConflict(
          "Store coordination is busy or interrupted. Retry after the current operation finishes; never remove locks while a process may be active.",
        );
      throw error;
    }
  }
  let lease: string | undefined;
  try {
    const entries = await fs.readdir(root, { withFileTypes: true });
    const leases = entries.filter((entry) => entry.name.startsWith(".lease-"));
    if (
      leases.some((entry) => !entry.isFile()) ||
      (exclusive && leases.length) ||
      leases.some((entry) => entry.name.startsWith(".lease-exclusive-"))
    )
      throw new StoreConflict(
        "Store has active or interrupted operations. Cleanup requires exclusive access.",
      );
    lease = path.join(
      root,
      ".lease-" + (exclusive ? "exclusive-" : "shared-") + crypto.randomUUID(),
    );
    const handle = await fs.open(lease, "wx", 0o600);
    try {
      await handle.writeFile(
        JSON.stringify({
          host: os.hostname(),
          pid: process.pid,
          startedAt: new Date().toISOString(),
        }),
      );
      await handle.sync();
    } finally {
      await handle.close();
    }
  } finally {
    await fs.rmdir(gate);
  }
  let released = false;
  return async () => {
    if (released) return;
    // Removing this uniquely owned lease cannot admit a writer while another lease exists.
    await fs.unlink(lease!);
    released = true;
  };
}
