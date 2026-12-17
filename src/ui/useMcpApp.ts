import { useCallback, useEffect, useRef, useState } from "react";
import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from "@modelcontextprotocol/ext-apps";
import type {
  DashboardPayload,
  OpenMonitorPayload,
  PricingConfigPayload,
} from "../shared/types";

interface McpAppState {
  connected: boolean;
  hostTimeZone: string;
  initialDashboard: DashboardPayload | null;
  initialPricing: PricingConfigPayload | null;
  loadingFromHost: boolean;
  error: string | null;
}

function isOpenMonitorPayload(v: unknown): v is OpenMonitorPayload {
  return (
    Boolean(v) &&
    typeof v === "object" &&
    "dashboard" in (v as Record<string, unknown>) &&
    "pricing" in (v as Record<string, unknown>)
  );
}

function isDashboardPayload(v: unknown): v is DashboardPayload {
  return (
    Boolean(v) &&
    typeof v === "object" &&
    "totals" in (v as Record<string, unknown>) &&
    "daily" in (v as Record<string, unknown>)
  );
}

export function useMcpApp() {
  const appRef = useRef<App | null>(null);
  const defaultTz =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";

  const [state, setState] = useState<McpAppState>({
    connected: false,
    hostTimeZone: defaultTz,
    initialDashboard: null,
    initialPricing: null,
    loadingFromHost: true,
    error: null,
  });

  useEffect(() => {
    const app = new App({ name: "Token Monitor", version: "1.0.0" }, {});
    appRef.current = app;
    let disposed = false;

    const applyContext = (ctx: ReturnType<App["getHostContext"]>) => {
      if (!ctx) return;
      if (ctx.theme) {
        applyDocumentTheme(ctx.theme);
      }
      if (ctx.styles?.variables) {
        applyHostStyleVariables(ctx.styles.variables);
      }
      if (ctx.timeZone && !disposed) {
        setState((prev) =>
          prev.hostTimeZone === ctx.timeZone
            ? prev
            : { ...prev, hostTimeZone: ctx.timeZone! },
        );
      }
    };

    app.ontoolinput = () => {
      if (disposed) return;
      setState((prev) => ({ ...prev, loadingFromHost: true, error: null }));
    };

    app.ontoolresult = (result) => {
      if (disposed) return;
      const sc = result?.structuredContent;
      if (isOpenMonitorPayload(sc)) {
        setState((prev) => ({
          ...prev,
          initialDashboard: sc.dashboard,
          initialPricing: sc.pricing,
          loadingFromHost: false,
          error: null,
        }));
      } else if (isDashboardPayload(sc)) {
        setState((prev) => ({
          ...prev,
          initialDashboard: sc,
          loadingFromHost: false,
          error: null,
        }));
      } else if (result?.isError) {
        setState((prev) => ({
          ...prev,
          loadingFromHost: false,
          error: "工具执行返回错误",
        }));
      } else {
        setState((prev) => ({ ...prev, loadingFromHost: false }));
      }
    };

    app.ontoolcancelled = () => {
      if (disposed) return;
      setState((prev) => ({ ...prev, loadingFromHost: false }));
    };

    app.onhostcontextchanged = (ctx) => {
      applyContext(ctx);
    };

    app
      .connect()
      .then(() => {
        if (disposed) return;
        const ctx = app.getHostContext();
        applyContext(ctx);
        setState((prev) => ({
          ...prev,
          connected: true,
          hostTimeZone: ctx?.timeZone || prev.hostTimeZone,
        }));
      })
      .catch((err) => {
        if (disposed) return;
        setState((prev) => ({
          ...prev,
          loadingFromHost: false,
          error: err instanceof Error ? err.message : String(err),
        }));
      });

    return () => {
      disposed = true;
    };
  }, []);

  const callTool = useCallback(
    async <T,>(name: string, args: Record<string, unknown> = {}): Promise<T> => {
      const app = appRef.current;
      if (!app) {
        throw new Error("MCP App 尚未连接");
      }
      const res = await app.callServerTool({ name, arguments: args });
      if (res.isError) {
        const msg =
          res.content?.find((c) => c.type === "text")?.text ||
          `调用 ${name} 失败`;
        throw new Error(msg);
      }
      return res.structuredContent as T;
    },
    [],
  );

  const openLink = useCallback(async (url: string): Promise<boolean> => {
    const app = appRef.current;
    if (!app) return false;
    try {
      const res = await app.openLink({ url });
      return !res?.isError;
    } catch {
      return false;
    }
  }, []);

  return {
    ...state,
    callTool,
    openLink,
  };
}
