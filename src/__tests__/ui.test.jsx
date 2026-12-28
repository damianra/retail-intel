import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { EmptyState, FormShell } from '../components/ui.jsx';

describe('ui kit', () => {
  it('EmptyState renders an informative fallback', () => {
    render(<EmptyState title="No data" message="Nothing persisted yet" />);
    expect(screen.getByText('No data')).toBeInTheDocument();
    expect(screen.getByText('Nothing persisted yet')).toBeInTheDocument();
  });

  it('FormShell keeps submit disabled by default and gates onSubmit', () => {
    const onSubmit = vi.fn();
    render(
      <FormShell title="form" onSubmit={onSubmit}>
        <input name="x" />
      </FormShell>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    fireEvent.submit(button.closest('form'));
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('FormShell enables submit when caller allows it', () => {
    const onSubmit = vi.fn();
    render(
      <FormShell title="form" onSubmit={onSubmit} disabled={false}>
        <input name="x" />
      </FormShell>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeEnabled();
    fireEvent.submit(button.closest('form'));
    expect(onSubmit).toHaveBeenCalledOnce();
  });
});
