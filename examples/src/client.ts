import { Quirna } from "@quirna/sdk";
import { config } from "./config";

export const API = config.apiUrl;

export function quirnaClient(): Quirna {
  const apiKey = config.apiKey;
  if (!apiKey || apiKey.includes("…") || /[^\x21-\x7E]/.test(apiKey)) {
    console.error(
      "QUIRNA_API_KEY is missing",
    );
    process.exit(1);
  }
  return new Quirna({ apiKey, baseUrl: API });
}

export function staleKeyHint(err: unknown): never {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("no default policy") || message === "unauthorized") {
    throw new Error(
      `${message}. Stale QUIRNA_API_KEY — re-bootstrap, then rerun without QUIRNA_API_KEY= on the command line.`,
    );
  }
  throw err instanceof Error ? err : new Error(message);
}
