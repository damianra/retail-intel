import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import Reglas from '../pages/Reglas.jsx';

vi.mock('../lib/api.js', () => ({
  getReglas: vi.fn(),
  postRegla: vi.fn(),
  postReglaTransicion: vi.fn(),
}));
import { getReglas, postRegla, postReglaTransicion } from '../lib/api.js';

const PROPUESTA = {
  id: 7,
  slug: 'buffer-feriados',
  version: 2,
  estado: 'propuesta',
  origen: 'manual',
  descripcion: 'Raise perishable buffer to 10d before holidays',
  formula: 'buffer = lead + 3d',
  evidencia: { quiebres_post_feriado: 7 },
  created_at: '2026-12-28T00:00:00Z',
  aprobada_por: null,
};

const ADMIN = { id: 3, rol: 'ADMIN' };
const BUYER = { id: 5, rol: 'BUYER' };

beforeEach(() => {
  vi.resetAllMocks();
  getReglas.mockResolvedValue({ items: [PROPUESTA] });
  postReglaTransicion.mockResolvedValue({ doc: 'created', indexed: true });
});

describe('Reglas page (SPEC-09/11 approval UX)', () => {
  it('lists proposals with version + estado chips', async () => {
    render(<Reglas usuario={ADMIN} />);
    expect(await screen.findByText('buffer-feriados')).toBeInTheDocument();
    expect(screen.getByText('v2')).toBeInTheDocument();
    // 'propuesta' matches the filter chip and the row's estado badge
    expect(screen.getAllByText('propuesta').length).toBeGreaterThanOrEqual(2);
    expect(getReglas).toHaveBeenCalledWith('propuesta');
  });

  it('ADMIN sees approve/reject and approve hits the transition endpoint', async () => {
    render(<Reglas usuario={ADMIN} />);
    const btn = await screen.findByRole('button', { name: /approve/i });
    fireEvent.click(btn);
    await waitFor(() =>
      expect(postReglaTransicion).toHaveBeenCalledWith(7, 'aprobar'),
    );
    await screen.findByText(/doc materialized/);
  });

  it('BUYER gets no approve buttons + a hint about the required role', async () => {
    render(<Reglas usuario={BUYER} />);
    await screen.findByText('buffer-feriados');
    expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
    expect(
      screen.getByText(/requires the APROBADOR or ADMIN role/),
    ).toBeInTheDocument();
  });

  it('proposal form gates on valid slug + description then posts', async () => {
    render(<Reglas usuario={BUYER} />);
    fireEvent.click(await screen.findByText('propose rule'));
    const submit = screen.getByRole('button', { name: 'Submit proposal' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('slug-kebab-case'), {
      target: { value: 'mi-regla' },
    });
    fireEvent.change(screen.getByPlaceholderText(/Rule description/), {
      target: { value: 'a well-described rule' },
    });
    expect(submit).toBeEnabled();
    postRegla.mockResolvedValue({ id: 9, estado: 'propuesta' });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(postRegla).toHaveBeenCalledWith({
        slug: 'mi-regla',
        descripcion: 'a well-described rule',
        formula: undefined,
      }),
    );
  });

  it('empty state when no proposals exist', async () => {
    getReglas.mockResolvedValue({ items: [] });
    render(<Reglas usuario={ADMIN} />);
    expect(await screen.findByText('No propuesta rules')).toBeInTheDocument();
  });
});
