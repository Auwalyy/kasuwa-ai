import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { codeAt, currentStep } from '../apps/api/src/utils/totp.js';
import { PASSWORD, openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

const fits = async (page: Page) =>
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
const signIn = async (page: Page, email: string) => {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
};
const confirm = async (page: Page, button: string) => {
  await page.getByRole('button', { name: button }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Your password').fill(PASSWORD);
  await dialog.getByRole('button', { name: button }).click();
};

test('two-step sign-in protects an account, and a recovery code replaces the phone', async ({
  page,
}, info) => {
  const problems = watchForErrors(page);
  const email = uniqueEmail('two-step');
  await register(page, 'Amina Bello', email);
  await page.getByLabel('Business name').fill('Safe Shop');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await openPage(page, 'Settings');
  await confirm(page, 'Set up');
  const key = (await page.getByTestId('two-factor-key').innerText()).replaceAll(' ', '');
  await expect(page.getByRole('img', { name: 'Code for your app' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('setup.png'), fullPage: true });
  await fits(page);
  await page.getByLabel(/^2\. Enter the 6 digits/).fill(codeAt(key, currentStep()));
  await page.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText(/Save these recovery codes now/)).toBeVisible();
  const recovery = await page.getByText(/^[A-Z2-7]{4}(-[A-Z2-7]{4}){3}$/).allInnerTexts();
  expect(recovery).toHaveLength(10);
  await page.screenshot({ path: info.outputPath('codes.png'), fullPage: true });
  await page.getByRole('button', { name: 'I have saved them' }).click();
  await expect(page.getByText(/You have 10 recovery codes left/)).toBeVisible();
  await expect(page.getByText('Two-step sign-in turned on')).toBeVisible();

  await page.context().clearCookies();
  await page.goto('/login');
  await signIn(page, email);
  const code = page.getByLabel('Code from your authenticator app');
  await expect(code).toBeFocused();
  await page.screenshot({ path: info.outputPath('login.png'), fullPage: true });
  await code.fill('000 000');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText(/This code is not correct/)).toBeVisible();
  await code.fill(recovery[0] ?? '');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  // The refused attempts show up as failed requests.
  expect(problems.filter((p) => !/40[03]/.test(p))).toEqual([]);
});

test('an owner takes the data along, changes their mind about deleting, and leaves', async ({
  page,
}, info) => {
  const problems = watchForErrors(page);
  await register(page, 'Amina Bello', uniqueEmail('leaving'));
  await page.getByLabel('Business name').fill('Closing Shop');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);
  await openPage(page, 'Settings');

  const downloading = page.waitForEvent('download');
  await confirm(page, 'Download everything');
  const file = await (await downloading).path();
  expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({
    business: { name: 'Closing Shop' },
    customers: [],
  });

  await page.getByLabel('Delete messages after').selectOption('12 months');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Delete messages after')).toHaveValue('12');

  await confirm(page, 'Delete business');
  await expect(page.getByText(/Closing Shop and all its data will be deleted on/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('settings.png'), fullPage: true });
  await fits(page);
  await page.getByRole('button', { name: 'Keep the business' }).click();
  await expect(page.getByText(/will be deleted on/)).toBeHidden();

  await confirm(page, 'Delete my account');
  await expect(page.getByText(/You are the only owner of Closing Shop/)).toBeVisible();
  expect(problems.filter((p) => !/409/.test(p))).toEqual([]);
});
