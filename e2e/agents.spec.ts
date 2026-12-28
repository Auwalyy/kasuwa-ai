import { expect, test, type Page } from '@playwright/test';
import { customerWrites, openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

const noOverflow = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

test('an agent is set up, tested, answers a customer and gets an order approved', async ({
  page,
}, info) => {
  const problems = watchForErrors(page);
  await register(page, 'Amina Bello', uniqueEmail('owner'));
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await openPage(page, 'Products');
  await page.getByRole('link', { name: 'Add product' }).click();
  await page.getByLabel('Product name').fill('Ankara dress');
  await page.getByLabel('Price (NGN)').fill('15000');
  await page.getByLabel('In stock').fill('10');
  await page.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByRole('heading', { name: 'Ankara dress' })).toBeVisible();

  await openPage(page, 'AI Agents');
  await page.getByLabel('Agent name').fill('Zara');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await expect(page.getByRole('heading', { name: 'Zara', exact: true })).toBeVisible();
  const activate = page.getByRole('button', { name: 'Activate agent' });
  await expect(activate).toBeDisabled();

  // The production build does not offer the simulator, so the channel is chosen through the API.
  await page.getByLabel('Instructions').fill('We deliver within Kano for NGN 1,500.');
  await page.getByLabel('WhatsApp').check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  await page.reload();
  await expect(page.getByLabel('Instructions')).toHaveValue(/NGN 1,500/);
  await expect(page.getByLabel('WhatsApp')).toBeChecked();
  await expect(page.getByLabel('Every order needs approval')).toBeChecked();
  const agentPath = `/api/v1/businesses/${page.url().split('/')[4]}/agents/${page.url().split('/')[6]}`;
  await page.evaluate(async (path) => {
    const session = (await (await fetch('/api/v1/auth/session')).json()) as {
      data: { csrfToken: string };
    };
    await fetch(path, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.data.csrfToken },
      body: JSON.stringify({ channels: ['simulator'] }),
    });
  }, agentPath);

  await page.getByLabel('Message as a customer').fill('How much is the dress?');
  await page.getByRole('button', { name: 'Send test' }).click();
  const chat = page.getByRole('list', { name: 'Chat' });
  await expect(chat).toContainText('Ankara dress costs NGN 15,000.');
  await expect(chat).toContainText('Used: Search products and prices');
  await activate.click();
  await expect(page.getByRole('button', { name: 'Pause agent' })).toBeVisible();
  await expect(page.getByText('Chat in the dashboard')).toBeVisible();
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('agent.png'), fullPage: true });

  const live = page.waitForEvent('websocket').then((ws) => ws.waitForEvent('framereceived'));
  await openPage(page, 'Inbox');
  await live;
  await customerWrites(page, 'How much is the dress?');
  await page.getByRole('list', { name: 'Conversations' }).getByRole('link').click();
  const messages = page.getByRole('region', { name: 'Messages' });
  await expect(messages).toContainText('Ankara dress costs NGN 15,000.', { timeout: 5_000 });
  await expect(messages).toContainText('Zara (AI)');

  await customerWrites(page, 'Yes, two please');
  const bar = page.getByRole('region', { name: 'AI agent' });
  await expect(bar).toContainText('Order: 2 x Ankara dress, NGN 30,000, to 1 Zoo Road', {
    timeout: 5_000,
  });
  await expect(messages).toContainText('The team will confirm your order.');
  await noOverflow(page);
  await page.screenshot({ path: info.outputPath('approval.png'), fullPage: true });
  await bar.getByRole('button', { name: 'Approve' }).click();
  await expect(messages).toContainText('Your order is confirmed.', { timeout: 5_000 });
  await expect(bar.getByRole('button', { name: 'Approve' })).toBeHidden();

  await bar.getByRole('button', { name: 'Pause AI' }).click();
  await expect(bar).toContainText('Your team answers.');
  await customerWrites(page, 'Are you there?');
  await expect(messages).toContainText('Are you there?', { timeout: 5_000 });
  await bar.getByRole('button', { name: 'Let AI answer' }).click();
  await expect(messages.getByText('Ankara dress costs NGN 15,000.')).toHaveCount(2, {
    timeout: 5_000,
  });

  await openPage(page, 'Orders');
  await expect(page.getByRole('main')).toContainText('Zainab Musa');
  expect(problems).toEqual([]);
});
