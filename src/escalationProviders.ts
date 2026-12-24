/**
 * Provider payload builders, response extractors, and strict JSON correction parser
 * for selective financial row escalation.
 *
 * @packageDocumentation
 */
import { FORBIDDEN_KEYS } from "./constants.js";
import { postBoundedJson } from "./httpClient.js";
import type {
  EscalationConfig,
  EscalationCorrection,
  EscalationProviderKind,
  EscalationRequest,
} from "./types.js";

const ANTHROPIC_MAX_TOKENS = 512;

type ProviderPayloadBuilder = (
  req: EscalationRequest,
  config: EscalationConfig,
) => { headers: Record<string, string>; body: unknown };

type ProviderResponseExtractor = (rawJson: unknown) => string | null;

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function buildRowPrompt(req: EscalationRequest): string {
  return JSON.stringify({
    instruction:
      "Return strictly valid JSON: { rowIndex, fields: { date?, description?, quantity?, rate?, amount?, debit?, credit?, balance? }, confidence, rationale }",
    tableId: req.tableId,
    rowIndex: req.rowIndex,
    headers: req.contextHeaders,
    flag: {
      code: req.flag.code,
      message: req.flag.message,
      expected: req.flag.expected,
      actual: req.flag.actual,
      discrepancy: req.flag.discrepancy,
    },
    row: req.row,
  });
}

function buildOpenAiPayload(
  req: EscalationRequest,
  config: EscalationConfig,
): { headers: Record<string, string>; body: unknown } {
  const headers: Record<string, string> = {};
  if (config.apiKey !== undefined && config.apiKey !== "") {
    headers["authorization"] = `Bearer ${config.apiKey}`;
  }
  return {
    headers,
    body: {
      model: config.model,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "You verify single accounting table rows and return strict JSON." },
        { role: "user", content: buildRowPrompt(req) },
      ],
    },
  };
}

function buildAnthropicPayload(
  req: EscalationRequest,
  config: EscalationConfig,
): { headers: Record<string, string>; body: unknown } {
  const headers: Record<string, string> = { "anthropic-version": "2023-06-01" };
  if (config.apiKey !== undefined && config.apiKey !== "") {
    headers["x-api-key"] = config.apiKey;
  }
  return {
    headers,
    body: {
      model: config.model,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      temperature: 0,
      messages: [{ role: "user", content: buildRowPrompt(req) }],
    },
  };
}

function buildGeminiPayload(
  req: EscalationRequest,
  config: EscalationConfig,
): { headers: Record<string, string>; body: unknown } {
  const headers: Record<string, string> = {};
  if (config.apiKey !== undefined && config.apiKey !== "") {
    headers["x-goog-api-key"] = config.apiKey;
  }
  return {
    headers,
    body: {
      contents: [{ parts: [{ text: buildRowPrompt(req) }] }],
      generationConfig: { temperature: 0, responseMimeType: "application/json" },
    },
  };
}

function buildOllamaPayload(
  req: EscalationRequest,
  config: EscalationConfig,
): { headers: Record<string, string>; body: unknown } {
  return {
    headers: {},
    body: {
      model: config.model,
      stream: false,
      format: "json",
      prompt: buildRowPrompt(req),
    },
  };
}

function extractOpenAiContent(raw: unknown): string | null {
  if (!isRecord(raw) || !Array.isArray(raw["choices"])) return null;
  const first = raw["choices"][0];
  if (!isRecord(first) || !isRecord(first["message"])) return null;
  return typeof first["message"]["content"] === "string" ? first["message"]["content"] : null;
}

function extractAnthropicContent(raw: unknown): string | null {
  if (!isRecord(raw) || !Array.isArray(raw["content"])) return null;
  const first = raw["content"][0];
  return isRecord(first) && typeof first["text"] === "string" ? first["text"] : null;
}

function extractGeminiContent(raw: unknown): string | null {
  if (!isRecord(raw) || !Array.isArray(raw["candidates"])) return null;
  const first = raw["candidates"][0];
  if (!isRecord(first) || !isRecord(first["content"]) || !Array.isArray(first["content"]["parts"])) {
    return null;
  }
  const part = first["content"]["parts"][0];
  return isRecord(part) && typeof part["text"] === "string" ? part["text"] : null;
}

function extractOllamaContent(raw: unknown): string | null {
  if (!isRecord(raw)) return null;
  return typeof raw["response"] === "string" ? raw["response"] : null;
}

const PAYLOAD_BUILDERS: ReadonlyMap<EscalationProviderKind, ProviderPayloadBuilder> = new Map([
  ["openai-compatible", buildOpenAiPayload],
  ["xai", buildOpenAiPayload],
  ["anthropic", buildAnthropicPayload],
  ["gemini", buildGeminiPayload],
  ["ollama", buildOllamaPayload],
]);

const RESPONSE_EXTRACTORS: ReadonlyMap<EscalationProviderKind, ProviderResponseExtractor> = new Map([
  ["openai-compatible", extractOpenAiContent],
  ["xai", extractOpenAiContent],
  ["anthropic", extractAnthropicContent],
  ["gemini", extractGeminiContent],
  ["ollama", extractOllamaContent],
]);

function hasForbiddenKey(obj: Record<string, unknown>): boolean {
  return Object.keys(obj).some((k) => FORBIDDEN_KEYS.has(k));
}

function parseJsonSafe(jsonText: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    if (!isRecord(parsed) || hasForbiddenKey(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isValidConfidence(val: number): boolean {
  return Number.isFinite(val) && val >= 0 && val <= 1;
}

function extractStringFields(f: Record<string, unknown>): Partial<EscalationCorrection["fields"]> {
  const date = typeof f["date"] === "string" ? f["date"] : undefined;
  const description = typeof f["description"] === "string" ? f["description"] : undefined;
  return {
    ...(date !== undefined ? { date } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

function extractNumericCorrectionFields(f: Record<string, unknown>): EscalationCorrection["fields"] {
  const out: Record<string, number> = {};
  const keys = ["quantity", "rate", "amount", "debit", "credit", "balance"] as const;
  for (const k of keys) {
    const val = f[k];
    if (typeof val === "number" && Number.isFinite(val)) {
      out[k] = val;
    }
  }
  return out;
}

function parseCorrectionMeta(
  parsed: Record<string, unknown>,
  expectedRowIndex: number,
): { rowIndex: number; confidence: number; rationale: string } | null {
  const confidence = typeof parsed["confidence"] === "number" ? parsed["confidence"] : 0;
  const rowIndex = typeof parsed["rowIndex"] === "number" ? parsed["rowIndex"] : expectedRowIndex;
  if (rowIndex !== expectedRowIndex || !isValidConfidence(confidence)) {
    return null;
  }
  const rationale = typeof parsed["rationale"] === "string" ? parsed["rationale"] : "model correction";
  return { rowIndex, confidence, rationale };
}

/**
 * Strictly validates an untrusted JSON string returned by an escalation model.
 */
export function parseEscalationCorrection(
  jsonText: string,
  expectedRowIndex: number,
): EscalationCorrection | null {
  const parsed = parseJsonSafe(jsonText);
  if (parsed === null) return null;
  const fieldsRaw = parsed["fields"];
  if (!isRecord(fieldsRaw) || hasForbiddenKey(fieldsRaw)) return null;
  const meta = parseCorrectionMeta(parsed, expectedRowIndex);
  if (meta === null) return null;
  return {
    ...meta,
    fields: {
      ...extractStringFields(fieldsRaw),
      ...extractNumericCorrectionFields(fieldsRaw),
    },
  };
}

/**
 * Invokes the configured BYOK, local loopback, or custom escalation adapter.
 */
function buildHttpReq(
  config: EscalationConfig,
  headers: Record<string, string>,
  body: unknown,
  fetchImpl?: typeof fetch,
): Parameters<typeof postBoundedJson>[0] {
  return {
    url: config.endpoint,
    headers,
    body,
    ...(config.timeoutMs !== undefined ? { timeoutMs: config.timeoutMs } : {}),
    ...(config.maxResponseBytes !== undefined ? { maxResponseBytes: config.maxResponseBytes } : {}),
    ...(fetchImpl !== undefined ? { fetchImpl } : {}),
  };
}

/**
 * Invokes the configured BYOK, local loopback, or custom escalation adapter.
 */
export async function invokeEscalationProvider(
  req: EscalationRequest,
  config: EscalationConfig,
  fetchImpl?: typeof fetch,
): Promise<EscalationCorrection | null> {
  if (config.provider === "custom") {
    if (config.customAdapter === undefined) {
      throw new Error('Escalation provider "custom" requires customAdapter.');
    }
    return config.customAdapter(req);
  }
  const builder = PAYLOAD_BUILDERS.get(config.provider);
  const extractor = RESPONSE_EXTRACTORS.get(config.provider);
  if (builder === undefined || extractor === undefined) {
    throw new Error(`Unsupported escalation provider: ${config.provider}`);
  }
  const { headers, body } = builder(req, config);
  const res = await postBoundedJson(buildHttpReq(config, headers, body, fetchImpl));
  if (!res.ok) {
    throw new Error(`Escalation HTTP error ${res.status}.`);
  }
  const content = extractor(JSON.parse(res.text));
  return content !== null ? parseEscalationCorrection(content, req.rowIndex) : null;
}
