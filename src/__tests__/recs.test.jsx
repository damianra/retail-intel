import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import RecsPanel from '../components/RecsPanel.jsx';

vi.mock('../lib/api.js', () => ({
  getRecomendaciones: vi.fn(),
  postFeedback: vi.fn(),
}));
import { getRecomendaciones, postFeedback } from '../lib/api.js';

const REC = {
  id: 1,
  corrida_id: 9,
  tipo: 'quiebre_recurrente',
  entidad_tipo: 'producto',
  entidad_id: 42,
  severidad: 'rojo',
  titulo: 'Coca Cola 1.5L — 3 stockouts in 90d',
  evidencia: { episodios: 3, dias_oos_total: 12 },
  accion: 'Raise buffer stock',
  impacto_estimado: { ventas_en_riesgo: 4200 },
  confianza: 0.71,
  reglas_aplicadas: [],
  narrativa_md: 'First paragraph.\n\nSecond paragraph with [playbooks-quiebres §2].',
  created_at: '2026-12-28',
  votos_utiles: 0,
  votos_no_utiles: 0,
  mi_voto: null,
};

beforeEach(() => {
  getRecomendaciones.mockResolvedValue({
    corrida_id: 9,
    llm: true,
    total: 1,
    items: [REC],
  });
});

describe('RecsPanel', () => {
  it('renders cards with severity, narrative, action and impact', async () => {
    render(<RecsPanel />);
    await waitFor(() =>
      expect(
        screen.getByText('Coca Cola 1.5L — 3 stockouts in 90d'),
      ).toBeInTheDocument(),
    );
    expect(screen.getAllByText('red').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('First paragraph.')).toBeInTheDocument();
    expect(screen.getByText('Raise buffer stock')).toBeInTheDocument();
    expect(screen.getByText('confidence 71%')).toBeInTheDocument();
    expect(
      screen.queryByText('Generated without LLM'),
    ).not.toBeInTheDocument();
  });

  it('shows the no-LLM badge when the corrida ran without LLM', async () => {
    getRecomendaciones.mockResolvedValue({
      corrida_id: 9,
      llm: false,
      total: 1,
      items: [REC],
    });
    render(<RecsPanel />);
    await waitFor(() =>
      expect(screen.getByText('Generated without LLM')).toBeInTheDocument(),
    );
  });

  it('expands and collapses evidence', async () => {
    render(<RecsPanel />);
    await waitFor(() => screen.getByText('Evidence'));
    expect(screen.queryByText(/"episodios"/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Evidence'));
    expect(screen.getByText(/"episodios": 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Evidence'));
    expect(screen.queryByText(/"episodios"/)).not.toBeInTheDocument();
  });

  it('posts a thumbs vote and reflects the returned state', async () => {
    postFeedback.mockResolvedValue({
      feedback: { util: true },
      mi_voto: true,
      votos_utiles: 1,
      votos_no_utiles: 0,
    });
    render(<RecsPanel />);
    await waitFor(() => screen.getByTitle('Useful'));
    fireEvent.click(screen.getByTitle('Useful'));
    await waitFor(() =>
      expect(postFeedback).toHaveBeenCalledWith(1, {
        util: true,
        comentario: null,
      }),
    );
    await waitFor(() =>
      expect(screen.getByTitle('Useful')).toHaveAttribute(
        'aria-pressed',
        'true',
      ),
    );
    expect(screen.getByText('add a comment')).toBeInTheDocument();
  });

  it('surfaces the error when the vote fails', async () => {
    postFeedback.mockRejectedValue(new Error('Could not reach the server'));
    render(<RecsPanel />);
    await waitFor(() => screen.getByTitle('Useful'));
    fireEvent.click(screen.getByTitle('Useful'));
    await waitFor(() =>
      expect(
        screen.getByText('Could not reach the server'),
      ).toBeInTheDocument(),
    );
  });

  it('shows EmptyState when there is no corrida', async () => {
    getRecomendaciones.mockResolvedValue({
      corrida_id: null,
      llm: null,
      total: 0,
      items: [],
    });
    render(<RecsPanel />);
    await waitFor(() =>
      expect(screen.getByText('No recommendations')).toBeInTheDocument(),
    );
    expect(screen.getByText(/npm run agent/)).toBeInTheDocument();
  });
});
