import { expect, test, type Page } from '@playwright/test';
import { customerWrites, openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

test.setTimeout(90_000);

test('an order goes from the conversation through a deposit and delivery to a return', async ({
  page,
}, info) => {
  const problems = watchForErrors(page);
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  const badge = (text: string) => page.getByText(text, { exact: true }).first();
  await register(page, 'Amina Bello', uniqueEmail('fulfilment'));
  await page.getByLabel('Business name').fill('Lekki Threads');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await expect(page.getByText('Nothing is waiting.')).toBeVisible();

  await openPage(page, 'Products');
  await page.getByRole('link', { name: 'Add product' }).click();
  await page.getByLabel('Product name').fill('Ankara dress');
  await page.getByLabel('Price (NGN)').fill('15000');
  await page.getByLabel('In stock').fill('10');
  await page.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByRole('heading', { name: 'Ankara dress' })).toBeVisible();

  await customerWrites(page, 'Two dresses please');
  await openPage(page, 'Inbox');
  await page
    .getByRole('list', { name: 'Conversations' })
    .getByRole('link', { name: /Zainab Musa/ })
    .click();
  await page.getByRole('link', { name: 'New order' }).click();
  await page.getByRole('button', { name: /^Ankara dress/ }).click();
  await page.getByLabel(/^Quantity/).fill('2');
  await page.getByLabel('Delivery address (optional)').fill('5 Admiralty Way, Lekki');
  await page.getByLabel('Received by (optional)').fill('Tunde');
  await page.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'this conversation' })).toBeVisible();

  // The delivery fee is agreed later.
  await page.getByRole('button', { name: 'Change delivery' }).click();
  await page.getByLabel('Delivery fee (NGN)').fill('2500');
  await page.getByRole('dialog').getByRole('button', { name: 'Change delivery' }).click();
  await expect(page.getByText('₦32,500').first()).toBeVisible();

  await page.getByLabel('Amount (NGN)').first().fill('40000');
  await expect(page.getByText('Enter an amount up to ₦32,500')).toBeVisible();
  await page.getByLabel('Amount (NGN)').first().fill('10000');
  await page.getByLabel('Reference (optional)').fill('GTB-1');
  await page.getByRole('button', { name: 'Record part payment' }).click();
  await expect(badge('Part paid')).toBeVisible();
  await expect(page.getByText('Still to pay')).toBeVisible();
  // The same receipt again.
  await page.getByLabel('Reference (optional)').fill('GTB-1');
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(page.getByText(/already recorded for order #1/)).toBeVisible();
  await shot('deposit');
  await fits(page);
  await page.getByLabel('Reference (optional)').fill('GTB-2');
  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(badge('Paid')).toBeVisible();

  await openPage(page, 'Overview');
  await page.getByRole('link', { name: /^Paid, to be packed/ }).click();
  await expect(page).toHaveURL(/view=to_pack$/);
  await page.getByRole('link', { name: /#1 Zainab Musa/ }).click();
  await page.getByRole('button', { name: 'Start packing' }).click();
  await expect(badge('Packing')).toBeVisible();
  await page.getByRole('button', { name: 'Mark as shipped' }).click();
  await page.getByLabel('Courier or rider (optional)').fill('GIG');
  await page.getByLabel('Tracking number (optional)').fill('GIG-77');
  await shot('ship');
  await page.getByRole('dialog').getByRole('button', { name: 'Mark as shipped' }).click();
  await expect(page.getByText('GIG-77').first()).toBeVisible();
  await page.getByRole('button', { name: 'Delivery failed' }).click();
  await page.getByRole('dialog').getByLabel('Reason').fill('Nobody at home');
  await page.getByRole('dialog').getByRole('button', { name: 'Delivery failed' }).click();
  await expect(page.getByRole('button', { name: 'Goods are back' })).toBeVisible();
  await page.getByRole('button', { name: 'Mark as delivered' }).click();
  await expect(badge('Delivered')).toBeVisible();

  await page.getByRole('button', { name: 'Record return' }).click();
  await page.getByLabel('Ankara dress (up to 2)').fill('1');
  await page.getByRole('dialog').getByLabel('Reason').fill('Too small');
  await page.getByRole('dialog').getByRole('button', { name: 'Record return' }).click();
  await expect(page.getByText(/1 came back/)).toBeVisible();
  await page.getByRole('button', { name: 'Record refund' }).click();
  await page.getByRole('dialog').getByLabel('Amount (NGN)').fill('15000');
  await page.getByRole('dialog').getByLabel('Reason').fill('Returned dress');
  await page.getByRole('dialog').getByRole('button', { name: 'Record refund' }).click();
  await expect(page.getByText('-₦15,000')).toBeVisible();
  await shot('order');
  await fits(page);

  await openPage(page, 'Products');
  await expect(page.getByText('9 in stock')).toBeVisible();
  await page.getByRole('button', { name: 'Check stock records' }).click();
  await expect(page.getByText('Every quantity matches its history.')).toBeVisible();
  await openPage(page, 'Overview');
  await expect(page.getByText('₦17,500')).toBeVisible();
  await shot('overview');
  await fits(page);
  // The receipt that was refused on purpose.
  expect(problems).toEqual([expect.stringContaining('409')]);
});
