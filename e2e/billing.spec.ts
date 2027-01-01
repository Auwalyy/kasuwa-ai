import { expect, test, type Page } from '@playwright/test';
import { codeAt, currentStep } from '../apps/api/src/utils/totp.js';
import { PASSWORD, openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
const openWorkspace = async (page: Page, name: string, email: string) => {
  await register(page, 'Amina Bello', email);
  await page.getByLabel('Business name').fill(name);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);
};
const panel = (page: Page, name: string) =>
  page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('an owner pays for a plan, and only Paystack can confirm it', async ({ page }, info) => {
  const problems = watchForErrors(page);
  const shot = (name: string) =>
    page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  await page.route('https://checkout.paystack.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Paystack</h1>' }),
  );
  await openWorkspace(page, 'Kano Textiles', uniqueEmail('billing'));
  await openPage(page, 'Billing');
  await expect(page.getByText(/You are trying the Growth plan for free until/)).toBeVisible();
  await expect(page.getByText('1 of 6')).toBeVisible();
  const address = page.url();
  await shot('trial');
  await fits(page);

  await page.getByRole('radio', { name: /^Enterprise/ }).check();
  await expect(page.getByText(/We agree on the Enterprise plan/)).toBeVisible();
  await page.getByRole('radio', { name: /^Growth/ }).check();
  await expect(page.getByText(/It follows the time that you already have/)).toBeVisible();
  await page.getByRole('radio', { name: /^Business/ }).check();
  await page.getByLabel('Pay for').selectOption('3');
  await expect(page.getByText(/It starts at once/)).toBeVisible();
  await expect(page.getByText('Test mode: no money is moved.')).toBeVisible();
  await shot('choice');
  await fits(page);
  await page.getByRole('button', { name: 'Pay ₦225,000 with Paystack' }).click();
  await expect(page).toHaveURL(/^https:\/\/checkout\.paystack\.com\//);
  const reference = page.url().split('/').at(-1) ?? '';

  // Coming back proves nothing.
  const invoice = reference.replace('kasuwa-plan-', '');
  await page.goto(`${address}?invoice=${invoice}`);
  await expect(page.getByText(/has not confirmed your payment yet/)).toBeVisible();
  await expect(page.getByText(/You are trying the Growth plan/)).toBeVisible();
  await page.request.get(`http://localhost:4101/paid/${reference}`);
  // The page asks again every 5 seconds.
  await expect(page.getByText('Thank you. Paystack confirmed your payment.')).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(/You have the Business plan. It is paid until/)).toBeVisible();
  await expect(panel(page, 'Invoices').getByText('Business, 3 months')).toBeVisible();
  await shot('active');

  await page.getByRole('button', { name: 'Cancel plan' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel plan' }).click();
  await expect(page.getByText(/You cancelled, so it ends then/)).toBeVisible();
  await page.getByRole('button', { name: 'Keep my plan' }).click();
  await expect(page.getByRole('button', { name: 'Cancel plan' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('staff help a business, and the owner sees it', async ({ page, browser }, info) => {
  test.slow();
  const problems = watchForErrors(page);
  const ownerEmail = uniqueEmail('merchant');
  const name = `Shop ${ownerEmail.split('@')[0]}`;
  await openWorkspace(page, name, ownerEmail);
  const workspace = page.url();

  // Nobody can find the administration without access.
  await page.goto('/admin');
  await expect(page.getByText(/not found|does not exist/i).first()).toBeVisible();
  await page.goto(workspace);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await openPage(page, 'Settings');
  await page.getByRole('button', { name: 'Allow for 24 hours' }).click();
  await expect(page.getByText(/Our support can see technical details until/)).toBeVisible();

  const context = await browser.newContext({ viewport: page.viewportSize() });
  const staff = await context.newPage();
  const staffProblems = watchForErrors(staff);
  const shot = (file: string) =>
    staff.screenshot({ path: info.outputPath(`${file}.png`), fullPage: true });
  const staffEmail = uniqueEmail('staff');
  await register(staff, 'Musa Staff', staffEmail);
  await staff.request.get(`http://localhost:4101/staff/${encodeURIComponent(staffEmail)}`);
  await staff.goto('/admin');
  await expect(staff.getByText(/opens only with two-step sign-in/)).toBeVisible();
  await staff.getByRole('button', { name: 'Set up' }).click();
  await staff.getByRole('dialog').getByLabel('Your password').fill(PASSWORD);
  await staff.getByRole('dialog').getByRole('button', { name: 'Set up' }).click();
  const key = (await staff.getByTestId('two-factor-key').innerText()).replaceAll(' ', '');
  await staff.getByLabel(/^2\. Enter the 6 digits/).fill(codeAt(key, currentStep()));
  await staff.getByRole('button', { name: 'Turn on' }).click();
  await staff.getByRole('button', { name: 'I have saved them' }).click();
  await expect(staff.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(staff.getByText('Knowledge search')).toBeVisible();
  await shot('overview');
  await fits(staff);

  const nav = staff.getByRole('navigation', { name: 'Administration' });
  for (const area of ['Invoices', 'Users', 'Plans', 'Settings', 'Log']) {
    await nav.getByRole('link', { name: area }).click();
    await expect(staff.getByRole('heading', { level: 1, name: area })).toBeVisible();
    await expect(staff.locator('.animate-pulse')).toHaveCount(0);
    await shot(area.toLowerCase());
    await fits(staff);
  }
  await nav.getByRole('link', { name: 'Plans' }).click();
  await panel(staff, 'Starter').getByRole('button', { name: 'Change' }).click();
  await expect(staff.getByRole('dialog').getByLabel('Price per month in naira')).toBeVisible();
  await shot('plan');
  await staff.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  await nav.getByRole('link', { name: 'Businesses' }).click();
  await staff.getByLabel(/^Search by name/).fill(ownerEmail);
  await staff.getByRole('link', { name }).click();
  await expect(staff.getByRole('heading', { name })).toBeVisible();

  await staff.getByRole('button', { name: 'Give time' }).click();
  const dialog = staff.getByRole('dialog');
  await dialog.getByLabel('Plan').selectOption('Business');
  await dialog.getByLabel('Amount received in naira').fill('75000');
  await dialog.getByLabel('Reason').fill('Paid by bank transfer');
  await dialog.getByRole('button', { name: 'Give time' }).click();
  await expect(staff.getByText('Business, 1 month')).toBeVisible();

  await staff.getByRole('button', { name: 'See details' }).click();
  await staff.getByRole('dialog').getByLabel('Reason').fill('Asked by phone');
  await staff.getByRole('dialog').getByRole('button', { name: 'See details' }).click();
  await expect(staff.getByText(/support\.viewed, Musa Staff/)).toBeVisible();
  await shot('business');
  await fits(staff);

  await page.goto(workspace);
  await expect(page.getByText(/\(KASUWA AI\) looked at technical details/)).toBeVisible();
  await staff.getByRole('button', { name: 'Suspend' }).click();
  await staff.getByRole('dialog').getByLabel('Reason').fill('Reported for fraud');
  await staff.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
  await expect(staff.getByText(/Reported for fraud/)).toBeVisible();
  await page.goto('/dashboard');
  await expect(
    page.getByText(`${name} is suspended at the moment.`, { exact: false }),
  ).toBeVisible();

  // Results that arrive late must not close a dialog that was opened meanwhile.
  await staff.route(/platform\/users\?.*search=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await staff.goto('/admin/users');
  await staff.getByLabel(/^Search by name/).fill(ownerEmail);
  const person = staff.getByRole('listitem').filter({ hasText: ownerEmail });
  const results = staff.waitForResponse(/platform\/users\?.*search=/);
  await person.getByRole('button', { name: 'Disable' }).click();
  await results;
  await staff.getByRole('dialog').getByLabel('Reason').fill('Reported for fraud');
  await staff.getByRole('dialog').getByRole('button', { name: 'Disable' }).click();
  await expect(person.getByText('Disabled', { exact: true })).toBeVisible();
  await page.goto('/login');
  await page.getByLabel('Email').fill(ownerEmail);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('This account is disabled')).toBeVisible();
  // The page does ask for things that this person may not have.
  expect(problems.filter((p) => !/40[34]/.test(p))).toEqual([]);
  expect(staffProblems).toEqual([]);
  await context.close();
});
