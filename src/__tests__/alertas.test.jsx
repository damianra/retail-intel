import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Alertas from '../pages/Alertas.jsx';

vi.mock('../lib/api.js', () => ({ getAlertas: vi.fn() }));
import { getAlertas } from '../lib/api.js';

const DATA = {
  tipos: [
    { tipo: 'QUIEBRE', severidad: 'ALTA', n: 40, ultima: '2026-11-25' },
    { tipo: 'DEAD_STOCK', severidad: 'BAJA', n: 12, ultima: '2026-11-25' },
  ],
  items: [
    {
      id: 1,
      tipo: 'QUIEBRE',
      severidad: 'ALTA',
      mensaje: 'sin stock hace 3 dias',
      leida: 0,
      fecha: '2026-11-25T00:00:00',
      producto_id: 5,
      sku: 'MR00001',
      producto: 'Leche entera 1L',
    },
    {
      id: 2,
      tipo: 'DEAD_STOCK',
      severidad: 'BAJA',
      mensaje: 'sin ventas 90d',
      leida: 1,
      fecha: '2026-11-24T00:00:00',
      producto_id: 9,
      sku: 'MR00009',
      producto: 'Arroz 5kg',
    },
  ],
};

beforeEach(() => vi.clearAllMocks());

describe('Alertas page', () => {
  it('renders the feed with severity badges and unread flag', async () => {
    getAlertas.mockResolvedValue(DATA);
    render(<Alertas />);
    await waitFor(() =>
      expect(screen.getByText(/Leche entera 1L/)).toBeInTheDocument(),
    );
    expect(screen.getAllByText('QUIEBRE').length).toBeGreaterThan(0);
    expect(screen.getByText('unread')).toBeInTheDocument();
    expect(screen.getByText('sin stock hace 3 dias')).toBeInTheDocument();
  });

  it('tipo chip toggles the filter and refetches', async () => {
    getAlertas.mockResolvedValue(DATA);
    render(<Alertas />);
    await waitFor(() =>
      expect(screen.getByText(/Leche entera 1L/)).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: /QUIEBRE/ }));
    await waitFor(() =>
      expect(getAlertas).toHaveBeenCalledWith(
        expect.objectContaining({ tipo: 'QUIEBRE' }),
      ),
    );
  });

  it('shows EmptyState with no matching alerts', async () => {
    getAlertas.mockResolvedValue({ tipos: [], items: [] });
    render(<Alertas />);
    await waitFor(() =>
      expect(screen.getByText('No alerts')).toBeInTheDocument(),
    );
  });
});
