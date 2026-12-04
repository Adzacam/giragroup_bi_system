import React, { useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import MasterDataView from '../dataops/MasterDataView';
import Button from '../../components/shared/Button';
import { BarraFiltros, TablaDensa, EstadoVacio, Esqueleto, VALOR_VACIO } from '../../components/tablero';
import { catalogApi } from '../../api/catalogApi';
import { sileoToast } from '../../services/sileoToast';
import './CatalogosMaestros.css';

const PESTANAS = [
  { id: 'referencia', etiqueta: 'Módulos e instituciones' },
  { id: 'finanzas', etiqueta: 'Conceptos financieros' },
];

const COLUMNAS = [
  { id: 'codigo_canonico', titulo: 'Código', valor: (f) => f.codigo_canonico || 'Sin dato' },
  { id: 'nombre_canonico', titulo: 'Concepto', valor: (f) => f.nombre_canonico || 'Sin dato' },
  { id: 'tipo_movimiento', titulo: 'Movimiento', valor: (f) => f.tipo_movimiento || 'Sin dato' },
  { id: 'categoria_contable', titulo: 'Categoría', valor: (f) => f.categoria_contable || 'Sin dato' },
];

function ConceptosFinancieros() {
  const [filtro, setFiltro] = useState(VALOR_VACIO);
  const { data, error, isFetching, refetch } = useQuery({ queryKey: ['admin', 'conceptos-financieros'], queryFn: () => catalogApi.getFinancialConcepts() });
  const todas = useMemo(() => (Array.isArray(data) ? data : data?.data || []), [data]);
  const rows = useMemo(() => {
    const q = filtro.busqueda.trim().toLowerCase();
    if (!q) return todas;
    return todas.filter((row) => [row.codigo_canonico, row.nombre_canonico, row.tipo_movimiento, row.categoria_contable].some((value) => String(value || '').toLowerCase().includes(q)));
  }, [todas, filtro.busqueda]);

  const actualizar = async () => {
    const res = await refetch();
    if (res.error) sileoToast.error({ title: 'No se pudo consultar el catálogo' });
    else sileoToast.success({ title: 'Catálogo actualizado' });
  };

  return (
    <div className="floating-artifact cat-conceptos">
      <div className="cat-conceptos__cab">
        <p className="cat-conceptos__texto">Conceptos registrados para clasificar los movimientos financieros.</p>
        <Button variant="ghost" isLoading={isFetching} loadingText="Consultando…" onClick={actualizar}>Actualizar</Button>
      </div>
      <BarraFiltros
        nombre="Filtros de conceptos financieros"
        value={filtro}
        onChange={setFiltro}
        etiquetaBusqueda="Buscar concepto"
      />
      {error && !todas.length ? (
        <EstadoVacio titulo="No se pudo consultar el catálogo" motivo="El servicio del catálogo no respondió." accion="Pulsa Actualizar para reintentarlo." />
      ) : isFetching && !todas.length ? (
        <Esqueleto nombre="conceptos financieros" forma="bloque" alto={240} />
      ) : !rows.length ? (
        <EstadoVacio
          titulo="Sin conceptos para esta búsqueda"
          motivo={filtro.busqueda ? `Ningún concepto coincide con «${filtro.busqueda}».` : 'El catálogo no tiene conceptos registrados.'}
          accion={filtro.busqueda ? 'Cambia el texto o limpia la búsqueda.' : undefined}
        />
      ) : (
        <TablaDensa
          nombre="conceptos financieros"
          columnas={COLUMNAS}
          filas={rows}
          idFila={(f, i) => f.id_concepto ?? i}
          tamPagina={20}
          nombreArchivo="conceptos-financieros"
        />
      )}
    </div>
  );
}

export default function CatalogosMaestros() {
  const [tab, setTab] = useState('referencia');
  const refs = useRef({});

  const alTecla = (e, i) => {
    const mover = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: PESTANAS.length - 1 }[e.key];
    if (mover === undefined) return;
    e.preventDefault();
    const destino = PESTANAS[(mover + PESTANAS.length) % PESTANAS.length];
    setTab(destino.id);
    refs.current[destino.id]?.focus();
  };

  return (
    <div style={{ maxWidth: 1400, margin: '0 auto' }}>
      <header className="cat-cab">
        <span className="cat-cab__categoria">Datos maestros</span>
        <h1 className="cat-cab__titulo">Catálogos maestros</h1>
      </header>
      <div className="cat-pestanas" role="tablist" aria-label="Catálogos">
        {PESTANAS.map((p, i) => (
          <button
            key={p.id}
            ref={(el) => { refs.current[p.id] = el; }}
            type="button"
            role="tab"
            id={`cat-tab-${p.id}`}
            aria-selected={tab === p.id}
            aria-controls={`cat-panel-${p.id}`}
            tabIndex={tab === p.id ? 0 : -1}
            className={`cat-pestana${tab === p.id ? ' is-activa' : ''}`}
            onClick={() => setTab(p.id)}
            onKeyDown={(e) => alTecla(e, i)}
          >
            {p.etiqueta}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`cat-panel-${tab}`} aria-labelledby={`cat-tab-${tab}`} tabIndex={0}>
        {tab === 'referencia' ? <MasterDataView embebido /> : <ConceptosFinancieros />}
      </div>
    </div>
  );
}
