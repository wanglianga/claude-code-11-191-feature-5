import { useCallback, useEffect, useState } from "react";
import { QUESTION_ORDER, type QuestionKey } from "../data/lessons";
import { loadReceipt } from "../lib/practice";
import { wbMetrics } from "../lib/metrics";
import { useStoreTick } from "../lib/useStoreTick";

export interface RouteState {
  key: QuestionKey | null;
  measure: boolean;
  /** ?timed=1：限时练习（12 秒，从确认开始计时） */
  timed: boolean;
}

function parseKey(value: string | null): QuestionKey | null {
  if (value && (QUESTION_ORDER as readonly string[]).includes(value)) return value as QuestionKey;
  return null;
}

function normalizeSearch(search: string): string {
  if (!search.includes("timed=")) return search;
  const params = new URLSearchParams(search);
  const raw = (params.get("timed") ?? "").trim().toLowerCase();
  params.set("timed", raw === "0" || raw === "false" || raw === "off" ? "0" : "1");
  const s = params.toString();
  return s ? "?" + s : "";
}

export function parseRoute(search: string): RouteState {
  const params = new URLSearchParams(search);
  const rawTimed = (params.get("timed") ?? "").trim().toLowerCase();
  return {
    key: parseKey(params.get("key")),
    measure: params.has("measure"),
    timed: params.has("timed") && rawTimed !== "0" && rawTimed !== "false" && rawTimed !== "off",
  };
}

/** 轻量 query 路由：?key=A19|B19|A7（可选 &timed=1 / &measure=1）；目录/题号入口为同页 pushState。 */
export function useRoute(): { route: RouteState; go: (key: QuestionKey | null, opts?: { timed?: boolean }) => void } {
  const [route, setRoute] = useState<RouteState>(() => parseRoute(window.location.search));

  useEffect(() => {
    const onPop = () => setRoute(parseRoute(window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = useCallback((key: QuestionKey | null, opts?: { timed?: boolean }) => {
    const url = new URL(window.location.href);
    if (key) url.searchParams.set("key", key);
    else url.searchParams.delete("key");
    if (opts?.timed !== undefined) {
      if (opts.timed) url.searchParams.set("timed", "1");
      else url.searchParams.delete("timed");
    }
    window.history.pushState({}, "", normalizeSearch(url.search));
    wbMetrics.mark("nav:go:" + (key ?? "home") + (opts?.timed ? ":timed" : ""));
    setRoute(parseRoute(normalizeSearch(url.search)));
  }, []);

  return { route, go };
}

/** 已交回执的题号集合（供顶部导航显示状态点）。 */
export function useReceiptKeys(): Set<QuestionKey> {
  useStoreTick();
  const out = new Set<QuestionKey>();
  for (const key of QUESTION_ORDER) if (loadReceipt(key)) out.add(key);
  return out;
}
