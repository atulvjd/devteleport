import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

// Offline runs must explicitly identify each fixture. Never fall back on pull failure.
export function prepareFixtureImage(image: string) {
  const pins = process.env.DEVTELEPORT_TEST_IMAGE_DIGESTS;
  const run = (...args: string[]) =>
    execFileSync("docker", args, {
      timeout: 120000,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  if (!pins) {
    run("pull", image);
    return;
  }
  const expected = JSON.parse(pins)[image];
  assert.equal(
    typeof expected,
    "string",
    "Missing fixture digest for " + image,
  );
  assert.match(expected, /^[a-z0-9-]+@sha256:[a-f0-9]{64}$/);
  const [local] = JSON.parse(run("image", "inspect", image));
  assert(
    local.RepoDigests.includes(expected),
    "Fixture digest mismatch: " + image,
  );
  assert.equal(local.Os, "linux");
  assert.equal(
    local.Architecture,
    process.arch === "x64" ? "amd64" : process.arch,
  );
  console.log(
    "Using local Docker fixture",
    image,
    expected,
    local.Architecture,
  );
}
