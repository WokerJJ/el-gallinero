'use strict';
/* El comprobante de venta como imagen PNG: se dibuja en un lienzo y se entrega con el menú de compartir (o se descarga). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { cargarApp, esperar, prod, sembrar } = require('./arnes');

let seq = 1700000000000900;
const venta = (o = {}) => ({ id: seq++, productoId: 'campo', cantidad: 10, descontado: 10, precio: 600, total: 6000, costoUnitario: 400, ganancia: 2000, fecha: '2026-11-12', clienteId: null, tipoPago: 'contado', pagado: 6000, abonos: [], medio: 'transferencia', ...o });
const cli = (o = {}) => ({ id: 'c1', nombre: 'Tienda Doña Rosa', telefono: '3001234567', notas: '', documento: '', ...o });
const negocio = { nombre: 'Huevos Don Pedro', nit: '900.123-4', direccion: 'Cra 5 # 10-20', ciudad: 'Roldanillo', telefono: '3100000000', prefijo: 'CV' };
const app = (ventas, clientes = [cli()]) => cargarApp({ seed: sembrar({ products: [prod({ name: 'Huevo de Campo', stock: 1000, cost: 400, price: 600 })], ventas, clientes, config: { negocio } }) });

// Lienzo falso que anota lo que se dibuja (el arnés no trae lienzo). `diferido` deja el toBlob pendiente hasta `liberar()`.
function conLienzo(a, { sinImagen = false, diferido = false } = {}) {
  const lienzos = [];
  const crear = a.doc.createElement.bind(a.doc);
  a.doc.createElement = tag => {
    if (tag !== 'canvas') return crear(tag);
    const textos = [], cajas = [], dibujos = [], pendientes = [];
    let fuente = '';
    const px = () => Number((/(\d+)px/.exec(fuente) || [0, 16])[1]);
    const entregar = cb => cb(sinImagen ? null : new Blob(['png'], { type: 'image/png' }));
    const l = { width: 0, height: 0, textos, cajas, dibujos, llamadasBlob: 0, liberar: () => pendientes.splice(0).forEach(entregar),
      getContext: () => ({ scale() {}, fillRect: (...r) => cajas.push(r), fillText: (t, x, y) => { textos.push(t); dibujos.push({ texto: t, x, y, fuente }); },
        measureText: t => ({ width: String(t).length * px() * 0.5 }), set font(v) { fuente = v; }, set fillStyle(v) {}, set textAlign(v) {} }),
      toBlob: cb => { l.llamadasBlob++; if (diferido) pendientes.push(cb); else entregar(cb); } };
    lienzos.push(l); return l;
  };
  return lienzos;
}
const anchoDe = d => d.texto.length * Number((/(\d+)px/.exec(d.fuente) || [0, 16])[1]) * 0.5;
const compartir = (a, id) => { a.run('ultimoCompartir = 0'); return a.run(`ACCIONES['compartir-imagen']({ dataset: { id: '${id}' } })`); };

test('imagen · el lienzo lleva el negocio, el número, el cliente, el detalle y el total', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); const l = conLienzo(a);
  await compartir(a, v.id);
  assert.equal(l.length, 1);
  const t = l[0].textos.join('\n');
  assert.match(t, /Huevos Don Pedro/); assert.match(t, /NIT \/ CC: 900\.123-4/);
  assert.match(t, /N° CV-000001/); assert.match(t, /Cliente: Tienda Doña Rosa/);
  assert.match(t, /Huevo de Campo/); assert.match(t, /10 unidades × \$600/);
  assert.match(t, /\$6\.000/); assert.match(t, /Forma de pago: Contado · Transferencia/);
  assert.match(t, /no es factura electrónica/);
  assert.ok(l[0].width > 0 && l[0].height > l[0].width / 2, 'el lienzo toma un tamaño');
});
test('imagen · compartir emite el comprobante: asigna el número una sola vez', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); conLienzo(a);
  await compartir(a, v.id); await compartir(a, v.id);
  assert.equal(a.run(`ventas.find(x => x.id === ${v.id}).numero`), 1);
  assert.equal(a.run('config.consecutivo'), 2);
});
test('imagen · en un computador (sin menú de compartir) la imagen se descarga con el número en el nombre', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); conLienzo(a);
  await compartir(a, v.id); await esperar(10);
  assert.equal(a.estado.descargas.length, 1);
  assert.equal(a.estado.descargas[0].download, 'comprobante-CV-000001.png');
  assert.equal(a.toasts().at(-1).texto, 'Imagen del comprobante lista');
});
test('imagen · en un teléfono se entrega por el menú de compartir como archivo PNG', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); conLienzo(a);
  const enviados = [];
  a.ctx.navigator.canShare = () => true;
  a.ctx.navigator.share = async d => { enviados.push(d); };
  await compartir(a, v.id); await esperar(10);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].files[0].name, 'comprobante-CV-000001.png');
  assert.equal(enviados[0].files[0].type, 'image/png');
  assert.equal(a.estado.descargas.length, 0, 'si se compartió no se descarga además');
});
test('imagen · si la persona cierra el menú de compartir no se descarga nada ni se avisa de éxito', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); conLienzo(a);
  a.ctx.navigator.canShare = () => true;
  a.ctx.navigator.share = async () => { const e = new Error('x'); e.name = 'AbortError'; throw e; };
  await compartir(a, v.id); await esperar(10);
  assert.equal(a.estado.descargas.length, 0);
  assert.ok(!a.toasts().some(t => /lista/.test(t.texto)));
});
test('imagen · si el navegador no puede crear la imagen, avisa en vez de quedarse callado', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); conLienzo(a, { sinImagen: true });
  await compartir(a, v.id); await esperar(10);
  assert.equal(a.toasts().at(-1).error, true);
  assert.match(a.toasts().at(-1).texto, /No se pudo crear la imagen/);
});
test('imagen · una venta a crédito muestra lo abonado y el saldo pendiente', async () => {
  const v = venta({ clienteId: 'c1', tipoPago: 'credito', total: 10000, pagado: 4000, medio: undefined, abonos: [{ fecha: '2026-11-12', monto: 4000, medio: 'efectivo' }] });
  const a = app([v]); const l = conLienzo(a);
  await compartir(a, v.id);
  const t = l[0].textos.join('\n');
  assert.match(t, /Abonado: \$4\.000/); assert.match(t, /Saldo pendiente/); assert.match(t, /\$6\.000/);
});
test('imagen · sin cliente no lleva línea de cliente, y un producto borrado no rompe el dibujo', async () => {
  const v = venta({ productoId: 'borrado' });
  const a = app([v]); const l = conLienzo(a);
  await compartir(a, v.id);
  const t = l[0].textos.join('\n');
  assert.ok(!/Cliente:/.test(t)); assert.match(t, /Producto eliminado/);
});
test('imagen · un doble clic dibuja una sola imagen', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); const l = conLienzo(a);
  a.run('ultimoCompartir = 0');
  await Promise.all([1, 2].map(() => a.run(`ACCIONES['compartir-imagen']({ dataset: { id: '${v.id}' } })`)));
  assert.equal(l.length, 1);
});
test('imagen · una venta que no existe no hace nada; el botón sale en el comprobante; un empleado puede usarlo', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); const l = conLienzo(a);
  await compartir(a, 999);
  assert.equal(l.length, 0);
  a.run(`abrirComprobante(${v.id})`);
  assert.match(a.hoja().innerHTML, /data-act="compartir-imagen"/); assert.match(a.hoja().innerHTML, /Enviar como imagen/);
  assert.equal(a.run("ACCIONES_LIBRES.has('compartir-imagen')"), true);
});

test('imagen · si el menú de compartir rechaza por falta de gesto, avisa que se toque de nuevo y no descarga ni dice «lista»', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); conLienzo(a);
  a.ctx.navigator.canShare = () => true;
  a.ctx.navigator.share = async () => { const e = new Error('x'); e.name = 'NotAllowedError'; throw e; };
  await compartir(a, v.id); await esperar(10);
  assert.equal(a.estado.descargas.length, 0);
  assert.match(a.toasts().at(-1).texto, /Toca de nuevo/);
});
test('imagen · con la hoja abierta la imagen ya está preparada: al tocar se comparte sin dibujar otra', async () => {
  const v = venta({ clienteId: 'c1', numero: 1 });
  const a = app([v]); const l = conLienzo(a);
  const enviados = [];
  a.ctx.navigator.canShare = () => true;
  a.ctx.navigator.share = async d => { enviados.push(d); };
  a.run(`abrirComprobante(${v.id})`); await esperar(10);
  assert.equal(l.length, 1);
  await compartir(a, v.id); await esperar(10);
  assert.equal(l.length, 1, 'reutiliza la imagen preparada');
  assert.equal(enviados.length, 1);
});
test('imagen · si cambian los datos tras preparar la imagen, se vuelve a dibujar', async () => {
  const v = venta({ clienteId: 'c1', numero: 1 });
  const a = app([v]); const l = conLienzo(a);
  a.run(`abrirComprobante(${v.id})`); await esperar(10);
  a.run(`ventas.find(x => x.id === ${v.id}).total = 7000`);
  await compartir(a, v.id); await esperar(10);
  assert.equal(l.length, 2);
  assert.match(l[1].textos.join('\n'), /\$7\.000/);
});
test('imagen · dos toques seguidos con la imagen aún en camino comparten una sola vez y el segundo avisa', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); const l = conLienzo(a, { diferido: true });
  let envios = 0;
  a.ctx.navigator.canShare = () => true;
  a.ctx.navigator.share = async () => { envios++; };
  a.run('ultimoCompartir = 0');
  const tocar = () => a.run(`ACCIONES['compartir-imagen']({ dataset: { id: '${v.id}' } })`);
  const p1 = tocar(), p2 = tocar();
  await p2;
  assert.match(a.toasts().at(-1).texto, /Un momento/);
  l.forEach(x => x.liberar()); await p1; await esperar(10);
  assert.equal(envios, 1);
  assert.equal(a.run('config.consecutivo'), 2, 'un solo número');
});
test('imagen · los botones de texto e imagen pulsados dentro de 1,5 s avisan en vez de callar', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app([v]); const l = conLienzo(a);
  a.run('ultimoCompartir = 0');
  a.run(`ACCIONES['compartir-doc']({ dataset: { id: '${v.id}' } })`);
  const antes = l.length;
  await a.run(`ACCIONES['compartir-imagen']({ dataset: { id: '${v.id}' } })`);
  assert.match(a.toasts().at(-1).texto, /Un momento/);
  assert.equal(l.length, antes, 'no dibuja otra imagen');
});

/* ---- el dibujo: textos largos, muchas filas y cabecera mínima ---- */
test('imagen · un nombre de producto de 200 caracteres se recorta con «…» y cabe en su columna', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = cargarApp({ seed: sembrar({ products: [prod({ name: 'X'.repeat(200), stock: 1000, cost: 400, price: 600 })], ventas: [v], clientes: [cli()], config: { negocio } }) });
  const l = conLienzo(a);
  await compartir(a, v.id);
  const d = l[0].dibujos.find(x => x.texto.startsWith('XXX'));
  assert.ok(d.texto.endsWith('…'));
  assert.ok(anchoDe(d) <= 640 - 72 - 130, `ancho ${anchoDe(d)}`);
});
for (const n of [1, 5, 20]) {
  test(`imagen · con ${n} filas todo el texto cae dentro del lienzo (${n})`, async () => {
    const vs = Array.from({ length: n }, () => venta({ clienteId: 'c1' }));
    const a = app(vs); const l = conLienzo(a);
    await compartir(a, vs[0].id);
    const mayorY = Math.max(...l[0].dibujos.map(d => d.y));
    assert.ok(mayorY < l[0].height / 2, `y ${mayorY} < ${l[0].height / 2}`);
  });
}
test('imagen · una cabecera sin NIT ni dirección y sin cliente no deja huecos ni se sale', async () => {
  const v = venta();
  const a = cargarApp({ seed: sembrar({ products: [prod({ name: 'Huevo de Campo', stock: 1000, cost: 400, price: 600 })], ventas: [v], clientes: [], config: { negocio: { nombre: 'Huevos Don Pedro', nit: '', direccion: '', ciudad: '', telefono: '', prefijo: 'CV' } } }) });
  const l = conLienzo(a);
  await compartir(a, v.id);
  const t = l[0].dibujos;
  assert.ok(!t.some(d => /NIT/.test(d.texto) || /Cliente:/.test(d.texto)));
  assert.ok(!t.some(d => d.texto.trim() === ''));
  const nombre = t.find(d => d.texto === 'Huevos Don Pedro'), titulo = t.find(d => d.texto === 'COMPROBANTE DE VENTA');
  assert.ok(titulo.y - nombre.y < 60, 'el título sigue al nombre sin hueco');
  assert.ok(t.every(d => d.y > 0 && d.y < l[0].height / 2));
});
test('imagen · una dirección muy larga se recorta y no se sale del ancho', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = cargarApp({ seed: sembrar({ products: [prod({ name: 'Huevo de Campo', stock: 1000, cost: 400, price: 600 })], ventas: [v], clientes: [cli()], config: { negocio: { ...negocio, direccion: 'Calle muy larga '.repeat(30) } } }) });
  const l = conLienzo(a);
  await compartir(a, v.id);
  const d = l[0].dibujos.find(x => x.texto.startsWith('Calle muy larga'));
  assert.ok(anchoDe(d) <= 640 - 72);
});
