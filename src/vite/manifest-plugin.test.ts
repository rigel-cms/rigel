import { expect, test, vi } from "vitest";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "vite";
import { rigelManifestPlugin } from "./manifest-plugin";
import type { RigelConfig } from "../config";
import { rigel } from "../index";
import type { AstroIntegration } from "astro";

interface RawPlugin {
  resolveId: (id: string) => string | undefined;
  load: (id: string) => string | undefined;
}

function raw(cfg: RigelConfig): RawPlugin {
  return rigelManifestPlugin(cfg) as unknown as RawPlugin;
}

const cfg: RigelConfig = { copyDir: "src/content/copy", backend: "local" };

test("demo manifest carries its backend without GitHub identity or auth configuration", () => {
  const plugin = raw({ ...cfg, backend: "demo", repo: "ignored/repo", users: ["private-user"] });
  const code = plugin.load("\0virtual:rigel-manifest")!;
  expect(code).toContain('backend: "demo"');
  expect(code).not.toContain("github:");
  expect(code).not.toContain("ignored/repo");
  expect(code).not.toContain("private-user");
  expect(JSON.parse(plugin.load("\0virtual:rigel-config")!.slice("export default ".length, -1)).backend).toBe("demo");
});

test("extensions are isolated static default imports relative to Astro root", async () => {
  const plugin = rigelManifestPlugin({ ...cfg, extensions: ["./src/notes.ts", "./custom/other.js"] }, undefined, new URL("file:///site%20root/")) as unknown as RawPlugin;
  expect(plugin.resolveId("virtual:rigel-extensions")).toBe("\0virtual:rigel-extensions");
  expect(plugin.resolveId("virtual:unknown")).toBeUndefined();
  expect(plugin.load("\0virtual:unknown")).toBeUndefined();
  expect(plugin.load("\0virtual:rigel-extensions")).toBe('import __rigelExtension0 from "/site root/src/notes.ts";\nimport __rigelExtension1 from "/site root/custom/other.js";\nexport default [__rigelExtension0, __rigelExtension1];');
  expect(plugin.load("\0virtual:rigel-config")).not.toContain("notes.ts");
  expect(plugin.load("\0virtual:rigel-manifest")).not.toContain("notes.ts");
  const empty = raw(cfg).load("\0virtual:rigel-extensions")!;
  expect(empty).toBe("export default [];");
  expect((await import("data:text/javascript," + encodeURIComponent(empty))).default).toEqual([]);
  expect(() => raw({ ...cfg, extensions: ["./notes.ts"] }).load("\0virtual:rigel-extensions")).toThrow(/root/);
});
test("extension builds include only configured modules and preserve executable exports", async () => {
  await mkdir("_temp", { recursive: true });
  const directory = await mkdtemp(path.resolve("_temp/extensions-"));
  try {
    await writeFile(path.join(directory, "notes.js"), 'export default { name: "notes", commands: [{ name: "note", label: "Note", run() { return "executable"; } }] };');
    await writeFile(path.join(directory, "unconfigured.js"), 'throw new Error("Unconfigured extension was imported");');
    await writeFile(path.join(directory, "entry.js"), 'export { default } from "virtual:rigel-extensions";');
    const bundle = async (extensions: string[]) => {
      const result = await build({ configFile: false, root: directory, logLevel: "silent", plugins: [rigelManifestPlugin({ ...cfg, extensions }, undefined, pathToFileURL(directory + path.sep))], build: { write: false, minify: false, lib: { entry: path.join(directory, "entry.js"), formats: ["es"] } } });
      const output = Array.isArray(result) ? result[0].output : "output" in result ? result.output : [];
      const code = output.flatMap(file => file.type === "chunk" ? [file.code] : []).join("\n");
      return { code, modules: (await import("data:text/javascript," + encodeURIComponent(code))).default };
    };
    const enabled = await bundle(["./notes.js"]);
    expect(enabled.modules[0].commands[0].run()).toBe("executable");
    expect(enabled.code).not.toContain("Unconfigured");
    const disabled = await bundle([]);
    expect(disabled.modules).toEqual([]);
    expect(disabled.code).not.toContain("executable");
    const standalone = await build({ configFile: false, root: directory, logLevel: "silent", build: { write: false, minify: false, lib: { entry: path.resolve("src/extensions.ts"), formats: ["es"] } } });
    const standaloneOutput = Array.isArray(standalone) ? standalone[0].output : "output" in standalone ? standalone.output : [];
    expect(standaloneOutput.flatMap(file => file.type === "chunk" ? [file.code] : []).join("\n")).not.toContain("virtual:");
    await symlink(path.join(directory, "notes.js"), path.join(directory, "linked.js"));
    const plugin = rigelManifestPlugin({ ...cfg, extensions: ["./linked.js"] }, undefined, pathToFileURL(directory + path.sep)) as unknown as RawPlugin;
    expect(() => plugin.load("\0virtual:rigel-extensions")).toThrow(/symlink/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test.each([undefined, 100 * 1024 * 1024])("maxFileSize %s reaches shared browser/server config", maxFileSize => {
  const plugin = raw({ ...cfg, maxFileSize });
  const config = JSON.parse(plugin.load("\0virtual:rigel-config")!.slice("export default ".length, -1));
  expect(config.maxFileSize).toBe(maxFileSize ?? 2 * 1024 * 1024);
});

test.each([undefined, "pretty", "minified"] as const)("jsonOutput %s reaches local routes and GitHub browser configuration", (jsonOutput) => {
  const plugin = raw({ ...cfg, backend: "github", repo: "owner/repo", jsonOutput });
  const local = JSON.parse(plugin.load("\0virtual:rigel-config")!.slice("export default ".length, -1));
  expect(local.jsonOutput).toBe(jsonOutput ?? "pretty");
  const code = plugin.load("\0virtual:rigel-manifest")!;
  expect(code).toContain('"jsonOutput":' + JSON.stringify(jsonOutput ?? "pretty"));
});

test("github manifest projects only public remote configuration", () => {
  const plugin = raw({ ...cfg, backend: "github", repo: "owner/repo", users: ["private-user"], collections: [{ name: "blog", folder: "src/content/blog", fields: [] }], menus: { folder: "src/content/menus" } });
  const code = plugin.load("\0virtual:rigel-manifest")!;
  expect(code).toContain('backend: "github"');
  expect(code).toContain('github: {"repo":"owner/repo","branch":"drafts","publishBranch":"main","repoRoot":"","authOrigin":"https://auth.rigelcms.dev","apiOrigin":"https://api.github.com","appSlug":"rigel-cms","copyDir":"src/content/copy","collections":[{"name":"blog","folder":"src/content/blog"}],"jsonOutput":"pretty","publicDir":"public","maxFileSize":2097152,"menus":{"folder":"src/content/menus","maxDepth":3}}');
  expect(code).not.toContain("private-user");
  expect(raw(cfg).load("\0virtual:rigel-manifest")).not.toContain("github:");
});

test("successful page deletion explicitly invalidates the watched file", () => {
  const plugin = rigelManifestPlugin({ ...cfg, schema: { objects: [], documents: [{ name: "page", title: "Pages", type: "document", folder: "src/content/pages", fields: [{ key: "title", label: "Title", type: "string" }] }] } }, undefined, new URL("file:///site/"));
  const use = vi.fn(), emit = vi.fn();
  const server = { middlewares: { use }, watcher: { emit }, ws: { on: vi.fn(), clients: new Set() }, environments: { client: { hot: { send: vi.fn() } } } };
  (plugin.configureServer as (server: unknown) => void)(server);
  for (const [method, url, status, expected] of [
    ["DELETE", "/rigel/api/local/documents/page%3Aextra", 204, true],
    ["DELETE", "/rigel/api/local/documents/page%3Ahome", 403, false],
    ["GET", "/rigel/api/local/documents/page%3Aextra", 200, false],
    ["DELETE", "/rigel/api/local/documents/page%3A..%2Fextra", 204, false],
    ["DELETE", "/rigel/api/local/documents/%", 204, false],
  ] as const) {
    emit.mockClear();
    const once = vi.fn(), next = vi.fn();
    use.mock.calls[0][0]({ method, url }, { statusCode: status, once }, next);
    expect(next).toHaveBeenCalledOnce();
    for (const [, finish] of once.mock.calls) finish();
    expect(emit).toHaveBeenCalledTimes(expected ? 1 : 0);
    if (expected) expect(emit).toHaveBeenCalledWith("unlink", "/site/src/content/pages/extra.json");
  }
});

test("Astro content-store reloads reach public pages but not mounted editor clients", () => {
  const plugin = rigelManifestPlugin(cfg);
  const editor = { send: vi.fn() }, website = { send: vi.fn() };
  const on = vi.fn(), broadcast = vi.fn();
  const server = { ws: { on, clients: new Set([editor, website]) }, environments: { client: { hot: { send: broadcast } } } };
  (plugin.configureServer as (server: unknown) => void)(server);
  expect(on).toHaveBeenCalledWith("rigel:editor-ready", expect.any(Function));
  on.mock.calls[0][1]({}, editor);
  const reload = { type: "full-reload", path: "*" };
  server.environments.client.hot.send(reload);
  expect(editor.send).not.toHaveBeenCalled();
  expect(website.send).toHaveBeenCalledWith(reload);
  const update = { type: "update", updates: [] };
  server.environments.client.hot.send(update);
  expect(broadcast).toHaveBeenCalledWith(update);
});

test("collection Markdown HMR invalidates the manifest without reloading the editor", () => {
  const plugin = rigelManifestPlugin({ ...cfg, collections: [{ name: "blog", folder: "src/content/blog", fields: [] }] }, undefined, new URL("file:///site/"));
  const send = vi.fn();
  const invalidateModule = vi.fn();
  const virtual = { id: "\0virtual:rigel-manifest" };
  const context = { environment: { name: "client", moduleGraph: { getModuleById: (id: string) => id === virtual.id ? virtual : undefined, invalidateModule }, hot: { send } } };
  const handler = (plugin.hotUpdate as { handler: (...args: unknown[]) => unknown }).handler;
  expect(handler.call(context, { file: "/site/src/content/blog/nested/post.md", modules: [], timestamp: 1 })).toEqual([]);
  expect(invalidateModule).toHaveBeenCalledWith(virtual, expect.any(Set), 1, true);
  expect(send).toHaveBeenCalledWith({ type: "custom", event: "rigel:collections-updated", data: {} });
  send.mockClear();
  expect(handler.call(context, { file: "/site/src/content/blog-other/post.md", modules: [], timestamp: 2 })).toBeUndefined();
  expect(send).not.toHaveBeenCalled();
  const astro = { environment: { ...context.environment, name: "astro" } };
  expect(handler.call(astro, { file: "/site/src/content/blog/nested/post.md", modules: [], timestamp: 3 })).toEqual([]);
  expect(send).toHaveBeenCalledWith("astro:content-changed", {});
});

test.each([
  ["local", "dev", true],
  ["local", "build", false],
  ["local", "preview", false],
  ["github", "dev", false],
] as const)("media registration for %s backend and %s", async (backend, command, enabled) => {
  const routes: { pattern: string; entrypoint: string; prerender?: boolean }[] = [];
  let plugins: RawPlugin[] = [];
  const publicDir = new URL("file:///site/custom%20public/");
  const setup = rigel({ backend, repo: "owner/repo" }).hooks["astro:config:setup"]!;
  await setup({
    command,
    config: { publicDir },
    injectRoute: (route: typeof routes[number]) => routes.push(route),
    updateConfig: (config: { vite: { plugins: RawPlugin[] } }) => { plugins = config.vite.plugins; },
    logger: { warn() {} },
  } as unknown as Parameters<NonNullable<AstroIntegration["hooks"]["astro:config:setup"]>>[0]);
  expect(routes.filter((route) => route.pattern === "/rigel/api/local/media")).toEqual(enabled ? [{
    pattern: "/rigel/api/local/media",
    entrypoint: "@rigel-cms/rigel/routes/local-media.ts",
    prerender: false,
  }] : []);
  const code = plugins[0].load("\0virtual:rigel-config")!;
  expect(JSON.parse(code.slice("export default ".length, -1)).publicDir).toBe(publicDir.href);
});

test("demo flag controls discovery, public content and the server's writable schema", () => {
  const fields = [{ key: "name", label: "Name", type: "string" as const }];
  const schema = { objects: [], documents: [
    { name: "settings", title: "Site settings", type: "document" as const, folder: "settings", shared: true, singleton: true, fields },
    { name: "demo", title: "Demo", type: "document" as const, folder: "demos", shared: true, singleton: true, demo: true, fields },
  ] };
  for (const demo of [undefined, true, false]) {
    const plugin = raw({ ...cfg, schema, demo });
    for (const id of ["\0virtual:rigel-manifest", "\0virtual:rigel-content"]) {
      const code = plugin.load(id)!;
      expect(code.includes('import.meta.glob("/demos/*.json"')).toBe(demo !== false);
      expect(code).toContain('import.meta.glob("/settings/*.json"');
    }
    const config = JSON.parse(plugin.load("\0virtual:rigel-config")!.slice("export default ".length, -1));
    expect(config.demo).toBe(demo !== false);
    expect(config.schema.documents.map((type: { name: string }) => type.name)).toEqual(demo === false ? ["settings"] : ["settings", "demo"]);
  }
});

test("resolves the virtual module id", () => {
  expect(raw(cfg).resolveId("virtual:rigel-manifest")).toBe("\0virtual:rigel-manifest");
});

test("i18n resolves a default dictionary record with explicit configured catalog imports", () => {
  const plugin = raw({ ...cfg, languages: ["es"] });
  expect(plugin.resolveId("virtual:rigel-i18n")).toBe("\0virtual:rigel-i18n");
  const code = plugin.load("\0virtual:rigel-i18n")!;
  expect(code).toContain("export default {");
  expect(code).not.toContain("import.meta.glob");
  for (const language of ["en", "es"]) {
    for (const catalog of ["connection", "defaults", "fields", "local", "media", "richtext", "shell", "system", "validation"]) expect(code).toContain(`/i18n/${language}/${catalog}.json`);
  }
  expect(code).not.toMatch(/\/i18n\/(fr|ru|zh|ja|it|de|nl)\//);
  const config = JSON.parse(plugin.load("\0virtual:rigel-config")!.slice("export default ".length, -1));
  expect(config.languages).toEqual(["en", "es"]);
});

test("ignores unrelated ids", () => {
  const p = raw(cfg);
  expect(p.resolveId("other")).toBeUndefined();
  expect(p.load("other")).toBeUndefined();
});

test("load emits a HOST-side glob over the configured copyDir, sorted by slug", () => {
  const code = raw(cfg).load("\0virtual:rigel-manifest") as string;
  expect(code).toContain('import.meta.glob("/src/content/copy/**/*.ts"');
  expect(code).toContain("eager: true");
  expect(code).toContain("localeCompare");
  expect(code).toContain('export default { pages, collections, documents, recoveryScope: undefined, search: {"scope":"all"} }');
});

test("glob pattern follows config copyDir", () => {
  const code = raw({ copyDir: "content/text", backend: "local" }).load(
    "\0virtual:rigel-manifest",
  ) as string;
  expect(code).toContain("/content/text/**/*.ts");
});

test("preserves a configured collection list title", () => {
  const code = raw({ ...cfg, collections: [{ name: "blog", folder: "src/content/blog", fields: [], listTitle: "Editorial library" }] }).load("\0virtual:rigel-manifest")!;
  expect(code).toContain('listTitle: "Editorial library"');
});

test("generated collection imports use the browser-safe shared validator with normalized fields and documents", () => {
  const code = raw({ ...cfg, collections: [{ name: "blog", folder: "blog", fields: [{ key: "title", label: "Title", type: "string", required: true }] }] }).load("\0virtual:rigel-manifest")!;
  expect(code).toContain('import { validateCollectionValues as __rigelValidateCollectionValues }');
  expect(code).toContain('manifest/collections.ts');
  expect(code).toContain('__rigelValidateCollectionValues([{');
  expect(code).toContain('"required":true');
  expect(code).toContain('"key":"description"');
  expect(code).toContain('post.frontmatter, documents)');
});

const schema = {
  documents: [
    { name: "page", title: "Pages", type: "document" as const, folder: "src/content/pages", fields: [{ key: "title", label: "Title", type: "string" as const }] },
    { name: "logoSet", title: "Logo sets", type: "document" as const, folder: "src/content/shared", shared: true, fields: [{ key: "title", label: "Title", type: "string" as const }] },
  ],
  objects: [],
};

test("emits document globs, schema, reserved slugs and the content module", () => {
  const plugin = raw({ ...cfg, schema });
  const code = plugin.load("\0virtual:rigel-manifest") as string;
  expect(code).toContain('import.meta.glob("/src/content/pages/*.json"');
  expect(code).toContain('import.meta.glob("/src/content/shared/*.json"');
  expect(code).toContain("__rigelReservedSlugs");
  expect(code).toContain("schema:");
  const content = plugin.load("\0virtual:rigel-content") as string;
  expect(content).toContain("buildDocumentIndex");
  expect(content).toContain("export function getDocument");
  expect(content).toContain("export function derefDocument");
  expect(plugin.resolveId("virtual:rigel-content")).toBe("\0virtual:rigel-content");
  expect(JSON.parse((plugin.load("\0virtual:rigel-config") as string).slice("export default ".length, -1)).schema.documents).toHaveLength(2);
});
