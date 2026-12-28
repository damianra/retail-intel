import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import Tendencias from '../pages/Tendencias.jsx';

vi.mock('../lib/api.js', () => ({
  getHeatmapQuiebres: vi.fn(),
  getTendenciasPrecios: vi.fn(),
  getCorridas: vi.fn(),
}));
import {
  getCorridas,
  getHeatmapQuiebres,
  getTendenciasPrecios,
} from '../lib/api.js';

const HEATMAP = {
  semanas: ['2026-48', '2026-49'],
  celdas: [
    {
      categoria: 'Lacteos',
      semana: '2026-48',
      tasa_oos: 0.1,
      productos: 10,
      dias: 2,
    },
    {
      categoria: 'Lacteos',
      semana: '2026-49',
      tasa_oos: 0.3,
      productos: 10,
      dias: 2,
    },
    {
      categoria: 'Bebidas',
      semana: '2026-48',
      tasa_oos: 0.2,
      productos: 5,
      dias: 1,
    },
    {
      categoria: 'Bebidas',
      semana: '2026-49',
      tasa_oos: 0.4,
      productos: 5,
      dias: 1,
    },
  ],
};
const TRENDS = {
  dias: 30,
  fuente: 'radar-pg',
  series: [
    {
      cadena: 'DIA',
      puntos: [
        {
          day: '2026-12-01',
          items: 1466,
          en_promo: 561,
          pct_en_promo: 0.38,
          descuento_medio: 10.7,
        },
        {
          day: '2026-12-02',
          items: 1466,
          en_promo: 500,
          pct_en_promo: 0.34,
          descuento_medio: 9.1,
        },
      ],
    },
    {
      cadena: 'COTO',
      puntos: [
        {
          day: '2026-12-01',
          items: 1465,
          en_promo: 0,
          pct_en_promo: 0,
          descuento_medio: 0,
        },
        {
          day: '2026-12-02',
          items: 1465,
          en_promo: 0,
          pct_en_promo: 0,
          descuento_medio: 0,
        },
      ],
    },
  ],
};
const CORRIDAS = {
  total: 2,
  items: [
    {
      id: 16,
      agente: 'analista-precios',
      fin: '2026-12-28T10:00:00',
      estado: 'ok',
      recomendaciones_generadas: 3,
    },
    {
      id: 10,
      agente: 'analista-quiebres',
      fin: '2026-12-27T10:00:00',
      estado: 'ok',
      recomendaciones_generadas: 5,
    },
  ],
};

beforeEach(() => vi.clearAllMocks());

describe('Tendencias page', () => {
  it('renders the three trend panels with data', async () => {
    getHeatmapQuiebres.mockResolvedValue(HEATMAP);
    getTendenciasPrecios.mockResolvedValue(TRENDS);
    getCorridas.mockResolvedValue(CORRIDAS);
    render(<Tendencias />);
    await waitFor(() =>
      expect(screen.getByText('OOS rate by week')).toBeInTheDocument(),
    );
    expect(screen.getByText('Global')).toBeInTheDocument();
    expect(screen.getAllByText('Lacteos').length).toBeGreaterThan(0);
    expect(
      screen.getByText(/Competitor items on promo/),
    ).toBeInTheDocument();
    expect(screen.getAllByText('DIA').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Recommendations generated per run'),
    ).toBeInTheDocument();
    expect(screen.getAllByText(/precios/).length).toBeGreaterThan(0);
  });

  it('shows the radar-unset empty state for the promo panel', async () => {
    getHeatmapQuiebres.mockResolvedValue(HEATMAP);
    getTendenciasPrecios.mockResolvedValue({
      dias: 30,
      fuente: 'unset',
      series: [],
    });
    getCorridas.mockResolvedValue(CORRIDAS);
    render(<Tendencias />);
    await waitFor(() =>
      expect(
        screen.getByText('Radar DWH not configured'),
      ).toBeInTheDocument(),
    );
  });

  it('shows EmptyState when there is no data at all', async () => {
    getHeatmapQuiebres.mockResolvedValue({ semanas: [], celdas: [] });
    getTendenciasPrecios.mockResolvedValue({
      dias: 30,
      fuente: 'radar-pg',
      series: [],
    });
    getCorridas.mockResolvedValue({ total: 0, items: [] });
    render(<Tendencias />);
    await waitFor(() =>
      expect(screen.getByText('No trend data')).toBeInTheDocument(),
    );
    expect(screen.getByText('No promo data')).toBeInTheDocument();
    expect(screen.getByText('No runs')).toBeInTheDocument();
  });

  it('renders a running corrida (fin null) without crashing', async () => {
    getHeatmapQuiebres.mockResolvedValue(HEATMAP);
    getTendenciasPrecios.mockResolvedValue(TRENDS);
    getCorridas.mockResolvedValue({
      total: 3,
      items: [
        ...CORRIDAS.items,
        {
          id: 99,
          agente: 'analista-precios',
          inicio: '2026-12-28T11:00:00',
          fin: null,
          estado: 'running',
          recomendaciones_generadas: 0,
        },
      ],
    });
    render(<Tendencias />);
    await waitFor(() =>
      expect(
        screen.getByText('Recommendations generated per run'),
      ).toBeInTheDocument(),
    );
    expect(screen.getAllByText(/precios/).length).toBeGreaterThan(0);
  });

  it('surfaces API errors', async () => {
    getHeatmapQuiebres.mockRejectedValue(new Error('boom'));
    getTendenciasPrecios.mockResolvedValue(TRENDS);
    getCorridas.mockResolvedValue(CORRIDAS);
    render(<Tendencias />);
    await waitFor(() =>
      expect(screen.getByText(/boom/)).toBeInTheDocument(),
    );
  });
});
