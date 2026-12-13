import { PROVIDER_DISPLAY_NAMES, type ServerProvider } from "@t3tools/contracts";

export function formatProviderLabel(provider: ServerProvider): string {
  const custom = provider.displayName?.trim();
  if (custom) return custom;
  const known = PROVIDER_DISPLAY_NAMES[provider.driver as keyof typeof PROVIDER_DISPLAY_NAMES];
  return known ?? String(provider.driver);
}

export function sortDetectedProviders(
  providers: ReadonlyArray<ServerProvider>,
): ReadonlyArray<ServerProvider> {
  const visible = providers.filter((p) => {
    const driver = String(p.driver);
    return driver !== "testing" && driver !== "smartRouter";
  });
  return [...visible].sort((a, b) => {
    const score = (p: ServerProvider) =>
      (p.installed && p.enabled && p.status === "ready" ? 8 : 0) +
      (p.installed && p.enabled ? 4 : 0) +
      (p.installed ? 2 : 0) +
      (p.auth.status === "authenticated" ? 1 : 0);
    return score(b) - score(a);
  });
}
