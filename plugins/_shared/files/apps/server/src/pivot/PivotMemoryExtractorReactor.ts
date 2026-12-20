import type { RunId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import { forkParked } from "../serverActivation.ts";
// @kit memory
import { PivotMemorySkillService } from "./PivotMemorySkillService.ts";
import { ProjectDevlogService } from "./ProjectDevlogService.ts";
// @kit *
// @kit cleanup-hub
import * as PivotArtifactCleanupService from "./PivotArtifactCleanupService.ts";
// @kit *

export interface PivotMemoryExtractorReactorShape {
  readonly start: () => Effect.Effect<void, never, Scope.Scope>;
}

export class PivotMemoryExtractorReactor extends Context.Service<
  PivotMemoryExtractorReactor,
  PivotMemoryExtractorReactorShape
>()("t3/pivot/PivotMemoryExtractorReactor") {}

/**
 * Listens for completed user runs, distills durable memories, and synchronizes
 * structured progressive-disclosure project logs without delaying turn delivery.
 */
const makePivotMemoryExtractorReactor = Effect.gen(function* () {
  const orchestrator = yield* Orchestrator.OrchestratorV2;
// @kit memory
  const memorySkillService = yield* PivotMemorySkillService;
  const maybeDevlogService = yield* Effect.serviceOption(ProjectDevlogService);
// @kit *
// @kit cleanup-hub
  const maybeArtifactCleanup = yield* Effect.serviceOption(
    PivotArtifactCleanupService.PivotArtifactCleanupService,
  );
// @kit *

  const processCompletedRun = Effect.fn("PivotMemoryExtractorReactor.processCompletedRun")(
    function* (threadId: ThreadId, runId: RunId) {
// @kit memory
      const projectId = yield* memorySkillService.extractMemoriesFromRun(threadId, runId).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("pivot.reactor.extractMemoriesFailed", { threadId, runId, cause }),
        ),
        Effect.orElseSucceed(() => null),
      );
      if (projectId && Option.isSome(maybeDevlogService)) {
        yield* maybeDevlogService.value
          .syncDevlog({ projectId, forceRebuild: false, materializeToWorkspace: false })
          .pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("pivot.reactor.syncDevlogFailed", { projectId, cause }),
            ),
            Effect.orElseSucceed(() => undefined),
          );
      }
// @kit *
// @kit cleanup-hub
      if (Option.isSome(maybeArtifactCleanup)) {
        yield* maybeArtifactCleanup.value
          .recordLiveRunArtifacts({
            threadId: String(threadId),
            runId: String(runId),
          })
          .pipe(
            Effect.tapError((cause) =>
              Effect.logWarning("pivot.reactor.recordLiveRunArtifactsFailed", {
                threadId,
                runId,
                cause,
              }),
            ),
            Effect.orElseSucceed(() => undefined),
          );
      }
// @kit *
// @kit memory
      const curatorStatus = yield* memorySkillService.getCuratorStatus({ limit: 1 }).pipe(
        Effect.tapError((cause) =>
          Effect.logWarning("pivot.reactor.getCuratorStatusFailed", { cause }),
        ),
        Effect.orElseSucceed(() => null),
      );
      if (!curatorStatus?.config.autoCurateEnabled) return;
      const pending = yield* memorySkillService
        .listMemories({ status: "pending", includeAllProjects: true })
        .pipe(Effect.orElseSucceed(() => []));
      if (pending.length === 0) return;
      yield* memorySkillService
        .runExperienceCurator({
          trigger: "auto_post_run",
          limit: 6,
        })
        .pipe(
          Effect.tapError((cause) =>
            Effect.logWarning("pivot.reactor.autoCurateFailed", { cause }),
          ),
          Effect.orElseSucceed(() => undefined),
        );
// @kit *
    },
  );

  const start: PivotMemoryExtractorReactorShape["start"] = Effect.fn(
    "PivotMemoryExtractorReactor.start",
  )(function* () {
    const queue = yield* Queue.sliding<{ readonly threadId: ThreadId; readonly runId: RunId }>(64);
    yield* forkParked(
      Effect.forever(
        Queue.take(queue).pipe(
          Effect.flatMap((item) => processCompletedRun(item.threadId, item.runId)),
          Effect.catchCause((cause) => Effect.logWarning("pivot.reactor.workerError", { cause })),
        ),
      ),
    );
    yield* forkParked(
      Stream.runForEach(orchestrator.streamDomainEvents, (event) =>
        event.type === "run.updated" && event.payload.status === "completed"
          ? Queue.offer(queue, { threadId: event.threadId, runId: event.payload.id }).pipe(
              Effect.asVoid,
            )
          : Effect.void,
      ),
    );
  });

  return PivotMemoryExtractorReactor.of({ start });
});

export const PivotMemoryExtractorReactorLive = Layer.effect(
  PivotMemoryExtractorReactor,
  makePivotMemoryExtractorReactor,
);
