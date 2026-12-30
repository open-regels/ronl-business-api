import { expect, test } from '@playwright/test';

test('app loads at / and renders LoginChoice with no console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  await page.goto('/');

  await expect(page.getByRole('heading', { name: 'Beschikbare borden' })).toBeVisible();
  // The CRM is optional: ACC has it, PROD does not. The title counts its card.
  const crm = await page.getByRole('link', { name: 'CRM openen' }).count();
  await expect(
    page.getByRole('heading', {
      name: `${crm ? 'Vijf' : 'Vier'} borden voor het werk van de provincie.`,
    })
  ).toBeVisible();

  expect(consoleErrors).toEqual([]);
});
