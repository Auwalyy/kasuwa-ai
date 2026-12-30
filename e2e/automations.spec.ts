import { expect, test, type Page } from '@playwright/test';
import { customerWrites, openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

test.setTimeout(90_000);

test('an automation thanks a customer for paying, and another gives the team a task', async ({
  page,
}, info) => {
  const problems = watchForErrors(page);
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  await register(page, 'Amina Bello', uniqueEmail('automations'));
  await page.getByLabel('Business name').fill('Lekki Threads');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);

  await openPage(page, 'Automations');
  await expect(page.getByText('No automations yet.')).toBeVisible();
  await shot('ideas');
  await fits(page);
  await page.getByRole('link', { name: /^Thank customers for paying/ }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill('Thanks for order {{order_nr}}');
  await page.getByRole('button', { name: 'Create automation' }).click();
  await expect(page.getByText('{{order_nr}} is not available for this trigger')).toBeVisible();
  await page.getByRole('textbox', { name: 'Message' }).fill('Thanks for order');
  await page.getByRole('button', { name: 'Order number' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'Thanks for order {{order_number}}',
  );
  await page.getByRole('button', { name: 'Create automation' }).click();
  await expect(page.getByText('It does nothing until you activate it.')).toBeVisible();
  await page.getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByText('Active', { exact: true })).toBeVisible();

  // One made from scratch, with a condition and two actions.
  await openPage(page, 'Automations');
  await page.getByRole('link', { name: 'New automation' }).click();
  await page.getByLabel('Name').fill('Big orders');
  await page.getByRole('button', { name: 'Add condition' }).click();
  const condition = page.getByRole('group', { name: 'Condition 1' });
  await condition.getByLabel('If').selectOption('orderTotal');
  await condition.getByLabel('Amount (NGN)').fill('20,000');
  await page.getByRole('textbox', { name: 'Notification' }).fill('Big order {{order_number}}');
  await page.getByRole('button', { name: 'Add action' }).click();
  const second = page.getByRole('group', { name: 'Action 2' });
  await second.getByLabel('Action 2').selectOption('create_task');
  await second.getByRole('textbox', { name: 'Task' }).fill('Pack {{order_number}} with care');
  await shot('editor');
  await fits(page);
  await page.getByRole('button', { name: 'Create automation' }).click();
  await page.getByRole('button', { name: 'Activate' }).click();
  await expect(page.getByText('Active', { exact: true })).toBeVisible();

  await openPage(page, 'Products');
  await page.getByRole('link', { name: 'Add product' }).click();
  await page.getByLabel('Product name').fill('Ankara dress');
  await page.getByLabel('Price (NGN)').fill('15000');
  await page.getByLabel('In stock').fill('10');
  await page.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByRole('heading', { name: 'Ankara dress' })).toBeVisible();
  await customerWrites(page, 'Two dresses please');
  await openPage(page, 'Customers');
  await page.getByRole('link', { name: /Zainab Musa/ }).click();
  await page.getByRole('link', { name: 'New order' }).click();
  await page.getByRole('button', { name: /^Ankara dress/ }).click();
  await page.getByLabel(/^Quantity/).fill('2');
  await page.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(page.getByText('recorded payment')).toBeVisible();

  await openPage(page, 'Inbox');
  await page
    .getByRole('list', { name: 'Conversations' })
    .getByRole('link', { name: /Zainab Musa/ })
    .click();
  await expect(page.getByText('Thanks for order #1').last()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/\(automation\)/)).toBeVisible();
  await shot('inbox');

  await openPage(page, 'Overview');
  await expect(page.getByRole('link', { name: 'Pack #1 with care' })).toBeVisible();
  await shot('overview');
  await fits(page);
  await page.getByRole('button', { name: 'Done: Pack #1 with care' }).click();
  await expect(page.getByText('No open tasks.')).toBeVisible();

  await page.reload();
  await expect(page.getByText('No open tasks.')).toBeVisible();
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: /^Notifications 1 unread/ }).click();
  await expect(page.getByRole('link', { name: 'Big order #1' })).toBeVisible();
  await shot('notifications');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();

  await page.goto(page.url().replace(/overview$/, 'automations'));
  await page.getByRole('link', { name: /^Big orders/ }).click();
  await expect(page.getByText('Created a task: Pack #1 with care')).toBeVisible();
  await shot('history');
  await fits(page);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});
