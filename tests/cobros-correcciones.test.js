'use strict';
/* Correcciones de lo cobrado por medio y del comprobante por WhatsApp: BUG-001, BUG-002, BUG-004, EVA-001, EVA-002 y EVA-003. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { cargarApp, esperar, prod, sembrar, enviarVenta } = require('./arnes');

let seq = 1700000000001700;
const venta = (o = {}) => ({ id: seq++, productoId: 'campo', cantidad: 10, descontado: 10, precio: 600, total: 6000, costoUnitario: 400, ganancia: 2000, fecha: '2026-11-12', clienteId: null, tipoPago: 'contado', pagado: 6000, abonos: [], medio: 'efectivo', ...o });
const cli = (o = {}) => ({ id: 'c1', nombre: 'Tienda Doña Rosa', telefono: '3001234567', notas: '', documento: '', ...o });
const negocio = { nombre: 'Huevos Don Pedro', nit: '900.123-4', direccion: 'Cra 5 # 10-20', ciudad: 'Roldanillo', telefono: '3100000000', prefijo: 'CV' };
const huevo = (o = {}) => prod({ name: 'Huevo de Campo', stock: 1000, cost: 400, price: 600, ...o });
const app = ({ ventas = [], clientes = [], movimientos = [], config = {} } = {}) => cargarApp({ seed: sembrar({ products: [huevo()], ventas, clientes, movimientos, config: { negocio, ...config } }) });
const apertura = h => ({ id: 1700000000009100, fecha: h, tipo: 'ingreso', monto: 100000, concepto: 'Saldo inicial de la caja', origen: 'apertura', ref: null, refTipo: null, por: 'Dueño' });
const hoyDe = a => a.run('hoy()');
const mensaje = url => decodeURIComponent(url.split('?text=')[1]);
const grupoHTML = (a, id) => a.run(`comprobanteHTML(grupoComprobante(ventas.find(x => x.id === ${id})))`);
const grupoTexto = (a, id) => a.run(`textoComprobanteVenta(grupoComprobante(ventas.find(x => x.id === ${id})))`);
async function vender(a, { medio = 'efectivo', ...o } = {}) {
  a.ir('vender');
  a.q('#f-venta')._q['input[name=vmedio]:checked'] = { value: medio };
  await enviarVenta(a, o);
}

/* ---------- BUG-001: el cobro cuenta el día en que entró el dinero ---------- */
test('BUG-001 · una venta de contado con fecha pasada, registrada hoy, se cobra hoy (igual que la caja)', async () => {
  const h = hoyDe(cargarApp());
  const a = app({ movimientos: [apertura(h)], config: { cajaActiva: true } });
  await vender(a, { cant: '10', precio: '600', fecha: '2026-11-11' });
  assert.equal(a.run('ventas.length'), 1);
  const ingreso = a.run(`movimientos.filter(m => m.fecha === '${h}' && m.origen === 'venta').reduce((s, m) => s + m.monto, 0)`);
  assert.equal(ingreso, 6000, 'la caja anotó el ingreso hoy');
  assert.deepEqual(a.ev(`cobrosPorMedio('${h}', '${h}')`), { efectivo: 6000, transferencia: 0, total: 6000 });
  assert.equal(a.ev("cobrosPorMedio('2026-11-11', '2026-11-11')").total, 0, 'el día de la fecha de la venta no entró nada');
});
test('BUG-001 · el abono inicial de una venta a crédito con fecha pasada se cobra hoy', async () => {
  const h = hoyDe(cargarApp());
  const a = app({ clientes: [cli()], movimientos: [apertura(h)], config: { cajaActiva: true } });
  await vender(a, { cant: '10', precio: '600', fecha: '2026-11-11', pago: 'credito', cli: 'c1', abono: '2000', medio: 'transferencia' });
  assert.equal(a.run('ventas[0].abonos[0].fecha'), h);
  assert.equal(a.ev(`cobrosPorMedio('${h}', '${h}')`).transferencia, 2000);
});
test('BUG-001 · un dato anterior sin fechaCobro sigue contando por la fecha de la venta', () => {
  const a = app({ ventas: [venta({ fecha: '2026-11-12' })] });
  assert.equal(a.ev("cobrosPorMedio('2026-11-12', '2026-11-12')").efectivo, 6000);
});
test('BUG-001 · fechaCobro sobrevive al saneado y no se acepta una fecha inválida', () => {
  const a = app({ ventas: [venta({ fechaCobro: '2026-11-20' }), venta({ fechaCobro: 'ayer' })] });
  assert.equal(a.run('ventas[0].fechaCobro'), '2026-11-20');
  assert.equal(a.run('ventas[1].fechaCobro'), undefined);
  assert.equal(a.ev("cobrosPorMedio('2026-11-20', '2026-11-20')").efectivo, 6000);
});

/* ---------- BUG-002 / EVA-004: la tarjeta de la Caja no promete lo que no sabe ---------- */
test('BUG-002 · la tarjeta «Cobrado hoy» aclara que sale de las ventas y no afirma que todo entra a la caja', () => {
  const h = hoyDe(cargarApp());
  // Venta de hoy hecha con la caja apagada: la caja no la tiene anotada.
  const a = app({ ventas: [venta({ fecha: h })], movimientos: [apertura(h)], config: { cajaActiva: true } });
  const v = a.run('VISTAS.caja()');
  assert.match(v, /\$6\.000<\/div><div class="l">Efectivo \(en la mano\)/);
  assert.match(v, /según las ventas/);
  assert.match(v, /saldo de la caja se cuenta desde sus movimientos/);
  assert.ok(!/El efectivo entra a la caja/.test(v));
  assert.match(v, /no cuentan al cerrar la caja/);
});

/* ---------- EVA-001: una sola regla de efectivo ---------- */
test('EVA-001 · lo cobrado en efectivo coincide con la suma de efectivoDeVenta', () => {
  const h = hoyDe(cargarApp());
  const ab = (monto, medio) => ({ fecha: h, monto, ...(medio ? { medio } : {}) });
  const ventas = [
    venta({ fecha: h }), venta({ fecha: h, total: 4000, pagado: 4000, medio: 'transferencia' }), venta({ fecha: h, medio: undefined, total: 1000, pagado: 1000 }),
    venta({ fecha: h, tipoPago: 'credito', total: 9000, pagado: 3500, medio: undefined, abonos: [ab(2000, 'efectivo'), ab(1500, 'transferencia')] }),
    venta({ fecha: h, tipoPago: 'credito', total: 5000, pagado: 500, medio: undefined, abonos: [ab(500)] }),
    venta({ fecha: h, tipoPago: 'credito', total: 5000, pagado: 0, medio: undefined, abonos: [] }),
    venta({ fecha: h, total: 0.1, pagado: 0.1 }), venta({ fecha: h, total: 0.2, pagado: 0.2 }),
  ];
  const a = app({ ventas });
  const esperado = a.run(`redondear(ventas.filter(v => v.fecha === '${h}').reduce((s, v) => s + efectivoDeVenta(v), 0))`);
  assert.equal(a.ev(`cobrosPorMedio('${h}', '${h}')`).efectivo, esperado);
  assert.equal(a.run("esEfectivo(undefined) && esEfectivo('efectivo') && !esEfectivo('transferencia')"), true);
});

/* ---------- EVA-002 / EVA-003: HTML y texto cuentan lo mismo ---------- */
const casos = () => {
  const contado = venta({ clienteId: 'c1', medio: 'transferencia' });
  const credito = venta({ clienteId: 'c1', tipoPago: 'credito', total: 10000, pagado: 4000, medio: undefined, abonos: [{ fecha: '2026-11-12', monto: 4000, medio: 'efectivo' }] });
  const mixto = [venta({ clienteId: 'c1', medio: 'transferencia' }), venta({ clienteId: 'c1', tipoPago: 'credito', total: 10000, pagado: 4000, medio: undefined, abonos: [{ fecha: '2026-11-12', monto: 4000, medio: 'efectivo' }] })];
  return { contado, credito, mixto };
};
test('EVA-003 · contado puro: HTML y texto dicen «Pagó con» y contado', () => {
  const { contado } = casos(); const a = app({ ventas: [contado], clientes: [cli()] });
  assert.match(grupoHTML(a, contado.id), /Forma de pago<\/span><strong>Contado/);
  assert.match(grupoHTML(a, contado.id), /Pagó con<\/span><strong>Transferencia/);
  assert.match(grupoTexto(a, contado.id), /Forma de pago: Contado · Transferencia/);
});
test('EVA-003 · crédito puro: HTML y texto dicen «Abonos en» / «Abonado» con el medio', () => {
  const { credito } = casos(); const a = app({ ventas: [credito], clientes: [cli()] });
  assert.match(grupoHTML(a, credito.id), /Forma de pago<\/span><strong>Crédito/);
  assert.match(grupoHTML(a, credito.id), /Abonos en<\/span><strong>Efectivo/);
  assert.match(grupoTexto(a, credito.id), /Forma de pago: Crédito/);
  assert.match(grupoTexto(a, credito.id), /Abonado: \$4\.000 \(efectivo\)/);
});
test('EVA-002 · grupo mixto: HTML y texto dicen lo mismo y no mezclan el contado como abono', () => {
  const { mixto } = casos(); const a = app({ ventas: mixto, clientes: [cli()] });
  const html = grupoHTML(a, mixto[0].id), txt = grupoTexto(a, mixto[0].id);
  assert.match(html, /Forma de pago<\/span><strong>Contado y crédito/);
  assert.match(html, /Pagó con<\/span><strong>Efectivo y Transferencia/);
  assert.ok(!/Abonos en/.test(html));
  assert.match(txt, /Forma de pago: Contado y crédito/);
  assert.match(txt, /Pagado: \$10\.000 \(efectivo y transferencia\)/);
  assert.ok(!/Abonado:/.test(txt), 'el contado no se cuenta como abono');
  assert.match(txt, /\*Saldo pendiente: \$6\.000\*/);
});
test('EVA-002 · una sola función resume el pago del grupo', () => {
  const { mixto, contado, credito } = casos(); const a = app({ ventas: [...mixto, contado, credito], clientes: [cli()] });
  const r = g => a.run(`(() => { const r = resumenPagoGrupo(${g}); return JSON.stringify([r.credito, r.mixto, r.etiqueta, r.medios]); })()`);
  assert.equal(r(`[ventas[0], ventas[1]]`), JSON.stringify([true, true, 'Pagó con', ['Efectivo', 'Transferencia']]));
  assert.equal(r('[ventas[2]]'), JSON.stringify([false, false, 'Pagó con', ['Transferencia']]));
  assert.equal(r('[ventas[3]]'), JSON.stringify([true, false, 'Abonos en', ['Efectivo']]));
});

/* ---------- BUG-004: un doble clic no abre dos pestañas ---------- */
test('BUG-004 · dos acciones de compartir seguidas abren WhatsApp una sola vez', () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli()] });
  const abiertas = []; a.ventana.open = (...x) => { abiertas.push(x); };
  const accion = () => a.run(`ACCIONES['compartir-doc']({ dataset: { id: '${v.id}' } })`);
  accion(); accion();
  assert.equal(abiertas.length, 1);
  assert.equal(a.run('config.consecutivo'), 2, 'tampoco se gasta otro número');
});
test('BUG-004 · pasado un momento, se puede volver a compartir', async () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli()] });
  const abiertas = []; a.ventana.open = (...x) => { abiertas.push(x); };
  a.run(`ACCIONES['compartir-doc']({ dataset: { id: '${v.id}' } })`);
  a.run('ultimoCompartir = 0');
  a.run(`ACCIONES['compartir-doc']({ dataset: { id: '${v.id}' } })`);
  assert.equal(abiertas.length, 2);
  await esperar(1);
});
