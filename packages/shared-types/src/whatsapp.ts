export interface WhatsAppConnectionDto {
  /** `waiting_for_webhook`: the credentials work, but Meta has not confirmed the webhook yet. */
  status: 'waiting_for_webhook' | 'connected' | 'error';
  error: string | null;
  displayPhoneNumber: string;
  verifiedName: string | null;
  qualityRating: string | null;
  /** Meta's state of the number. Only `CONNECTED` numbers can send. */
  numberStatus: string | null;
  wabaId: string;
  phoneNumberId: string;
  /** Both have to be entered in the settings of the Meta app. */
  webhookUrl: string;
  verifyToken: string;
  lastWebhookAt: string | null;
}

export interface WhatsAppTemplateDto {
  name: string;
  language: string;
  /** With variables such as `{{1}}` or `{{name}}`. */
  text: string;
  variables: string[];
}
