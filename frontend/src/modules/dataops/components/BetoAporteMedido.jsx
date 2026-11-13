import React from 'react';
import { datosBeto, descripcionBase, nombreArchivo, proporcion, sinSigno } from '../../../constants/aporteSelectores';
import './BetoAporteMedido.css';

function Barra({ modo, texto, sufijo = '', fraccion, destacada = false }) {
  const valor = `${texto}${sufijo}`;
  return (
    <div className="bam-barra">
      <span className="bam-barra__modo">{modo}</span>
      <span className="bam-barra__pista" role="img" aria-label={`${modo}: ${valor}`}>
        <span className={`bam-barra__relleno${destacada ? ' bam-barra__relleno--b' : ''}`} style={{ width: `${fraccion * 100}%` }} />
      </span>
      <span className="bam-barra__valor">{valor}</span>
    </div>
  );
}

function Comparacion({ titulo, a, b, sufijo, delta, deltaTono, deltaTexto }) {
  if (!a || !b) return null;
  const maximo = Math.max(a.valor, b.valor);
  return (
    <div className="bam-cmp">
      <div className="bam-cmp__cab">
        <h4 className="bam-cmp__titulo">{titulo}</h4>
        {delta && (
          <span className={`bam-delta bam-delta--${deltaTono}`}>
            <strong>{delta.texto}</strong> {deltaTexto}
          </span>
        )}
      </div>
      <Barra modo="Modo A, solo reglas" texto={a.texto} sufijo={sufijo} fraccion={proporcion(a.valor, maximo)} />
      <Barra modo="Modo B, cascada con BETO" texto={b.texto} sufijo={sufijo} fraccion={proporcion(b.valor, maximo)} destacada />
    </div>
  );
}

function Dato({ etiqueta, valor, detalle, base, children }) {
  return (
    <div className="bam-dato">
      <dt className="bam-dato__etiqueta">{etiqueta}</dt>
      <dd className="bam-dato__valor">{valor}</dd>
      {detalle && <dd className="bam-dato__detalle">{detalle}</dd>}
      {children}
      {base && <dd className="bam-dato__base">Base: {base}</dd>}
    </div>
  );
}

export default function BetoAporteMedido() {
  const d = datosBeto();
  const baseModos = descripcionBase(d.bandejaA?.base);
  const baseCarga = descripcionBase(d.ciclo?.base);
  const hayComparacion = d.bandejaA && d.bandejaB;
  const hayAcuerdo = d.acuerdos && d.comparadas;
  const hayCarga = d.ciclo && d.umbral;
  if (!hayComparacion && !d.f1 && !hayCarga) return null;

  const fuentes = [d.bandejaA?.fuente, d.ciclo?.fuente].filter(Boolean).map(nombreArchivo);

  return (
    <section className="floating-artifact bam" aria-labelledby="bam-titulo">
      <header className="bam__cab">
        <h3 id="bam-titulo" className="bam__titulo">Resultados medidos de BETO</h3>
        {baseModos && (
          <p className="bam__sub">
            Modo A, solo reglas, frente a Modo B, cascada con BETO. Base de la comparación: {baseModos}.
          </p>
        )}
      </header>

      {hayComparacion && (
        <div className="bam__comparacion">
          <Comparacion
            titulo="Casos pendientes en la bandeja"
            a={d.bandejaA}
            b={d.bandejaB}
            sufijo=" casos"
            delta={d.reduccion}
            deltaTono="mejora"
            deltaTexto="en casos"
          />
          <Comparacion
            titulo="Tiempo total del lote"
            a={d.tiempoA}
            b={d.tiempoB}
            delta={d.incremento}
            deltaTono="costo"
            deltaTexto="en tiempo"
          />
        </div>
      )}

      {d.reduccion && d.incremento && (
        <p className="bam__nota">
          Modo B reduce la bandeja en {sinSigno(d.reduccion.texto)} y tarda {sinSigno(d.incremento.texto)} más que Modo A. Se muestran los dos lados.
        </p>
      )}

      <dl className="bam__datos">
        {hayAcuerdo && (
          <Dato
            etiqueta="Tasa de acuerdo, Modo B"
            valor={`${d.acuerdos.texto} de ${d.comparadas.texto}`}
            detalle={d.tasa ? `comparaciones entre regla y BETO, ${d.tasa.texto}` : 'comparaciones entre regla y BETO'}
            base={baseModos}
          >
            <dd className="bam-dato__aviso">n = {d.comparadas.texto} comparadas: es una prueba pequeña.</dd>
          </Dato>
        )}
        {d.f1 && (
          <Dato
            etiqueta="F1 estricto del modelo"
            valor={d.f1.estricto}
            detalle={d.f1.relajado ? `F1 relajado ${d.f1.relajado}` : null}
            base={`conjunto gold_510, Modo C${d.f1.entidades ? `, ${d.f1.entidades.toLocaleString('es-BO')} entidades` : ''}`}
          />
        )}
        {hayCarga && (
          <Dato
            etiqueta="Tiempo de carga"
            valor={d.ciclo.texto}
            detalle={`frente al umbral de ${d.umbral.texto}${d.proporcionUmbral ? `, ${d.proporcionUmbral.texto} del umbral` : ''}`}
            base={baseCarga}
          >
            <dd className="bam-umbral">
              <span className="bam-umbral__pista" role="img" aria-label={`${d.ciclo.texto} sobre ${d.umbral.texto}`}>
                <span className="bam-umbral__relleno" style={{ width: `${proporcion(d.ciclo.valor, d.umbral.valor) * 100}%` }} />
              </span>
            </dd>
          </Dato>
        )}
      </dl>

      {fuentes.length > 0 && <p className="bam__fuentes">Fuentes: {fuentes.join(', ')}.</p>}
    </section>
  );
}
