// @effect-diagnostics nodeBuiltinImport:off -- Uses node:crypto for unique atomic temp filenames.
import * as NodeCrypto from "node:crypto";

import { PivotAssistantError, type PivotAssistantMessage } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";

export interface PivotAssistantStorePayload {
  readonly version: 1;
  readonly messages: readonly PivotAssistantMessage[];
}

const MAX_MESSAGES = 80;

export interface PivotAssistantStoreShape {
  readonly listMessages: () => Effect.Effect<readonly PivotAssistantMessage[], PivotAssistantError>;
  readonly saveMessages: (
    messages: readonly PivotAssistantMessage[],
  ) => Effect.Effect<void, PivotAssistantError>;
}

export class PivotAssistantStore extends Context.Service<
  PivotAssistantStore,
  PivotAssistantStoreShape
>()("t3/pivot/PivotAssistantStore") {}

function toStoreError(prefix: string, cause: unknown): PivotAssistantError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotAssistantError({ message: `${prefix}: ${detail}` });
}

function parseAssistantMessagesJson(rawText: string): readonly PivotAssistantMessage[] {
  if (!rawText.trim()) return [];
  const parsed = JSON.parse(rawText) as Partial<PivotAssistantStorePayload>;
  return Array.isArray(parsed.messages) ? parsed.messages.slice(-MAX_MESSAGES) : [];
}

function serializeAssistantMessagesJson(payload: PivotAssistantStorePayload): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

const makePivotAssistantStore = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const ioMutex = yield* Semaphore.make(1);

  const storeFilePath = path.join(config.baseDir, "userdata", "pivot-assistant.json");

  const listMessages: PivotAssistantStoreShape["listMessages"] = Effect.fn(
    "PivotAssistantStore.listMessages",
  )(function* () {
    return yield* ioMutex.withPermits(1)(
      Effect.gen(function* () {
        const exists = yield* fs.exists(storeFilePath).pipe(Effect.orElseSucceed(() => false));
        if (!exists) return [];
        const rawText = yield* fs
          .readFileString(storeFilePath)
          .pipe(
            Effect.mapError((cause) => toStoreError("Failed to read assistant history", cause)),
          );
        return yield* Effect.try({
          try: () => parseAssistantMessagesJson(rawText),
          catch: (cause) => toStoreError("Failed to parse assistant history", cause),
        });
      }),
    );
  });

  const saveMessages: PivotAssistantStoreShape["saveMessages"] = Effect.fn(
    "PivotAssistantStore.saveMessages",
  )(function* (messages) {
    yield* ioMutex.withPermits(1)(
      Effect.gen(function* () {
        const dir = path.dirname(storeFilePath);
        yield* fs
          .makeDirectory(dir, { recursive: true })
          .pipe(Effect.mapError((cause) => toStoreError("Failed to create userdata dir", cause)));
        const payload: PivotAssistantStorePayload = {
          version: 1,
          messages: messages.slice(-MAX_MESSAGES),
        };
        const tempPath = `${storeFilePath}.tmp-${process.pid}-${NodeCrypto.randomBytes(6).toString("hex")}`;
        yield* fs
          .writeFileString(tempPath, serializeAssistantMessagesJson(payload))
          .pipe(
            Effect.mapError((cause) => toStoreError("Failed to write assistant history", cause)),
          );
        yield* fs.chmod(tempPath, 0o600).pipe(Effect.ignore);
        yield* fs
          .rename(tempPath, storeFilePath)
          .pipe(
            Effect.mapError((cause) => toStoreError("Failed to commit assistant history", cause)),
          );
      }),
    );
  });

  return PivotAssistantStore.of({
    listMessages,
    saveMessages,
  });
});

export const PivotAssistantStoreLive = Layer.effect(PivotAssistantStore, makePivotAssistantStore);
