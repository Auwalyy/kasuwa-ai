import { expect, test, type Page } from '@playwright/test';
import { PAYSTACK_KEY } from '../apps/api/test/fake-pay.js';
import { customerWrites, openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);

test('an order is paid online, and only the provider can confirm it', async ({
  page,
  browser,
}, info) => {
  const problems = watchForErrors(page);
  const shot = (name: string, of = page) =>
    of.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  await register(page, 'Amina Bello', uniqueEmail('payments'));
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);

  await openPage(page, 'Integrations');
  const account = page.getByRole('region', { name: 'Paystack' });
  await account.getByLabel('Paystack secret key').fill('pk_test_public');
  await account.getByRole('button', { name: 'Connect Paystack' }).click();
  await expect(account.getByLabel('Paystack secret key')).toHaveAttribute('aria-invalid', 'true');
  await account.getByLabel('Paystack secret key').fill(PAYSTACK_KEY);
  await account.getByRole('button', { name: 'Connect Paystack' }).click();
  await expect(account.getByText('Test mode', { exact: true })).toBeVisible();
  await expect(account.getByLabel('Paystack webhook URL')).toHaveValue(/\/webhooks\/payments\//);
  await shot('accounts');
  await fits(page);

  await openPage(page, 'Products');
  await page.getByRole('link', { name: 'Add product' }).click();
  await page.getByLabel('Product name').fill('Ankara dress');
  await page.getByLabel('Price (NGN)').fill('15000');
  await page.getByLabel('In stock').fill('10');
  await page.getByRole('button', { name: 'Add product' }).click();
  await expect(page.getByRole('heading', { name: 'Ankara dress' })).toBeVisible();
  await openPage(page, 'Customers');
  await page.getByRole('link', { name: 'Add customer' }).click();
  await page.getByLabel('Name').fill('Zainab Musa');
  await page.getByRole('button', { name: 'Add customer' }).click();
  await page.getByRole('link', { name: 'New order' }).click();
  await page.getByRole('button', { name: /^Ankara dress/ }).click();
  await page.getByRole('button', { name: 'Create order' }).click();
  await expect(page.getByRole('heading', { name: 'Order #1' })).toBeVisible();
  await page.getByRole('button', { name: 'Create payment link' }).click();
  const url = await page.getByLabel('Payment link').inputValue();
  await shot('link');
  await fits(page);

  // The customer has no account here, and uses another browser.
  const visitor = await browser.newContext({ viewport: page.viewportSize() });
  const phone = await visitor.newPage();
  const phoneProblems = watchForErrors(phone);
  await phone.route('https://checkout.paystack.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Paystack</h1>' }),
  );
  await phone.goto(url);
  await expect(phone.getByRole('heading', { name: 'Order #1' })).toBeVisible();
  await expect(phone.getByText('Test mode: no money is moved.')).toBeVisible();
  await shot('pay', phone);
  await fits(phone);
  await phone.getByLabel('Email address').fill('zainab@example.com');
  await phone.getByRole('button', { name: /^Pay ₦15,000/ }).click();
  await expect(phone).toHaveURL(/^https:\/\/checkout\.paystack\.com\//);
  const reference = new URL(phone.url()).pathname.slice(1);

  // The address claims success, but nothing was paid.
  await phone.goto(`${url}?returned=1&status=success&reference=${reference}`);
  await expect(phone.getByText('Checking your payment with Paystack')).toBeVisible();
  await page.getByRole('button', { name: 'Check payment now' }).click();
  await expect(page.getByText('Paystack has not confirmed')).toBeVisible();

  const paid = await page.request.get(`http://localhost:4101/paid/${reference}`);
  expect(paid.status()).toBe(200);
  await expect(phone.getByText('Your payment is confirmed.')).toBeVisible({ timeout: 15_000 });
  await shot('paid', phone);
  expect(phoneProblems).toEqual([]);
  await visitor.close();

  await page.reload();
  await expect(page.getByText(/confirmed the payment/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check payment now' })).toBeHidden();
  await shot('order');
  await openPage(page, 'Overview');
  // Test payments are not income.
  await expect(
    page.locator('dl > div').filter({ has: page.getByText('Money received', { exact: true }) }),
  ).toContainText('₦0');
  await openPage(page, 'Orders');
  await page.getByRole('link', { name: 'Payments' }).click();
  await expect(page.getByRole('link', { name: /Order #1/ })).toContainText('Confirmed by Paystack');
  await expect(page.getByRole('link', { name: /Order #1/ })).toContainText('Test');
  await shot('payments');
  await fits(page);
  expect(problems.filter((p) => !p.includes('400'))).toEqual([]);
});

test('a follow-up is planned and finished in the inbox', async ({ page }, info) => {
  const problems = watchForErrors(page);
  await register(page, 'Amina Bello', uniqueEmail('follow-up'));
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await customerWrites(page, 'Please call me tomorrow');
  await openPage(page, 'Inbox');
  await page.getByRole('list', { name: 'Conversations' }).getByRole('link').click();
  await page.getByText('Follow-ups', { exact: true }).click();
  await page.getByLabel('What about?').fill('Call about the lace');
  await page.getByLabel('When?').fill('2020-01-01T10:00');
  await page.getByRole('button', { name: 'Remind the team' }).click();
  await expect(page.getByText('Choose a time in the next 90 days')).toBeVisible();
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  await page.getByLabel('When?').fill(`${tomorrow}T10:00`);
  await page.getByRole('button', { name: 'Remind the team' }).click();
  const item = page.getByRole('listitem').filter({ hasText: 'added by Amina Bello' });
  await expect(item).toContainText('Call about the lace');
  await page.screenshot({ path: info.outputPath('follow-up.png'), fullPage: true });
  await fits(page);
  await item.getByRole('button', { name: 'Done' }).click();
  await expect(item).toBeHidden();
  expect(problems.filter((p) => !p.includes('400'))).toEqual([]);
});
