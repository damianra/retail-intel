import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import Precios from '../pages/Precios.jsx';

vi.mock('../lib/api.js', () => ({
  getResumenPrecios: vi.fn(),
  getTablaPrecios: vi.fn(),
  getCadenasPrecios: vi.fn(),
  getRecomendaciones: vi.fn(),
}));
import {
  getCadenasPrecios,
  getRecomendaciones,
  getResumenPrecios,
  getTablaPrecios,
} from '../lib/api.js';

const RESUMEN = {
  hoy: '2026-12-28',
  dias: 90,
  productos: 100,
  zonas: { BAJO_MIN: 15, EN_RANGO: 60, SOBRE_MAX: 20, SIN_DATOS: 5 },
  indice_medio: 102.4,
  productos_con_promo_competencia: 30,
  productos_con_promo_agresiva: 8,
  oportunidad_margen_dia: 4120.5,
};
const CADENAS = {
  hoy: '2026-12-28',
  dias: 90,
  cadenas: [
    {
      cadena: 'COTO',
      productos: 90,
      mas_barata: 22,
      en_promo: 12,
      promos_agresivas: 4,
      precio_rel_nuestro: 96.8,
    },
    {
      cadena: 'DIA',
      productos: 85,
      mas_barata: 10,
      en_promo: 6,
      promos_agresivas: 0,
      precio_rel_nuestro: 101.2,
    },
  ],
};
const TABLA = {
  hoy: '2026-12-28',
  dias: 90,
  total: 2,
  rows: [
    {
      id: 1,
      nombre: 'Coca Cola 1.5L',
      sku: 'SKU-1',
      categoria: 'Bebidas',
      precio_venta: 130,
      costo: 80,
      min_mercado: 95,
      max_mercado: 110,
      indice: 136.8,
      zona: 'SOBRE_MAX',
      cadenas_en_promo: 2,
      cadenas_agresivas: ['COTO'],
      demanda_diaria: 4.2,
      margen_oportunidad_dia: null,
      cadenas: [],
    },
    {
      id: 2,
      nombre: 'Aceite Girasol',
      sku: 'SKU-2',
      categoria: 'Almacén',
      precio_venta: 70,
      costo: 50,
      min_mercado: 100,
      max_mercado: 110,
      indice: 70.0,
      zona: 'BAJO_MIN',
      cadenas_en_promo: 0,
      cadenas_agresivas: [],
      demanda_diaria: 3.0,
      margen_oportunidad_dia: 84,
      cadenas: [],
    },
  ],
};

beforeEach(() => {
  getResumenPrecios.mockResolvedValue(RESUMEN);
  getCadenasPrecios.mockResolvedValue(CADENAS);
  getTablaPrecios.mockResolvedValue(TABLA);
  getRecomendaciones.mockResolvedValue({
    corrida_id: null,
    llm: null,
    total: 0,
    items: [],
  });
});

describe('Precios dashboard', () => {
  it('renders scorecard, zone bar, chain table and product table', async () => {
    render(<Precios />);
    await waitFor(() =>
      expect(screen.getByText('102.4')).toBeInTheDocument(),
    );
    // scorecard
    expect(screen.getByText('Mean price index')).toBeInTheDocument();
    expect(screen.getByText('Aggressive promos')).toBeInTheDocument();
    expect(screen.getByText('$4,121')).toBeInTheDocument();
    // zone legend + distribution buttons
    expect(screen.getAllByText(/below min|in range|above max/).length)
      .toBeGreaterThanOrEqual(3);
    // chains
    expect(screen.getByText('COTO')).toBeInTheDocument();
    expect(screen.getByText('96.8%')).toBeInTheDocument();
    // product rows
    expect(screen.getByText('Coca Cola 1.5L')).toBeInTheDocument();
    expect(screen.getByText('136.8')).toBeInTheDocument();
    expect(screen.getByText('above max')).toBeInTheDocument();
    // pricing recs panel asked for the precio_riesgo tipo
    expect(getRecomendaciones).toHaveBeenCalledWith(
      expect.objectContaining({ tipo: 'precio_riesgo' }),
    );
  });

  it('filters the table when a zone segment is clicked', async () => {
    render(<Precios />);
    await waitFor(() =>
      expect(screen.getByText('Coca Cola 1.5L')).toBeInTheDocument(),
    );
    const btn = screen.getByTitle(/20 products/);
    btn.click();
    await waitFor(() =>
      expect(getTablaPrecios).toHaveBeenCalledWith(
        expect.objectContaining({ zona: 'SOBRE_MAX' }),
      ),
    );
  });

  it('shows an informative fallback when a product table is empty', async () => {
    getTablaPrecios.mockResolvedValue({ ...TABLA, total: 0, rows: [] });
    render(<Precios />);
    await waitFor(() =>
      expect(screen.getByText('No products')).toBeInTheDocument(),
    );
  });
});
