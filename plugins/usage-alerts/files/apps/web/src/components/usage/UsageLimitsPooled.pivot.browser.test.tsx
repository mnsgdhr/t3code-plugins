import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { UsageLimitsPooled } from "./UsageLimitsPooled";

const checkedAt = "2026-10-25T16:00:00.000Z";

describe("UsageLimitsPooled limit notices", () => {
  it("shows a Sign in button that navigates to provider setup for unavailable Antigravity limits", async () => {
    const antigravity: ServerProvider = {
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
      displayName: "Antigravity",
      enabled: true,
      installed: true,
      version: "1.5.18",
      status: "ready",
      auth: { status: "authenticated" },
      setup: { canAuthenticate: true, canInstall: true },
      checkedAt,
      models: [],
      slashCommands: [],
      skills: [],
      usageLimits: {
        checkedAt,
        windows: [],
        unavailable: {
          reason: "unsupported",
          message: "Sign in with Google to see Antigravity limits.",
        },
      },
    };
    const presentations = new Map([
      [
        EnvironmentId.make("desk"),
        {
          entry: { target: { label: "Desk" } },
          serverConfig: { providers: [antigravity] },
        },
      ],
    ]);
    await using screen = await render(
      <UsageLimitsPooled presentations={presentations} now={Date.parse(checkedAt)} />,
      { router: "/usage" },
    );

    await expect
      .element(screen.getByText("Antigravity: Sign in with Google to see Antigravity limits."))
      .toBeVisible();
    const signInButton = screen.getByRole("button", { name: "Sign in" });
    await expect.element(signInButton).toBeVisible();
    await signInButton.click();

    expect(screen.router!.state.location.pathname).toBe("/settings/providers");
    expect(screen.router!.state.location.search).toEqual({
      environmentId: "desk",
      instanceId: "antigravity",
    });
  });
});
