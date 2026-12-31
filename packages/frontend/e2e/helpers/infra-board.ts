import { expect, type Locator, type Page } from '@playwright/test';

/** The Infra-board's shell: its tabs and the sections of Beheer. */
export type InfraTab = 'Mijn taken' | 'Mijn projecten' | 'Projectenoverzicht' | 'Beheer';

export const infraTabs = (page: Page): Locator => page.locator('.ib-tabs button');

export async function openInfraTab(page: Page, tab: InfraTab): Promise<void> {
  await infraTabs(page).filter({ hasText: tab }).click();
}

/** A section's button on Beheer's start page: in the list, or in a panel of its own. */
export const beheerItem = (page: Page, label: string): Locator =>
  page
    .locator('.ib-manage')
    .getByRole('button', { name: label, exact: true })
    .or(page.locator('.ib-manage').getByRole('button', { name: `${label} openen`, exact: true }));

/** Opens a section of Beheer, from anywhere on the board. */
export async function openBeheer(page: Page, label: string): Promise<void> {
  await openInfraTab(page, 'Beheer');
  await beheerItem(page, label).click();
}

/** Opens a phase's own page from the open Faseladder. */
export async function openPhaseFromFaseladder(page: Page, code: string): Promise<void> {
  await page
    .locator('.pb-faseladder-table')
    .getByRole('button', { name: `${code} ·` })
    .click();
  await expect(page.locator('.pb-h1 .pb-phase-chip')).toHaveText(code);
}
