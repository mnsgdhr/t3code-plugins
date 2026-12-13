import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import { PivotComputerUseService } from "../../../pivot/PivotComputerUseService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  PivotComputerUseService,
];

const ComputerToolFailure = Schema.Union([Schema.String, OrchestratorMcpFailure]);

const ComputerWindowSchema = Schema.Struct({
  windowId: Schema.Number,
  app: Schema.String,
  title: Schema.String,
  pid: Schema.Number,
  isFrontmost: Schema.Boolean,
  bounds: Schema.Struct({
    x: Schema.Number,
    y: Schema.Number,
    width: Schema.Number,
    height: Schema.Number,
  }),
});

const ComputerElementSchema = Schema.Struct({
  role: Schema.String,
  title: Schema.String,
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});

const ComputerListWindowsTool = Tool.make("computer_list_windows", {
  description: "List visible macOS desktop windows and accessibility/screen permission status.",
  parameters: Schema.Struct({
    app: Schema.optional(Schema.String.annotate({ description: "Filter by app name or title." })),
  }),
  success: Schema.Struct({
    supported: Schema.Boolean,
    accessibilityGranted: Schema.Boolean,
    screenRecordingGranted: Schema.Boolean,
    windows: Schema.Array(ComputerWindowSchema),
  }),
  failure: ComputerToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "List desktop windows")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerSnapshotTool = Tool.make("computer_snapshot", {
  description: "Inspect macOS app Accessibility UI elements with screen coordinates.",
  parameters: Schema.Struct({
    app: Schema.optional(Schema.String.annotate({ description: "Target app name." })),
    maxElements: Schema.optional(Schema.Number.annotate({ description: "Max UI elements." })),
  }),
  success: Schema.Struct({
    activeApp: Schema.NullOr(Schema.String),
    accessibilityGranted: Schema.Boolean,
    screenRecordingGranted: Schema.Boolean,
    elements: Schema.Array(ComputerElementSchema),
  }),
  failure: ComputerToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Inspect desktop UI")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerScreenshotTool = Tool.make("computer_screenshot", {
  description: "Capture a PNG screenshot of the macOS desktop or a specific app window.",
  parameters: Schema.Struct({
    app: Schema.optional(Schema.String.annotate({ description: "Target app name." })),
    windowId: Schema.optional(Schema.Number.annotate({ description: "Window id to capture." })),
  }),
  success: Schema.Struct({
    screenshotPath: Schema.String,
    imageUrl: Schema.String,
    app: Schema.NullOr(Schema.String),
    windowTitle: Schema.NullOr(Schema.String),
    width: Schema.Number,
    height: Schema.Number,
  }),
  failure: ComputerToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Screenshot desktop")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ComputerActTool = Tool.make("computer_act", {
  description:
    "Control macOS desktop: open_app, focus_app, click, double_click, right_click, move, scroll, type, press.",
  parameters: Schema.Struct({
    action: Schema.Literals([
      "open_app",
      "focus_app",
      "click",
      "double_click",
      "right_click",
      "move",
      "scroll",
      "type",
      "press",
    ]),
    app: Schema.optional(Schema.String),
    x: Schema.optional(Schema.Number),
    y: Schema.optional(Schema.Number),
    text: Schema.optional(Schema.String),
    key: Schema.optional(Schema.String),
    deltaY: Schema.optional(Schema.Number),
  }),
  success: Schema.Struct({
    ok: Schema.Boolean,
    summary: Schema.String,
  }),
  failure: ComputerToolFailure,
  dependencies,
})
  .annotate(Tool.Title, "Control macOS desktop")
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, true)
  .annotate(Tool.OpenWorld, true)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const ComputerUseToolkit = Toolkit.make(
  ComputerListWindowsTool,
  ComputerSnapshotTool,
  ComputerScreenshotTool,
  ComputerActTool,
);
