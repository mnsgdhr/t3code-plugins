// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalTimers:off globalTimersInEffect:off -- Manages local llama-server sidecar, loopback /health probe, GGUF download stream, and idle unload timer.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";

import {
  type PivotLocalRouterModelPreset,
  PivotRouterError,
  type PivotRouterModelFileInfo,
  type PivotRouterRuntimeState,
  type PivotRouterRuntimeStatus,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";

export interface LocalRouterModelPresetSpec {
  readonly preset: PivotLocalRouterModelPreset;
  readonly displayName: string;
  readonly filename: string;
  readonly approxSizeLabel: string;
  readonly urls: ReadonlyArray<string>;
}

export const LOCAL_ROUTER_MODEL_PRESETS: Readonly<
  Record<PivotLocalRouterModelPreset, LocalRouterModelPresetSpec>
> = {
  "qwen3-4b-instruct": {
    preset: "qwen3-4b-instruct",
    displayName: "Qwen3-4B-Instruct-2507 (Q4_K_M · 推荐)",
    filename: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    approxSizeLabel: "~2.5 GB",
    urls: [
      "https://modelscope.cn/models/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/master/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
      "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
      "https://hf-mirror.com/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
    ],
  },
  "qwen3-8b": {
    preset: "qwen3-8b",
    displayName: "Qwen3-8B (Q4_K_M · 高精度对比)",
    filename: "Qwen3-8B-Q4_K_M.gguf",
    approxSizeLabel: "~5.0 GB",
    urls: [
      "https://modelscope.cn/models/unsloth/Qwen3-8B-GGUF/resolve/master/Qwen3-8B-Q4_K_M.gguf",
      "https://huggingface.co/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf",
      "https://hf-mirror.com/unsloth/Qwen3-8B-GGUF/resolve/main/Qwen3-8B-Q4_K_M.gguf",
    ],
  },
};

const LOCAL_ROUTER_PRESET_LIST: ReadonlyArray<PivotLocalRouterModelPreset> = [
  "qwen3-4b-instruct",
  "qwen3-8b",
];

export interface RunningLocalRouterEndpoint {
  readonly endpointUrl: string;
  readonly port: number;
  readonly preset: PivotLocalRouterModelPreset;
  readonly loraVersion: string | null;
}

export interface LocalRouterRuntimeServiceShape {
  readonly getModelsDir: () => string;
  readonly getStatus: () => Effect.Effect<PivotRouterRuntimeStatus>;
  readonly isModelDownloaded: (preset: PivotLocalRouterModelPreset) => boolean;
  readonly getModelPath: (preset: PivotLocalRouterModelPreset) => string;
  readonly downloadModel: (
    preset: PivotLocalRouterModelPreset,
  ) => Effect.Effect<PivotRouterRuntimeStatus, PivotRouterError>;
  readonly ensureRunning: (options: {
    readonly preset: PivotLocalRouterModelPreset;
    readonly loraPath?: string | null;
    readonly loraVersion?: string | null;
    readonly idleUnloadMinutes?: number;
    readonly allowColdStart?: boolean;
  }) => Effect.Effect<RunningLocalRouterEndpoint | null, PivotRouterError>;
  readonly getActiveEndpointIfReady: (
    preset: PivotLocalRouterModelPreset,
  ) => RunningLocalRouterEndpoint | null;
  readonly touchUsage: (idleUnloadMinutes?: number) => void;
  readonly stop: () => Effect.Effect<PivotRouterRuntimeStatus>;
  readonly isMlxAvailable: () => Effect.Effect<boolean>;
}

export class LocalRouterRuntimeService extends Context.Service<
  LocalRouterRuntimeService,
  LocalRouterRuntimeServiceShape
>()("t3/pivot/LocalRouterRuntimeService") {}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = NodeFS.statSync(filePath);
    if (!stat.isFile()) return false;
    NodeFS.accessSync(filePath, NodeFS.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findLlamaServerBinary(
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): string | null {
  const exeName = platform === "win32" ? "llama-server.exe" : "llama-server";
  const candidates: string[] = [
    NodePath.join(homeDir, ".t3", "bin", exeName),
    NodePath.join(homeDir, ".local", "bin", exeName),
    "/opt/homebrew/bin/llama-server",
    "/usr/local/bin/llama-server",
  ];
  const rawPath = env.PATH ?? "";
  const sep = platform === "win32" ? ";" : ":";
  for (const segment of rawPath.split(sep)) {
    const trimmed = segment.trim();
    if (trimmed) {
      candidates.push(NodePath.join(trimmed, exeName));
    }
  }
  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }
  return null;
}

const MIN_VALID_MODEL_BYTES = 100 * 1024 * 1024;
const DOWNLOAD_STALL_TIMEOUT_MS = 60_000;

export function resolveMlxLoraBinary(
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): string | null {
  const candidates: string[] = [
    NodePath.join(homeDir, ".local", "bin", "mlx_lm.lora"),
    "/opt/homebrew/bin/mlx_lm.lora",
    "/usr/local/bin/mlx_lm.lora",
  ];
  const rawPath = env.PATH ?? "";
  const sep = platform === "win32" ? ";" : ":";
  for (const segment of rawPath.split(sep)) {
    const trimmed = segment.trim();
    if (trimmed) {
      candidates.push(NodePath.join(trimmed, "mlx_lm.lora"));
    }
  }
  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function detectMlxBinary(
  homeDir: string,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): boolean {
  return resolveMlxLoraBinary(homeDir, env, platform) !== null;
}

async function allocateFreeLoopbackPort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Failed to allocate local loopback port"));
        return;
      }
      const { port } = address;
      server.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else resolve(port);
      });
    });
  });
}

async function probeHealthOnce(port: number): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${String(port)}/health`, {
      signal: AbortSignal.timeout(1_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function waitForHealthReady(
  port: number,
  child: NodeChildProcess.ChildProcess,
  timeoutMs: number,
  isCancelled: () => boolean,
): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (isCancelled()) {
      throw new Error("Local llama-server startup cancelled");
    }
    if (child.exitCode !== null) {
      throw new Error(`llama-server exited early with code ${String(child.exitCode)}`);
    }
    const healthy = await probeHealthOnce(port);
    if (healthy) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Timed out waiting for local llama-server /health readiness");
}

async function downloadModelStreamWithIntegrityCheck(
  urlStr: string,
  destPath: string,
  signal: AbortSignal,
  onProgress: (ratio: number) => void,
): Promise<void> {
  const connectTimeout = AbortSignal.timeout(30_000);
  const res = await fetch(urlStr, {
    redirect: "follow",
    signal: AbortSignal.any([signal, connectTimeout]),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${String(res.status)} (${urlStr})`);
  }
  if (!res.body) {
    throw new Error(`Empty response body (${urlStr})`);
  }
  const contentLengthHeader = res.headers.get("content-length");
  const totalBytes = contentLengthHeader ? Number(contentLengthHeader) : 0;
  let received = 0;
  const reader = res.body.getReader();
  const out = NodeFS.createWriteStream(destPath);
  const writeChunk = (chunk: Uint8Array) =>
    new Promise<void>((resolve, reject) => {
      const ok = out.write(chunk, (err) => {
        if (err) reject(err);
      });
      if (ok) resolve();
      else out.once("drain", resolve);
    });
  const closeOut = () =>
    new Promise<void>((resolve, reject) => {
      out.end(() => resolve());
      out.once("error", reject);
    });

  try {
    while (true) {
      if (signal.aborted) {
        throw new Error(`Download aborted (${urlStr})`);
      }
      let stallTimer: ReturnType<typeof setTimeout> | undefined;
      const chunkResult = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          stallTimer = setTimeout(() => {
            reject(new Error(`Download stalled (${urlStr})`));
          }, DOWNLOAD_STALL_TIMEOUT_MS);
          stallTimer.unref();
        }),
      ]).finally(() => {
        if (stallTimer !== undefined) {
          clearTimeout(stallTimer);
        }
      });
      if (chunkResult.done) break;
      const value = chunkResult.value;
      received += value.byteLength;
      await writeChunk(value);
      if (totalBytes > 0) {
        onProgress(Math.min(0.99, received / totalBytes));
      }
    }
    await closeOut();
    if (Number.isFinite(totalBytes) && totalBytes > 0 && received !== totalBytes) {
      throw new Error(
        `Truncated download (${urlStr}): received ${String(received)} of ${String(totalBytes)} bytes`,
      );
    }
    if (received < MIN_VALID_MODEL_BYTES) {
      throw new Error(`Downloaded file too small (${String(received)} bytes, expected GGUF model)`);
    }
  } catch (err) {
    out.destroy();
    await reader.cancel().catch(() => undefined);
    throw err;
  }
}

interface DownloadTrack {
  downloading: boolean;
  progress: number;
  error: string | null;
}

const makeLocalRouterRuntimeService = Effect.gen(function* () {
  const homeDir = yield* HostProcess.HomeDirectory;
  const hostEnv = yield* HostProcess.Environment;
  const platform = yield* HostProcess.Platform;
  const clock = yield* Clock.Clock;
  const maybeServerConfig = yield* Effect.serviceOption(ServerConfig.ServerConfig);

  const sharedModelsDir = NodePath.join(homeDir, ".t3", "models");
  const modelsDir = Option.isSome(maybeServerConfig)
    ? NodeFS.existsSync(sharedModelsDir)
      ? sharedModelsDir
      : NodePath.join(maybeServerConfig.value.baseDir, "models")
    : sharedModelsDir;
  const downloadTracks = new Map<PivotLocalRouterModelPreset, DownloadTrack>();
  const activeDownloadControllers = new Map<PivotLocalRouterModelPreset, AbortController>();
  for (const preset of LOCAL_ROUTER_PRESET_LIST) {
    downloadTracks.set(preset, { downloading: false, progress: 0, error: null });
  }

  let childProc: NodeChildProcess.ChildProcess | null = null;
  let state: PivotRouterRuntimeState = "stopped";
  let activePreset: PivotLocalRouterModelPreset | null = null;
  let activePort: number | null = null;
  let activeLoraVersion: string | null = null;
  let activeLoraPath: string | null = null;
  let lastUsedAtIso: string | null = null;
  let lastUsedMonoMs: number | null = null;
  let lastError: string | null = null;
  let idleUnloadMinutes = 10;
  let startupPromise: Promise<RunningLocalRouterEndpoint> | null = null;
  let launchGeneration = 0;

  const markUsedNow = () => {
    lastUsedMonoMs = performance.now();
    lastUsedAtIso = DateTime.formatIso(DateTime.makeUnsafe(clock.currentTimeMillisUnsafe()));
  };

  const terminateChild = (proc: NodeChildProcess.ChildProcess) => {
    try {
      proc.kill("SIGTERM");
    } catch {
      return;
    }
    const killTimer = setTimeout(() => {
      if (proc.exitCode === null) {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Ignore already-exited child
        }
      }
    }, 5_000);
    killTimer.unref();
  };

  const killChildSync = () => {
    launchGeneration += 1;
    if (childProc) {
      const proc = childProc;
      childProc = null;
      terminateChild(proc);
    }
    activePreset = null;
    activePort = null;
    activeLoraVersion = null;
    activeLoraPath = null;
    startupPromise = null;
    if (state !== "downloading") {
      state = "stopped";
    }
  };

  const idleTimer = setInterval(() => {
    if (!childProc || state !== "ready" || lastUsedMonoMs === null) return;
    if (idleUnloadMinutes <= 0) return;
    if (performance.now() - lastUsedMonoMs >= idleUnloadMinutes * 60_000) {
      killChildSync();
    }
  }, 30_000);
  idleTimer.unref();

  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      clearInterval(idleTimer);
      for (const controller of activeDownloadControllers.values()) {
        controller.abort();
      }
      activeDownloadControllers.clear();
      killChildSync();
    }),
  );

  const getModelPath = (preset: PivotLocalRouterModelPreset): string =>
    NodePath.join(modelsDir, LOCAL_ROUTER_MODEL_PRESETS[preset].filename);

  const isModelDownloaded = (preset: PivotLocalRouterModelPreset): boolean => {
    try {
      const stat = NodeFS.statSync(getModelPath(preset));
      return stat.isFile() && stat.size >= MIN_VALID_MODEL_BYTES;
    } catch {
      return false;
    }
  };

  const buildModelsStatus = (): ReadonlyArray<PivotRouterModelFileInfo> =>
    LOCAL_ROUTER_PRESET_LIST.map((preset) => {
      const spec = LOCAL_ROUTER_MODEL_PRESETS[preset];
      const localPath = getModelPath(preset);
      const track = downloadTracks.get(preset) ?? {
        downloading: false,
        progress: 0,
        error: null,
      };
      let sizeBytes = 0;
      let downloaded = false;
      try {
        const stat = NodeFS.statSync(localPath);
        if (stat.isFile() && stat.size >= MIN_VALID_MODEL_BYTES) {
          sizeBytes = stat.size;
          downloaded = true;
        }
      } catch {
        try {
          const partStat = NodeFS.statSync(`${localPath}.part`);
          if (partStat.isFile()) {
            sizeBytes = partStat.size;
          }
        } catch {
          // Not present yet
        }
      }
      return {
        preset,
        displayName: spec.displayName,
        filename: spec.filename,
        approxSizeLabel: spec.approxSizeLabel,
        sizeBytes,
        downloaded,
        downloading: track.downloading,
        downloadProgress: downloaded ? 1 : track.progress,
        localPath,
        error: track.error,
      };
    });

  const buildStatus = (): PivotRouterRuntimeStatus => {
    const llamaServerPath = findLlamaServerBinary(homeDir, hostEnv, platform);
    const anyDownloading = Array.from(downloadTracks.values()).some((t) => t.downloading);
    const effectiveState: PivotRouterRuntimeState = anyDownloading ? "downloading" : state;
    return {
      llamaServerPath,
      llamaServerAvailable: llamaServerPath !== null,
      state: effectiveState,
      activePreset,
      port: activePort,
      activeLoraVersion,
      mlxAvailable: detectMlxBinary(homeDir, hostEnv, platform),
      lastUsedAt: lastUsedAtIso,
      lastError,
      models: buildModelsStatus(),
    };
  };

  const startProcess = async (options: {
    readonly preset: PivotLocalRouterModelPreset;
    readonly loraPath?: string | null;
    readonly loraVersion?: string | null;
    readonly idleMinutes?: number;
  }): Promise<RunningLocalRouterEndpoint> => {
    if (options.idleMinutes !== undefined) {
      idleUnloadMinutes = options.idleMinutes;
    }
    const desiredLoraPath = options.loraPath ?? null;
    const desiredLoraVersion = options.loraVersion ?? null;

    if (
      childProc &&
      childProc.exitCode === null &&
      state === "ready" &&
      activePreset === options.preset &&
      activePort !== null &&
      activeLoraPath === desiredLoraPath
    ) {
      markUsedNow();
      return {
        endpointUrl: `http://127.0.0.1:${String(activePort)}`,
        port: activePort,
        preset: activePreset,
        loraVersion: activeLoraVersion,
      };
    }

    if (startupPromise && activePreset === options.preset && activeLoraPath === desiredLoraPath) {
      return await startupPromise;
    }

    const llamaBinary = findLlamaServerBinary(homeDir, hostEnv, platform);
    if (!llamaBinary) {
      lastError = "未找到 llama-server，请先安装 llama.cpp（brew install llama.cpp）。";
      state = "error";
      throw new Error(lastError);
    }

    const modelPath = getModelPath(options.preset);
    if (!isModelDownloaded(options.preset)) {
      lastError = `模型文件尚未下载：${LOCAL_ROUTER_MODEL_PRESETS[options.preset].filename}`;
      throw new Error(lastError);
    }

    killChildSync();
    const myGeneration = launchGeneration;
    state = "starting";
    activePreset = options.preset;
    activeLoraPath = desiredLoraPath;
    activeLoraVersion = desiredLoraVersion;
    lastError = null;

    const launchTask = (async () => {
      const port = await allocateFreeLoopbackPort();
      if (myGeneration !== launchGeneration) {
        throw new Error("Local llama-server startup superseded");
      }
      const args = [
        "-m",
        modelPath,
        "--host",
        "127.0.0.1",
        "--port",
        String(port),
        "-c",
        "8192",
        "-ngl",
        "99",
        "--parallel",
        "2",
      ];
      if (desiredLoraPath && desiredLoraPath.endsWith(".gguf")) {
        try {
          if (NodeFS.statSync(desiredLoraPath).isFile()) {
            args.push("--lora", desiredLoraPath);
          }
        } catch {
          // Ignore missing LoRA file
        }
      }

      const stderrTail: string[] = [];
      let spawnErrorMessage: string | null = null;
      const proc = NodeChildProcess.spawn(llamaBinary, args, {
        stdio: ["ignore", "ignore", "pipe"],
        env: { ...hostEnv },
      });
      if (myGeneration !== launchGeneration) {
        terminateChild(proc);
        throw new Error("Local llama-server startup superseded");
      }
      childProc = proc;
      activePort = port;

      proc.on("error", (err) => {
        spawnErrorMessage = err instanceof Error ? err.message : String(err);
        if (childProc === proc) {
          childProc = null;
          activePort = null;
          state = "error";
          lastError = spawnErrorMessage;
        }
      });

      proc.stderr?.on("data", (chunk: Buffer) => {
        const line = chunk.toString("utf8").trim();
        if (line) {
          stderrTail.push(line.slice(0, 240));
          if (stderrTail.length > 10) stderrTail.shift();
        }
      });

      proc.on("exit", (code) => {
        if (childProc === proc) {
          childProc = null;
          activePort = null;
          if (state === "ready" || state === "starting") {
            state = code === 0 || code === null ? "stopped" : "error";
            if (code !== 0 && code !== null) {
              lastError =
                stderrTail[stderrTail.length - 1] ??
                `llama-server exited with code ${String(code)}`;
            }
          }
        }
      });

      try {
        await waitForHealthReady(port, proc, 45_000, () => myGeneration !== launchGeneration);
      } catch (err) {
        if (myGeneration !== launchGeneration) {
          terminateChild(proc);
          throw err;
        }
        const msg = spawnErrorMessage ?? (err instanceof Error ? err.message : String(err));
        lastError = stderrTail[stderrTail.length - 1]
          ? `${msg} (${stderrTail[stderrTail.length - 1]})`
          : msg;
        killChildSync();
        state = "error";
        throw new Error(lastError, { cause: err });
      }

      if (myGeneration !== launchGeneration) {
        terminateChild(proc);
        throw new Error("Local llama-server startup cancelled");
      }

      state = "ready";
      markUsedNow();
      return {
        endpointUrl: `http://127.0.0.1:${String(port)}`,
        port,
        preset: options.preset,
        loraVersion: desiredLoraVersion,
      };
    })();

    startupPromise = launchTask;
    try {
      return await launchTask;
    } finally {
      if (startupPromise === launchTask) {
        startupPromise = null;
      }
    }
  };

  const downloadPresetInBackground = (preset: PivotLocalRouterModelPreset): void => {
    const track = downloadTracks.get(preset);
    if (!track || track.downloading || isModelDownloaded(preset)) return;

    track.downloading = true;
    track.progress = 0;
    track.error = null;
    lastError = null;

    const controller = new AbortController();
    activeDownloadControllers.set(preset, controller);
    const spec = LOCAL_ROUTER_MODEL_PRESETS[preset];
    const targetPath = getModelPath(preset);
    const partPath = `${targetPath}.part`;

    void (async () => {
      try {
        await NodeFSP.mkdir(modelsDir, { recursive: true });
        let succeeded = false;
        let lastErr = "下载失败";

        for (const url of spec.urls) {
          if (controller.signal.aborted) break;
          try {
            track.progress = 0;
            await NodeFSP.rm(partPath, { force: true }).catch(() => undefined);
            await downloadModelStreamWithIntegrityCheck(
              url,
              partPath,
              controller.signal,
              (ratio) => {
                track.progress = ratio;
              },
            );
            await NodeFSP.rename(partPath, targetPath);
            track.progress = 1;
            track.error = null;
            succeeded = true;
            break;
          } catch (err) {
            await NodeFSP.rm(partPath, { force: true }).catch(() => undefined);
            lastErr = err instanceof Error ? err.message : String(err);
          }
        }

        if (!succeeded && !controller.signal.aborted) {
          track.error = lastErr;
          lastError = lastErr;
        }
      } finally {
        activeDownloadControllers.delete(preset);
        track.downloading = false;
      }
    })();
  };

  return LocalRouterRuntimeService.of({
    getModelsDir: () => modelsDir,
    getStatus: Effect.fn("LocalRouterRuntimeService.getStatus")(() => Effect.sync(buildStatus)),
    isModelDownloaded,
    getModelPath,
    downloadModel: Effect.fn("LocalRouterRuntimeService.downloadModel")((preset) =>
      Effect.sync(() => {
        if (!isModelDownloaded(preset)) {
          downloadPresetInBackground(preset);
        }
        return buildStatus();
      }),
    ),
    ensureRunning: Effect.fn("LocalRouterRuntimeService.ensureRunning")(function* (options) {
      if (!isModelDownloaded(options.preset)) {
        return null;
      }
      const alreadyReady =
        childProc !== null &&
        childProc.exitCode === null &&
        state === "ready" &&
        activePreset === options.preset &&
        activePort !== null &&
        activeLoraPath === (options.loraPath ?? null);

      if (alreadyReady && activePort !== null) {
        markUsedNow();
        if (options.idleUnloadMinutes !== undefined) {
          idleUnloadMinutes = options.idleUnloadMinutes;
        }
        return {
          endpointUrl: `http://127.0.0.1:${String(activePort)}`,
          port: activePort,
          preset: options.preset,
          loraVersion: activeLoraVersion,
        };
      }

      const startOpts = {
        preset: options.preset,
        ...(options.loraPath !== undefined ? { loraPath: options.loraPath } : {}),
        ...(options.loraVersion !== undefined ? { loraVersion: options.loraVersion } : {}),
        ...(options.idleUnloadMinutes !== undefined
          ? { idleMinutes: options.idleUnloadMinutes }
          : {}),
      };

      if (options.allowColdStart === false) {
        void startProcess(startOpts).catch(() => undefined);
        return null;
      }

      return yield* Effect.tryPromise({
        try: () => startProcess(startOpts),
        catch: (error) =>
          new PivotRouterError({
            code: "runtime_unavailable",
            message: error instanceof Error ? error.message : String(error),
          }),
      });
    }),
    getActiveEndpointIfReady: (preset) => {
      if (
        childProc !== null &&
        childProc.exitCode === null &&
        state === "ready" &&
        activePreset === preset &&
        activePort !== null
      ) {
        return {
          endpointUrl: `http://127.0.0.1:${String(activePort)}`,
          port: activePort,
          preset,
          loraVersion: activeLoraVersion,
        };
      }
      return null;
    },
    touchUsage: (minutes) => {
      markUsedNow();
      if (minutes !== undefined) {
        idleUnloadMinutes = minutes;
      }
    },
    stop: Effect.fn("LocalRouterRuntimeService.stop")(() =>
      Effect.sync(() => {
        killChildSync();
        return buildStatus();
      }),
    ),
    isMlxAvailable: Effect.fn("LocalRouterRuntimeService.isMlxAvailable")(() =>
      Effect.sync(() => detectMlxBinary(homeDir, hostEnv, platform)),
    ),
  });
});

export const LocalRouterRuntimeServiceLive = Layer.effect(
  LocalRouterRuntimeService,
  makeLocalRouterRuntimeService,
);
