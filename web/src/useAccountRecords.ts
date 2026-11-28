import { useCallback, useEffect, useRef, useState } from "react";
import { request, RequestFailure } from "./shoppingClient";

const tokenKey = "valuesee-token";
const expiredKey = "valuesee-session-expired";

export function useShoppingSession() {
  const [token, setToken] = useState(() => localStorage.getItem(tokenKey));
  useEffect(() => {
    function sync(event?: StorageEvent) {
      if (event && event.key !== null && event.key !== tokenKey) return;
      const current = localStorage.getItem(tokenKey);
      if (current) sessionStorage.removeItem(expiredKey);
      setToken(current);
    }
    window.addEventListener("storage", sync);
    sync();
    return () => window.removeEventListener("storage", sync);
  }, []);
  const expire = useCallback((rejected: string) => {
    if (localStorage.getItem(tokenKey) === rejected) {
      sessionStorage.setItem(expiredKey, "1");
      localStorage.removeItem(tokenKey);
      localStorage.removeItem("valuesee-account-name");
    }
    setToken(localStorage.getItem(tokenKey));
  }, []);
  return { token, expired: !token && sessionStorage.getItem(expiredKey) === "1", expire };
}

type Source = { path: string; label: string; read: (signal: AbortSignal) => Promise<() => void> };
type Status = "ready" | "login" | "error";

async function readPage<R>(page: string, signal: AbortSignal) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) cancel();
  signal.addEventListener("abort", cancel, { once: true });
  const timer = window.setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), 30_000);
  try {
    return await request<R>(page, { signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}

export function accountRecord<T>(path: string, label: string, apply: (data: T) => void): Source {
  async function read(signal: AbortSignal) {
    const url = "/api/v1/shopping/" + path;
    let data: T = await readPage<T>(url, signal);
    const size = path === "saved" ? 200 : path === "notifications" ? 100 : 0;
    if (size && Array.isArray(data) && data.length === size) {
      const identity = (row: { saved_id?: string; notification_id?: string }) => row.saved_id ?? row.notification_id;
      const unique = new Map(data.map(row => [identity(row), row]));
      for (let offset = size; ; offset += size) {
        const next = await readPage<typeof data>(url + "?offset=" + offset, signal);
        const previousSize = unique.size;
        for (const row of next) unique.set(identity(row), row);
        if (next.length < size || unique.size === previousSize) break;
      }
      data = Array.from(unique.values()) as T;
    }
    return () => apply(data);
  }
  return { path, label, read };
}

function failureReason(error: unknown) {
  if (error instanceof RequestFailure) {
    if (error.status === 403) return "没有读取权限";
    if (error.status === 429) return "请求过于频繁，请稍后重试";
    if (error.status >= 500) return "服务暂时不可用";
  }
  if (error instanceof DOMException && error.name === "TimeoutError") return "读取超时";
  if (error instanceof TypeError || !navigator.onLine) return "网络连接失败";
  return "读取失败";
}

export function useAccountRecords(sources: Source[], session: ReturnType<typeof useShoppingSession>) {
  const { token, expired, expire } = session;
  const sourceRef = useRef(sources);
  sourceRef.current = sources;
  const active = useRef<AbortController | null>(null);
  const loginRequired = useRef(expired);
  const [recordsError, setRecordsError] = useState("");
  const [libraryStatus, setStatus] = useState<Record<string, Status>>({});

  const refreshRecords = useCallback(async () => {
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const records = sourceRef.current;
    const isCurrent = () => !controller.signal.aborted && localStorage.getItem(tokenKey) === token;
    const markLogin = () => setStatus(Object.fromEntries(records.map(({ path }) => [path, "login" as const])));
    const failures = new Map<string, string>();

    async function load(record: Source) {
      try {
        const apply = await record.read(controller.signal);
        if (!isCurrent()) return;
        apply();
        setStatus(old => old[record.path] === "ready" ? old : { ...old, [record.path]: "ready" });
      } catch (error) {
        if (!isCurrent()) return;
        if (error instanceof RequestFailure && error.status === 401) {
          loginRequired.current = true;
          controller.abort();
          markLogin();
          setRecordsError("");
          if (token) expire(token);
          return;
        }
        failures.set(record.label, failureReason(error));
        setStatus(old => old[record.path] === "ready" ? old : { ...old, [record.path]: "error" });
      }
    }

    try {
      if (loginRequired.current) { markLogin(); return; }
      // The first record also checks the session. Local development supports anonymous shopping records.
      await load(records[0]);
      let next = 1;
      async function worker() {
        while (isCurrent() && next < records.length) await load(records[next++]);
      }
      await Promise.all([worker(), worker(), worker()]);
      if (!isCurrent()) return;
      const reasons = new Set(failures.values());
      if (!failures.size) setRecordsError("");
      else if (failures.size === records.length) {
        setRecordsError("账户记录加载失败。" + (reasons.size === 1 ? [...reasons][0] + "。" : "请稍后重试。"));
      } else {
        const groups = [...reasons].map(reason => records.filter(r => failures.get(r.label) === reason).map(r => r.label).join("、") + "：" + reason);
        setRecordsError(groups.join("；") + "。");
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  }, [token, expire]);

  useEffect(() => {
    void refreshRecords();
    const timer = window.setInterval(() => {
      if (!document.hidden && !active.current && !loginRequired.current) void refreshRecords();
    }, 30_000);
    return () => { window.clearInterval(timer); active.current?.abort(); };
  }, [refreshRecords]);

  return { libraryStatus, recordsError, refreshRecords };
}
