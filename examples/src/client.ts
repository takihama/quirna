import { Checkpoint } from "@checkpoint/sdk";
import { config } from "./config";

export const API = config.apiUrl;

export function checkpointClient(): Checkpoint {
  const apiKey = config.apiKey;
  if (!apiKey || apiKey.includes("…") || /[^\x21-\x7E]/.test(apiKey)) {
    console.error(
      "CHECKPOINT_API_KEY is missing",
    );
    process.exit(1);
  }
  return new Checkpoint({ apiKey, baseUrl: API });
}

export function staleKeyHint(err: unknown): never {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes("no default policy") || message === "unauthorized") {
    throw new Error(
      `${message}. Stale CHECKPOINT_API_KEY — re-bootstrap, then rerun without CHECKPOINT_API_KEY= on the command line.`,
    );
  }
  throw err instanceof Error ? err : new Error(message);
}
