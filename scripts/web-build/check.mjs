// Fails when a chunk of the production web build throws while it initialises.
//
// Rolldown's code splitting can put modules that import each other into chunks
// that import each other. A chunk then runs before an export it reads at its top
// level has been set, and every page crashes ("Cannot read properties of
// undefined (reading 'extend')"). Dev server and unit tests never show it.
//
// Usage: pnpm --filter @kaneo/web build && pnpm web:build:check [dist-dir]
// Every JS chunk except the entry is imported in Node on a jsdom window, the way
// the browser would run it after a route's lazy import.
import {
  cpSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(fileURLToPath(import.meta.url), "../../..");
const dist = path.resolve(process.argv[2] ?? path.join(root, "apps/web/dist"));
const { JSDOM } = createRequire(path.join(root, "apps/web/package.json"))(
  "jsdom",
);

const entry = /<script[^>]*type="module"[^>]*src="\/assets\/([^"]+)"/.exec(
  readFileSync(path.join(dist, "index.html"), "utf8"),
)?.[1];

// The build leaves public-config placeholders that the container fills in at start.
const work = mkdtempSync(path.join(tmpdir(), "kaneo-web-build-"));
cpSync(path.join(dist, "assets"), path.join(work, "assets"), {
  recursive: true,
});
const placeholders = {
  KANEO_API_URL: "http://localhost/api",
  KANEO_CLIENT_URL: "http://localhost",
  KANEO_TURNSTILE_SITE_KEY: "test",
};
const files = readdirSync(path.join(work, "assets")).filter((f) =>
  f.endsWith(".js"),
);
// The entry boots the app; chunks import it, so it is filled but not imported here.
const chunks = files.filter((f) => f !== entry);

const { window } = new JSDOM('<!doctype html><div id="root"></div>', {
  url: "http://localhost/",
});
for (const key of Object.getOwnPropertyNames(window)) {
  if (!(key in globalThis)) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      get: () => window[key],
    });
  }
}
for (const key of ["window", "self", "document", "navigator", "location"]) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === "window" || key === "self" ? window : window[key],
  });
}
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const failures = [];
for (const file of files) {
  const target = path.join(work, "assets", file);
  const source = readFileSync(target, "utf8");
  const filled = source.replace(
    /(["'`])(KANEO_(?:API_URL|CLIENT_URL|TURNSTILE_SITE_KEY))\1/g,
    (_, quote, name) => JSON.stringify(placeholders[name]),
  );
  if (filled !== source) {
    // Written back in place so the chunk's imports still resolve.
    writeFileSync(target, filled);
  }
}
for (const file of chunks) {
  try {
    await import(pathToFileURL(path.join(work, "assets", file)).href);
  } catch (error) {
    failures.push(`${file}: ${error?.message ?? error}`);
  }
}
rmSync(work, { recursive: true, force: true });

if (failures.length > 0) {
  console.error(`${failures.length} of ${chunks.length} chunks threw on load:`);
  for (const line of failures.slice(0, 10))
    console.error(`  ${line.slice(0, 200)}`);
  process.exit(1);
}
console.log(`web build ok: ${chunks.length} chunks initialised without errors`);
process.exit(0);
