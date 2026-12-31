import { useEffect, useRef, useState } from "react";
import { ApiError, getCalculationStatus } from "@arcavin/api-client";
import type { CalculationStatus } from "@arcavin/api-client";

// Sequential authenticated polling avoids bearer tokens in URLs, works through
// ordinary proxies, and rechecks revocation every time. No overlapping requests.
export function useLiveTable(
  ws: string,
  table: string,
  token: string,
  onChange: () => Promise<boolean>,
  onDenied: (error: ApiError) => void,
) {
  const callbacks = useRef({ onChange, onDenied });
  callbacks.current = { onChange, onDenied };
  const [state, setState] = useState("Connecting live updates…");
  const [calculation, setCalculation] = useState<CalculationStatus | null>(
    null,
  );
  useEffect(() => {
    if (!table) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let previous = "";
    let failures = 0;
    const controller = new AbortController();
    async function poll() {
      try {
        const next = await getCalculationStatus(
          ws,
          table,
          token,
          controller.signal,
        );
        if (stopped) return;
        const key =
          next.generation +
          ":" +
          next.completed_generation +
          ":" +
          next.access_version;
        if (key !== previous) {
          if (!(await callbacks.current.onChange())) {
            if (!stopped) timer = setTimeout(poll, 2000);
            return;
          }
          if (stopped) return;
          previous = key;
        }
        failures = 0;
        setCalculation(next);
        setState("Live updates connected");
      } catch (error) {
        if (stopped) return;
        if (
          error instanceof ApiError &&
          [401, 403, 404].includes(error.status)
        ) {
          callbacks.current.onDenied(error);
          setState("Live updates stopped: access unavailable");
          return;
        }
        failures++;
        setState(
          "Live updates interrupted. Displayed data may be out of date; reconnecting…",
        );
      }
      if (!stopped)
        timer = setTimeout(poll, Math.min(15000, 2000 * Math.max(1, failures)));
    }
    setState("Connecting live updates…");
    setCalculation(null);
    timer = setTimeout(poll, 2000);
    return () => {
      stopped = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [ws, table, token]);
  return { state, calculation };
}
