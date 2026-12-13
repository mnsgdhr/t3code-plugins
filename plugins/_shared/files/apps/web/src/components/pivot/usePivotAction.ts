import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useEffect, useRef, useState } from "react";

/**
 * Coordinates busy/error state and unmount-safe async dispatch across Pivot pages.
 */
export function usePivotAction<K extends string = string>() {
  const [busyAction, setBusyAction] = useState<K | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const busyActionRef = useRef<K | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime so in-flight RPC callbacks skip state updates after unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const runAction = async <Value, Err>(
    actionKey: K,
    execute: () => Promise<AtomCommandResult<Value, Err>>,
    fallbackErrorMessage: string,
  ): Promise<Value | null> => {
    if (busyActionRef.current !== null) return null;
    busyActionRef.current = actionKey;
    setBusyAction(actionKey);
    setErrorMessage(null);
    let resultValue: Value | null = null;
    try {
      const res = await execute();
      if (mountedRef.current) {
        if (res._tag === "Success") {
          resultValue = res.value;
        } else {
          setErrorMessage(
            errorDisplayMessage(squashAtomCommandFailure(res)) || fallbackErrorMessage,
          );
        }
      }
    } catch (cause) {
      if (mountedRef.current) {
        setErrorMessage(
          cause instanceof Error && cause.message ? cause.message : fallbackErrorMessage,
        );
      }
    }
    busyActionRef.current = null;
    if (mountedRef.current) {
      setBusyAction(null);
    }
    return resultValue;
  };

  return {
    busyAction,
    isBusy: busyAction !== null,
    errorMessage,
    setErrorMessage,
    mountedRef,
    runAction,
  };
}
