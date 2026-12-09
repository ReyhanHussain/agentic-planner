export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T = any>(
  path: string,
  body?: unknown,
  method?: string,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: method || (body ? "POST" : "GET"),
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Orbit-Request": "1" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error || "Something went wrong. Please try again.",
    );
  return data;
}
export async function apiStream<T = any>(
  path: string,
  body: unknown,
  handlers: {
    onDelta?: (text: string) => void;
  } = {},
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      "X-Orbit-Request": "1",
    },
    body: JSON.stringify(body),
  });
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok || !contentType.includes("text/event-stream")) {
    const data = await response.json();
    if (!response.ok)
      throw new ApiError(
        response.status,
        data.error || "Something went wrong. Please try again.",
      );
    return data as T;
  }
  const reader = response.body?.getReader();
  if (!reader) throw new ApiError(500, "Streaming response is unavailable.");
  const decoder = new TextDecoder();
  let buffer = "";
  let donePayload: T | undefined;
  const processEvent = (rawEvent: string) => {
    const lines = rawEvent.split("\n");
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith("event:")) eventName = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trimStart());
    }
    if (!dataLines.length) return;
    const payload = JSON.parse(dataLines.join("\n"));
    if (eventName === "delta" && typeof payload.text === "string") {
      handlers.onDelta?.(payload.text);
    } else if (eventName === "done") {
      donePayload = payload as T;
    } else if (eventName === "error") {
      throw new ApiError(
        payload.status || 500,
        payload.error || "Something went wrong. Please try again.",
      );
    }
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) !== -1) {
      const chunk = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (chunk.trim()) processEvent(chunk);
    }
  }
  if (buffer.trim()) processEvent(buffer);
  if (donePayload === undefined)
    throw new ApiError(500, "Stream ended without a final response.");
  return donePayload;
}
