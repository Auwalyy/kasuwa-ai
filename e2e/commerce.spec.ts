import { expect, test } from '@playwright/test';
import { openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

test('a retailer adds stock and a customer, sells, gets paid and refunds', async ({
  page,
}, info) => {
  const problems = watchForErrors(page);
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });

  await register(page, 'Amina Bello', uniqueEmail('retailer'));
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);

  await openPage(page, 'Products');
  await expect(page.getByText('No products yet.')).toBeVisible();
  await page.getByRole('link', { name: 'Add product' }).click();
  await page.getByLabel('Product name').fill('Ankara dress');
  await page.getByLabel('Price (NGN)').fill('fifteen');
  await page.getByLabel('In stock').fill('10');
  await page.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByText('Enter an amount, such as')).toBeVisible();
  await page.getByLabel('Price (NGN)').fill('15,000.50');
  await page.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByRole('heading', { name: 'Ankara dress' })).toBeVisible();
  await expect(page.getByText('₦15,000.50, 10 in stock')).toBeVisible();

  await page.getByRole('button', { name: 'Stock of Default' }).click();
  await page.getByLabel('Add or remove').fill('-3');
  await page.getByLabel('Reason').fill('Damaged');
  await page.getByRole('button', { name: 'Update stock' }).click();
  await expect(page.getByText('₦15,000.50, 7 in stock')).toBeVisible();
  await expect(page.getByText('Default: Damaged')).toBeVisible();
  await shot('product');

  await openPage(page, 'Products');
  await page.getByLabel('CSV file').setInputFiles({
    name: 'products.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('name,price,quantity\n"Bag, large",2500,4\nShoe,free,1\n'),
  });
  await expect(page.getByText('1 added, 1 skipped.')).toBeAttached();
  await expect(page.getByText('Bag, large')).toBeVisible();

  await openPage(page, 'Customers');
  await page.getByRole('link', { name: 'Add customer' }).click();
  await page.getByLabel('Name').fill('Zainab Musa');
  await page.getByLabel('Phone (optional)').fill('0803 123 4567');
  await page.getByRole('button', { name: 'Add customer' }).click();
  await expect(page.getByRole('heading', { name: 'Zainab Musa' })).toBeVisible();
  await expect(page.getByLabel('Phone (optional)')).toHaveValue('+2348031234567');
  await page.getByLabel('New note').fill('Prefers blue');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Prefers blue' })).toBeVisible();

  await page.getByRole('link', { name: 'New order' }).click();
  await expect(page.getByRole('heading', { name: 'New order' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Change' })).toBeVisible();
  await page.getByRole('button', { name: /^Ankara dress/ }).click();
  await page.getByLabel('Quantity').fill('8');
  await page.getByLabel('Delivery fee (optional)').fill('2000');
  await page.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByText('Only 7 of Ankara dress left in stock')).toBeVisible();
  await page.getByLabel('Quantity').fill('2');
  await expect(page.getByText('left in stock')).toBeHidden();
  await expect(page.getByText('₦32,001', { exact: true })).toBeVisible();
  await shot('new-order');
  await page.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();

  await page.getByRole('button', { name: 'Mark as paid' }).click();
  await expect(page.getByText('recorded payment: NGN 32,001, bank transfer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel order' })).toBeHidden();
  await shot('order');
  await openPage(page, 'Overview');
  await expect(page).toHaveURL(/\/overview$/);
  // Each figure is checked in its own card, because the order page shows the same total.
  const figure = (label: string) =>
    page.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) });
  await expect(figure('Revenue')).toContainText('₦32,001');
  await expect(figure('Orders')).toContainText('1');
  await expect(figure('Waiting for payment')).toContainText('0');
  await expect(page.getByText('recorded a payment')).toBeVisible();
  await shot('overview');

  await openPage(page, 'Orders');
  await page.getByRole('link', { name: /#1 Zainab Musa/ }).click();
  await page.getByRole('button', { name: 'Record refund' }).click();
  await page.getByLabel('Reason').fill('Wrong size');
  await page.getByRole('dialog').getByRole('button', { name: 'Record refund' }).click();
  await expect(page.getByText('recorded a refund: NGN 32,001, Wrong size')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel order' }).click();
  await page
    .getByRole('dialog', { name: /Cancel/ })
    .getByLabel('Reason')
    .fill('Refunded');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByText('cancelled the order: Refunded')).toBeVisible();

  await openPage(page, 'Overview');
  await expect(figure('Revenue')).toContainText('₦0');
  await openPage(page, 'Products');
  await expect(page.getByRole('link', { name: /Ankara dress/ })).toContainText('7 in stock');
  await shot('products');

  await openPage(page, 'Customers');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export' }).click();
  expect((await download).suggestedFilename()).toBe('customers.csv');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // The refused order is a 409 that the browser also reports.
  expect(problems.filter((p) => !p.includes('409'))).toEqual([]);
});
