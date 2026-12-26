import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'correct horse battery';
const uniqueEmail = (name: string) =>
  `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

async function emailedLink(page: Page, address: string, path: string): Promise<string> {
  let link: string | undefined;
  await expect(async () => {
    const res = await page.request.get(`http://localhost:4101/${encodeURIComponent(address)}`);
    link = (await res.text()).match(/http:\S+#token=\S+/)?.[0];
    expect(link).toContain(path);
  }).toPass({ timeout: 10_000 });
  return link ?? '';
}

async function register(page: Page, name: string, email: string) {
  await page.goto('/register');
  await page.getByLabel('Your name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await page.goto(await emailedLink(page, email, '/verify-email'));
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await expect(page).toHaveURL(/\/onboarding$/);
}

async function openPage(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name }).click();
}

test('an owner registers, creates a workspace and is joined by a colleague', async ({
  page,
  browser,
}, info) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    // The 401 from the signed-out session check is expected.
    if (message.type() === 'error' && !message.text().includes('401'))
      problems.push(message.text());
  });

  const owner = uniqueEmail('owner');
  await register(page, 'Amina Bello', owner);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByText('Enter at least 2 characters')).toBeVisible();
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Kano Textiles' })).toBeVisible();
  await expect(page.getByText('created the business')).toBeVisible();

  await openPage(page, 'Settings');
  await page.getByLabel('City (optional)').fill('Kano');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(page.getByText('Business details saved.')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('City (optional)')).toHaveValue('Kano');

  const colleague = uniqueEmail('colleague');
  await openPage(page, 'Team');
  await page.getByLabel('Email').fill(colleague);
  await page.getByLabel('Role', { exact: true }).selectOption('viewer');
  await page.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation created for ${colleague}.`)).toBeVisible();
  const invitation = await emailedLink(page, colleague, '/invite');

  const context = await browser.newContext();
  const guest = await context.newPage();
  await register(guest, 'Musa Ali', colleague);
  await guest.goto(invitation);
  await guest.getByRole('button', { name: 'Join Kano Textiles' }).click();
  await expect(guest).toHaveURL(/\/overview$/);
  await expect(guest.getByRole('heading', { name: 'Kano Textiles', exact: true })).toBeVisible();
  await openPage(guest, 'Settings');
  await expect(guest.getByText('Only owners and admins can change')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText(colleague)).toBeHidden();
  await guest.reload();
  await expect(guest.getByText('You do not have access to this business')).toBeVisible();
  await context.close();

  await page.screenshot({ path: info.outputPath('team.png'), fullPage: true });
  await openPage(page, 'Overview');
  await expect(page.getByText('removed a team member')).toBeVisible();
  await page.screenshot({ path: info.outputPath('overview.png'), fullPage: true });
  await page.getByRole('button', { name: 'Finish setup' }).click();
  await expect(page.getByText('Set up your workspace')).toBeHidden();
  expect(problems).toEqual([]);
});

test('passwords can be changed and reset, and sign-out ends the session', async ({ page }) => {
  const email = uniqueEmail('amina');
  await register(page, 'Amina Bello', email);
  await page.getByLabel('Business name').fill('Abuja Gadgets');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page.getByRole('heading', { name: 'Abuja Gadgets' })).toBeVisible();

  await openPage(page, 'Settings');
  await page.getByLabel('Current password').fill(PASSWORD);
  await page.getByLabel('New password').fill('a brand new password');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Password changed.')).toBeVisible();
  // Proves that the CSRF token was replaced together with the session.
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Profile saved.')).toBeVisible();

  const workspace = page.url();
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login\?next=/);

  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send link' }).click();
  await expect(page.getByText('works for one hour')).toBeVisible();
  await page.goto(await emailedLink(page, email, '/reset-password'));
  await page.getByLabel('New password').fill('yet another password');
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();

  await page.goto(workspace);
  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('a brand new password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Email or password is incorrect')).toBeVisible();
  await page.getByLabel('Password').fill('yet another password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(workspace);
});

test('login never redirects to another site', async ({ page }) => {
  const email = uniqueEmail('redirect');
  await register(page, 'Amina Bello', email);
  await page.context().clearCookies();
  await page.goto('/login?next=//evil.example');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/localhost:3100\/onboarding$/);
});

for (const path of ['/', '/pricing', '/login', '/register']) {
  test(`${path} fits the screen without sideways scrolling`, async ({ page }, info) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath('page.png'), fullPage: true });
  });
}
