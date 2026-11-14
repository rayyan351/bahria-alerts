export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  /** Resolves when the provider accepted the email. Throws otherwise. */
  send(email: Email): Promise<void>;
}

/** Sends through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email). */
export class ResendMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(email: Email): Promise<void> {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${this.apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: this.from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      const body = (await res.text()).slice(0, 300);
      throw new Error(`Resend rejected the email (${res.status}): ${body}`);
    }
  }
}

/** Prints emails instead of sending them. Used when no RESEND_API_KEY is set. */
export class ConsoleMailer implements Mailer {
  async send(email: Email): Promise<void> {
    console.log(`\n┌─ EMAIL (not sent: no RESEND_API_KEY) ─ to ${email.to}\n│ ${email.subject}\n├${"─".repeat(60)}\n${email.text.split("\n").map((l) => `│ ${l}`).join("\n")}\n└${"─".repeat(60)}\n`);
  }
}
