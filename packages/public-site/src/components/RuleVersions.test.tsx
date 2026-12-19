import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { CurrentVersion, VersionsTable } from './RuleVersions';
import { translations } from '../i18n';
import type { CatalogVersion } from '../lib/api';

const t = translations.nl;
const CURRENT: CatalogVersion = {
  nummer: '2026.2',
  huidig: true,
  datum: '2026-12-19',
  toelichting: 'De regels voor 2026.',
  voorbeeld: false,
};
const EXAMPLE: CatalogVersion = {
  nummer: '2026.1',
  huidig: false,
  datum: '2026-12-18',
  toelichting: 'Geen bijdrage Zvw.',
  voorbeeld: true,
};

describe('VersionsTable', () => {
  it('lists every version with its date, notes and marks', () => {
    render(<VersionsTable t={t} versies={[CURRENT, EXAMPLE]} />);

    expect(screen.getByRole('heading', { name: 'Versies (2)' })).toBeInTheDocument();
    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.textContent)
    ).toEqual([
      '2026.2 Huidige versie2026-12-19De regels voor 2026.',
      '2026.1 Voorbeeld2026-12-18Geen bijdrage Zvw.',
    ]);
  });

  it('gives a current version that is an example both marks', () => {
    render(<VersionsTable t={t} versies={[{ ...CURRENT, voorbeeld: true }]} />);

    const row = within(screen.getByRole('rowheader'));
    expect(row.getByText('Huidige versie')).toBeInTheDocument();
    expect(row.getByText('Voorbeeld')).toBeInTheDocument();
  });

  it('shows an em dash for a missing date and missing notes', () => {
    render(<VersionsTable t={t} versies={[{ ...CURRENT, datum: null, toelichting: null }]} />);

    expect(screen.getAllByRole('cell', { name: '—' })).toHaveLength(2);
  });

  it('marks the notes as Dutch on the English page', () => {
    render(<VersionsTable t={translations.en} versies={[CURRENT]} />);

    expect(screen.getByText('Current version')).toBeInTheDocument();
    expect(screen.getByText('De regels voor 2026.')).toHaveAttribute('lang', 'nl');
  });
});

describe('CurrentVersion', () => {
  it('names the number and date of the current version', () => {
    const { container } = render(<CurrentVersion t={t} versies={[EXAMPLE, CURRENT]} />);

    expect(container).toHaveTextContent('Versie 2026.2·2026-12-19');
    expect(container).not.toHaveTextContent('Voorbeeld');
  });

  it('says so when the current version is an example', () => {
    render(<CurrentVersion t={t} versies={[{ ...CURRENT, datum: null, voorbeeld: true }]} />);

    expect(screen.getByText('Voorbeeld')).toBeInTheDocument();
  });

  it.each([undefined, [EXAMPLE]])('renders nothing without a current version', (versies) => {
    const { container } = render(<CurrentVersion t={t} versies={versies} />);

    expect(container).toBeEmptyDOMElement();
  });
});
