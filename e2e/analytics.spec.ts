import type { ReportDto } from '@kasuwa/shared-types';
import { expect, test, type Page } from '@playwright/test';
import { callApi, openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

test('analytics show real orders, and no figure that has no record', async ({ page }, info) => {
  const problems = watchForErrors(page);
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  const figure = (label: string) =>
    page.locator('dl > div').filter({ has: page.getByText(label, { exact: true }) });
  await register(page, 'Amina Bello', uniqueEmail('analytics'));
  await page.getByLabel('Business name').fill('Yaba Styles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);

  await openPage(page, 'Analytics');
  await expect(page.getByText('No order was fully paid in this period.')).toBeVisible();
  await expect(figure('Revenue')).toContainText('₦0');
  await expect(figure('Average order')).toContainText('-');
  await shot('empty');

  const product = await callApi<{ variants: { id: string }[] }>(page, 'products', {
    name: 'Ankara dress',
    category: 'Dresses',
    variants: [{ name: 'Blue / M', sku: 'ANK-M', price: 1_500_000, quantity: 10 }],
  });
  const variantId = product.variants[0]?.id;
  await callApi(page, 'simulated-messages', {
    phone: '08031234567',
    name: 'Zainab Musa',
    text: 'Two dresses please',
  });
  const order = async (quantity: number) => {
    const customer = await callApi<{ id: string }>(page, 'customers', { name: 'Tunde' });
    return callApi<{ id: string }>(page, 'orders', {
      idempotencyKey: crypto.randomUUID(),
      customerId: customer.id,
      items: [{ variantId, quantity }],
    });
  };
  const paid = await order(2);
  await callApi(page, `orders/${paid.id}/payment`, { method: 'bank_transfer' });
  await order(1);

  await page.reload();
  await expect(figure('Revenue')).toContainText('₦30,000');
  await expect(figure('Still to be paid')).toContainText('₦15,000');
  await expect(page.locator('dl > div').filter({ hasText: 'Bank transfer' })).toContainText(
    '1 payment',
  );
  await expect(page.getByRole('row', { name: /^Ankara dress/ })).toContainText('2');
  await expect(page.getByRole('row', { name: /^Simulator/ })).toContainText('0 (0%)');
  await expect(page.getByRole('listitem').filter({ hasText: 'Customers wrote' })).toContainText(
    '1 100%',
  );
  await page.getByLabel('Period').selectOption('Last 90 days');
  await expect(page.getByText('₦0 in the 90 days before')).toBeVisible();
  await fits(page);
  await shot('real');

  // How the chart draws many days. Only the days are replaced, in this browser.
  await page.route('**/reports?days=30', async (route) => {
    const response = await route.fetch();
    const answer = (await response.json()) as { data: ReportDto };
    answer.data.daily = answer.data.daily.map((d, i) => ({
      ...d,
      revenue: i % 4 === 0 ? 0 : i * 700_000,
      paidOrders: i % 4 === 0 ? 0 : i,
    }));
    await route.fulfill({ response, json: answer });
  });
  await page.reload();
  const chart = page.getByRole('group', { name: /Revenue per day/ });
  await chart.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(chart.getByRole('status')).toContainText('27 orders paid');
  await expect(chart.getByRole('status')).toContainText('₦189,000');
  await fits(page);
  await shot('chart');
  await page.getByText('Show as a table').click();
  await expect(page.getByRole('row', { name: /₦189,000/ })).toBeVisible();
  expect(problems).toEqual([]);
});
