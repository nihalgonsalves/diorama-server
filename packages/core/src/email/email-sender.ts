export type Email = {
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
};

export type EmailOutcome = "accepted" | "undeliverable" | "try-later";

export type EmailSender = (email: Email) => Promise<EmailOutcome>;

export type EmailFrom = { name: string; address: string };
