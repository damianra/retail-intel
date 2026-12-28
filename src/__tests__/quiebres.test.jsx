import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import Quiebres from '../pages/Quiebres.jsx';

vi.mock('../lib/api.js', () => ({
  getResumenQuiebres: vi.fn(),
  getHeatmapQuiebres: vi.fn(),
  getTopQuiebres: vi.fn(),
  getProveedoresQuiebres: vi.fn(),
  getCorrelacionPrecio: vi.fn(),
  getRecomendaciones: vi.fn(),
}));
import {
  getCorrelacionPrecio,
  getHeatmapQuiebres,
  getProveedoresQuiebres,
  getRecomendaciones,
  getResumenQuiebres,
  getTopQuiebres,
} from '../lib/api.js';

const RESUMEN = {
  dias: 30,
  hoy: '2026-12-28',
  productos: 100,
  productos_con_serie: 90,
  tasa_oos_media: 0.124,
  productos_con_quiebre: 20,
  productos_sin_stock: 7,
  ventas_riesgo_diarias: 15230.5,
  cobertura_media_dias: 12.4,
  corrida: { id: 3, fecha: '2026-12-28' },
  por_severidad: { critico: 1, rojo: 2, amarillo: 4 },
};
const HEATMAP = {
  hoy: '2026-12-28',
  semanas: ['2026-W50', '2026-W51'],
  celdas: [
    { categoria: 'Bebidas', semana: '2026-W50', tasa_oos: 0.5, productos: 4, dias: 28 },
    { categoria: 'Bebidas', semana: '2026-W51', tasa_oos: 0.0, productos: 4, dias: 28 },
    { categoria: 'Limpieza', semana: '2026-W50', tasa_oos: 0.1, productos: 2, dias: 14 },
    { categoria: 'Limpieza', semana: '2026-W51', tasa_oos: 0.2, productos: 2, dias: 14 },
  ],
};
const TOP = [
  {
    producto_id: 1,
    sku: 'SKU-1',
    nombre: 'Coca Cola 1.5L',
    categoria: 'Bebidas',
    proveedor: 'Coca Cola Co',
    severidad: 'critico',
    tasa_oos: 0.62,
    dias_oos: 18,
    episodios: 3,
    stock_actual: 0,
    demanda_diaria: 4.2,
    serie: [10, 8, 0, 0, 5, 3, 0],
  },
];
const PROVEEDORES = [
  {
    proveedor_id: 9,
    nombre: 'Coca Cola Co',
    productos: 12,
    tasa_oos_media: 0.33,
    lead_acordado_d: 5.2,
    entrega_min_d: 3,
    entrega_max_d: 7,
    confiabilidad_pct: 88,
  },
];
const CORRELACION = {
  dias: 90,
  hoy: '2026-12-28',
  puntos: [
    { producto_id: 1, producto: 'Coca Cola 1.5L', delta_precio_pct: 0.08, delta_oos: 0.3 },
    { producto_id: 2, producto: 'Sprite 1.5L', delta_precio_pct: -0.02, delta_oos: -0.1 },
  ],
};

beforeEach(() => {
  getResumenQuiebres.mockResolvedValue(RESUMEN);
  getHeatmapQuiebres.mockResolvedValue(HEATMAP);
  getTopQuiebres.mockResolvedValue(TOP);
  getProveedoresQuiebres.mockResolvedValue(PROVEEDORES);
  getCorrelacionPrecio.mockResolvedValue(CORRELACION);
  getRecomendaciones.mockResolvedValue({ corrida_id: null, llm: null, total: 0, items: [] });
});

describe('Quiebres dashboard', () => {
  it('renders scorecard, heatmap, top table, suppliers and scatter', async () => {
    render(<Quiebres />);
    await waitFor(() =>
      expect(screen.getByText('12.4%')).toBeInTheDocument(),
    );
    // Scorecard
    expect(screen.getByText('Out of stock now')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('$15,231')).toBeInTheDocument();
    // Heatmap
    expect(screen.getByText('Bebidas')).toBeInTheDocument();
    expect(screen.getByText('W50')).toBeInTheDocument();
    // Top table
    expect(screen.getByText('Coca Cola 1.5L')).toBeInTheDocument();
    expect(screen.getAllByText('critical').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('62.0%')).toBeInTheDocument();
    // Suppliers
    expect(screen.getByText('Coca Cola Co')).toBeInTheDocument();
    expect(screen.getByText('88%')).toBeInTheDocument();
    // Scatter
    expect(
      screen.getByRole('img', { name: /price-availability scatter/i }),
    ).toBeInTheDocument();
    // 4-week trend derived from heatmap
    expect(screen.getByText('4-week trend:')).toBeInTheDocument();
  });

  it('shows EmptyState fallbacks when there is no data', async () => {
    getTopQuiebres.mockResolvedValue([]);
    getCorrelacionPrecio.mockResolvedValue({ puntos: [] });
    getHeatmapQuiebres.mockResolvedValue({ semanas: [], celdas: [] });
    render(<Quiebres />);
    await waitFor(() =>
      expect(screen.getByText('No stockouts')).toBeInTheDocument(),
    );
    expect(screen.getByText('No correlation data')).toBeInTheDocument();
    expect(screen.getByText('No heatmap data')).toBeInTheDocument();
  });

  it('shows ErrorState when a fetch fails', async () => {
    getResumenQuiebres.mockRejectedValue(new Error('boom'));
    render(<Quiebres />);
    await waitFor(() => expect(screen.getByText('boom')).toBeInTheDocument());
  });
});
