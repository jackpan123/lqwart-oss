import { ResendSender, UnconfiguredSender, type EmailSender } from '@/extensions/email';
import { getAllConfigs, type Configs } from '@/shared/models/config';

/** Email sender for the current settings (Resend when `resend_api_key` is set). */
export async function getEmailService(configs?: Configs): Promise<EmailSender> {
  const settings = configs ?? (await getAllConfigs());
  return settings.resend_api_key
    ? new ResendSender({ apiKey: settings.resend_api_key, defaultFrom: settings.resend_sender_email })
    : new UnconfiguredSender();
}
