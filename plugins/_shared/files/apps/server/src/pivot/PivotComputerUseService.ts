// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- Uses node:child_process, node:crypto, and node:util for macOS native helper & screenshot paths.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeUtil from "node:util";

import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  PivotAssistantError,
  type PivotAssistantComputerElement,
  type PivotAssistantComputerWindow,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import { pruneOldScreenshots } from "./pivotScreenshots.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

function serializeComputerActPayload(input: {
  readonly action: string;
  readonly app?: string | undefined;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly text?: string | undefined;
  readonly key?: string | undefined;
  readonly deltaY?: number | undefined;
}): string {
  return JSON.stringify({
    action: input.action,
    ...(input.app !== undefined ? { app: input.app } : {}),
    ...(input.x !== undefined ? { x: input.x } : {}),
    ...(input.y !== undefined ? { y: input.y } : {}),
    ...(input.text !== undefined ? { text: input.text } : {}),
    ...(input.key !== undefined ? { key: input.key } : {}),
    ...(input.deltaY !== undefined ? { deltaY: input.deltaY } : {}),
  });
}

const PIVOT_COMPUTER_HELPER_SWIFT = String.raw`
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

struct WindowInfoPayload: Codable {
  let windowId: Int
  let app: String
  let title: String
  let pid: Int
  let isFrontmost: Bool
  let bounds: BoundsPayload
}

struct BoundsPayload: Codable {
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

struct ElementPayload: Codable {
  let role: String
  let title: String
  let x: Double
  let y: Double
  let width: Double
  let height: Double
}

struct StatusPayload: Codable {
  let platform: String
  let accessibilityGranted: Bool
  let screenRecordingGranted: Bool
}

struct SnapshotPayload: Codable {
  let activeApp: String?
  let accessibilityGranted: Bool
  let elements: [ElementPayload]
}

struct ActPayload: Codable {
  let action: String
  let app: String?
  let x: Double?
  let y: Double?
  let text: String?
  let key: String?
  let deltaY: Double?
}

struct ActResultPayload: Codable {
  let ok: Bool
  let summary: String
}

func emitJson<T: Encodable>(_ value: T) {
  let encoder = JSONEncoder()
  if let data = try? encoder.encode(value), let str = String(data: data, encoding: .utf8) {
    print(str)
  } else {
    print("{\"error\":\"encode_failed\"}")
  }
}

func checkScreenRecording() -> Bool {
  if #available(macOS 10.15, *) {
    return CGPreflightScreenCaptureAccess()
  }
  return true
}

func listWindows(appFilter: String?) -> [WindowInfoPayload] {
  let frontPid = Int(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? -1)
  guard let infoList = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
    return []
  }
  var out: [WindowInfoPayload] = []
  let filterLower = appFilter?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
  for item in infoList {
    let layer = item[kCGWindowLayer as String] as? Int ?? 0
    if layer != 0 { continue }
    let alpha = item[kCGWindowAlpha as String] as? Double ?? 1.0
    if alpha <= 0.01 { continue }
    let owner = (item[kCGWindowOwnerName as String] as? String) ?? ""
    if owner.isEmpty || owner == "Window Server" || owner == "Dock" { continue }
    let title = (item[kCGWindowName as String] as? String) ?? ""
    let windowId = item[kCGWindowNumber as String] as? Int ?? 0
    let pid = item[kCGWindowOwnerPID as String] as? Int ?? 0
    guard let boundsDict = item[kCGWindowBounds as String] as? [String: Any] else { continue }
    let x = boundsDict["X"] as? Double ?? 0
    let y = boundsDict["Y"] as? Double ?? 0
    let w = boundsDict["Width"] as? Double ?? 0
    let h = boundsDict["Height"] as? Double ?? 0
    if w < 40 || h < 40 { continue }
    if let fl = filterLower, !fl.isEmpty {
      if !owner.lowercased().contains(fl) && !title.lowercased().contains(fl) {
        continue
      }
    }
    out.append(WindowInfoPayload(
      windowId: windowId,
      app: owner,
      title: title,
      pid: pid,
      isFrontmost: pid == frontPid,
      bounds: BoundsPayload(x: x, y: y, width: w, height: h)
    ))
  }
  return out
}

func axStringAttr(_ el: AXUIElement, _ attr: String) -> String? {
  var ref: CFTypeRef?
  let err = AXUIElementCopyAttributeValue(el, attr as CFString, &ref)
  if err != .success { return nil }
  if let str = ref as? String, !str.isEmpty { return str }
  return nil
}

func axPointAttr(_ el: AXUIElement, _ attr: String) -> CGPoint? {
  var ref: CFTypeRef?
  let err = AXUIElementCopyAttributeValue(el, attr as CFString, &ref)
  guard err == .success, let val = ref, CFGetTypeID(val) == AXValueGetTypeID() else { return nil }
  var pt = CGPoint.zero
  if AXValueGetValue(val as! AXValue, .cgPoint, &pt) { return pt }
  return nil
}

func axSizeAttr(_ el: AXUIElement, _ attr: String) -> CGSize? {
  var ref: CFTypeRef?
  let err = AXUIElementCopyAttributeValue(el, attr as CFString, &ref)
  guard err == .success, let val = ref, CFGetTypeID(val) == AXValueGetTypeID() else { return nil }
  var sz = CGSize.zero
  if AXValueGetValue(val as! AXValue, .cgSize, &sz) { return sz }
  return nil
}

func axChildren(_ el: AXUIElement) -> [AXUIElement] {
  var ref: CFTypeRef?
  let err = AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &ref)
  if err != .success { return [] }
  return (ref as? [AXUIElement]) ?? []
}

func findTargetApp(_ appFilter: String?) -> NSRunningApplication? {
  if let name = appFilter?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty {
    let lower = name.lowercased()
    return NSWorkspace.shared.runningApplications.first { app in
      (app.localizedName?.lowercased().contains(lower) ?? false) ||
      (app.bundleIdentifier?.lowercased().contains(lower) ?? false)
    }
  }
  return NSWorkspace.shared.frontmostApplication
}

func takeSnapshot(appFilter: String?, maxElements: Int) -> SnapshotPayload {
  let trusted = AXIsProcessTrusted()
  let targetApp = findTargetApp(appFilter)
  let activeName = targetApp?.localizedName
  guard trusted, let app = targetApp else {
    return SnapshotPayload(activeApp: activeName, accessibilityGranted: trusted, elements: [])
  }
  let root = AXUIElementCreateApplication(app.processIdentifier)
  var queue: [AXUIElement] = [root]
  var visited = 0
  var collected: [ElementPayload] = []
  let interactiveRoles: Set<String> = [
    kAXButtonRole, kAXTextFieldRole, kAXTextAreaRole, kAXCheckBoxRole,
    kAXRadioButtonRole, kAXPopUpButtonRole, kAXMenuItemRole, kAXMenuButtonRole,
    kAXStaticTextRole, "AXLink", kAXTabGroupRole, kAXCellRole
  ]

  while !queue.isEmpty && visited < 450 && collected.count < maxElements {
    let curr = queue.removeFirst()
    visited += 1
    let role = axStringAttr(curr, kAXRoleAttribute as String) ?? ""
    let title = axStringAttr(curr, kAXTitleAttribute as String)
      ?? axStringAttr(curr, kAXDescriptionAttribute as String)
      ?? axStringAttr(curr, kAXValueAttribute as String)
      ?? axStringAttr(curr, kAXPlaceholderValueAttribute as String)
      ?? ""
    if interactiveRoles.contains(role), !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      if let pt = axPointAttr(curr, kAXPositionAttribute as String),
         let sz = axSizeAttr(curr, kAXSizeAttribute as String),
         sz.width > 4 && sz.height > 4 {
        collected.append(ElementPayload(
          role: role,
          title: String(title.prefix(120)),
          x: Double(pt.x),
          y: Double(pt.y),
          width: Double(sz.width),
          height: Double(sz.height)
        ))
      }
    }
    let kids = axChildren(curr)
    if !kids.isEmpty {
      queue.append(contentsOf: kids.prefix(40))
    }
  }
  return SnapshotPayload(activeApp: activeName, accessibilityGranted: trusted, elements: collected)
}

func keyCodeForToken(_ token: String) -> CGKeyCode? {
  let lower = token.lowercased()
  let map: [String: CGKeyCode] = [
    "return": 36, "enter": 36, "tab": 48, "space": 49, "delete": 51, "backspace": 51,
    "escape": 53, "esc": 53, "left": 123, "right": 124, "down": 125, "up": 126,
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19,
    "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29,
    "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46
  ]
  return map[lower]
}

func runAction(_ payload: ActPayload) -> ActResultPayload {
  switch payload.action {
  case "open_app":
    guard let app = payload.app, !app.isEmpty else {
      return ActResultPayload(ok: false, summary: "Missing app name")
    }
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    proc.arguments = ["-a", app]
    try? proc.run()
    proc.waitUntilExit()
    return ActResultPayload(ok: proc.terminationStatus == 0, summary: proc.terminationStatus == 0 ? "Opened \(app)" : "Failed to open \(app)")

  case "focus_app":
    guard let running = findTargetApp(payload.app) else {
      return ActResultPayload(ok: false, summary: "App not running: \(payload.app ?? "")")
    }
    let ok = running.activate(options: [.activateIgnoringOtherApps])
    return ActResultPayload(ok: ok, summary: ok ? "Focused \(running.localizedName ?? "app")" : "Could not focus app")

  case "move", "click", "double_click", "right_click":
    guard let x = payload.x, let y = payload.y else {
      return ActResultPayload(ok: false, summary: "Missing x,y coordinates")
    }
    let point = CGPoint(x: x, y: y)
    if payload.action == "move" {
      CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
      return ActResultPayload(ok: true, summary: "Moved pointer to (\(Int(x)), \(Int(y)))")
    }
    if payload.action == "right_click" {
      CGEvent(mouseEventSource: nil, mouseType: .rightMouseDown, mouseCursorPosition: point, mouseButton: .right)?.post(tap: .cghidEventTap)
      CGEvent(mouseEventSource: nil, mouseType: .rightMouseUp, mouseCursorPosition: point, mouseButton: .right)?.post(tap: .cghidEventTap)
      return ActResultPayload(ok: true, summary: "Right-clicked (\(Int(x)), \(Int(y)))")
    }
    let count = payload.action == "double_click" ? 2 : 1
    for i in 1...count {
      let down = CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)
      let up = CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)
      down?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
      up?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
      down?.post(tap: .cghidEventTap)
      up?.post(tap: .cghidEventTap)
    }
    return ActResultPayload(ok: true, summary: "\(payload.action) at (\(Int(x)), \(Int(y)))")

  case "scroll":
    let dy = Int32((payload.deltaY ?? -5).rounded())
    CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: dy, wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
    return ActResultPayload(ok: true, summary: "Scrolled deltaY=\(dy)")

  case "type":
    let txt = payload.text ?? ""
    for scalar in txt.unicodeScalars {
      var chars = Array(String(scalar).utf16)
      if let down = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true),
         let up = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: false) {
        down.keyboardSetUnicodeString(stringLength: UniCharCount(chars.count), unicodeString: &chars)
        up.keyboardSetUnicodeString(stringLength: UniCharCount(chars.count), unicodeString: &chars)
        down.post(tap: .cghidEventTap)
        up.post(tap: .cghidEventTap)
      }
    }
    return ActResultPayload(ok: true, summary: "Typed \(txt.count) characters")

  case "press":
    let raw = payload.key ?? ""
    let parts = raw.split(separator: "+").map { String($0).trimmingCharacters(in: .whitespaces).lowercased() }
    guard let last = parts.last, let code = keyCodeForToken(last) else {
      return ActResultPayload(ok: false, summary: "Unsupported key: \(raw)")
    }
    var flags: CGEventFlags = []
    for mod in parts.dropLast() {
      if mod == "cmd" || mod == "command" || mod == "meta" { flags.insert(.maskCommand) }
      if mod == "shift" { flags.insert(.maskShift) }
      if mod == "ctrl" || mod == "control" { flags.insert(.maskControl) }
      if mod == "alt" || mod == "opt" || mod == "option" { flags.insert(.maskAlternate) }
    }
    let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true)
    let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false)
    down?.flags = flags
    up?.flags = flags
    down?.post(tap: .cghidEventTap)
    up?.post(tap: .cghidEventTap)
    return ActResultPayload(ok: true, summary: "Pressed \(raw)")

  default:
    return ActResultPayload(ok: false, summary: "Unsupported action: \(payload.action)")
  }
}

let args = CommandLine.arguments
let cmd = args.count > 1 ? args[1] : "status"
if cmd == "status" {
  emitJson(StatusPayload(platform: "darwin", accessibilityGranted: AXIsProcessTrusted(), screenRecordingGranted: checkScreenRecording()))
} else if cmd == "windows" {
  let filter = args.count > 2 ? args[2] : nil
  emitJson(listWindows(appFilter: filter))
} else if cmd == "snapshot" {
  let app = args.count > 2 && !args[2].isEmpty ? args[2] : nil
  let limit = args.count > 3 ? (Int(args[3]) ?? 60) : 60
  emitJson(takeSnapshot(appFilter: app, maxElements: limit))
} else if cmd == "act" {
  let stdinData = FileHandle.standardInput.readDataToEndOfFile()
  let actData = !stdinData.isEmpty ? stdinData : (args.count > 2 ? args[2].data(using: .utf8) : nil)
  if let data = actData, let payload = try? JSONDecoder().decode(ActPayload.self, from: data) {
    emitJson(runAction(payload))
  } else {
    emitJson(["error": "invalid_act_payload"])
    exit(1)
  }
} else {
  emitJson(["error": "invalid_command"])
  exit(1)
}
`;

export interface PivotComputerStatusResult {
  readonly supported: boolean;
  readonly accessibilityGranted: boolean;
  readonly screenRecordingGranted: boolean;
}

export interface PivotComputerSnapshotResult {
  readonly activeApp: string | null;
  readonly accessibilityGranted: boolean;
  readonly screenRecordingGranted: boolean;
  readonly elements: readonly PivotAssistantComputerElement[];
}

export interface PivotComputerScreenshotResult {
  readonly filePath: string;
  readonly filename: string;
  readonly imageUrl: string;
  readonly app: string | null;
  readonly windowTitle: string | null;
  readonly width: number;
  readonly height: number;
}

export interface PivotComputerActInput {
  readonly action:
    | "open_app"
    | "focus_app"
    | "click"
    | "double_click"
    | "right_click"
    | "move"
    | "scroll"
    | "type"
    | "press";
  readonly app?: string | undefined;
  readonly x?: number | undefined;
  readonly y?: number | undefined;
  readonly text?: string | undefined;
  readonly key?: string | undefined;
  readonly deltaY?: number | undefined;
}

export interface PivotComputerActResult {
  readonly ok: boolean;
  readonly summary: string;
}

export interface PivotComputerUseDriver {
  readonly getStatus: () => Promise<PivotComputerStatusResult>;
  readonly listWindows: (appFilter?: string) => Promise<PivotAssistantComputerWindow[]>;
  readonly snapshot: (input: {
    readonly app?: string | undefined;
    readonly maxElements?: number | undefined;
  }) => Promise<PivotComputerSnapshotResult>;
  readonly screenshot: (input: {
    readonly app?: string | undefined;
    readonly windowId?: number | undefined;
    readonly outputPath: string;
  }) => Promise<{
    readonly app: string | null;
    readonly windowTitle: string | null;
    readonly width: number;
    readonly height: number;
  }>;
  readonly act: (input: PivotComputerActInput) => Promise<PivotComputerActResult>;
}

export interface PivotComputerUseServiceShape {
  readonly getStatus: () => Effect.Effect<PivotComputerStatusResult, never>;
  readonly listWindows: (
    appFilter?: string,
  ) => Effect.Effect<readonly PivotAssistantComputerWindow[], PivotAssistantError>;
  readonly snapshot: (input: {
    readonly app?: string | undefined;
    readonly maxElements?: number | undefined;
  }) => Effect.Effect<PivotComputerSnapshotResult, PivotAssistantError>;
  readonly screenshot: (input: {
    readonly app?: string | undefined;
    readonly windowId?: number | undefined;
  }) => Effect.Effect<PivotComputerScreenshotResult, PivotAssistantError>;
  readonly act: (
    input: PivotComputerActInput,
  ) => Effect.Effect<PivotComputerActResult, PivotAssistantError>;
}

export class PivotComputerUseService extends Context.Service<
  PivotComputerUseService,
  PivotComputerUseServiceShape
>()("t3/pivot/PivotComputerUseService") {}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw.trim()) as T;
  } catch {
    return fallback;
  }
}

function readPngDimensions(buf: Uint8Array): { readonly width: number; readonly height: number } {
  if (buf.length < 24 || buf[0] !== 0x89 || buf[1] !== 0x50) {
    return { width: 1280, height: 800 };
  }
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    width: view.getUint32(16, false),
    height: view.getUint32(20, false),
  };
}

function toComputerError(prefix: string, cause: unknown): PivotAssistantError {
  const detail = cause instanceof Error ? cause.message : String(cause);
  return new PivotAssistantError({ message: `${prefix}: ${detail}` });
}

export interface PivotComputerUseServiceConfig {
  readonly driver?: PivotComputerUseDriver | undefined;
}

export const makePivotComputerUseServiceWithConfig = Effect.fn("PivotComputerUseService.make")(
  function* (config?: PivotComputerUseServiceConfig) {
    const serverConfig = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const hostPlatform = yield* HostProcess.Platform;
    const buildMutex = yield* Semaphore.make(1);

    const screenshotsDir = path.join(serverConfig.baseDir, "userdata", "pivot-screenshots");
    const toolsDir = path.join(serverConfig.baseDir, "tools");
    const helperHash = NodeCrypto.createHash("sha256")
      .update(PIVOT_COMPUTER_HELPER_SWIFT)
      .digest("hex")
      .slice(0, 12);
    const swiftSrcPath = path.join(toolsDir, `pivot-computer-helper-${helperHash}.swift`);
    const binaryPath = path.join(toolsDir, `pivot-computer-helper-${helperHash}`);

    const ensureHelperBinary = Effect.fn("PivotComputerUseService.ensureHelperBinary")(
      function* () {
        if (hostPlatform !== "darwin") {
          return yield* new PivotAssistantError({
            message: "Computer Use 原生桌面控制目前仅支持 macOS 宿主环境。",
          });
        }
        return yield* buildMutex.withPermits(1)(
          Effect.gen(function* () {
            const exists = yield* fs.exists(binaryPath).pipe(Effect.orElseSucceed(() => false));
            if (exists) {
              return binaryPath;
            }
            yield* fs
              .makeDirectory(toolsDir, { recursive: true })
              .pipe(
                Effect.mapError((cause) =>
                  toComputerError("无法创建 Computer Use 工具目录", cause),
                ),
              );
            const tmpSuffix = NodeCrypto.randomBytes(4).toString("hex");
            const tempBinaryPath = `${binaryPath}.tmp-${process.pid}-${tmpSuffix}`;
            yield* fs
              .writeFileString(swiftSrcPath, PIVOT_COMPUTER_HELPER_SWIFT)
              .pipe(
                Effect.mapError((cause) => toComputerError("写入 macOS Helper 源码失败", cause)),
              );
            yield* Effect.tryPromise({
              try: () =>
                execFileAsync(
                  "/usr/bin/swiftc",
                  [
                    "-O",
                    swiftSrcPath,
                    "-o",
                    tempBinaryPath,
                    "-framework",
                    "AppKit",
                    "-framework",
                    "CoreGraphics",
                    "-framework",
                    "ApplicationServices",
                  ],
                  { timeout: 60_000 },
                ),
              catch: (cause) => toComputerError("编译 macOS Computer Use 助手失败", cause),
            });
            yield* fs
              .rename(tempBinaryPath, binaryPath)
              .pipe(
                Effect.mapError((cause) =>
                  toComputerError("安装 macOS Computer Use 助手失败", cause),
                ),
              );
            return binaryPath;
          }),
        );
      },
    );

    const runHelperCommand = Effect.fn("PivotComputerUseService.runHelperCommand")(function* (
      args: readonly string[],
      stdinText?: string,
    ) {
      const bin = yield* ensureHelperBinary();
      if (stdinText === undefined) {
        const { stdout } = yield* Effect.tryPromise({
          try: () => execFileAsync(bin, [...args], { timeout: 15_000, maxBuffer: 4 * 1024 * 1024 }),
          catch: (cause) => toComputerError("执行 Computer Use 桌面指令失败", cause),
        });
        return stdout;
      }
      const stdout = yield* Effect.tryPromise({
        try: () =>
          new Promise<string>((resolve, reject) => {
            const child = NodeChildProcess.spawn(bin, [...args], {
              stdio: ["pipe", "pipe", "pipe"],
            });
            let out = "";
            let err = "";
            const timer = setTimeout(() => {
              child.kill("SIGKILL");
              reject(new Error("Computer Use helper timed out"));
            }, 15_000);
            child.stdout.setEncoding("utf8");
            child.stderr.setEncoding("utf8");
            child.stdout.on("data", (c: string) => {
              if (out.length < 4 * 1024 * 1024) out += c;
            });
            child.stderr.on("data", (c: string) => {
              if (err.length < 64 * 1024) err += c;
            });
            child.on("error", (e) => {
              clearTimeout(timer);
              reject(e);
            });
            child.on("close", (code) => {
              clearTimeout(timer);
              if (code === 0) resolve(out);
              else reject(new Error(err.trim() || out.trim() || `Exited with code ${code}`));
            });
            child.stdin.write(stdinText);
            child.stdin.end();
          }),
        catch: (cause) => toComputerError("执行 Computer Use 桌面指令失败", cause),
      });
      return stdout;
    });

    const getStatus: PivotComputerUseServiceShape["getStatus"] = Effect.fn(
      "PivotComputerUseService.getStatus",
    )(function* () {
      if (config?.driver) {
        return yield* Effect.tryPromise({
          try: () => config.driver!.getStatus(),
          catch: () => ({
            supported: false,
            accessibilityGranted: false,
            screenRecordingGranted: false,
          }),
        }).pipe(
          Effect.orElseSucceed(() => ({
            supported: false,
            accessibilityGranted: false,
            screenRecordingGranted: false,
          })),
        );
      }
      if (hostPlatform !== "darwin") {
        return {
          supported: false,
          accessibilityGranted: false,
          screenRecordingGranted: false,
        };
      }
      const stdoutOutcome = yield* runHelperCommand(["status"]).pipe(Effect.result);
      if (stdoutOutcome._tag === "Failure") {
        return {
          supported: true,
          accessibilityGranted: false,
          screenRecordingGranted: false,
        };
      }
      const parsed = parseJsonSafe<{
        readonly accessibilityGranted?: boolean;
        readonly screenRecordingGranted?: boolean;
      }>(stdoutOutcome.success, {});
      return {
        supported: true,
        accessibilityGranted: Boolean(parsed.accessibilityGranted),
        screenRecordingGranted: Boolean(parsed.screenRecordingGranted),
      };
    });

    const listWindows: PivotComputerUseServiceShape["listWindows"] = Effect.fn(
      "PivotComputerUseService.listWindows",
    )(function* (appFilter) {
      if (config?.driver) {
        return yield* Effect.tryPromise({
          try: () => config.driver!.listWindows(appFilter),
          catch: (cause) => toComputerError("读取桌面窗口列表失败", cause),
        });
      }
      const args = appFilter?.trim() ? ["windows", appFilter.trim()] : ["windows"];
      const stdout = yield* runHelperCommand(args);
      const parsed = parseJsonSafe<PivotAssistantComputerWindow[]>(stdout, []);
      return Array.isArray(parsed) ? parsed : [];
    });

    const snapshot: PivotComputerUseServiceShape["snapshot"] = Effect.fn(
      "PivotComputerUseService.snapshot",
    )(function* (input) {
      if (config?.driver) {
        return yield* Effect.tryPromise({
          try: () => config.driver!.snapshot(input),
          catch: (cause) => toComputerError("读取桌面窗口控件失败", cause),
        });
      }
      const [status, stdout] = yield* Effect.all([
        getStatus(),
        runHelperCommand(["snapshot", input.app?.trim() ?? "", String(input.maxElements ?? 60)]),
      ]);
      const parsed = parseJsonSafe<{
        readonly activeApp?: string | null;
        readonly accessibilityGranted?: boolean;
        readonly elements?: readonly PivotAssistantComputerElement[];
      }>(stdout, {});
      return {
        activeApp: parsed.activeApp ?? null,
        accessibilityGranted: parsed.accessibilityGranted ?? status.accessibilityGranted,
        screenRecordingGranted: status.screenRecordingGranted,
        elements: Array.isArray(parsed.elements) ? parsed.elements : [],
      };
    });

    const screenshot: PivotComputerUseServiceShape["screenshot"] = Effect.fn(
      "PivotComputerUseService.screenshot",
    )(function* (input) {
      yield* fs
        .makeDirectory(screenshotsDir, { recursive: true })
        .pipe(Effect.mapError((cause) => toComputerError("无法创建截图目录", cause)));
      yield* pruneOldScreenshots({ fs, path, screenshotsDir }).pipe(Effect.ignore);
      const filename = `computer-${NodeCrypto.randomBytes(6).toString("hex")}.png`;
      const filePath = path.join(screenshotsDir, filename);

      if (config?.driver) {
        const res = yield* Effect.tryPromise({
          try: () => config.driver!.screenshot({ ...input, outputPath: filePath }),
          catch: (cause) => toComputerError("桌面截图失败", cause),
        });
        return {
          filePath,
          filename,
          imageUrl: `/api/pivot/assistant/screenshots/${filename}`,
          app: res.app,
          windowTitle: res.windowTitle,
          width: res.width,
          height: res.height,
        };
      }

      if (hostPlatform !== "darwin") {
        return yield* new PivotAssistantError({
          message: "Computer Use 桌面截图目前仅支持 macOS。",
        });
      }

      const windows = yield* listWindows(input.app).pipe(Effect.orElseSucceed(() => []));
      const targetWindow =
        input.windowId !== undefined
          ? windows.find((w) => w.windowId === input.windowId)
          : input.app?.trim()
            ? windows[0]
            : undefined;

      const scArgs =
        targetWindow && targetWindow.windowId > 0
          ? ["-x", "-o", "-l", String(targetWindow.windowId), filePath]
          : ["-x", filePath];

      yield* Effect.tryPromise({
        try: () => execFileAsync("/usr/sbin/screencapture", scArgs, { timeout: 10_000 }),
        catch: (cause) =>
          toComputerError(
            "桌面截图失败（请在系统设置 → 隐私与安全性 → 屏幕录制中允许当前终端/App 权限）",
            cause,
          ),
      });

      const fileExists = yield* fs.exists(filePath).pipe(Effect.orElseSucceed(() => false));
      if (!fileExists) {
        return yield* new PivotAssistantError({
          message:
            "未生成截图文件：请确认已在 macOS「系统设置 → 隐私与安全性 → 屏幕录制」授权当前进程。",
        });
      }
      const bytes = yield* fs
        .readFile(filePath)
        .pipe(Effect.mapError((cause) => toComputerError("读取截图文件失败", cause)));
      const dims = readPngDimensions(bytes);
      return {
        filePath,
        filename,
        imageUrl: `/api/pivot/assistant/screenshots/${filename}`,
        app: targetWindow?.app ?? null,
        windowTitle: targetWindow?.title || null,
        width: dims.width,
        height: dims.height,
      };
    });

    const act: PivotComputerUseServiceShape["act"] = Effect.fn("PivotComputerUseService.act")(
      function* (input) {
        if (config?.driver) {
          return yield* Effect.tryPromise({
            try: () => config.driver!.act(input),
            catch: (cause) => toComputerError("执行桌面控制动作失败", cause),
          });
        }
        const serialized = serializeComputerActPayload(input);
        const stdout = yield* runHelperCommand(["act"], serialized);
        const parsed = parseJsonSafe<{ readonly ok?: boolean; readonly summary?: string }>(
          stdout,
          {},
        );
        return {
          ok: Boolean(parsed.ok),
          summary: parsed.summary ?? "已完成桌面控制操作",
        };
      },
    );

    return PivotComputerUseService.of({
      getStatus,
      listWindows,
      snapshot,
      screenshot,
      act,
    });
  },
);

export const PivotComputerUseServiceLive = Layer.effect(
  PivotComputerUseService,
  makePivotComputerUseServiceWithConfig(),
);
