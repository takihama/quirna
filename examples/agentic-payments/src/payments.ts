/**
 * The x402 side, split in two on purpose. `quote` is what the agent can do on
 * its own: ask for the resource and read the price. `pay` is the executor: it
 * holds the wallet and runs only after a human approved the quote.
 */
import { x402Client, x402HTTPClient } from "@x402/core/client";
import type { PaymentRequired } from "@x402/core/types";
import { ExactEvmScheme } from "@x402/evm/exact/client";
import { formatUnits } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { config } from "./config";

/** Base Sepolia by its CAIP-2 id. The only network this demo will pay on. */
const BASE_SEPOLIA = "eip155:84532";
/** Circle's test USDC on Base Sepolia: worthless by design. */
const TEST_USDC = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const USDC_DECIMALS = 6;

export type Quote = {
  /** The 402 narrowed to the single option a human will approve. */
  paymentRequired: PaymentRequired;
  amount: string;
  network: string;
  recipient: string;
};

/** No wallet here: reading a 402 needs no keys. */
const reader = new x402HTTPClient(new x402Client());

export async function quote(url: string): Promise<Quote> {
  const res = await fetch(url);
  if (res.status !== 402) {
    throw new Error(`expected 402 Payment Required from ${url}, got ${res.status}`);
  }
  const body = await res.json().catch(() => undefined);
  const required = reader.getPaymentRequiredResponse((name) => res.headers.get(name), body);
  const option = required.accepts.find(
    (a) => a.network === BASE_SEPOLIA && a.asset.toLowerCase() === TEST_USDC,
  );
  if (!option) throw new Error(`${url} does not accept test USDC on Base Sepolia`);
  return {
    paymentRequired: { ...required, accepts: [option] },
    amount: `${formatUnits(BigInt(option.amount), USDC_DECIMALS)} USDC`,
    network: "Base Sepolia",
    recipient: option.payTo,
  };
}

/**
 * Sign exactly the quote that was approved, not a fresh 402: if the price or
 * recipient changed since, the resource refuses this payment and nothing moves.
 */
export async function pay(
  url: string,
  paymentRequired: PaymentRequired,
): Promise<{ tx: string; body: string; contentType: string }> {
  const wallet = privateKeyToAccount(config.privateKey);
  const client = new x402HTTPClient(
    new x402Client().register(BASE_SEPOLIA, new ExactEvmScheme(wallet)),
  );
  const payload = await client.createPaymentPayload(paymentRequired);
  const res = await fetch(url, { headers: client.encodePaymentSignatureHeader(payload) });
  if (!res.ok) {
    let reason = `${res.status}`;
    try {
      const refused = client.getPaymentRequiredResponse(
        (name) => res.headers.get(name),
        await res.json(),
      );
      if (refused.error) reason = refused.error;
    } catch {}
    throw new Error(`resource refused the payment: ${reason}`);
  }
  const settled = client.getPaymentSettleResponse((name) => res.headers.get(name));
  return {
    tx: settled.transaction,
    body: await res.text(),
    contentType: res.headers.get("content-type") ?? "",
  };
}
