/**
 * Native JSON capture + safe fetch.
 *
 * SugarCube patches `JSON.stringify`/`JSON.parse` to serialise functions,
 * Maps, Sets, undefined and NaN. Request bodies built by SDKs then contain
 * `["(revive:eval)", ...]` garbage. We capture the native methods at module
 * evaluation (inject_early, before SugarCube boots) and always serialise
 * outbound bodies with them.
 */
export const nativeStringify: typeof JSON.stringify = JSON.stringify.bind(JSON);
export const nativeParse: typeof JSON.parse = JSON.parse.bind(JSON);


/** Remove SugarCube revive markers for non-finite/undefined values. */
function stripReviveMarkers(value: unknown): unknown {
  if (Array.isArray(value) && value.length === 2 && value[0] === '(revive:eval)'
    && typeof value[1] === 'string'
    && ['undefined', 'Infinity', '-Infinity', 'NaN'].includes(value[1])) {
    return undefined;
  }
  if (Array.isArray(value)) {
    return value.map(stripReviveMarkers).filter((v) => v !== undefined);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      const cleaned = stripReviveMarkers(val);
      if (cleaned !== undefined) out[key] = cleaned;
    }
    return out;
  }
  return value;
}

export const safeFetch: typeof globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  if (init?.body && typeof init.body === 'string') {
    const trimmed = init.body.trimStart();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        init = { ...init, body: nativeStringify(stripReviveMarkers(nativeParse(init.body))) };
      } catch { /* not JSON, leave as-is */ }
    }
  }
  return globalThis.fetch(input, init);
};
