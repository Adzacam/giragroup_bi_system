import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { normalizeV2RouteKey } from '../../v2/navigation/routeDataPrefetcherV2';
import { NOMBRES_RUTA, grupoDeRuta } from '../../v2/navigation/rutasMenu';
import './navegacion.css';

/** Migas derivadas de la ruta; nombres desde rutasMenu.js (fuente única). */
export function construirMigas(pathname = '') {
  const clave = normalizeV2RouteKey(pathname).replace(/\/+$/, '') || '/';
  const nombre = NOMBRES_RUTA[clave];
  if (!nombre) return [];
  const lote = /^\/dataops\/lote\/([^/]+)\//.exec(pathname);
  const actual = { nombre: lote ? `${nombre} · lote ${lote[1]}` : nombre };
  if (clave === '/dashboard' || clave === '/cmi') return [actual];
  const migas = [{ nombre: 'Inicio', to: '/dashboard' }];
  const grupo = grupoDeRuta(clave);
  if (grupo) migas.push({ nombre: grupo });
  migas.push(actual);
  return migas;
}

export default function Migas() {
  const { pathname } = useLocation();
  const migas = construirMigas(pathname);
  if (migas.length === 0) return null;
  return (
    <nav aria-label="Migas de pan" className="gira-migas">
      <ol>
        {migas.map((m, i) => {
          const ultima = i === migas.length - 1;
          return (
            <li key={`${m.nombre}-${i}`}>
              {ultima ? (
                <span aria-current="page">{m.nombre}</span>
              ) : m.to ? (
                <Link to={m.to}>{m.nombre}</Link>
              ) : (
                <span>{m.nombre}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
