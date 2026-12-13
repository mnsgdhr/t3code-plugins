import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { RuntimeMode } from "./providerPolicy.ts";

export const PivotConnectorId = Schema.Literals([
  "google",
  "composio",
  "notion",
  "stripe",
  "github",
]);
export type PivotConnectorId = typeof PivotConnectorId.Type;

export const PivotComposioAppSlug = Schema.Literals([
  "gmail",
  "googlecalendar",
  "googledrive",
  "notion",
  "stripe",
  "github",
]);
export type PivotComposioAppSlug = typeof PivotComposioAppSlug.Type;

export const PivotComposioAppConnection = Schema.Struct({
  app: PivotComposioAppSlug,
  label: Schema.String,
  status: Schema.Literals(["connected", "pending", "disconnected"]),
  connectedAccountId: Schema.NullOr(Schema.String),
  accountLabel: Schema.NullOr(Schema.String),
});
export type PivotComposioAppConnection = typeof PivotComposioAppConnection.Type;

export const PivotComposioConnectorState = Schema.Struct({
  configured: Schema.Boolean,
  apiKeyMasked: Schema.NullOr(Schema.String),
  envKeyDetected: Schema.Boolean,
  userId: Schema.String,
  apps: Schema.Array(PivotComposioAppConnection),
  lastSyncedAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
});
export type PivotComposioConnectorState = typeof PivotComposioConnectorState.Type;

export const PivotConnectorStatus = Schema.Literals([
  "connected",
  "disconnected",
  "error",
  "coming_soon",
]);
export type PivotConnectorStatus = typeof PivotConnectorStatus.Type;

export const PivotGoogleServiceKey = Schema.Literals(["gmail", "calendar", "drive"]);
export type PivotGoogleServiceKey = typeof PivotGoogleServiceKey.Type;

export const PivotGoogleEnabledServices = Schema.Struct({
  gmail: Schema.Boolean,
  calendar: Schema.Boolean,
  drive: Schema.Boolean,
});
export type PivotGoogleEnabledServices = typeof PivotGoogleEnabledServices.Type;

export const PivotGoogleAuthMode = Schema.Literals(["oauth", "access_token"]);
export type PivotGoogleAuthMode = typeof PivotGoogleAuthMode.Type;

export const PivotGoogleConnectorState = Schema.Struct({
  connected: Schema.Boolean,
  authMode: Schema.NullOr(PivotGoogleAuthMode),
  accountEmail: Schema.NullOr(Schema.String),
  accountName: Schema.NullOr(Schema.String),
  accountAvatarUrl: Schema.NullOr(Schema.String),
  scopes: Schema.Array(Schema.String),
  enabledServices: PivotGoogleEnabledServices,
  requireWriteApproval: Schema.Boolean,
  hasClientId: Schema.Boolean,
  clientIdMasked: Schema.NullOr(Schema.String),
  hasClientSecret: Schema.Boolean,
  hasRefreshToken: Schema.Boolean,
  tokenExpiresAt: Schema.NullOr(Schema.String),
  redirectUri: Schema.String,
  envCredentialsDetected: Schema.Boolean,
  lastCheckedAt: Schema.NullOr(Schema.String),
  lastError: Schema.NullOr(Schema.String),
});
export type PivotGoogleConnectorState = typeof PivotGoogleConnectorState.Type;

export const PivotConnectorCatalogItem = Schema.Struct({
  id: PivotConnectorId,
  name: Schema.String,
  description: Schema.String,
  status: PivotConnectorStatus,
  capabilities: Schema.Array(Schema.String),
  google: Schema.optional(PivotGoogleConnectorState),
  composio: Schema.optional(PivotComposioConnectorState),
});
export type PivotConnectorCatalogItem = typeof PivotConnectorCatalogItem.Type;

export const PivotGoogleEmailSummary = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  from: Schema.String,
  subject: Schema.String,
  date: Schema.String,
  snippet: Schema.String,
  unread: Schema.Boolean,
  webUrl: Schema.String,
});
export type PivotGoogleEmailSummary = typeof PivotGoogleEmailSummary.Type;

export const PivotGoogleCalendarEvent = Schema.Struct({
  id: Schema.String,
  summary: Schema.String,
  start: Schema.String,
  end: Schema.String,
  location: Schema.NullOr(Schema.String),
  htmlLink: Schema.NullOr(Schema.String),
  attendees: Schema.Array(Schema.String),
});
export type PivotGoogleCalendarEvent = typeof PivotGoogleCalendarEvent.Type;

export const PivotGoogleDriveFile = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  modifiedTime: Schema.NullOr(Schema.String),
  webViewLink: Schema.NullOr(Schema.String),
});
export type PivotGoogleDriveFile = typeof PivotGoogleDriveFile.Type;

export const PivotGoogleTestResult = Schema.Struct({
  ok: Schema.Boolean,
  accountEmail: Schema.NullOr(Schema.String),
  emails: Schema.Array(PivotGoogleEmailSummary),
  events: Schema.Array(PivotGoogleCalendarEvent),
  files: Schema.Array(PivotGoogleDriveFile),
  error: Schema.NullOr(Schema.String),
});
export type PivotGoogleTestResult = typeof PivotGoogleTestResult.Type;

export const PivotAssistantProjectSummary = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  workspaceRoot: Schema.String,
});
export type PivotAssistantProjectSummary = typeof PivotAssistantProjectSummary.Type;

export const PivotAssistantDeviceSummary = Schema.Struct({
  environmentId: Schema.String,
  label: Schema.String,
  isPrimary: Schema.Boolean,
  connected: Schema.Boolean,
  projects: Schema.Array(PivotAssistantProjectSummary),
});
export type PivotAssistantDeviceSummary = typeof PivotAssistantDeviceSummary.Type;

export const PivotAssistantActionKind = Schema.Literals([
  "google_gmail_create_draft",
  "google_gmail_send",
  "google_calendar_create_event",
  "device_dispatch_task",
  "browser_act",
  "computer_act",
]);
export type PivotAssistantActionKind = typeof PivotAssistantActionKind.Type;

export const PivotAssistantActionRisk = Schema.Literals(["low", "medium", "high"]);
export type PivotAssistantActionRisk = typeof PivotAssistantActionRisk.Type;

export const PivotAssistantActionStatus = Schema.Literals([
  "pending",
  "executed",
  "rejected",
  "failed",
]);
export type PivotAssistantActionStatus = typeof PivotAssistantActionStatus.Type;

export const PivotAssistantActionProposal = Schema.Struct({
  id: Schema.String,
  kind: PivotAssistantActionKind,
  title: Schema.String,
  summary: Schema.String,
  riskLevel: PivotAssistantActionRisk,
  status: PivotAssistantActionStatus,
  params: Schema.Record(Schema.String, Schema.Json),
  resultSummary: Schema.NullOr(Schema.String),
  resultUrl: Schema.NullOr(Schema.String),
  resultEnvironmentId: Schema.NullOr(Schema.String),
  resultThreadId: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  createdAt: IsoDateTime,
  resolvedAt: Schema.NullOr(IsoDateTime),
});
export type PivotAssistantActionProposal = typeof PivotAssistantActionProposal.Type;

export const PivotAssistantDispatchedTaskCard = Schema.Struct({
  environmentId: Schema.String,
  environmentLabel: Schema.String,
  projectId: Schema.String,
  projectTitle: Schema.String,
  threadId: Schema.String,
  title: Schema.String,
});
export type PivotAssistantDispatchedTaskCard = typeof PivotAssistantDispatchedTaskCard.Type;

export const PivotAssistantConnectorSetupCard = Schema.Struct({
  connectorId: PivotConnectorId,
  name: Schema.String,
  reason: Schema.String,
  actionLabel: Schema.String,
  targetPath: Schema.String,
  canStartOAuthDirectly: Schema.Boolean,
  recommendedApp: Schema.optional(PivotComposioAppSlug),
  steps: Schema.optional(Schema.Array(Schema.String)),
  usageExamples: Schema.optional(Schema.Array(Schema.String)),
});
export type PivotAssistantConnectorSetupCard = typeof PivotAssistantConnectorSetupCard.Type;

export const PivotAssistantBrowserElement = Schema.Struct({
  tag: Schema.String,
  text: Schema.String,
  selector: Schema.String,
});
export type PivotAssistantBrowserElement = typeof PivotAssistantBrowserElement.Type;

export const PivotAssistantBrowserEngine = Schema.Literals(["ego-lite", "chromium"]);
export type PivotAssistantBrowserEngine = typeof PivotAssistantBrowserEngine.Type;

export const PivotAssistantBrowserSnapshotCard = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  textExcerpt: Schema.String,
  elements: Schema.Array(PivotAssistantBrowserElement),
  screenshotUrl: Schema.NullOr(Schema.String),
  engine: Schema.optional(PivotAssistantBrowserEngine),
});
export type PivotAssistantBrowserSnapshotCard = typeof PivotAssistantBrowserSnapshotCard.Type;

export const PivotAssistantComputerWindow = Schema.Struct({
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
export type PivotAssistantComputerWindow = typeof PivotAssistantComputerWindow.Type;

export const PivotAssistantComputerElement = Schema.Struct({
  role: Schema.String,
  title: Schema.String,
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
export type PivotAssistantComputerElement = typeof PivotAssistantComputerElement.Type;

export const PivotAssistantComputerSnapshotCard = Schema.Struct({
  screenshotUrl: Schema.NullOr(Schema.String),
  activeApp: Schema.NullOr(Schema.String),
  windows: Schema.Array(PivotAssistantComputerWindow),
  elements: Schema.Array(PivotAssistantComputerElement),
  accessibilityGranted: Schema.Boolean,
  screenRecordingGranted: Schema.Boolean,
  note: Schema.NullOr(Schema.String),
});
export type PivotAssistantComputerSnapshotCard = typeof PivotAssistantComputerSnapshotCard.Type;

export const PivotAssistantCapabilities = Schema.Struct({
  browserReady: Schema.Boolean,
  browserBackend: Schema.optional(Schema.NullOr(PivotAssistantBrowserEngine)),
  computerUseReady: Schema.Boolean,
  accessibilityGranted: Schema.Boolean,
  screenRecordingGranted: Schema.Boolean,
});
export type PivotAssistantCapabilities = typeof PivotAssistantCapabilities.Type;

export const PivotAssistantCardKind = Schema.Literals([
  "emails",
  "calendar_events",
  "drive_files",
  "devices_projects",
  "dispatched_task",
  "connector_setup",
  "browser_snapshot",
  "computer_snapshot",
]);
export type PivotAssistantCardKind = typeof PivotAssistantCardKind.Type;

export const PivotAssistantCard = Schema.Struct({
  kind: PivotAssistantCardKind,
  title: Schema.String,
  emails: Schema.optional(Schema.Array(PivotGoogleEmailSummary)),
  events: Schema.optional(Schema.Array(PivotGoogleCalendarEvent)),
  files: Schema.optional(Schema.Array(PivotGoogleDriveFile)),
  devices: Schema.optional(Schema.Array(PivotAssistantDeviceSummary)),
  task: Schema.optional(PivotAssistantDispatchedTaskCard),
  connectorSetup: Schema.optional(PivotAssistantConnectorSetupCard),
  browserSnapshot: Schema.optional(PivotAssistantBrowserSnapshotCard),
  computerSnapshot: Schema.optional(PivotAssistantComputerSnapshotCard),
});
export type PivotAssistantCard = typeof PivotAssistantCard.Type;

export const PivotAssistantAttachment = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  kind: Schema.Literals(["image", "file"]),
  url: Schema.NullOr(Schema.String),
  textPreview: Schema.optional(Schema.NullOr(Schema.String)),
});
export type PivotAssistantAttachment = typeof PivotAssistantAttachment.Type;

export const PivotAssistantAttachmentInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  mimeType: Schema.String,
  dataBase64: Schema.String,
  sizeBytes: Schema.Number,
});
export type PivotAssistantAttachmentInput = typeof PivotAssistantAttachmentInput.Type;

export const PivotAssistantMessage = Schema.Struct({
  id: Schema.String,
  role: Schema.Literals(["user", "assistant"]),
  content: Schema.String,
  createdAt: IsoDateTime,
  agentLabel: Schema.NullOr(Schema.String),
  attachments: Schema.optional(Schema.Array(PivotAssistantAttachment)),
  cards: Schema.Array(PivotAssistantCard),
  actions: Schema.Array(PivotAssistantActionProposal),
});
export type PivotAssistantMessage = typeof PivotAssistantMessage.Type;

export const PivotAssistantSnapshot = Schema.Struct({
  messages: Schema.Array(PivotAssistantMessage),
  devices: Schema.Array(PivotAssistantDeviceSummary),
  connectors: Schema.Array(PivotConnectorCatalogItem),
  defaultAgentLabel: Schema.NullOr(Schema.String),
  capabilities: Schema.optional(PivotAssistantCapabilities),
  updatedAt: IsoDateTime,
});
export type PivotAssistantSnapshot = typeof PivotAssistantSnapshot.Type;

export const PivotAssistantSnapshotInput = Schema.Struct({
  origin: Schema.optional(Schema.String),
});
export type PivotAssistantSnapshotInput = typeof PivotAssistantSnapshotInput.Type;

export const PivotAssistantSendInput = Schema.Struct({
  text: Schema.String,
  attachments: Schema.optional(Schema.Array(PivotAssistantAttachmentInput)),
  modelSelection: Schema.optional(ModelSelection),
  runtimeMode: Schema.optional(RuntimeMode),
  locale: Schema.optional(Schema.String),
  origin: Schema.optional(Schema.String),
});
export type PivotAssistantSendInput = typeof PivotAssistantSendInput.Type;

export const PivotAssistantResolveActionInput = Schema.Struct({
  messageId: TrimmedNonEmptyString,
  actionId: TrimmedNonEmptyString,
  decision: Schema.Literals(["approve", "reject"]),
  origin: Schema.optional(Schema.String),
});
export type PivotAssistantResolveActionInput = typeof PivotAssistantResolveActionInput.Type;

export const PivotAssistantClearInput = Schema.Struct({
  origin: Schema.optional(Schema.String),
});
export type PivotAssistantClearInput = typeof PivotAssistantClearInput.Type;

export const PivotConnectorsListInput = Schema.Struct({
  origin: Schema.optional(Schema.String),
});
export type PivotConnectorsListInput = typeof PivotConnectorsListInput.Type;

export const PivotConnectorsListResult = Schema.Struct({
  connectors: Schema.Array(PivotConnectorCatalogItem),
});
export type PivotConnectorsListResult = typeof PivotConnectorsListResult.Type;

export const PivotGoogleSaveConfigInput = Schema.Struct({
  clientId: Schema.optional(Schema.String),
  clientSecret: Schema.optional(Schema.String),
  enabledServices: Schema.optional(PivotGoogleEnabledServices),
  requireWriteApproval: Schema.optional(Schema.Boolean),
  origin: Schema.optional(Schema.String),
});
export type PivotGoogleSaveConfigInput = typeof PivotGoogleSaveConfigInput.Type;

export const PivotGoogleStartOAuthInput = Schema.Struct({
  origin: TrimmedNonEmptyString,
});
export type PivotGoogleStartOAuthInput = typeof PivotGoogleStartOAuthInput.Type;

export const PivotGoogleStartOAuthResult = Schema.Struct({
  authUrl: Schema.String,
  redirectUri: Schema.String,
  state: Schema.String,
});
export type PivotGoogleStartOAuthResult = typeof PivotGoogleStartOAuthResult.Type;

export const PivotGoogleConnectTokenInput = Schema.Struct({
  accessToken: TrimmedNonEmptyString,
  enabledServices: Schema.optional(PivotGoogleEnabledServices),
  origin: Schema.optional(Schema.String),
});
export type PivotGoogleConnectTokenInput = typeof PivotGoogleConnectTokenInput.Type;

export const PivotGoogleTestInput = Schema.Struct({});
export type PivotGoogleTestInput = typeof PivotGoogleTestInput.Type;

export const PivotGoogleDisconnectInput = Schema.Struct({
  origin: Schema.optional(Schema.String),
});
export type PivotGoogleDisconnectInput = typeof PivotGoogleDisconnectInput.Type;

export const PivotComposioSaveKeyInput = Schema.Struct({
  apiKey: TrimmedNonEmptyString,
  origin: Schema.optional(Schema.String),
});
export type PivotComposioSaveKeyInput = typeof PivotComposioSaveKeyInput.Type;

export const PivotComposioStartConnectInput = Schema.Struct({
  app: PivotComposioAppSlug,
  origin: TrimmedNonEmptyString,
});
export type PivotComposioStartConnectInput = typeof PivotComposioStartConnectInput.Type;

export const PivotComposioStartConnectResult = Schema.Struct({
  app: PivotComposioAppSlug,
  authUrl: Schema.String,
  connectedAccountId: Schema.NullOr(Schema.String),
});
export type PivotComposioStartConnectResult = typeof PivotComposioStartConnectResult.Type;

export const PivotComposioSyncInput = Schema.Struct({
  origin: Schema.optional(Schema.String),
});
export type PivotComposioSyncInput = typeof PivotComposioSyncInput.Type;

export const PivotComposioDisconnectInput = Schema.Struct({
  app: Schema.optional(PivotComposioAppSlug),
  clearApiKey: Schema.optional(Schema.Boolean),
  origin: Schema.optional(Schema.String),
});
export type PivotComposioDisconnectInput = typeof PivotComposioDisconnectInput.Type;

export class PivotAssistantError extends Schema.TaggedError<PivotAssistantError>()(
  "PivotAssistantError",
  {
    message: Schema.String,
  },
) {}
