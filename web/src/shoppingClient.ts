import { formatApiError } from "./apiError";
import { apiUrl } from "./runtime";

export class RequestFailure extends Error { constructor(public status: number, message: string) { super(message); } }

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const token = localStorage.getItem("valuesee-token");
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(apiUrl(path), { ...init, headers });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new RequestFailure(response.status, formatApiError(body.detail, `请求失败（${response.status}）`));
  }
  return response.json();
}
const priceFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
export const money = (value?: number) => "¥" + priceFormat.format(value ?? 0);
export const date = (value?: string) =>
  value
    ? new Date(value).toLocaleDateString("zh-CN", {
        month: "short",
        day: "numeric",
      })
    : "未设置";
