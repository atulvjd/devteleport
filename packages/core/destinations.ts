import fs from "node:fs/promises";
import path from "node:path";

/** Suggest only; restore still atomically claims its destination without overwrite. */
export async function suggestDestination(parent: string, project: string) {
  if (!path.isAbsolute(parent))
    throw new Error("Choose an absolute parent folder");
  const stat = await fs.lstat(parent);
  if (!stat.isDirectory() || stat.isSymbolicLink())
    throw new Error("Choose a real parent directory");
  const root = await fs.realpath(parent);
  const requestedName =
    project
      .normalize("NFC")
      .replace(/[^\p{L}\p{N}._ -]/gu, "-")
      .replace(/^\.+/, "")
      .trim() || "workspace";
  let name = "";
  for (const character of requestedName) {
    if (Buffer.byteLength(name + character, "utf8") > 180) break;
    name += character;
  }
  for (let index = 1; index <= 10000; index++) {
    const target = path.join(
      root,
      name + "-restored" + (index === 1 ? "" : "-" + index),
    );
    try {
      await fs.lstat(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return {
          parent: root,
          target,
          note: "Suggested path only. Review before restoring; another process may create it.",
        };
      throw error;
    }
  }
  throw new Error(
    "No unused destination name found. Choose a different parent folder.",
  );
}
