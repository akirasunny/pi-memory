import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, win32 } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
export interface MemoryConfig {
  enabled: boolean;
  bundle: string;
  recallLimit: number;
  recallChars: number;
}

export type MemoryErrorCode = "MEMORY_INVALID" | "MEMORY_PATH_ESCAPE" | "MEMORY_NOT_FOUND"
  | "MEMORY_BUSY" | "MEMORY_CORRUPT" | "MEMORY_DISABLED" | "MEMORY_STORAGE";

/** Bundle operation failure. Callers can branch on the stable code and inspect cause for native I/O details. */
export class MemoryError extends Error {
  constructor(readonly code: MemoryErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "MemoryError";
  }
}

// Preserve the native I/O error as the cause while keeping the public code portable.
function storageOperation<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof Error && "syscall" in error) {
      throw new MemoryError("MEMORY_STORAGE", error.message, { cause: error });
    }
    throw error;
  }
}

// A temporary file in the same directory shares the destination filesystem.
function replaceFile(path: string, content: string): void {
  const temporary = join(dirname(path), `.pi-memory-${randomUUID()}.tmp`);
  const mode = lstatSync(path, { throwIfNoEntry: false })?.mode ?? 0o600;
  const fd = openSync(temporary, "wx", mode & 0o777);
  try {
    try {
      writeFileSync(fd, content, "utf8");
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

const activeWrites = new Set<string>();

/** Derive the workspace storage key from its canonical absolute path. */
export function workspaceKey(workspace: string): string {
  const path = resolve(workspace);
  // A new bundle may have missing parents. Resolve symlinks in the existing prefix so its key survives creation.
  let ancestor = path;
  while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor);
  const canonical = resolve(realpathSync.native(ancestor), relative(ancestor, path));
  return createHash("sha256").update(canonical).digest("hex");
}

export interface OpenMemoryOptions {
  workspace: string;
  dataDir: string;
  /** An explicit legacy bundle path takes precedence over workspace mapping. */
  bundle?: string;
}

/** Open a synchronous handle. The first write creates the bundle on disk. */
export function openMemory({ workspace, dataDir, bundle }: OpenMemoryOptions): OkfMemory {
  return new OkfMemory({
    enabled: true,
    bundle: bundle ?? join(dataDir, workspaceKey(workspace)),
    recallLimit: 20,
    recallChars: 4000,
  });
}


/** These OKF filenames are reserved at every directory level. */
const RESERVED = new Set(["index.md", "log.md"]);
/** Skip dependency and build directories when discovering concepts. */
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "build", ".next", "coverage"]);

export interface MemoryConceptMeta {
  /** Bundle-relative path without the .md suffix, such as concepts/login-flow. */
  id: string;
  type: string;
  title: string;
  description: string;
  tags: string[];
  generatedAt?: string;
  /** Absolute path to the concept file. */
  path: string;
}

export interface MemoryConcept extends MemoryConceptMeta {
  body: string;
  frontmatter: Record<string, unknown>;
}

export interface RememberInput {
  /** Concept ID, such as concepts/login-flow. Defaults to an ID derived from the title. */
  id?: string;
  type: string;
  title: string;
  description?: string;
  tags?: string[];
  resource?: string;
  status?: string;
  body: string;
  sources?: unknown[];
  /** OKF actor identifier, for example codebase-agent/2.0.0. */
  generatedBy: string;
  /** Defaults to the current time. */
  at?: string;
}

export interface MemoryDigest {
  concepts: number;
  chars: number;
  text: string;
}

export interface MemoryValidation {
  ok: boolean;
  concepts: number;
  errors: string[];
  warnings: string[];
}

/**
 * OKF v0.2 stores concepts as Markdown with YAML front matter in a bundle outside the workspace. Its root
 * index.md lists concepts for discovery and log.md records changes.
 *
 * This module reads, writes, and validates the bundle. Prompts and ToolRuntime handle model interaction
 * and approvals.
 */
export class OkfMemory {
  readonly bundle: string;

  /** Bind the handle to the configured path without creating or migrating any files. */
  constructor(private readonly config: MemoryConfig) {
    this.bundle = resolve(config.bundle);
  }

  /** Whether this handle permits recall and mutation. */
  get enabled(): boolean {
    return this.config.enabled;
  }

  /** List all concepts. A missing bundle or disabled memory yields an empty list. */
  list(): MemoryConceptMeta[] {
    return storageOperation(() => {
      if (!this.config.enabled || !existsSync(this.bundle)) return [];
      return this.walk()
        .map((path) => this.metaOf(path))
        .filter((meta): meta is MemoryConceptMeta => meta !== undefined)
        .sort((left, right) => left.id.localeCompare(right.id));
    });
  }

  /**
   * Rank title matches first, then description and tags, then body matches. An empty query lists all
   * concepts. Use read(id) for the full text.
   */
  search(query: string | undefined, limit = 20): MemoryConceptMeta[] {
    const all = this.list();
    const needle = (query ?? "").trim().toLowerCase();
    if (needle === "") return all.slice(0, limit);
    const scored: Array<{ meta: MemoryConceptMeta; score: number }> = [];
    for (const meta of all) {
      let score = 0;
      if (meta.title.toLowerCase().includes(needle)) score += 3;
      if (meta.description.toLowerCase().includes(needle)) score += 2;
      if (meta.tags.some((tag) => tag.toLowerCase().includes(needle))) score += 2;
      if (meta.type.toLowerCase().includes(needle)) score += 1;
      if (score === 0 && this.read(meta.id).body.toLowerCase().includes(needle)) score = 1;
      if (score > 0) scored.push({ meta, score });
    }
    return scored
      .sort((left, right) => right.score - left.score || left.meta.id.localeCompare(right.meta.id))
      .slice(0, limit)
      .map((item) => item.meta);
  }

  /** Read the complete concept by ID. */
  read(id: string): MemoryConcept {
    return storageOperation(() => {
      this.assertEnabled();
      const path = this.checkedPath(`${normalizeId(id)}.md`);
      if (!existsSync(path)) {
        throw new MemoryError("MEMORY_NOT_FOUND", `No concept with ID ${id}. List available concepts with memory_recall.`);
      }
      const raw = readFileSync(path, "utf8");
      const parsed = parseFrontmatter(raw);
      if (parsed.error) throw new MemoryError("MEMORY_CORRUPT", `Invalid front matter in ${id}: ${parsed.error}`);
      const frontmatter = parsed.frontmatter ?? {};
      return {
        id: normalizeId(id),
        path,
        type: typeof frontmatter.type === "string" ? frontmatter.type : "",
        title: typeof frontmatter.title === "string" ? frontmatter.title : normalizeId(id),
        description: typeof frontmatter.description === "string" ? frontmatter.description : "",
        tags: toStringList(frontmatter.tags),
        generatedAt: actorAt(frontmatter.generated),
        body: parsed.body,
        frontmatter,
      };
    });
  }

  /** Create or update a concept and synchronize index.md and log.md. */
  remember(input: RememberInput): { id: string; path: string; created: boolean } {
    return this.mutate(() => {
      this.assertEnabled();
      if (!input.type || input.type.trim() === "") {
        throw new MemoryError("MEMORY_INVALID", "OKF concept type must be nonempty");
      }
      if (!input.title || input.title.trim() === "") {
        throw new MemoryError("MEMORY_INVALID", "Concept title is required");
      }
      if (!input.body || input.body.trim() === "") {
        throw new MemoryError("MEMORY_INVALID", "Concept body must be nonempty");
      }

      const id = normalizeId(input.id?.trim() || defaultConceptId(input.title));
      const path = this.checkedPath(`${id}.md`);
      this.checkedPath("index.md");
      this.checkedPath("log.md");
      const created = !existsSync(path);
      const frontmatter: Record<string, unknown> = {
        type: input.type.trim(),
        title: input.title.trim(),
      };
      if (input.description?.trim()) frontmatter.description = input.description.trim();
      if (input.tags?.length) frontmatter.tags = input.tags.map((tag) => tag.trim()).filter(Boolean);
      if (input.resource?.trim()) frontmatter.resource = input.resource.trim();
      if (input.status?.trim()) frontmatter.status = input.status.trim();
      if (input.sources?.length) frontmatter.sources = input.sources;
      frontmatter.generated = { by: input.generatedBy, at: input.at ?? new Date().toISOString() };

      mkdirSync(dirname(path), { recursive: true });
      // Recovery rebuilds the index from surviving concepts, so commit the concept before its derived metadata.
      replaceFile(path, renderConcept(frontmatter, input.body));
      this.rebuildIndex();
      this.appendLog(`* **${created ? "Creation" : "Update"}**: [${frontmatter.title}](/${id}.md)（${frontmatter.type}）`);
      return { id, path, created };
    });
  }

  /** Remove an existing concept, rebuild the index, and record the deletion in the change log. */
  delete(id: string): void {
    return this.mutate(() => {
      const concept = this.read(id);
      this.checkedPath("index.md");
      this.checkedPath("log.md");
      unlinkSync(concept.path);
      this.rebuildIndex();
      this.appendLog(`* **Deletion**: [${concept.title}](/${concept.id}.md)（${concept.type}）`);
    });
  }

  /**
   * Build the pre-run prompt digest from concept titles, IDs, and short descriptions. Fetching full
   * entries on demand preserves the context budget.
   */
  digest(limit = this.config.recallLimit, maxChars = this.config.recallChars): MemoryDigest {
    const lines: string[] = [];
    let chars = 0;
    const sentences = new Intl.Segmenter("zh", { granularity: "sentence" });
    for (const meta of this.list()) {
      if (lines.length >= Math.floor(limit)) break;
      const title = meta.title.replace(/\s+/g, " ").trim();
      const summary = meta.description.replace(/\s+/g, " ").trim();
      const first = sentences.segment(summary).containing(0)?.segment.trim();
      const line = `- [${title}](/${meta.id}.md)${first ? ` · ${first}` : ""}`;
      const size = line.length + (lines.length ? 1 : 0);
      if (chars + size > maxChars) continue;
      lines.push(line);
      chars += size;
    }
    return { concepts: lines.length, chars, text: lines.join("\n") };
  }

  /** Check required types, the root index version, and dated log groups. */
  validate(): MemoryValidation {
    return storageOperation(() => {
      const errors: string[] = [];
      const warnings: string[] = [];
      if (!this.config.enabled) return { ok: true, concepts: 0, errors, warnings };
      try {
        this.checkedPath("index.md");
        this.checkedPath("log.md");
      } catch (error) {
        return { ok: false, concepts: 0, errors: [String(error)], warnings };
      }
      if (!existsSync(this.bundle)) {
        return { ok: true, concepts: 0, errors, warnings: ["Memory bundle has not been created"] };
      }
      const index = join(this.bundle, "index.md");
      if (!existsSync(index)) errors.push("Missing index.md at the bundle root");
      else {
        const parsed = parseFrontmatter(readFileSync(index, "utf8"));
        const version = parsed.frontmatter?.okf_version;
        if (version !== "0.2") errors.push('index.md must declare okf_version: "0.2"');
      }
      const logPath = join(this.bundle, "log.md");
      if (!existsSync(logPath)) errors.push("Missing log.md");
      else errors.push(...validateLog(readFileSync(logPath, "utf8")));

      const paths = this.walk(errors);
      for (const path of paths) {
        const meta = this.metaOf(path);
        if (!meta) {
          errors.push(`${relative(this.bundle, path)}: cannot read concept front matter`);
          continue;
        }
        if (!meta.type.trim()) errors.push(`${meta.id}: concept type must be nonempty`);
        if (!meta.title) warnings.push(`${meta.id}: consider adding a title`);
        if (!meta.description) warnings.push(`${meta.id}: consider adding a description`);
      }
      return { ok: errors.length === 0, concepts: paths.length, errors, warnings };
    });
  }

  /** Rebuild discovery metadata from surviving concepts and record a possible history gap. */
  recover(): MemoryValidation {
    return this.mutate(() => {
      this.assertEnabled();
      this.checkedPath("index.md");
      this.checkedPath("log.md");
      if (!existsSync(this.bundle)) return this.validate();
      this.rebuildIndex();
      this.appendLog("* **Recovery**: Rebuilt the index from surviving concepts. Change history may be incomplete.");
      return this.validate();
    });
  }

  private mutate<T>(operation: () => T): T {
    return storageOperation(() => {
      // Calls are synchronous. Guard against nested calls through another handle
      // (for example, a getter on a caller-supplied RememberInput).
      const key = workspaceKey(this.bundle);
      if (activeWrites.has(key)) {
        throw new MemoryError("MEMORY_BUSY", "A write to this bundle is already in progress");
      }
      activeWrites.add(key);
      try {
        return operation();
      } finally {
        activeWrites.delete(key);
      }
    });
  }

  /** Rebuild the root index by type with bundle-relative links. */
  private rebuildIndex(): void {
    const concepts = this.list();
    const groups = new Map<string, MemoryConceptMeta[]>();
    for (const meta of concepts) {
      const group = groups.get(meta.type) ?? [];
      group.push(meta);
      groups.set(meta.type, group);
    }
    const sections = [...groups.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([type, items]) => {
        const rows = items
          .sort((left, right) => left.id.localeCompare(right.id))
          .map((meta) => `* [${meta.title}](/${meta.id}.md)${meta.description ? ` - ${meta.description}` : ""}`);
        return `# ${type}\n\n${rows.join("\n")}`;
      });
    const body = [
      "# Codebase knowledge bundle",
      "",
      "The codebase agent maintains this OKF v0.2 project memory across runs.",
      "",
      ...(sections.length ? sections : ["* [Change log](/log.md)"]),
    ].join("\n");
    replaceFile(join(this.bundle, "index.md"), `---\nokf_version: "0.2"\n---\n\n${body}\n`);
  }

  /** Append a log entry under its date, keeping the newest date group first. */
  private appendLog(entry: string): void {
    const path = join(this.bundle, "log.md");
    const today = new Date().toISOString().slice(0, 10);
    const existing = existsSync(path) ? readFileSync(path, "utf8") : "";
    const lines = existing.split("\n");
    const titleIndex = lines.findIndex((line) => /^#\s+\S+/.test(line));
    const head = titleIndex === -1 ? ["# Change log"] : lines.slice(0, titleIndex + 1);
    const rest = lines.slice(titleIndex + 1);
    // Insert by date so clock adjustments preserve reverse chronological order.
    const heading = `## ${today}`;
    const position = rest.findIndex((line) => /^##\s+/.test(line) && line.trim() <= heading);
    const start = position < 0 ? rest.length : position;
    const remaining = rest[start]?.trim() === heading ? rest.slice(start + 1) : rest.slice(start);
    const next = [...head, ...rest.slice(0, start), "", heading, "", entry, ...remaining];
    replaceFile(path, `${next.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd()}\n`);
  }

  /** Check each component from the bundle root, including dangling symlinks. */
  private checkedPath(name: string): string {
    const target = join(this.bundle, name);
    let path = this.bundle;
    for (const part of ["", ...name.split("/")]) {
      path = join(path, part);
      const entry = lstatSync(path, { throwIfNoEntry: false });
      if (entry?.isSymbolicLink()) {
        throw new MemoryError("MEMORY_PATH_ESCAPE", `Symlink in bundle path: ${path}`);
      }
      if (!entry) return target;
      const valid = path === target ? entry.isFile() : entry.isDirectory();
      if (!valid) {
        throw new MemoryError("MEMORY_INVALID", `Unexpected file type in bundle path: ${path}`);
      }
    }
    return path;
  }

  private assertEnabled(): void {
    if (!this.config.enabled) {
      throw new MemoryError("MEMORY_DISABLED", "Memory is disabled. Set memory.enabled in config/platform.yaml.");
    }
  }

  private walk(errors?: string[]): string[] {
    const files: string[] = [];
    const visit = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) {
          errors?.push(`Symlink in bundle: ${relative(this.bundle, join(directory, entry.name))}`);
          continue;
        }
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) visit(join(directory, entry.name));
          continue;
        }
        if (!entry.isFile() || !entry.name.endsWith(".md") || RESERVED.has(entry.name)) continue;
        files.push(join(directory, entry.name));
      }
    };
    if (lstatSync(this.bundle).isSymbolicLink()) {
      throw new MemoryError("MEMORY_PATH_ESCAPE", "Bundle root cannot be a symlink");
    }
    visit(this.bundle);
    return files;
  }

  private metaOf(path: string): MemoryConceptMeta | undefined {
    try {
      if (!statSync(path).isFile()) return undefined;
      const parsed = parseFrontmatter(readFileSync(path, "utf8"));
      if (parsed.error) return undefined;
      const frontmatter = parsed.frontmatter ?? {};
      const id = relative(this.bundle, path).split("\\").join("/").replace(/\.md$/, "");
      return {
        id,
        type: typeof frontmatter.type === "string" ? frontmatter.type : "",
        title: typeof frontmatter.title === "string" ? frontmatter.title : id,
        description: typeof frontmatter.description === "string" ? frontmatter.description : "",
        tags: toStringList(frontmatter.tags),
        generatedAt: actorAt(frontmatter.generated),
        path,
      };
    } catch {
      return undefined;
    }
  }
}

/** Return a bundle-relative concept ID without its optional Markdown suffix. Reject traversal and reserved names. */
export function normalizeId(id: string): string {
  const raw = id.trim();
  const normalized = raw.replace(/\/+$/, "").replace(/\.md$/i, "");
  const parts = normalized.split("/");
  if (win32.isAbsolute(raw) || /^[A-Za-z]:/.test(raw) || raw.includes("\\") ||
      parts.some((part) => !part || part === "." || part === "..")) {
    throw new MemoryError("MEMORY_PATH_ESCAPE", `Concept ID must be a bundle-relative path: ${id}`);
  }
  if (parts.some((part) => RESERVED.has(part.toLowerCase())) ||
      RESERVED.has(`${parts.at(-1)}.md`.toLowerCase())) {
    throw new MemoryError("MEMORY_INVALID", `Concept ID uses a reserved filename: ${id}`);
  }
  return normalized;
}

function validateLog(content: string): string[] {
  const errors: string[] = [];
  const groups = content.split(/^##[ \t]+/m).slice(1);
  if (!groups.length) errors.push("log.md has no date groups");
  let previous: string | undefined;
  for (const group of groups) {
    const [heading, ...body] = group.split(/\r?\n/);
    const date = heading.trim();
    const timestamp = Date.parse(`${date}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(timestamp) ||
        new Date(timestamp).toISOString().slice(0, 10) !== date) {
      errors.push(`Invalid log.md date: ${date}`);
    }
    if (previous && date >= previous) errors.push(`log.md dates must be unique and ordered newest first: ${date}`);
    if (!body.some((line) => /^\s*(?:[-*+]|\d+[.)])[ \t]+\S/.test(line))) {
      errors.push(`Empty date group in log.md: ${date}`);
    }
    previous = date;
  }
  return errors;
}

/** Split Markdown into YAML metadata and body. Plain Markdown keeps its original body; malformed metadata sets error. */
export function parseFrontmatter(raw: string): {
  frontmatter: Record<string, unknown> | null;
  body: string;
  error?: string;
} {
  const lines = raw.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { frontmatter: null, body: raw };
  const closing = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (closing === -1) return { frontmatter: null, body: "", error: "Missing closing --- in front matter" };
  try {
    const parsed = parseYaml(lines.slice(1, closing).join("\n"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { frontmatter: null, body: lines.slice(closing + 1).join("\n"), error: "Front matter must be a YAML mapping" };
    }
    return { frontmatter: parsed as Record<string, unknown>, body: lines.slice(closing + 1).join("\n").replace(/^\s*\n/, "") };
  } catch (error) {
    return {
      frontmatter: null,
      body: lines.slice(closing + 1).join("\n"),
      error: error instanceof Error ? error.message : "YAML parsing failed",
    };
  }
}

function renderConcept(frontmatter: Record<string, unknown>, body: string): string {
  return `---\n${stringifyYaml(frontmatter).trimEnd()}\n---\n\n${body.trim()}\n`;
}

function toStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function actorAt(value: unknown): string | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const at = (value as Record<string, unknown>).at;
    if (typeof at === "string") return at;
  }
  return undefined;
}

/** Derive the bundle-relative ID used when a caller supplies only a title. */
export function defaultConceptId(title: string): string {
  return `concepts/${slugify(title)}`;
}

function slugify(input: string): string {
  const ascii = input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  if (ascii) return ascii;
  return `concept-${createHash("sha1").update(input).digest("hex").slice(0, 8)}`;
}
