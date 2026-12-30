import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'correct horse battery';
export const uniqueEmail = (name: string) =>
  `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;

export async function emailedLink(page: Page, address: string, path: string): Promise<string> {
  let link: string | undefined;
  await expect(async () => {
    const res = await page.request.get(`http://localhost:4101/${encodeURIComponent(address)}`);
    link = (await res.text()).match(/http:\S+#token=\S+/)?.[0];
    expect(link).toContain(path);
  }).toPass({ timeout: 10_000 });
  return link ?? '';
}

export async function register(page: Page, name: string, email: string) {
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

export async function openPage(page: Page, name: string) {
  const menu = page.getByRole('button', { name: 'Open menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('navigation', { name: 'Workspace' }).getByRole('link', { name }).click();
}

/** Collects script errors. The 401 from the signed-out session check is expected. */
export function watchForErrors(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('401'))
      problems.push(message.text());
  });
  return problems;
}

/** Calls the API as the signed-in person, from inside the page. `path` follows the business. */
export async function callApi<T>(page: Page, path: string, body: object): Promise<T> {
  const businessId = /dashboard\/([a-f\d]{24})/.exec(page.url())?.[1];
  const { status, data } = await page.evaluate(
    async ({ path, body }) => {
      const session = (await (await fetch('/api/v1/auth/session')).json()) as {
        data: { csrfToken: string };
      };
      const response = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.data.csrfToken },
        body: JSON.stringify(body),
      });
      const answer = (await response.json()) as { data: unknown };
      return { status: response.status, data: answer.data };
    },
    { path: `/api/v1/businesses/${businessId}/${path}`, body },
  );
  expect([200, 201]).toContain(status);
  return data as T;
}

/** Plays the customer through the development simulator. */
export const customerWrites = (page: Page, text: string) =>
  callApi(page, 'simulated-messages', { phone: '08031234567', name: 'Zainab Musa', text });
