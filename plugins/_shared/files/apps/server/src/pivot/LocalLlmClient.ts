// @effect-diagnostics nodeBuiltinImport:off -- Uses low-latency node:http / node:https client for local loopback llama-server and JSON POST requests.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";

export function postJsonWithTimeout(
  urlStr: string,
  headers: Readonly<Record<string, string>>,
  payload: string,
  timeoutMs: number,
): Promise<{ readonly status: number; readonly body: string }> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const client = parsed.protocol === "https:" ? NodeHttps : NodeHttp;
    const req = client.request(
      parsed,
      {
        method: "POST",
        headers: {
          ...headers,
          "Content-Length": Buffer.byteLength(payload, "utf8"),
        },
        timeout: Math.max(150, timeoutMs),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => {
      req.destroy(new Error(`Request timed out after ${String(timeoutMs)}ms`));
    });
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

export async function postLocalChatCompletion(
  port: number,
  body: Record<string, unknown>,
  timeoutMs = 20_000,
): Promise<string | null> {
  try {
    const res = await postJsonWithTimeout(
      `http://127.0.0.1:${String(port)}/v1/chat/completions`,
      { "Content-Type": "application/json" },
      JSON.stringify(body),
      timeoutMs,
    );
    if (res.status !== 200) return null;
    const parsed = JSON.parse(res.body) as {
      readonly choices?: ReadonlyArray<{
        readonly message?: { readonly content?: string };
      }>;
    };
    return parsed.choices?.[0]?.message?.content ?? null;
  } catch {
    return null;
  }
}
