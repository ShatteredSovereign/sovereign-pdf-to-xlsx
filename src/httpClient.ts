/**
 * Bounded native fetch wrapper with AbortController timeout, redirect blocking,
 * and streaming response byte ceiling.
 *
 * @packageDocumentation
 */
import { DEFAULT_MAX_RESPONSE_BYTES, DEFAULT_TIMEOUT_MS } from "./constants.js";

/** Request options for {@link postBoundedJson}. */
export interface BoundedHttpRequest {
  /** Target URL (already validated against AirgapPolicy). */
  readonly url: string;
  /** HTTP request headers. */
  readonly headers: Readonly<Record<string, string>>;
  /** JSON-serializable request body. */
  readonly body: unknown;
  /** Timeout in milliseconds. */
  readonly timeoutMs?: number;
  /** Maximum response size in bytes. */
  readonly maxResponseBytes?: number;
  /** Fetch implementation override. */
  readonly fetchImpl?: typeof fetch;
}

/** Response returned by {@link postBoundedJson}. */
export interface BoundedHttpResponse {
  /** HTTP status code. */
  readonly status: number;
  /** True when status is in 200-299. */
  readonly ok: boolean;
  /** Decoded UTF-8 response body text. */
  readonly text: string;
  /** Response byte length. */
  readonly byteLength: number;
}

function decodeChunks(chunks: readonly Uint8Array[], total: number): { text: string; byteLength: number } {
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder("utf-8").decode(combined), byteLength: total };
}

async function collectBoundedChunks(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  maxBytes: number,
): Promise<{ chunks: Uint8Array[]; total: number }> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const next = await reader.read();
    if (next.done) {
      return { chunks, total };
    }
    total += next.value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error(`Inference response exceeded maxResponseBytes (${maxBytes}).`);
    }
    chunks.push(next.value);
  }
}

async function readStreamBounded(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<{ text: string; byteLength: number }> {
  const reader = body.getReader();
  try {
    const { chunks, total } = await collectBoundedChunks(reader, maxBytes);
    return decodeChunks(chunks, total);
  } finally {
    reader.releaseLock();
  }
}

/**
 * Executes a bounded HTTP POST with JSON payload, AbortController timeout,
 * redirect blocking (preventing SSRF redirect bypasses), and streaming byte cap.
 */
export async function postBoundedJson(req: BoundedHttpRequest): Promise<BoundedHttpResponse> {
  const timeoutMs = req.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = req.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const fetchFn = req.fetchImpl ?? globalThis.fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchFn(req.url, {
      method: "POST",
      headers: { "content-type": "application/json", ...req.headers },
      body: JSON.stringify(req.body),
      redirect: "error",
      signal: controller.signal,
    });
    if (response.body === null) {
      return { status: response.status, ok: response.ok, text: "", byteLength: 0 };
    }
    const { text, byteLength } = await readStreamBounded(response.body, maxBytes);
    return { status: response.status, ok: response.ok, text, byteLength };
  } finally {
    clearTimeout(timer);
  }
}
