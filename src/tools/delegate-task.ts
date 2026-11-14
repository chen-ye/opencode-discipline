import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type {
  BuiltinRoutingCategoryId,
  CategoryModelMap,
  EffectiveRoutingConfig,
  OpenChamberModelRef,
  RoutingCategory,
  RoutingCategoryId,
} from "../types.js";
import { SUBAGENT_BOUNDARY_RULES, REPORTING_INTEGRITY_SECTION } from "../agents/shared-sections.js";

export const SUBAGENT_CONTRACT_DIRECTIVE = `[SUBAGENT CONTRACT]
Record non-obvious architectural decisions, discovered codebase patterns, or blockers via \`append_note({ category: "learning" | "decision" | "issue", content })\` (out-of-tree project notepad; works even in read-only subagents) and report key findings concisely in your final reply.
Do NOT edit \`.omo/notepads/*.md\` files directly or call \`openchamber_knowledge\` / \`openchamber_memory\` directly.
${SUBAGENT_BOUNDARY_RULES}

${REPORTING_INTEGRITY_SECTION}

`;

export const SUBAGENT_CONTRACT_NO_NOTEPAD_DIRECTIVE = `[SUBAGENT CONTRACT]
Report key architectural decisions, discovered codebase patterns, and blockers concisely in your final reply so the parent session can persist them.
Do NOT edit \`.omo/notepads/*.md\` files directly or call \`openchamber_knowledge\` / \`openchamber_memory\` directly.
${SUBAGENT_BOUNDARY_RULES}

${REPORTING_INTEGRITY_SECTION}

`;

/** @deprecated Kept for legacy opt-in compatibility; default subagent calls inject SUBAGENT_CONTRACT_DIRECTIVE instead. */
export const SUBAGENT_NOTEPAD_DIRECTIVE = `[SUBAGENT NOTEPAD DIRECTIVE]
Persist all key architectural decisions, discovered patterns, and blocker issues into the workspace notepad:
- .omo/notepads/learnings.md
- .omo/notepads/decisions.md
- .omo/notepads/issues.md
Append entries only via Edit. Never overwrite historical records with Write.
${SUBAGENT_BOUNDARY_RULES}

${REPORTING_INTEGRITY_SECTION}

`;

export const BUILTIN_ROUTING_CATEGORIES: ReadonlyArray<{
  readonly id: BuiltinRoutingCategoryId;
  readonly name: string;
  readonly description: string;
}> = Object.freeze([
  {
    id: "trivial",
    name: "Trivial",
    description:
      "Mechanical work with an obvious answer: renames, typos, formatting, simple commands, or one-line edits.",
  },
  {
    id: "research",
    name: "Research",
    description:
      "Read and explain existing code, find call sites, or look up external documentation without changing files.",
  },
  {
    id: "implement",
    name: "Implement",
    description:
      "Ordinary engineering work with a clear, bounded shape: features, bug fixes, tests, UI updates, and refactors.",
  },
  {
    id: "hard",
    name: "Hard",
    description:
      "Hard reasoning, unknown-cause bugs, multi-system architecture, concurrency invariants, or adversarial review.",
  },
]);

export const AGENT_DEFAULT_ROUTING_CATEGORY: Readonly<Record<string, RoutingCategoryId>> = Object.freeze({
  explore: "research",
  librarian: "research",
  architect: "hard",
  analyst: "hard",
  critic: "hard",
  designer: "visual-design",
  reviewer: "review",
});

const AGENT_FALLBACK_ROUTING_CATEGORY: Readonly<Record<string, BuiltinRoutingCategoryId>> = Object.freeze({
  designer: "hard",
  reviewer: "hard",
});

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function asNonEmptyString(val: unknown): string | undefined {
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function cleanVariant(val: unknown): string | undefined {
  const raw = asNonEmptyString(val)?.replace(/^#+/, "").trim();
  return raw && raw.length > 0 ? raw : undefined;
}

export function isAutoModelRef(providerID: string, modelID: string): boolean {
  return providerID.trim().toLowerCase() === "openchamber" && modelID.trim().toLowerCase() === "auto";
}

export function parseModelRef(rawModel: unknown, rawVariant?: unknown): OpenChamberModelRef | null {
  const explicitVariant = cleanVariant(rawVariant);

  if (typeof rawModel === "string") {
    const trimmed = rawModel.trim();
    if (!trimmed.includes("/")) return null;
    const [rawProviderAndModel, inlineVariant] = trimmed.split("#", 2);
    const slashIdx = (rawProviderAndModel || "").indexOf("/");
    if (slashIdx <= 0) return null;
    const providerID = rawProviderAndModel!.slice(0, slashIdx).trim();
    const modelID = rawProviderAndModel!.slice(slashIdx + 1).trim();
    if (!providerID || !modelID || isAutoModelRef(providerID, modelID)) return null;
    const variant = cleanVariant(inlineVariant) ?? explicitVariant;
    return variant ? { providerID, modelID, variant } : { providerID, modelID };
  }

  if (isPlainObject(rawModel)) {
    if (isPlainObject(rawModel.model)) {
      return parseModelRef(rawModel.model, rawModel.variant ?? rawVariant);
    }
    const providerID = asNonEmptyString(rawModel.providerID ?? rawModel.provider);
    const rawId = asNonEmptyString(rawModel.modelID ?? rawModel.id);
    if (!providerID || !rawId) return null;
    const [baseModelId, inlineVariant] = rawId.split("#", 2);
    const modelID = baseModelId?.trim();
    if (!modelID || isAutoModelRef(providerID, modelID)) return null;
    const variant =
      cleanVariant(inlineVariant) ?? cleanVariant(rawModel.variant) ?? explicitVariant;
    return variant ? { providerID, modelID, variant } : { providerID, modelID };
  }

  return null;
}

export function formatModelRef(ref: OpenChamberModelRef): string {
  return ref.variant ? `${ref.providerID}/${ref.modelID}#${ref.variant}` : `${ref.providerID}/${ref.modelID}`;
}

function parseSettingsFallback(rawSettings: unknown): OpenChamberModelRef | null {
  if (!isPlainObject(rawSettings)) return null;

  const fromDefault = parseModelRef(rawSettings.defaultModel, rawSettings.defaultVariant);
  if (fromDefault) return fromDefault;

  const fromLastSelected = parseModelRef(rawSettings.lastSelectedModel);
  if (fromLastSelected) return fromLastSelected;

  if (Array.isArray(rawSettings.favoriteModels)) {
    for (const fav of rawSettings.favoriteModels) {
      const parsed = parseModelRef(fav);
      if (parsed) return parsed;
    }
  }

  if (Array.isArray(rawSettings.recentModels)) {
    for (const recent of rawSettings.recentModels) {
      const parsed = parseModelRef(recent);
      if (parsed) return parsed;
    }
  }

  return null;
}

export function parseOpenChamberRouting(
  rawRouting: unknown,
  rawSettings?: unknown
): EffectiveRoutingConfig {
  const routingObj = isPlainObject(rawRouting) ? rawRouting : {};
  const enabled = typeof routingObj.enabled === "boolean" ? routingObj.enabled : true;

  const routingFallback = isPlainObject(routingObj.fallback)
    ? parseModelRef(routingObj.fallback.model ?? routingObj.fallback, routingObj.fallback.variant)
    : parseModelRef(routingObj.fallback);
  const fallback = routingFallback ?? parseSettingsFallback(rawSettings);

  const rawCategoriesMap = isPlainObject(routingObj.categories) ? routingObj.categories : {};
  const builtinIds = new Set<string>(BUILTIN_ROUTING_CATEGORIES.map((c) => c.id));
  const categories: RoutingCategory[] = [];

  for (const builtin of BUILTIN_ROUTING_CATEGORIES) {
    const override = isPlainObject(rawCategoriesMap[builtin.id])
      ? (rawCategoriesMap[builtin.id] as Record<string, unknown>)
      : undefined;
    if (override?.disabled === true || override?.deleted === true) {
      continue;
    }
    const name = asNonEmptyString(override?.name) ?? builtin.name;
    const description = asNonEmptyString(override?.description) ?? builtin.description;
    const model = override ? parseModelRef(override.model, override.variant) : null;
    const agent = asNonEmptyString(override?.agent);
    categories.push({
      id: builtin.id,
      builtin: true,
      name,
      description,
      model,
      ...(agent ? { agent } : {}),
    });
  }

  for (const [rawKey, rawEntry] of Object.entries(rawCategoriesMap)) {
    const id = rawKey.trim();
    if (!id || builtinIds.has(id) || !isPlainObject(rawEntry)) continue;
    if (rawEntry.disabled === true || rawEntry.deleted === true) continue;

    const name = asNonEmptyString(rawEntry.name) ?? id;
    const description = asNonEmptyString(rawEntry.description) ?? `Custom routing category: ${name}`;
    const model = parseModelRef(rawEntry.model, rawEntry.variant);
    const agent = asNonEmptyString(rawEntry.agent);
    categories.push({
      id,
      builtin: false,
      name,
      description,
      model,
      ...(agent ? { agent } : {}),
    });
  }

  return {
    enabled,
    fallback,
    categories,
  };
}

export function resolveOpenChamberDataDir(explicitDir?: string): string {
  const fromArg = asNonEmptyString(explicitDir);
  if (fromArg) return path.resolve(fromArg);
  const fromEnv = asNonEmptyString(process.env.OPENCHAMBER_DATA_DIR);
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(os.homedir(), ".config", "openchamber");
}

function readJsonFileSafe(filePath: string): unknown {
  try {
    if (!fs.existsSync(filePath)) return undefined;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return undefined;
  }
}

export function loadOpenChamberRoutingConfig(dataDir?: string): EffectiveRoutingConfig {
  const resolvedDir = resolveOpenChamberDataDir(dataDir);
  const rawRouting = readJsonFileSafe(path.join(resolvedDir, "routing.json"));
  const rawSettings = readJsonFileSafe(path.join(resolvedDir, "settings.json"));
  return parseOpenChamberRouting(rawRouting, rawSettings);
}

function findMatchingCategory(
  query: string,
  categories: ReadonlyArray<RoutingCategory>
): RoutingCategory | undefined {
  const trimmed = query.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();

  for (const cat of categories) {
    if (cat.id === trimmed) return cat;
  }
  for (const cat of categories) {
    if (cat.id.toLowerCase() === lower || cat.name.toLowerCase() === lower) {
      return cat;
    }
  }
  return undefined;
}

function resolveCategoryOverrideModel(
  categoryKey: string | undefined,
  categoryModels: CategoryModelMap | undefined
): string | undefined {
  if (!categoryKey || !categoryModels) return undefined;
  const overrideRef = parseModelRef(categoryModels[categoryKey]);
  return overrideRef ? formatModelRef(overrideRef) : undefined;
}

export interface SubagentRoutingInput {
  category?: string | undefined;
  model?: string | undefined;
  agent?: string | undefined;
  categoryModels?: CategoryModelMap | undefined;
}

export interface SubagentRoutingDecision {
  model?: string | undefined;
  agent?: string | undefined;
  matchedCategory?: RoutingCategory | undefined;
}

export function resolveSubagentRouting(
  input: SubagentRoutingInput,
  routingConfig: EffectiveRoutingConfig
): SubagentRoutingDecision {
  const rawModelStr = asNonEmptyString(input.model);
  const explicitModelRef = rawModelStr && rawModelStr.includes("/") ? parseModelRef(rawModelStr) : null;
  const explicitModelFormatted = explicitModelRef ? formatModelRef(explicitModelRef) : undefined;

  const modelAsCategoryHint =
    rawModelStr && !rawModelStr.includes("/") ? rawModelStr : undefined;
  const categoryQuery = asNonEmptyString(input.category) ?? modelAsCategoryHint;

  const matchedCategory =
    routingConfig.enabled && categoryQuery
      ? findMatchingCategory(categoryQuery, routingConfig.categories)
      : undefined;

  const requestedAgent = asNonEmptyString(input.agent);
  const resolvedAgent = requestedAgent ?? matchedCategory?.agent;

  if (explicitModelFormatted) {
    return {
      model: explicitModelFormatted,
      ...(resolvedAgent ? { agent: resolvedAgent } : {}),
      ...(matchedCategory ? { matchedCategory } : {}),
    };
  }

  const lookupCategoryKey = matchedCategory?.id ?? categoryQuery;
  const overrideModel = resolveCategoryOverrideModel(lookupCategoryKey, input.categoryModels);
  if (overrideModel) {
    return {
      model: overrideModel,
      ...(resolvedAgent ? { agent: resolvedAgent } : {}),
      ...(matchedCategory ? { matchedCategory } : {}),
    };
  }

  if (matchedCategory) {
    const targetRef = matchedCategory.model ?? routingConfig.fallback;
    return {
      ...(targetRef ? { model: formatModelRef(targetRef) } : {}),
      ...(resolvedAgent ? { agent: resolvedAgent } : {}),
      matchedCategory,
    };
  }

  if (requestedAgent) {
    const agentKey = requestedAgent.toLowerCase();
    const defaultCategoryId = AGENT_DEFAULT_ROUTING_CATEGORY[agentKey];
    if (defaultCategoryId) {
      const defaultCat = routingConfig.enabled
        ? findMatchingCategory(defaultCategoryId, routingConfig.categories)
        : undefined;
      const defaultOverride = resolveCategoryOverrideModel(defaultCategoryId, input.categoryModels);
      if (defaultOverride) {
        return {
          model: defaultOverride,
          agent: requestedAgent,
          ...(defaultCat ? { matchedCategory: defaultCat } : {}),
        };
      }
      if (!defaultCat) {
        const fallbackCatId = AGENT_FALLBACK_ROUTING_CATEGORY[agentKey];
        if (fallbackCatId) {
          const fallbackCat = routingConfig.enabled
            ? findMatchingCategory(fallbackCatId, routingConfig.categories)
            : undefined;
          const fallbackOverride = resolveCategoryOverrideModel(fallbackCatId, input.categoryModels);
          if (fallbackOverride) {
            return {
              model: fallbackOverride,
              agent: requestedAgent,
              ...(fallbackCat ? { matchedCategory: fallbackCat } : {}),
            };
          }
          if (routingConfig.enabled) {
            const targetRef = fallbackCat?.model ?? routingConfig.fallback;
            return {
              ...(targetRef ? { model: formatModelRef(targetRef) } : {}),
              agent: requestedAgent,
              ...(fallbackCat ? { matchedCategory: fallbackCat } : {}),
            };
          }
        }
      }
      if (routingConfig.enabled) {
        const targetRef = defaultCat?.model ?? routingConfig.fallback;
        return {
          ...(targetRef ? { model: formatModelRef(targetRef) } : {}),
          agent: requestedAgent,
          ...(defaultCat ? { matchedCategory: defaultCat } : {}),
        };
      }
    }
  }

  return resolvedAgent ? { agent: resolvedAgent } : {};
}

export function formatRoutingCategoriesBlock(routingConfig: EffectiveRoutingConfig): string {
  if (!routingConfig.enabled || routingConfig.categories.length === 0) return "";
  const lines = routingConfig.categories.map(
    (cat) => `- ${cat.id} (${cat.name}): ${cat.description}`
  );
  return `Available routing categories:\n${lines.join("\n")}`;
}

const ROUTING_CATEGORIES_HEADER = "\n\nAvailable routing categories:\n";
const SUBAGENTS_SECTION_MARKER = "\n\nAvailable subagents:";

function stripRoutingCategoriesBlock(description: string): string {
  const startIdx = description.indexOf(ROUTING_CATEGORIES_HEADER);
  if (startIdx >= 0) {
    const subagentsIdx = description.indexOf(SUBAGENTS_SECTION_MARKER, startIdx);
    const prefix = description.slice(0, startIdx);
    const suffix = subagentsIdx >= 0 ? description.slice(subagentsIdx) : "";
    return `${prefix}${suffix}`;
  }
  if (description.startsWith("Available routing categories:\n")) {
    const subagentsIdx = description.indexOf(SUBAGENTS_SECTION_MARKER);
    return subagentsIdx >= 0 ? description.slice(subagentsIdx).replace(/^\n+/, "") : "";
  }
  return description;
}

export function updateSubagentDescriptionCategories(
  existingDescription: string,
  routingConfig: EffectiveRoutingConfig
): string {
  const cleaned = stripRoutingCategoriesBlock(existingDescription);
  const categoriesBlock = formatRoutingCategoriesBlock(routingConfig);
  if (!categoriesBlock) {
    return cleaned;
  }
  if (!cleaned.trim()) {
    return categoriesBlock;
  }
  if (cleaned.startsWith("Available subagents:")) {
    return `${categoriesBlock}\n\n${cleaned}`;
  }
  const subagentsIdx = cleaned.indexOf(SUBAGENTS_SECTION_MARKER);
  if (subagentsIdx >= 0) {
    const head = cleaned.slice(0, subagentsIdx);
    const tail = cleaned.slice(subagentsIdx);
    return head ? `${head}\n\n${categoriesBlock}${tail}` : `${categoriesBlock}${tail}`;
  }
  return `${cleaned}\n\n${categoriesBlock}`;
}

const CATEGORY_PROPERTY = {
  type: "string",
  description:
    "OpenChamber routing category ID or name (e.g., trivial, research, implement, hard, or any custom category configured in routing.json). Selects the category's configured model/variant and injects its domain context.",
};

const SKILLS_PROPERTY = {
  type: "array",
  items: { type: "string" },
  description:
    "Optional list of skill IDs (workspace or global) to resolve and inject into the subagent prompt.",
};

const MODEL_PROPERTY_DESCRIPTION =
  "NEVER set this unless the user explicitly asks for a particular model or variant. Use category instead to select a difficulty/routing tier.";

function isJsonSchemaWithProperties(
  value: unknown
): value is Record<string, unknown> & { properties: Record<string, unknown> } {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.properties === "object" &&
    record.properties !== null &&
    !Array.isArray(record.properties)
  );
}

function extractHostJsonSchema(
  existingInput: unknown
): (Record<string, unknown> & { properties: Record<string, unknown> }) | undefined {
  if (isJsonSchemaWithProperties(existingInput)) {
    return existingInput;
  }
  if (existingInput && (typeof existingInput === "object" || typeof existingInput === "function")) {
    const standard = (existingInput as { "~standard"?: unknown })["~standard"];
    if (standard && typeof standard === "object") {
      const jsonSchemaApi = (standard as { jsonSchema?: { input?: unknown } }).jsonSchema;
      if (jsonSchemaApi && typeof jsonSchemaApi.input === "function") {
        try {
          const converted = jsonSchemaApi.input({ target: "draft-2020-12" });
          if (isJsonSchemaWithProperties(converted)) {
            return converted;
          }
        } catch {
          // Fall back to default subagent schema when host Standard JSON Schema conversion fails.
        }
      }
    }
  }
  return undefined;
}

export function augmentSubagentInputSchema(existingInput?: unknown): Record<string, unknown> {
  const hostSchema = extractHostJsonSchema(existingInput);
  if (hostSchema) {
    const mergedProperties: Record<string, unknown> = { ...hostSchema.properties };
    const existingAgent = mergedProperties.agent;
    if (existingAgent && typeof existingAgent === "object" && !Array.isArray(existingAgent)) {
      const agentObj = existingAgent as Record<string, unknown>;
      const baseDesc = typeof agentObj.description === "string" ? agentObj.description : "";
      mergedProperties.agent = {
        ...agentObj,
        description: baseDesc.includes("Optional when category is provided")
          ? baseDesc
          : baseDesc
            ? `${baseDesc} Optional when category is provided.`
            : "The type of specialized agent to use for this task. Optional when category is provided.",
      };
    } else {
      mergedProperties.agent = {
        type: "string",
        description:
          "The type of specialized agent to use for this task (e.g., explore, librarian, architect, analyst, critic, designer, reviewer, general). Optional when category is provided.",
      };
    }

    mergedProperties.category = CATEGORY_PROPERTY;
    mergedProperties.skills = SKILLS_PROPERTY;

    const existingModel = mergedProperties.model;
    if (existingModel && typeof existingModel === "object" && !Array.isArray(existingModel)) {
      mergedProperties.model = {
        ...(existingModel as Record<string, unknown>),
        description: MODEL_PROPERTY_DESCRIPTION,
      };
    } else {
      mergedProperties.model = {
        type: "string",
        description: MODEL_PROPERTY_DESCRIPTION,
      };
    }

    const baseRequired = Array.isArray(hostSchema.required)
      ? hostSchema.required.filter((item): item is string => typeof item === "string" && item !== "agent")
      : ["description", "prompt"];

    return {
      ...hostSchema,
      type: typeof hostSchema.type === "string" ? hostSchema.type : "object",
      properties: mergedProperties,
      required: baseRequired,
    };
  }

  return {
    type: "object",
    properties: {
      agent: {
        type: "string",
        description:
          "The type of specialized agent to use for this task (e.g., explore, librarian, architect, analyst, critic, designer, reviewer, general). Optional when category is provided.",
      },
      category: CATEGORY_PROPERTY,
      description: {
        type: "string",
        description: "A short 3-5 word label for the task, displayed to the user.",
      },
      prompt: {
        type: "string",
        description: "The task for the subagent to perform.",
      },
      skills: SKILLS_PROPERTY,
      model: {
        type: "string",
        description: MODEL_PROPERTY_DESCRIPTION,
      },
      sessionID: {
        type: "string",
        pattern: "^ses",
        description: "Send a follow-up to an existing subagent, running or finished. Omit to start a new one.",
      },
    },
    required: ["description", "prompt"],
  };
}

export interface SkillResolutionOptions {
  homeDir?: string | undefined;
  opencodeConfigDir?: string | undefined;
  claudeSkillsEnabled?: boolean | undefined;
  projectSkillsEnabled?: boolean | undefined;
}

export interface PrepareSubagentPromptOptions extends SkillResolutionOptions {
  legacyNotepadDirective?: boolean | undefined;
  notepadToolsEnabled?: boolean | undefined;
}

function isTruthyEnvFlag(val: string | undefined): boolean {
  if (!val) return false;
  const lower = val.trim().toLowerCase();
  return lower === "1" || lower === "true";
}

function isRegularFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function realPathOrResolved(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function collectProjectSkillRoots(
  workspaceRoot: string,
  stopBoundaries: ReadonlySet<string>,
  projectSkillsEnabled: boolean
): string[] {
  if (!projectSkillsEnabled) {
    return [];
  }

  const dirs: string[] = [];
  let current = path.resolve(workspaceRoot);

  while (true) {
    const canonical = realPathOrResolved(current);
    if (stopBoundaries.has(canonical)) break;
    dirs.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return dirs;
}

function readSkillFromDirectory(baseDir: string, skillName: string): string | null {
  const resolvedBase = path.resolve(baseDir);
  const dirCandidate = path.resolve(resolvedBase, skillName, "SKILL.md");
  if (dirCandidate.startsWith(resolvedBase + path.sep) && isRegularFile(dirCandidate)) {
    try {
      return fs.readFileSync(dirCandidate, "utf8");
    } catch {}
  }

  if (!isRegularFile(path.join(resolvedBase, "SKILL.md"))) {
    const fileCandidate = path.resolve(resolvedBase, `${skillName}.md`);
    if (fileCandidate.startsWith(resolvedBase + path.sep) && isRegularFile(fileCandidate)) {
      try {
        return fs.readFileSync(fileCandidate, "utf8");
      } catch {}
    }
  }

  return null;
}

export function resolveSkillMarkdown(
  skillName: string,
  workspaceRoot: string = process.cwd(),
  options?: SkillResolutionOptions
): string | null {
  const trimmed = skillName.trim();
  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed) || trimmed === "." || trimmed === "..") {
    return null;
  }

  const homeDir =
    asNonEmptyString(options?.homeDir) ??
    asNonEmptyString(process.env.OPENCODE_TEST_HOME) ??
    os.homedir();

  const explicitConfigDir =
    asNonEmptyString(options?.opencodeConfigDir) ??
    asNonEmptyString(process.env.OPENCODE_CONFIG_DIR);
  const xdgConfigHome = asNonEmptyString(process.env.XDG_CONFIG_HOME);
  const opencodeConfigDir = explicitConfigDir
    ? path.resolve(explicitConfigDir)
    : homeDir
      ? path.join(xdgConfigHome ? path.resolve(xdgConfigHome) : path.join(homeDir, ".config"), "opencode")
      : undefined;

  const stopBoundaries = new Set<string>();
  if (homeDir) stopBoundaries.add(realPathOrResolved(homeDir));
  if (opencodeConfigDir) stopBoundaries.add(realPathOrResolved(opencodeConfigDir));
  const sysTmp = os.tmpdir();
  if (sysTmp) stopBoundaries.add(realPathOrResolved(sysTmp));

  const projectSkillsEnabled =
    options?.projectSkillsEnabled ??
    !(
      isTruthyEnvFlag(process.env.OPENCODE_CONFIG_PROJECT_DISABLE) ||
      isTruthyEnvFlag(process.env.OPENCODE_DISABLE_PROJECT_CONFIG)
    );
  const claudeSkillsEnabled =
    options?.claudeSkillsEnabled ??
    !(
      isTruthyEnvFlag(process.env.OPENCODE_DISABLE_CLAUDE_CODE) ||
      isTruthyEnvFlag(process.env.OPENCODE_DISABLE_CLAUDE_CODE_SKILLS)
    );

  const projectAncestors = collectProjectSkillRoots(workspaceRoot, stopBoundaries, projectSkillsEnabled);

  const searchDirs: string[] = [];

  for (const ancestor of projectAncestors) {
    searchDirs.push(path.join(ancestor, ".opencode", "skills"));
    searchDirs.push(path.join(ancestor, ".opencode", "skill"));
  }
  if (opencodeConfigDir) {
    searchDirs.push(path.join(opencodeConfigDir, "skills"));
    searchDirs.push(path.join(opencodeConfigDir, "skill"));
  }
  for (const ancestor of projectAncestors) {
    searchDirs.push(path.join(ancestor, ".agents", "skills"));
  }
  if (homeDir) {
    searchDirs.push(path.join(homeDir, ".agents", "skills"));
  }
  if (claudeSkillsEnabled) {
    for (const ancestor of projectAncestors) {
      searchDirs.push(path.join(ancestor, ".claude", "skills"));
    }
    if (homeDir) {
      searchDirs.push(path.join(homeDir, ".claude", "skills"));
    }
  }

  for (const dir of searchDirs) {
    const content = readSkillFromDirectory(dir, trimmed);
    if (content !== null) return content;
  }

  return null;
}

function escapeXmlAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function prepareSubagentPrompt(
  prompt: string,
  skills: string[] = [],
  workspaceRoot: string = process.cwd(),
  categoryContext?: { id: string; name: string; description: string } | undefined,
  includeDirective: boolean = true,
  promptOptions?: PrepareSubagentPromptOptions
): { finalPrompt: string; skillsApplied: string[] } {
  const skillsApplied: string[] = [];
  const skillContents: string[] = [];

  for (const skillName of skills) {
    if (prompt.includes(`[SKILL: ${skillName}]`)) {
      skillsApplied.push(skillName);
      continue;
    }
    const content = resolveSkillMarkdown(skillName, workspaceRoot, promptOptions);
    if (content !== null) {
      skillsApplied.push(skillName);
      skillContents.push(`[SKILL: ${skillName}]\n${content}`);
    } else {
      console.warn(`[subagent] Skill not found, omitting: ${skillName}`);
    }
  }

  let finalPrompt = prompt;
  if (skillContents.length > 0) {
    finalPrompt = `${skillContents.join("\n\n")}\n\n${finalPrompt}`;
  }

  if (
    categoryContext &&
    categoryContext.description &&
    !finalPrompt.includes("<Category_Context name=")
  ) {
    const safeId = escapeXmlAttr(categoryContext.id);
    const safeName = escapeXmlAttr(categoryContext.name);
    const safeDesc = categoryContext.description.replace(/<\/Category_Context>/gi, "");
    const contextBlock = `<Category_Context name="${safeId}" label="${safeName}">\n${safeDesc}\n</Category_Context>\n\n`;
    finalPrompt = `${contextBlock}${finalPrompt}`;
  }

  if (
    includeDirective &&
    !finalPrompt.includes("[SUBAGENT CONTRACT]") &&
    !finalPrompt.includes("[SUBAGENT NOTEPAD DIRECTIVE]")
  ) {
    const directive = promptOptions?.legacyNotepadDirective
      ? SUBAGENT_NOTEPAD_DIRECTIVE
      : promptOptions?.notepadToolsEnabled === false
        ? SUBAGENT_CONTRACT_NO_NOTEPAD_DIRECTIVE
        : SUBAGENT_CONTRACT_DIRECTIVE;
    finalPrompt = `${directive}${finalPrompt}`;
  }

  return { finalPrompt, skillsApplied };
}

export interface EnrichSubagentOptions {
  workspaceRoot?: string | undefined;
  categoryModels?: CategoryModelMap | undefined;
  openchamberDataDir?: string | undefined;
  routingConfig?: EffectiveRoutingConfig | undefined;
  homeDir?: string | undefined;
  opencodeConfigDir?: string | undefined;
  notepadToolsEnabled?: boolean | undefined;
}

export function enrichSubagentArgs(
  args: Record<string, unknown>,
  options?: EnrichSubagentOptions
): void {
  const workspaceRoot = options?.workspaceRoot || process.cwd();
  const routingConfig =
    options?.routingConfig ?? loadOpenChamberRoutingConfig(options?.openchamberDataDir);

  const rawCategory = asNonEmptyString(args.category);
  const rawModel = asNonEmptyString(args.model);
  const rawAgent = asNonEmptyString(args.agent);
  const normalizedSessionID = asNonEmptyString(args.sessionID);
  const isResume = Boolean(normalizedSessionID);
  if (normalizedSessionID) {
    args.sessionID = normalizedSessionID;
  } else {
    delete args.sessionID;
  }

  const decision = resolveSubagentRouting(
    {
      category: rawCategory,
      model: rawModel,
      agent: rawAgent,
      categoryModels: options?.categoryModels,
    },
    routingConfig
  );

  if (decision.agent) {
    args.agent = decision.agent;
  } else if (!isResume) {
    args.agent = "general";
  }

  if (decision.model) {
    args.model = decision.model;
  } else {
    delete args.model;
  }

  if (typeof args.prompt === "string") {
    const skills = Array.isArray(args.skills)
      ? args.skills.filter((s): s is string => typeof s === "string")
      : [];
    const { finalPrompt } = prepareSubagentPrompt(
      args.prompt,
      skills,
      workspaceRoot,
      decision.matchedCategory,
      !isResume,
      {
        homeDir: options?.homeDir,
        opencodeConfigDir: options?.opencodeConfigDir,
        notepadToolsEnabled: options?.notepadToolsEnabled,
      }
    );
    args.prompt = finalPrompt;
  }

  delete args.category;
  delete args.skills;
}
