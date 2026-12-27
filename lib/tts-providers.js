/**
 * Pluggable TTS provider registry keeping local Higgs Audio v3 (audio.cpp) as the default provider.
 * Unknown provider IDs fail fast rather than silently falling back across voices.
 */

import { ttsDaemon as defaultTtsDaemon } from "./tts-daemon.js";

export const DEFAULT_TTS_PROVIDER_ID = "higgs_audio_v3";

const PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const OPTIONAL_FN_KEYS = Object.freeze(["getStatus", "stop", "setupModels", "describe"]);

function normalizeProviderId(id, label = "provider id") {
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError(`Invalid ${label}: expected a non-empty string`);
  }
  const norm = id.trim().toLowerCase();
  if (!PROVIDER_ID_RE.test(norm)) {
    throw new TypeError(`Invalid ${label} "${id}": must match ${PROVIDER_ID_RE}`);
  }
  return norm;
}

function validateProviderContract(provider) {
  if (provider === null || typeof provider !== "object" || Array.isArray(provider)) {
    throw new TypeError("registerTtsProvider: provider must be a plain object");
  }
  const id = normalizeProviderId(provider.id, "TTS provider id");
  if (typeof provider.synthesize !== "function") {
    throw new TypeError(`registerTtsProvider("${id}"): synthesize must be a function`);
  }
  for (const key of OPTIONAL_FN_KEYS) {
    if (provider[key] !== undefined && provider[key] !== null && typeof provider[key] !== "function") {
      throw new TypeError(`registerTtsProvider("${id}"): ${key} must be a function when provided`);
    }
  }
  if (provider.name !== undefined && (typeof provider.name !== "string" || !provider.name.trim())) {
    throw new TypeError(`registerTtsProvider("${id}"): name must be a non-empty string`);
  }
  if (provider.description !== undefined && typeof provider.description !== "string") {
    throw new TypeError(`registerTtsProvider("${id}"): description must be a string`);
  }
  if (provider.local !== undefined && typeof provider.local !== "boolean") {
    throw new TypeError(`registerTtsProvider("${id}"): local must be a boolean`);
  }

  return Object.freeze({
    id,
    name: provider.name ? provider.name.trim() : id,
    local: Boolean(provider.local),
    description: provider.description ?? "",
    synthesize: provider.synthesize.bind(provider),
    ...(typeof provider.getStatus === "function" ? { getStatus: provider.getStatus.bind(provider) } : {}),
    ...(typeof provider.stop === "function" ? { stop: provider.stop.bind(provider) } : {}),
    ...(typeof provider.setupModels === "function" ? { setupModels: provider.setupModels.bind(provider) } : {}),
    ...(typeof provider.describe === "function" ? { describe: provider.describe.bind(provider) } : {})
  });
}

function formatProviderSummary(entry) {
  const base = {
    id: entry.id,
    name: entry.name,
    local: entry.local,
    description: entry.description,
    capabilities: {
      synthesize: true,
      getStatus: typeof entry.getStatus === "function",
      stop: typeof entry.stop === "function",
      setupModels: typeof entry.setupModels === "function"
    }
  };
  if (typeof entry.describe === "function") {
    const details = entry.describe();
    if (details && typeof details === "object" && !Array.isArray(details)) {
      return { ...details, ...base };
    }
  }
  return base;
}

/**
 * Wrap an injected Higgs Audio v3 daemon instance as a standard TTS provider descriptor.
 */
export function createHiggsAudioProvider(ttsDaemon) {
  if (ttsDaemon === null || typeof ttsDaemon !== "object" || typeof ttsDaemon.synthesize !== "function") {
    throw new TypeError("createHiggsAudioProvider requires a ttsDaemon object with a synthesize function");
  }
  const stopFn = typeof ttsDaemon.stopServer === "function"
    ? () => ttsDaemon.stopServer()
    : typeof ttsDaemon.stop === "function"
      ? () => ttsDaemon.stop()
      : undefined;

  return {
    id: DEFAULT_TTS_PROVIDER_ID,
    name: "Higgs Audio v3 (local audio.cpp)",
    local: true,
    description: "Local Higgs Audio v3 neural TTS daemon via audio.cpp with zero-shot reference cloning.",
    synthesize: (params) => ttsDaemon.synthesize(params),
    ...(typeof ttsDaemon.getStatus === "function" ? { getStatus: () => ttsDaemon.getStatus() } : {}),
    ...(stopFn ? { stop: stopFn } : {}),
    ...(typeof ttsDaemon.setupModels === "function" ? { setupModels: (params) => ttsDaemon.setupModels(params) } : {}),
    describe: () => ({
      supportsCloning: true,
      supportsSetup: typeof ttsDaemon.setupModels === "function"
    })
  };
}

/**
 * Create an isolated TTS provider registry seeded with optional initial providers.
 */
export function createTtsProviderRegistry({ initialProviders = [] } = {}) {
  if (!Array.isArray(initialProviders)) {
    throw new TypeError("createTtsProviderRegistry: initialProviders must be an array");
  }
  const providers = new Map();

  function register(provider, { replace = false } = {}) {
    const normalized = validateProviderContract(provider);
    if (!replace && providers.has(normalized.id)) {
      throw new Error(`TTS provider "${normalized.id}" is already registered; pass { replace: true } to overwrite`);
    }
    providers.set(normalized.id, normalized);
    return normalized;
  }

  function get(id) {
    const normId = normalizeProviderId(id, "TTS provider id");
    const entry = providers.get(normId);
    if (!entry) {
      const available = [...providers.keys()].sort().join(", ") || "(none)";
      throw new Error(
        `Unknown TTS provider "${normId}". Registered providers: ${available}. Refusing to fall back across voices.`
      );
    }
    return entry;
  }

  function list() {
    return [...providers.values()].map(formatProviderSummary);
  }

  for (const provider of initialProviders) {
    register(provider);
  }

  return {
    registerTtsProvider: register,
    getTtsProvider: get,
    listTtsProviders: list
  };
}

const defaultRegistry = createTtsProviderRegistry({
  initialProviders: [createHiggsAudioProvider(defaultTtsDaemon)]
});

/**
 * Register a TTS provider on the default toolkit registry.
 */
export function registerTtsProvider(provider, options) {
  return defaultRegistry.registerTtsProvider(provider, options);
}

/**
 * Resolve a TTS provider by ID from the default toolkit registry (throws on unknown ID).
 */
export function getTtsProvider(id) {
  return defaultRegistry.getTtsProvider(id);
}

/**
 * List metadata summaries for all registered TTS providers on the default toolkit registry.
 */
export function listTtsProviders() {
  return defaultRegistry.listTtsProviders();
}
