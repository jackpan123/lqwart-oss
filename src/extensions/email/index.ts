import { Resend } from 'resend';

/** An outgoing message: `html`, `text`, or both (text is the plain-text alternative). */
export interface EmailMessage {
  to: string | string[];
  subject: string;
  from?: string;
  html?: string;
  text?: string;
  replyTo?: string;
}

export interface EmailSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  provider: string;
}

export interface EmailSender {
  readonly name: string;
  sendEmail(message: EmailMessage): Promise<EmailSendResult>;
}

/** Resend (https://resend.com). Errors are returned, never thrown. */
export class ResendSender implements EmailSender {
  readonly name = 'resend';
  private readonly client: Resend;

  constructor(private readonly options: { apiKey: string; defaultFrom?: string }) {
    this.client = new Resend(options.apiKey);
  }

  async sendEmail(message: EmailMessage): Promise<EmailSendResult> {
    try {
      const { data, error } = await this.client.emails.send({
        from: message.from || this.options.defaultFrom || '',
        to: Array.isArray(message.to) ? message.to : [message.to],
        subject: message.subject,
        ...(message.html ? { html: message.html, ...(message.text ? { text: message.text } : {}) } : { text: message.text ?? '' }),
        ...(message.replyTo ? { replyTo: message.replyTo } : {}),
      });
      if (error) return { success: false, error: error.message, provider: this.name };
      return { success: true, messageId: data?.id, provider: this.name };
    } catch (e) {
      return { success: false, error: e instanceof Error ? e.message : String(e), provider: this.name };
    }
  }
}

/** Used when no provider is configured: every send fails with a clear reason. */
export class UnconfiguredSender implements EmailSender {
  readonly name = 'none';
  async sendEmail(): Promise<EmailSendResult> {
    return { success: false, error: 'No email provider configured (set resend_api_key)', provider: this.name };
  }
}
