import { Injectable, Logger } from "@nestjs/common";

export type SmsSendResult = { providerMessageId: string };

export interface SmsProvider {
  isEnabled: boolean;
  send(phone: string, message: string): Promise<SmsSendResult>;
}

@Injectable()
export class TermiiSmsProvider implements SmsProvider {
  private readonly logger = new Logger(TermiiSmsProvider.name);

  get isEnabled(): boolean {
    return Boolean(process.env.TERMII_API_KEY);
  }

  async send(phone: string, message: string): Promise<SmsSendResult> {
    const apiKey = process.env.TERMII_API_KEY;
    if (!apiKey) throw new Error("TERMII_API_KEY is required.");
    const response = await fetch("https://v3.api.termii.com/api/sms/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        to: phone,
        from: process.env.TERMII_SENDER_ID ?? "SchoolsHub",
        sms: message,
        type: "plain",
        channel: "generic",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) {
      const detail = await response.text();
      this.logger.error(`Termii SMS rejected with HTTP ${response.status}`);
      throw new Error(`Termii SMS failed: ${detail.slice(0, 500)}`);
    }
    const body = (await response.json()) as {
      message_id?: string;
      message?: string;
      balance?: number;
    };
    const providerMessageId =
      typeof body.message_id === "string" && body.message_id
        ? body.message_id
        : typeof body.message === "string"
          ? body.message
          : cryptoRandomId();
    return { providerMessageId };
  }
}

function cryptoRandomId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}`;
}
