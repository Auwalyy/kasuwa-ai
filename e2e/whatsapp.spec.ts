import { expect, test, type APIRequestContext } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { APP_SECRET, WABA, textMessage, incoming, webhook } from '../apps/api/test/fake-graph.js';
import { openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

/** Plays Meta. The address is the public one, so this also proves the way through the web app. */
async function deliver(request: APIRequestContext, url: string, body: object, secret = APP_SECRET) {
  const data = JSON.stringify(body);
  const signature = createHmac('sha256', secret).update(data).digest('hex');
  const res = await request.post(url, {
    data,
    headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': `sha256=${signature}` },
  });
  return res.status();
}

test('connects WhatsApp, and answers a customer', async ({ page, request }, info) => {
  const problems = watchForErrors(page);
  await register(page, 'Amina Bello', uniqueEmail('whatsapp'));
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);

  const number = `9${Date.now()}${Math.floor(Math.random() * 1e3)}`;
  await openPage(page, 'Integrations');
  await page.getByRole('button', { name: 'Connect WhatsApp' }).click();
  await expect(page.getByText('Paste the whole token')).toBeVisible();
  await page.getByLabel('WhatsApp Business Account ID').fill(WABA);
  await page.getByLabel('Phone number ID').fill(number);
  await page.getByLabel('Access token').fill(`EAA-e2e-token-for-${number}`);
  await page.getByLabel('App secret').fill(APP_SECRET);
  await page.getByRole('button', { name: 'Connect WhatsApp' }).click();
  await expect(page.getByText('Waiting for the webhook')).toBeVisible();
  await page.screenshot({ path: info.outputPath('waiting.png'), fullPage: true });

  await page.getByLabel('Two-step verification PIN').fill('123456');
  await page.getByRole('button', { name: 'Register number' }).click();
  await expect(page.getByLabel('Two-step verification PIN')).toBeHidden();

  const url = await page.getByLabel('Callback URL').inputValue();
  const token = await page.getByLabel('Verify token').inputValue();
  const confirmed = await request.get(url, {
    params: { 'hub.mode': 'subscribe', 'hub.challenge': '42', 'hub.verify_token': token },
  });
  expect(await confirmed.text()).toBe('42');
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('connected.png'), fullPage: true });

  // Meta delivers late sometimes. This message is so old that only templates are allowed.
  const forNumber = (body: { entry: { changes: { value: object }[] }[] }) => {
    const value = body.entry[0]?.changes[0]?.value ?? {};
    return webhook({ ...value, metadata: { phone_number_id: number } }, WABA, number);
  };
  const timestamp = String(Math.floor(Date.now() / 1000) - 25 * 3600);
  const old = forNumber(textMessage('Is my order ready?', { timestamp }));
  expect(await deliver(request, url, old, 'e'.repeat(32))).toBe(403);
  expect(await deliver(request, url, old)).toBe(200);
  await openPage(page, 'Inbox');
  await page.getByRole('list', { name: 'Conversations' }).getByRole('link').click();
  await expect(page.getByLabel('Message to the customer')).toBeHidden();
  await page.getByLabel('Template').selectOption('order_ready/en');
  await page.getByLabel('Text for {{1}}').fill('Zainab');
  await expect(page.getByRole('button', { name: 'Send template' })).toBeDisabled();
  await page.getByLabel('Text for {{2}}').fill('#7');
  await page.screenshot({ path: info.outputPath('template.png'), fullPage: true });
  await page.getByRole('button', { name: 'Send template' }).click();
  const messages = page.getByRole('region', { name: 'Messages' });
  await expect(messages).toContainText('Hello Zainab, your order #7 is ready.');
  await expect(messages).toContainText(', sent');

  const image = { id: '555', mime_type: 'image/png', caption: 'This one' };
  expect(await deliver(request, url, forNumber(incoming({ type: 'image', image })))).toBe(200);
  await expect(messages).toContainText('[Image] This one', { timeout: 5_000 });
  await messages.getByRole('button', { name: 'Show image' }).click();
  await expect(messages.getByAltText('Sent by the customer')).toHaveJSProperty('naturalWidth', 1);

  await page.getByLabel('Message to the customer').fill('Yes, we have it.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(messages).toContainText('Yes, we have it.');
  await page.screenshot({ path: info.outputPath('conversation.png'), fullPage: true });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  await openPage(page, 'Integrations');
  await page.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();
  await expect(page.getByRole('button', { name: 'Connect WhatsApp' })).toBeVisible();
  expect(problems).toEqual([]);
});
