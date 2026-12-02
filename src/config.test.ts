import { expect, test } from "vitest";
import { parseConfig } from "./config";

test("demo backend needs no auth config and is independent of sample-field visibility", () => {
  for (const demo of [true, false]) {
    expect(parseConfig({ backend: "demo", demo })).toMatchObject({ backend: "demo", demo });
    expect(parseConfig({ backend: "demo", demo }).authOrigin).toBeUndefined();
  }
  for (const backend of ["invalid", "Demo", "", null, false]) expect(() => parseConfig({ backend } as never)).toThrow(/backend/);
});

test("defaults to local backend + src/content/copy", () => {
  expect(parseConfig()).toEqual({
    copyDir: "src/content/copy",
    backend: "local",
    search: { scope: "all" },
    jsonOutput: "pretty",
    demo: true,
    languages: ["en", "fr"],
    extensions: [],
    maxFileSize: 2 * 1024 * 1024,
    imageProcessing: { convertHeic: true, resize: true, quality: 90, maxEdge: 2048 },
  });
});

test("maxFileSize is a positive byte count with no per-type ceiling", () => {
  for (const maxFileSize of [1, 2 * 1024 * 1024, 100 * 1024 * 1024]) expect(parseConfig({ maxFileSize }).maxFileSize).toBe(maxFileSize);
  for (const maxFileSize of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "2MB", null]) expect(() => parseConfig({ maxFileSize } as never)).toThrow(/maxFileSize/);
});

test("languages keep English first, deduplicate and do not mutate the input", () => {
  expect(parseConfig({ languages: undefined }).languages).toEqual(["en", "fr"]);
  expect(parseConfig({ languages: ["es"] }).languages).toEqual(["en", "es"]);
  expect(parseConfig({ languages: [] }).languages).toEqual(["en"]);
  const languages = Object.freeze(["fr", "es", "en", "fr"] as const);
  const cfg = parseConfig({ languages: languages as unknown as import("./config").RigelConfig["languages"] });
  expect(cfg.languages).toEqual(["en", "fr", "es"]);
  expect(languages).toEqual(["fr", "es", "en", "fr"]);
  expect(parseConfig(cfg)).toEqual(cfg);
  cfg.languages!.push("de");
  expect(parseConfig().languages).toEqual(["en", "fr"]);
  expect(parseConfig({ languages: ["ru", "zh", "ja", "it", "de", "nl"] }).languages).toEqual(["en", "ru", "zh", "ja", "it", "de", "nl"]);
});

test("languages reject unknown codes, regional tags, prototype names and wrong types", () => {
  for (const languages of [null, "es", false, 1, {}, [null], [undefined], [1], [{}], ["pt"], ["en-US"], ["es_ES"], ["EN"], [""], ["__proto__"], ["constructor"], ["toString"], Array(1)]) {
    expect(() => parseConfig({ languages } as never), JSON.stringify(languages)).toThrow(/languages/);
  }
});

test("demo defaults on and false excludes demo documents without mutating the site schema", () => {
  const fields = [{ key: "name", label: "Name", type: "string" as const }];
  const schema = { objects: [], documents: [
    { name: "settings", title: "Site settings", type: "document" as const, folder: "settings", shared: true, singleton: true, fields },
    { name: "showcase", title: "Demo", type: "document" as const, folder: "demo", shared: true, singleton: true, demo: true, fields },
  ] };
  expect(parseConfig({ schema }).schema?.documents.map(type => type.name)).toEqual(["settings", "showcase"]);
  expect(parseConfig({ schema, demo: false }).schema?.documents.map(type => type.name)).toEqual(["settings"]);
  expect(schema.documents).toHaveLength(2);
  expect(parseConfig(parseConfig({ schema, demo: false })).schema?.documents.map(type => type.name)).toEqual(["settings"]);
  expect(parseConfig({ demo: undefined }).demo).toBe(true);
  for (const demo of ["false", 0, null]) expect(() => parseConfig({ demo } as never)).toThrow(/demo.*boolean/);
  expect(() => parseConfig({ schema: { ...schema, documents: [{ ...schema.documents[0], demo: "true" } as never] } })).toThrow(/demo.*boolean/);
});

test("document tables keep declared columns and reject invalid field keys", () => {
  const document = { name: "author", title: "Authors", type: "document" as const, folder: "authors", shared: true, columns: ["photo", "email"], fields: [
    { key: "name", label: "Name", type: "string" as const },
    { key: "photo", label: "Photo", type: "image" as const },
    { key: "email", label: "Email", type: "string" as const },
  ] };
  const schema = { documents: [document], objects: [] };
  expect(parseConfig({ schema }).schema?.documents[0].columns).toEqual(["photo", "email"]);
  for (const columns of ["email", [null], ["missing"]]) expect(() => parseConfig({ schema: { ...schema, documents: [{ ...document, columns } as never] } })).toThrow(/columns/);
});

test("jsonOutput defaults to pretty and only accepts declared formats", () => {
  expect(parseConfig({ jsonOutput: undefined }).jsonOutput).toBe("pretty");
  for (const jsonOutput of ["pretty", "minified"] as const) expect(parseConfig({ jsonOutput }).jsonOutput).toBe(jsonOutput);
  for (const jsonOutput of ["compact", "", "Pretty", null, false, 2, {}, ["pretty"]]) {
    expect(() => parseConfig({ jsonOutput } as never)).toThrow(/jsonOutput/);
  }
});

test("extension paths are explicit, local, unique and independent per config", () => {
  const extensions = ["./src/extensions/notes.ts", "./src/other.js"];
  expect(parseConfig({ extensions }).extensions).toEqual(extensions);
  expect(parseConfig({ extensions }).extensions).not.toBe(extensions);
  expect(parseConfig({ extensions: undefined }).extensions).toEqual([]);
  for (const extensions of [null, "./notes.ts", {}, [null], [undefined], Array(1), [""], ["notes.ts"], ["@scope/plugin"], ["https://example.com/plugin.ts"], ["file:///plugin.ts"], ["/plugin.ts"], ["../plugin.ts"], ["./../plugin.ts"], ["./src/../plugin.ts"], ["./src/./plugin.ts"], ["./src//plugin.ts"], ["./src/"], ["./src/notes.ts?raw"], ["./src/notes.ts#x"], ["./src/%2e%2e/plugin.ts"], ["./src/notes\\plugin.ts"], ["./node_modules/plugin/index.js"], ["./notes.ts", "./notes.ts"]]) expect(() => parseConfig({ extensions } as never)).toThrow(/extensions/);
});

test("respects overrides", () => {
  expect(parseConfig({ copyDir: "content", backend: "local" }).copyDir).toBe("content");
});

test("github backend requires repo", () => {
  expect(() => parseConfig({ backend: "github" })).toThrow(/repo/);
});

test("github backend defaults branch to drafts", () => {
  expect(parseConfig({ backend: "github", repo: "a/b" }).branch).toBe("drafts");
});

test("github defaults are public, safe and use a separate workspace branch", () => {
  expect(parseConfig({ backend: "github", repo: "a/b" })).toMatchObject({ authOrigin: "https://auth.rigelcms.dev", apiOrigin: "https://api.github.com", appSlug: "rigel-cms", repoRoot: "", publishBranch: "main", branch: "drafts" });
  for (const options of [
    { repo: "a/b/c" }, { repo: "https://github.com/a/b" }, { repo: "a/.." },
    { repoRoot: "../site" }, { repoRoot: "/site" }, { repoRoot: "site\\content" },
    { copyDir: "/private/content" }, { collections: [{ name: "blog", folder: "../blog", fields: [] }] },
    { authOrigin: "https://auth.example/path" }, { authOrigin: "http://auth.example" }, { authOrigin: "https://user@auth.example" },
    { apiOrigin: "https://gateway.example/api" }, { apiOrigin: "http://gateway.example" }, { apiOrigin: "https://user@gateway.example" }, { apiOrigin: "https://gateway.example/?q" },
    { appSlug: "../bad" }, { branch: "main" }, { branch: "" }, { publishBranch: "bad..branch" },
  ]) expect(() => parseConfig({ backend: "github", repo: "a/b", ...options })).toThrow();
  expect(parseConfig({ backend: "github", repo: "a/b", repoRoot: "sites/web", authOrigin: "http://localhost:8787" }).repoRoot).toBe("sites/web");
});

test("a custom GitHub API origin is normalized and only accepted as HTTPS or loopback HTTP", () => {
  expect(parseConfig({ backend: "github", repo: "a/b", apiOrigin: "https://Gateway.Example/" }).apiOrigin).toBe("https://gateway.example");
  expect(parseConfig({ backend: "github", repo: "a/b", apiOrigin: "http://localhost:8789" }).apiOrigin).toBe("http://localhost:8789");
  expect(() => parseConfig({ backend: "github", repo: "a/b", apiOrigin: "ftp://gateway.example" })).toThrow("apiOrigin");
  expect(parseConfig({ backend: "local" }).apiOrigin).toBeUndefined();
});

test("explicit branch wins over the drafts default", () => {
  expect(parseConfig({ backend: "github", repo: "a/b", branch: "staging" }).branch).toBe("staging");
});

test("reference fields accept fixed arrays and reject ambiguous config", () => {
  const field = { key: "author", label: "Author", type: "reference" as const, options: [{ value: "alex", label: "Alex" }] };
  expect(parseConfig({ collections: [{ name: "blog", folder: "blog", fields: [field] }] }).collections?.[0].fields[0]).toEqual(field);
  for (const invalid of [{ ...field, multiple: "yes" }, { ...field, to: "author" }, { ...field, options: undefined }, { ...field, options: [field.options[0], field.options[0]] }, { ...field, options: undefined, to: "unknown" }]) {
    expect(() => parseConfig({ collections: [{ name: "blog", folder: "blog", fields: [invalid as never] }] })).toThrow(/reference|multiple/);
  }
});
