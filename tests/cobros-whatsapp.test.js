'use strict';
/* Lo cobrado por medio (efectivo en la mano frente a transferencia) y el comprobante de venta por WhatsApp. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { cargarApp, esperar, responder, prod, sembrar } = require('./arnes');

let seq = 1700000000000700;
const venta = (o = {}) => ({ id: seq++, productoId: 'campo', cantidad: 10, descontado: 10, precio: 600, total: 6000, costoUnitario: 400, ganancia: 2000, fecha: '2026-11-12', clienteId: null, tipoPago: 'contado', pagado: 6000, abonos: [], medio: 'efectivo', ...o });
const cli = (o = {}) => ({ id: 'c1', nombre: 'Tienda Doña Rosa', telefono: '3001234567', notas: '', documento: '', ...o });
const negocio = { nombre: 'Huevos Don Pedro', nit: '900.123-4', direccion: 'Cra 5 # 10-20', ciudad: 'Roldanillo', telefono: '3100000000', prefijo: 'CV' };
const huevo = (o = {}) => prod({ name: 'Huevo de Campo', stock: 1000, cost: 400, price: 600, ...o });
const app = ({ ventas = [], clientes = [], extra = {}, seedExtra = {} } = {}) => cargarApp({ seed: { ...sembrar({ products: [huevo()], ventas, clientes, config: { negocio, ...extra } }), ...seedExtra } });
const cobros = (a, d, h) => a.ev(`cobrosPorMedio('${d}', '${h}')`);
// Captura la dirección que abriría WhatsApp.
function capturar(a) { const abiertas = []; a.ventana.open = (...x) => { abiertas.push(x); }; return abiertas; }
const mensaje = url => decodeURIComponent(url.split('?text=')[1]);

/* ---------- cálculo por medio ---------- */
test('cobros · el efectivo y la transferencia se suman por separado', () => {
  const a = app({ ventas: [venta(), venta({ total: 4000, pagado: 4000, medio: 'transferencia' }), venta({ total: 2500, pagado: 2500, medio: 'transferencia' })] });
  assert.deepEqual(cobros(a, '2026-11-12', '2026-11-12'), { efectivo: 6000, transferencia: 6500, total: 12500 });
});
test('cobros · una venta a crédito cuenta cada abono el día en que se cobró y con su medio', () => {
  const v = venta({ tipoPago: 'credito', total: 10000, pagado: 5000, fecha: '2026-11-10', medio: undefined, abonos: [{ fecha: '2026-11-10', monto: 2000, medio: 'efectivo' }, { fecha: '2026-11-12', monto: 3000, medio: 'transferencia' }] });
  const a = app({ ventas: [v] });
  assert.deepEqual(cobros(a, '2026-11-10', '2026-11-10'), { efectivo: 2000, transferencia: 0, total: 2000 });
  assert.deepEqual(cobros(a, '2026-11-12', '2026-11-12'), { efectivo: 0, transferencia: 3000, total: 3000 }, 'un abono de hoy a una venta vieja cuenta hoy');
  assert.equal(cobros(a, '2026-11-10', '2026-11-12').total, 5000);
  assert.equal(cobros(a, '2026-11-11', '2026-11-11').total, 0, 'lo que aún se debe no se cuenta como cobrado');
});
test('cobros · un dato anterior sin medio se toma como efectivo, igual que en la caja', () => {
  const sin = venta({ medio: undefined, total: 1000, pagado: 1000 });
  const cr = venta({ tipoPago: 'credito', total: 5000, pagado: 500, medio: undefined, abonos: [{ fecha: '2026-11-12', monto: 500 }] });
  const a = app({ ventas: [sin, cr] });
  assert.deepEqual(cobros(a, '2026-11-12', '2026-11-12'), { efectivo: 1500, transferencia: 0, total: 1500 });
});
test('cobros · el rango incluye sus dos extremos y lo de fuera no cuenta', () => {
  const a = app({ ventas: [venta({ fecha: '2026-11-09' }), venta({ fecha: '2026-11-10' }), venta({ fecha: '2026-11-12' }), venta({ fecha: '2026-11-13' })] });
  assert.equal(cobros(a, '2026-11-10', '2026-11-12').total, 12000);
  assert.equal(cobros(a, '2026-11-14', '2026-11-20').total, 0);
});
test('cobros · suma en centavos sin arrastrar decimales raros', () => {
  const a = app({ ventas: [venta({ total: 0.1, pagado: 0.1, medio: 'transferencia' }), venta({ total: 0.2, pagado: 0.2, medio: 'transferencia' })] });
  assert.equal(cobros(a, '2026-11-12', '2026-11-12').transferencia, 0.3);
});
test('cobros · una venta anulada deja de contar', async () => {
  const v = venta({ medio: 'transferencia' });
  const a = app({ ventas: [v, venta()] });
  assert.equal(cobros(a, '2026-11-12', '2026-11-12').transferencia, 6000);
  const p = a.run(`ACCIONES['venta-anular']({ dataset: { id: '${v.id}' } })`);
  await esperar(30); await responder(a, true); await p;
  assert.deepEqual(cobros(a, '2026-11-12', '2026-11-12'), { efectivo: 6000, transferencia: 0, total: 6000 });
});

/* ---------- pantallas ---------- */
const hoyDe = a => a.run('hoy()');
function conVentasDeHoy() {
  const base = cargarApp(); const h = hoyDe(base);
  const mov = { id: 1700000000009000, fecha: h, tipo: 'ingreso', monto: 100000, concepto: 'Saldo inicial de la caja', origen: 'apertura', ref: null, refTipo: null, por: 'Dueño' };
  return cargarApp({ seed: sembrar({ products: [huevo()], movimientos: [mov], config: { negocio, cajaActiva: true }, ventas: [venta({ fecha: h, total: 6000, pagado: 6000 }), venta({ fecha: h, total: 4000, pagado: 4000, medio: 'transferencia' })] }) });
}
test('pantallas · el Inicio muestra lo cobrado hoy en efectivo y por transferencia', () => {
  const v = conVentasDeHoy().run('VISTAS.inicio()');
  assert.match(v, /\$6\.000<\/div><div class="l">Cobrado en efectivo/);
  assert.match(v, /\$4\.000<\/div><div class="l">Cobrado por transferencia/);
});
test('pantallas · el Inicio del empleado también lo muestra (no es un dato de ganancias)', () => {
  const a = conVentasDeHoy();
  a.run("acceso = { exigir: true, url: '', sesion: { rol: 'empleado', usuario: 'luis', nombre: 'Luis', token: 'x'.repeat(40), vence: '2099-01-01T00:00:00Z' } }");
  const v = a.run('VISTAS.inicio()');
  assert.match(v, /Cobrado por transferencia/);
  assert.ok(!/Ganancia hoy/.test(v));
});
test('pantallas · la Caja separa «Cobrado hoy» entre efectivo y transferencia y explica la diferencia', () => {
  const v = conVentasDeHoy().run('VISTAS.caja()');
  assert.match(v, /Cobrado hoy/);
  assert.match(v, /\$6\.000<\/div><div class="l">Efectivo \(en la mano\)/);
  assert.match(v, /\$4\.000<\/div><div class="l">Transferencia \(en el banco\)/);
  assert.match(v, /Total cobrado: \$10\.000/);
  assert.match(v, /no cuentan al cerrar la caja/);
});
test('pantallas · al mirar otro día de la Caja, el cobrado es el de ese día', () => {
  const a = conVentasDeHoy();
  a.run("cajaDia = '2026-11-12'");
  const v = a.run('VISTAS.caja()');
  assert.match(v, /Cobrado ese día/);
  assert.match(v, /\$0<\/div><div class="l">Transferencia/, 'ese día no hubo nada');
});
test('pantallas · el cierre de caja avisa de lo que entró por transferencia, que no hay que contar', () => {
  const con = conVentasDeHoy(); con.run('formCierreCaja()');
  assert.match(con.hoja().innerHTML, /\$4\.000 por transferencia/);
  assert.match(con.hoja().innerHTML, /no lo cuentes aquí/);
  const base = cargarApp(); const h = hoyDe(base);
  const sin = cargarApp({ seed: sembrar({ products: [huevo()], config: { negocio, cajaActiva: true }, ventas: [venta({ fecha: h })], movimientos: [{ id: 1700000000009001, fecha: h, tipo: 'ingreso', monto: 1000, concepto: 'Saldo inicial de la caja', origen: 'apertura', ref: null, refTipo: null, por: 'Dueño' }] }) });
  sin.run('formCierreCaja()');
  assert.ok(!/por transferencia/.test(sin.hoja().innerHTML), 'sin transferencias hoy no se avisa de nada');
});
test('pantallas · los reportes muestran lo cobrado por medio en el período elegido', () => {
  const a = app({ ventas: [venta({ fecha: '2026-11-12' }), venta({ fecha: '2026-11-13', total: 3000, pagado: 3000, medio: 'transferencia' }), venta({ fecha: '2026-10-02', total: 9000, pagado: 9000, medio: 'transferencia' })] });
  a.run("periodo = 'mes'; refFecha = '2026-11-15'");
  const v = a.run('VISTAS.reportes()');
  assert.match(v, /\$6\.000<\/div><div class="l">Cobrado en efectivo/);
  assert.match(v, /\$3\.000<\/div><div class="l">Cobrado por transferencia/, 'la venta de octubre no entra en noviembre');
});
test('pantallas · el comprobante dice con qué se pagó, y no inventa el medio de un dato anterior', () => {
  const t = venta({ medio: 'transferencia' }), e = venta({ medio: undefined }), c = venta({ tipoPago: 'credito', total: 5000, pagado: 1000, medio: undefined, abonos: [{ fecha: '2026-11-12', monto: 1000, medio: 'transferencia' }] });
  const a = app({ ventas: [t, e, c] });
  const html = id => a.run(`comprobanteHTML(grupoComprobante(ventas.find(x => x.id === ${id})))`);
  assert.match(html(t.id), /Pagó con<\/span><strong>Transferencia/);
  assert.ok(!/Pagó con/.test(html(e.id)), 'sin medio anotado no se dice nada');
  assert.match(html(c.id), /Abonos en<\/span><strong>Transferencia/);
});

/* ---------- WhatsApp ---------- */
// Cada llamada simula un clic aparte (pasado el tiempo de guarda contra el doble clic, que cobros-correcciones.test.js prueba).
const compartir = (a, id) => { a.run('ultimoCompartir = 0'); return a.run(`ACCIONES['compartir-doc']({ dataset: { id: '${id}' } })`); };
test('whatsapp · compartir abre el chat del cliente con el comprobante y le asigna su número', () => {
  const v = venta({ clienteId: 'c1', medio: 'transferencia' });
  const a = app({ ventas: [v], clientes: [cli()] }); const abiertas = capturar(a);
  compartir(a, v.id);
  assert.equal(abiertas.length, 1);
  const [url, destino, opciones] = abiertas[0];
  assert.match(url, /^https:\/\/wa\.me\/573001234567\?text=/, 'celular de Colombia: se antepone el 57');
  assert.equal(destino, '_blank'); assert.equal(opciones, 'noopener');
  const t = mensaje(url);
  assert.match(t, /\*Huevos Don Pedro\*/);
  assert.match(t, /NIT \/ CC: 900\.123-4/);
  assert.match(t, /\*Comprobante de venta N° CV-000001\*/);
  assert.match(t, /Cliente: Tienda Doña Rosa/);
  assert.match(t, /• Huevo de Campo: 10 unidades × \$600 = \$6\.000/);
  assert.match(t, /\*Total: \$6\.000\*/);
  assert.match(t, /Forma de pago: Contado · Transferencia/);
  assert.match(t, /no es factura electrónica/);
  assert.equal(a.run(`ventas.find(x => x.id === ${v.id}).numero`), 1, 'compartir también emite el comprobante');
  assert.equal(a.run('config.consecutivo'), 2);
});
test('whatsapp · compartir dos veces no gasta otro número y manda el mismo comprobante', () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli()] }); const abiertas = capturar(a);
  compartir(a, v.id); compartir(a, v.id);
  assert.equal(abiertas.length, 2);
  assert.equal(mensaje(abiertas[0][0]), mensaje(abiertas[1][0]));
  assert.equal(a.run('config.consecutivo'), 2);
});
test('whatsapp · una venta a crédito dice lo abonado y el saldo pendiente', () => {
  const v = venta({ clienteId: 'c1', tipoPago: 'credito', total: 10000, pagado: 4000, medio: undefined, abonos: [{ fecha: '2026-11-12', monto: 4000, medio: 'efectivo' }] });
  const a = app({ ventas: [v], clientes: [cli()] }); const abiertas = capturar(a);
  compartir(a, v.id);
  const t = mensaje(abiertas[0][0]);
  assert.match(t, /Forma de pago: Crédito/);
  assert.match(t, /Abonado: \$4\.000 \(efectivo\)/);
  assert.match(t, /\*Saldo pendiente: \$6\.000\*/);
});
test('whatsapp · las ventas del mismo cliente y día salen juntas, también en panales', () => {
  const v1 = venta({ clienteId: 'c1' }), v2 = venta({ clienteId: 'c1', panales: 2, cantidad: 60, descontado: 60, precioPanal: 17000, precio: 566.67, total: 34000, pagado: 34000 });
  const a = app({ ventas: [v1, v2], clientes: [cli()] }); const abiertas = capturar(a);
  compartir(a, v1.id);
  const t = mensaje(abiertas[0][0]);
  assert.match(t, /10 unidades × \$600 = \$6\.000/);
  assert.match(t, /2 panales × \$17\.000 = \$34\.000/);
  assert.match(t, /\*Total: \$40\.000\*/);
});
test('whatsapp · sin cliente, o con un cliente sin teléfono, se abre WhatsApp para elegir a quién enviarlo', () => {
  const mostrador = venta(), sinTel = venta({ clienteId: 'c2' });
  const a = app({ ventas: [mostrador, sinTel], clientes: [cli({ id: 'c2', telefono: '' })] }); const abiertas = capturar(a);
  compartir(a, mostrador.id); compartir(a, sinTel.id);
  assert.match(abiertas[0][0], /^https:\/\/wa\.me\/\?text=/);
  assert.match(abiertas[1][0], /^https:\/\/wa\.me\/\?text=/);
  assert.ok(!/Cliente:/.test(mensaje(abiertas[0][0])), 'el mostrador no lleva cliente');
});
test('whatsapp · el teléfono con espacios o caracteres invisibles (de copiar un contacto) se limpia', () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli({ telefono: '+57 320 207-9478‬' })] }); const abiertas = capturar(a);
  compartir(a, v.id);
  assert.match(abiertas[0][0], /^https:\/\/wa\.me\/573202079478\?text=/);
  assert.equal(a.run("telWA('3202079478')"), '573202079478');
  assert.equal(a.run("telWA('573202079478')"), '573202079478', 'si ya trae el 57 no se repite');
  assert.equal(a.run("telWA('')"), '');
});
test('whatsapp · el texto del mensaje viaja codificado: tildes, saltos de línea y símbolos llegan enteros', () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli({ nombre: 'Peña & Hijos #1 (50%)' })] }); const abiertas = capturar(a);
  compartir(a, v.id);
  const [, query] = abiertas[0][0].split('?text=');
  assert.ok(!/[ \n&#]/.test(query), 'nada sin codificar que corte la dirección');
  assert.match(decodeURIComponent(query), /Cliente: Peña & Hijos #1 \(50%\)/);
});
test('whatsapp · si no se puede guardar el número, no se comparte nada y se avisa', () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli()] }); const abiertas = capturar(a);
  a.fallarDesde(1);
  compartir(a, v.id);
  assert.equal(abiertas.length, 0);
  assert.equal(a.toasts().at(-1).error, true);
  assert.match(a.toasts().at(-1).texto, /No se pudo guardar el número/);
  assert.equal(a.run(`ventas.find(x => x.id === ${v.id}).numero`), undefined, 'no quedó número a medias');
});
test('whatsapp · una venta que ya no existe no hace nada', () => {
  const a = app({ ventas: [venta()] }); const abiertas = capturar(a);
  compartir(a, 999);
  assert.equal(abiertas.length, 0);
});
test('whatsapp · el comprobante abierto ofrece «Enviar por WhatsApp» y su borrador dice que el número llega al imprimir o compartir', () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli()] });
  a.run(`abrirComprobante(${v.id})`);
  assert.match(a.hoja().innerHTML, /data-act="compartir-doc"/);
  assert.match(a.hoja().innerHTML, /Enviar por WhatsApp/);
  assert.match(a.hoja().innerHTML, /el número se asigna al imprimir o compartir/);
});
test('whatsapp · un empleado también puede compartir (es de las acciones libres), y el mensaje no trae ganancias', () => {
  const v = venta({ clienteId: 'c1' });
  const a = app({ ventas: [v], clientes: [cli()], seedExtra: { eg_acceso: { exigir: true, url: '', sesion: { rol: 'empleado', usuario: 'luis', nombre: 'Luis', token: 'x'.repeat(40), vence: '2099-01-01T00:00:00.000Z' } } } });
  const abiertas = capturar(a);
  assert.equal(a.run("ACCIONES_LIBRES.has('compartir-doc')"), true);
  (a.doc.listeners.click || []).forEach(f => f({ target: { closest: () => ({ dataset: { act: 'compartir-doc', id: String(v.id) } }) } }));
  assert.equal(abiertas.length, 1);
  assert.ok(!/ganancia|costo/i.test(mensaje(abiertas[0][0])));
});
