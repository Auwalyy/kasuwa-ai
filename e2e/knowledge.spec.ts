import { expect, test } from '@playwright/test';
import { openPage, register, uniqueEmail, watchForErrors } from './helpers.js';

test('documents are added, searched, given to an agent and deleted', async ({ page }, info) => {
  const problems = watchForErrors(page);
  await register(page, 'Amina Bello', uniqueEmail('owner'));
  await page.getByLabel('Business name').fill('Kano Textiles');
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/overview$/);

  await openPage(page, 'Knowledge Base');
  await expect(page.getByText('No documents yet.')).toBeVisible();
  const file = page.getByLabel('Document');
  const upload = (name: string, content: string) =>
    file.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(content) });
  await upload('photo.png', 'not a document');
  await expect(page.getByRole('alert').filter({ hasText: 'Choose a PDF' })).toBeVisible();
  await upload('Returns policy.txt', 'Customers may return unworn dresses within seven days.');
  await expect(page.getByText('Returns policy was added.')).toBeVisible();
  await page.getByLabel('Title').fill('Delivery');
  await page.getByLabel('Text', { exact: true }).fill('Delivery inside Kano costs NGN 1,500.');
  await page.getByRole('button', { name: 'Add text' }).click();
  await expect(page.getByText('Ready')).toHaveCount(2, { timeout: 10_000 });

  await page.getByLabel('Question').fill('Can I return a dress?');
  await page.getByRole('button', { name: 'Search' }).click();
  const passages = page.getByRole('list', { name: 'Passages' });
  await expect(passages).toContainText('within seven days');
  await expect(passages).not.toContainText('NGN 1,500');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
  await page.screenshot({ path: info.outputPath('knowledge.png'), fullPage: true });

  await openPage(page, 'AI Agents');
  await page.getByLabel('Agent name').fill('Zara');
  await page.getByRole('button', { name: 'Create agent' }).click();
  await page.getByLabel('Returns policy').check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('button', { name: 'Save settings' })).toBeDisabled();
  await page.reload();
  await expect(page.getByLabel('Returns policy')).toBeChecked();
  await expect(page.getByLabel('Delivery')).not.toBeChecked();

  await openPage(page, 'Knowledge Base');
  await page.getByRole('link', { name: /Returns policy/ }).click();
  // The list has a field with the same label.
  await expect(page.getByRole('heading', { name: 'Returns policy' })).toBeVisible();
  await page.getByLabel('Text', { exact: true }).fill('Dresses can be exchanged, not returned.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Ready')).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/knowledge$/);
  await expect(page.getByRole('link', { name: /Returns policy/ })).toBeHidden();
  expect(problems.filter((p) => !p.includes('400'))).toEqual([]);
});
