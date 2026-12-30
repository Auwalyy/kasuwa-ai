import { expect, test } from '@playwright/test';
import {
  customerWrites,
  emailedLink,
  openPage,
  register,
  uniqueEmail,
  watchForErrors,
} from './helpers.js';

test('two colleagues answer a customer together, live', async ({ page, browser }, info) => {
  const problems = watchForErrors(page);
  await register(page, 'Amina Bello', uniqueEmail('owner'));
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);

  const colleague = uniqueEmail('agent');
  await openPage(page, 'Team');
  await page.getByLabel('Email').fill(colleague);
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation created for ${colleague}.`)).toBeVisible();
  const invitation = await emailedLink(page, colleague, '/invite');
  const context = await browser.newContext();
  const agent = await context.newPage();
  await register(agent, 'Musa Ali', colleague);
  await agent.goto(invitation);
  await agent.getByRole('button', { name: 'Join Kano Textiles' }).click();
  await expect(agent).toHaveURL(/\/overview$/);

  // Waiting for the live connection makes the checks below prove it, not the 30-second polling.
  const live = page.waitForEvent('websocket').then((ws) => ws.waitForEvent('framereceived'));
  await openPage(page, 'Inbox');
  await expect(page.getByText('No conversations yet.')).toBeVisible();
  await expect(page.getByText('Simulate a customer')).toBeHidden();
  await live;
  await customerWrites(page, 'How much is the dress?');
  const row = page.getByRole('list', { name: 'Conversations' }).getByRole('link');
  await expect(row).toContainText('How much is the dress?', { timeout: 5_000 });
  await expect(row).toContainText('1 unread');
  await row.click();
  const messages = page.getByRole('region', { name: 'Messages' });
  await expect(messages).toContainText('How much is the dress?');

  const agentLive = agent.waitForEvent('websocket').then((ws) => ws.waitForEvent('framereceived'));
  await openPage(agent, 'Inbox');
  await agentLive;
  await agent.getByRole('list', { name: 'Conversations' }).getByRole('link').click();
  const agentMessages = agent.getByRole('region', { name: 'Messages' });

  await page.getByLabel('Message to the customer').fill('It is 15,000 naira.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(messages).toContainText('It is 15,000 naira.');
  await expect(page.getByLabel('Message to the customer')).toHaveValue('');
  await expect(agentMessages).toContainText('It is 15,000 naira.', { timeout: 5_000 });
  await expect(agent.getByLabel('Assigned to')).toContainText('Amina Bello');

  await page.getByRole('button', { name: 'Private note' }).click();
  await page.getByLabel('Note for your team').fill('Regular customer');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(agentMessages).toContainText('Private note', { timeout: 5_000 });
  await page.getByLabel('Assigned to').selectOption({ label: 'Musa Ali' });
  await expect(agentMessages).toContainText('assigned it to Musa Ali', { timeout: 5_000 });
  await customerWrites(agent, 'I will take two');
  await expect(messages).toContainText('I will take two', { timeout: 5_000 });
  await page.screenshot({ path: info.outputPath('conversation.png'), fullPage: true });

  await page.getByRole('button', { name: 'Mark as resolved' }).click();
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible();
  await expect(messages).toContainText('resolved the conversation');
  await expect(agent.getByRole('button', { name: 'Reopen' })).toBeVisible({ timeout: 5_000 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await context.close();
  expect(problems).toEqual([]);
});

test('saving a customer does not undo what they decided meanwhile', async ({ page }) => {
  await register(page, 'Amina Bello', uniqueEmail('customer'));
  await page.getByLabel('Business name').fill('Surulere Shoes');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await customerWrites(page, 'Hello');
  await openPage(page, 'Customers');
  await page.getByRole('link', { name: /Zainab Musa/ }).click();
  await page.getByLabel('Location (optional)').fill('Surulere');

  // The form is still open and has never heard of this.
  await customerWrites(page, 'STOP');
  await page.getByLabel('Phone (optional)').fill('0803 123 4567');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await expect(page.getByText('Customer saved.')).toBeVisible();
  await expect(page.getByLabel('Does not want automatic messages')).toBeChecked();
  await expect(page.getByLabel('Phone (optional)')).toHaveValue('+2348031234567');
  await page.reload();
  await expect(page.getByLabel('Location (optional)')).toHaveValue('Surulere');
  await expect(page.getByLabel('Does not want automatic messages')).toBeChecked();
});
