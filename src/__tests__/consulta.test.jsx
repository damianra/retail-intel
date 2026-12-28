import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Consulta from '../pages/Consulta.jsx';

vi.mock('../lib/api.js', () => ({ postConsulta: vi.fn() }));
import { postConsulta } from '../lib/api.js';

beforeEach(() => vi.clearAllMocks());

describe('Consulta page', () => {
  it('submit disabled until prompt has text', async () => {
    render(<Consulta />);
    const btn = screen.getByRole('button', { name: /send/i });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'how is the dairy category trending?' },
    });
    expect(btn).toBeEnabled();
  });

  it('sends the prompt and renders route + classification tags', async () => {
    postConsulta.mockResolvedValue({
      response: 'Dairy grew 4% YoY.',
      ruta: 'CLOUD',
      classification: 'VERDE',
      motivo: 'generic market question',
      offline: false,
    });
    render(<Consulta />);
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'dairy trend?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() =>
      expect(screen.getByText('Dairy grew 4% YoY.')).toBeInTheDocument(),
    );
    expect(postConsulta).toHaveBeenCalledWith('dairy trend?');
    expect(screen.getByText('CLOUD')).toBeInTheDocument();
    expect(screen.getByText('VERDE')).toBeInTheDocument();
  });

  it('surfaces gateway errors', async () => {
    postConsulta.mockRejectedValue(new Error('gateway: 502'));
    render(<Consulta />);
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'q' },
    });
    fireEvent.click(screen.getByRole('button', { name: /send/i }));
    await waitFor(() =>
      expect(screen.getByText(/gateway: 502/)).toBeInTheDocument(),
    );
  });
});
