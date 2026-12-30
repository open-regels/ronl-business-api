// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import CrmCard from './CrmCard';

describe('CrmCard', () => {
  it('shows the CRM with its own preview and links to its address, with the user filled in', () => {
    const { container } = render(<CrmCard url="https://crm.example.org" />);

    expect(screen.getByRole('heading', { name: 'CRM' })).toBeInTheDocument();
    expect(container.querySelector('.pv-crm')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'CRM openen' })).toHaveAttribute(
      'href',
      'https://crm.example.org/?login_hint=test-caseworker-flevoland'
    );
  });
});
