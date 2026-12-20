import { healthPath, healthResponse } from "@systemarch/local-http";
import type { HealthResponse } from "@systemarch/local-http";

export async function fetchHealth(signal: AbortSignal): Promise<HealthResponse> {
  const response = await fetch(healthPath, {
    headers: { Accept: "application/json" },
    mode: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal,
  });

  if (response.status === 403) {
    throw new Error("Open SystemArch from the configured loopback address, then retry.");
  }
  if (!response.ok) {
    throw new Error("Start or restart the local API, then retry.");
  }

  const body: unknown = await response.json().catch(() => undefined);
  const result = healthResponse.safeParse(body);
  if (!result.success) {
    throw new Error("The API returned an unexpected response. Check the configured API port, then retry.");
  }

  return result.data;
}
