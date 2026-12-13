import type { ServerProvider } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { getCurrentMessages, mFallback, msg, onCurrentMessagesChange, type M } from "gt-react";

export const routerMessagesAtom = Atom.make<M>((get) => {
  const current = () => getCurrentMessages() ?? mFallback;
  get.addFinalizer(onCurrentMessagesChange(() => get.setSelf(current())));
  return current();
});

const labels = new Map([
  ["Reasoning effort", msg("Reasoning effort")],
  ["Use the tier default or the closest effort level supported by the model.", msg("Use the tier default or the closest effort level supported by the model.")],
  ["Tier default", msg("Tier default")],
  ["Minimal", msg("Minimal")],
  ["Low", msg("Low")],
  ["Medium", msg("Medium")],
  ["High", msg("High")],
  ["Extra high", msg("Extra high")],
  ["Smart Router · Auto", msg("Smart Router · Auto")],
  ["Auto", msg("Auto")],
  ["Deep reasoning · Hard", msg("Deep reasoning · Hard")],
  ["Deep reasoning", msg("Deep reasoning")],
  ["Fast batch", msg("Fast batch")],
  ["Economy · Cheap", msg("Economy · Cheap")],
  ["Economy", msg("Economy")],
  ["Balanced · Standard", msg("Balanced · Standard")],
  ["Balanced", msg("Balanced")],
  ["Smart Router", msg("Smart Router")],
  ["Four-tier routing", msg("Four-tier routing")],
  ["Batch · Fast", msg("Batch · Fast")],
]);

export function localizeRouter(providers: ReadonlyArray<ServerProvider>, m: M) {
  if (!providers.some((p) => p.driver === "smartRouter")) return providers;
  const label = (text: string) => {
    const message = labels.get(text);
    return message ? m(message) : text;
  };
  return providers.map((p): ServerProvider => {
    if (p.driver !== "smartRouter") return p;
    return {
      ...p,
      ...(p.displayName === "Smart Router" && { displayName: label(p.displayName) }),
      auth: p.auth.label ? { ...p.auth, label: label(p.auth.label) } : p.auth,
      models: p.models.map((model) => {
        if (model.isCustom) return model;
        const caps = model.capabilities;
        return {
          ...model,
          name: label(model.name),
          ...(model.shortName && { shortName: label(model.shortName) }),
          capabilities: caps?.optionDescriptors ? {
            ...caps,
            optionDescriptors: caps.optionDescriptors.map((option) =>
              option.type === "select" && option.id === "reasoningEffort" ? {
                ...option,
                label: label(option.label),
                ...(option.description && { description: label(option.description) }),
                options: option.options.map((choice) => ({ ...choice, label: label(choice.label) })),
              } : option),
          } : caps,
        };
      }),
    };
  });
}
