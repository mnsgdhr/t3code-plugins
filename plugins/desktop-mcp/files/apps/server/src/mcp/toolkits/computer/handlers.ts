import * as Effect from "effect/Effect";

import { PivotComputerUseService } from "../../../pivot/PivotComputerUseService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { ComputerUseToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(ComputerUseToolkit, {
  computer_list_windows: McpToolAccess.actsAsCaller(({ app }) =>
    Effect.gen(function* () {
      const computer = yield* PivotComputerUseService;
      const [status, windows] = yield* Effect.all([
        computer.getStatus(),
        computer.listWindows(app).pipe(Effect.mapError((err) => err.message)),
      ]);
      return {
        supported: status.supported,
        accessibilityGranted: status.accessibilityGranted,
        screenRecordingGranted: status.screenRecordingGranted,
        windows: [...windows],
      };
    }),
  ),
  computer_snapshot: McpToolAccess.actsAsCaller(({ app, maxElements }) =>
    Effect.gen(function* () {
      const computer = yield* PivotComputerUseService;
      const res = yield* computer
        .snapshot({ app, maxElements })
        .pipe(Effect.mapError((err) => err.message));
      return {
        activeApp: res.activeApp,
        accessibilityGranted: res.accessibilityGranted,
        screenRecordingGranted: res.screenRecordingGranted,
        elements: [...res.elements],
      };
    }),
  ),
  computer_screenshot: McpToolAccess.actsAsCaller(({ app, windowId }) =>
    Effect.gen(function* () {
      const computer = yield* PivotComputerUseService;
      const res = yield* computer
        .screenshot({ app, windowId })
        .pipe(Effect.mapError((err) => err.message));
      return {
        screenshotPath: res.filePath,
        imageUrl: res.imageUrl,
        app: res.app,
        windowTitle: res.windowTitle,
        width: res.width,
        height: res.height,
      };
    }),
  ),
  computer_act: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const computer = yield* PivotComputerUseService;
      return yield* computer.act(input).pipe(Effect.mapError((err) => err.message));
    }),
  ),
});
