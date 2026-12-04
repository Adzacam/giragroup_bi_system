// Términos de ayuda del flujo DataOps (pasos ① a ③), en el formato del glosario contextual (V1.1-F2).
// Solo definiciones: ninguna cifra medida. Los umbrales son los de la metodología.
export const TITULO_GLOSARIO_DATAOPS = 'Cómo funciona el flujo de carga de datos';

const FLUJO = 'Flujo de carga';
const LECTURA = 'Lectura del modelo';
const DATOS = 'Datos y privacidad';

export const TERMINOS_DATAOPS = [
  { termino: 'Lote', definicion: 'Conjunto de archivos que se cargan y se procesan juntos. Un lote avanza por los tres pasos y se cierra al consolidarlo.', categoria: FLUJO },
  { termino: '① Ingesta', definicion: 'Se sube el archivo y el sistema revisa su estructura, su tipo (actas, cobranzas, admisiones, evaluación docente, etc.) y que no esté repetido.', categoria: FLUJO },
  { termino: '② Lectura de BETO', definicion: 'El modelo identifica estudiante, módulo, nota y montos en cada fila y calcula qué tan seguro está.', categoria: FLUJO },
  { termino: '③ Revisión humana', definicion: 'Una persona decide los casos en que el modelo no estuvo lo bastante seguro.', categoria: FLUJO },
  { termino: 'Texto preparado', definicion: 'Dentro de Lectura de BETO, cada fila del archivo se convierte en una oración ordenada que el modelo puede leer.', categoria: LECTURA },
  { termino: 'Cascada de resolución', definicion: 'Orden en que el sistema intenta identificar cada dato: cédula exacta, encabezado del archivo, coincidencia aproximada, patrón y, al final, BETO. BETO solo lee lo que los pasos anteriores no resolvieron y nunca cambia una identidad ya resuelta.', como_leerlo: 'Cada registro muestra con qué paso se resolvió.', categoria: LECTURA },
  { termino: 'Índice de confianza', definicion: 'Porcentaje de seguridad del modelo sobre cada registro, de 0 a 100.', categoria: LECTURA },
  { termino: 'Umbral del 85 %', definicion: 'Valor fijo definido por la metodología. Con 85 % o más el registro entra directo; entre 60 % y 85 % entra marcado para revisión; por debajo queda en la bandeja.', como_leerlo: '85 % o más: directo. 60 % a menos de 85 %: marcado para revisión. Menos de 60 %: bandeja.', categoria: LECTURA },
  { termino: 'Guardar aceptados y preparar revisión', definicion: 'Paso ② del flujo: guarda en el Data Warehouse los registros aceptados y deja listos los casos dudosos para que una persona los decida en el paso ③.', categoria: FLUJO },
  { termino: 'Consolidar', definicion: 'Guardar en el Data Warehouse los registros aprobados. Desde ese momento alimentan el CMI y los reportes. Se hace con «Consolidar lote» en el paso ③.', categoria: FLUJO },
  { termino: 'Data Warehouse', definicion: 'Base de datos institucional donde se guarda la información ya validada.', categoria: DATOS },
  { termino: 'Lote cerrado', definicion: 'Un lote consolidado queda de solo lectura. Para cargar archivos nuevos se inicia otro lote.', categoria: FLUJO },
  { termino: 'Privacidad en la lectura', definicion: 'El servidor oculta nombres, cédula, celular, correo, NIT, dirección y fecha de nacimiento antes de mostrar el texto. Los códigos que repiten la cédula también se protegen.', categoria: DATOS },
  { termino: 'Datos personales protegidos', definicion: 'La cédula de identidad se muestra siempre enmascarada (••••019). Solo el administrador y el auditor pueden revelarla, y cada consulta queda registrada.', categoria: DATOS },
  { termino: 'Atajos de teclado de la bandeja', definicion: 'Con el foco dentro de la bandeja de casos: ↑ y ↓ recorren los casos, A elige la acción principal y D elige descartar. Fuera de la bandeja las teclas no se capturan.', categoria: FLUJO },
];
