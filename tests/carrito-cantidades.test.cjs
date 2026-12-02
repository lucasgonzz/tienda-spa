/*
 * Misión truvari-carrito-cantidades-t190 (ticket 190 de Truvari): cambiar la cantidad de cada línea del carrito
 * con botones + y − sin abrir la ficha del producto. Criterios CA1 a CA12 del PLAN (.mision/PLAN.md §6 y §7).
 *
 * Qué se prueba, todo con código REAL de src/ (Babel + commonjs, Vuex real, templates compilados, sin DOM):
 *   - el helper puro `helpers/cantidad_en_carrito.js` (tope de stock, estado del control, siguiente cantidad);
 *   - la acción `cart/cambiar_cantidad_linea` de `store/cart.js` contra un transporte HTTP de mentira;
 *   - el componente `cart/components/CartAmountStepper.vue` y su integración en `Cantidad.vue` y `combo-card`;
 *   - el mixin del carrito (total, unidades, envío gratis de Truvari) para ver que el recálculo es inmediato.
 *
 * Los módulos nuevos se cargan de forma PEREZOSA, dentro de cada test: mientras no existan, cada caso falla por su
 * propio motivo ("falta ...") y no todo el archivo por un require roto.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')
const Vuex = require('vuex')
const axios = require('axios')

Vue.use(Vuex)
Vue.config.productionTip = false
Vue.config.devtools = false
// Sin DOM: los componentes sólo producen VNodes. Estos stubs evitan que el cierre normal toque `document`.
global.document = { addEventListener() {}, removeEventListener() {} }

const raiz = path.resolve(__dirname, '..')
const cache = new Map()

/**
 * Carga un módulo (o un .vue con su template compilado) de src/ transformado con Babel a commonjs.
 * Resuelve `@/` y rutas relativas; lo externo va por require normal. Aísla sólo tracking, config de entorno y
 * el mixin de altura del pago (no participan de lo que se prueba).
 * @param {string} archivo ruta absoluta (con o sin extensión)
 * @returns {object} exports
 */
function local(archivo) {
	if (!path.extname(archivo)) archivo += fs.existsSync(archivo + '.js') ? '.js' : '.vue'
	if (cache.has(archivo)) return cache.get(archivo).exports
	const fuente = fs.readFileSync(archivo, 'utf8')
	const descriptor = archivo.endsWith('.vue') ? compiler.parseComponent(fuente) : null
	const script = descriptor ? (descriptor.script ? descriptor.script.content : 'export default {}') : fuente
	const codigo = babel.transformSync(script, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
	const modulo = { exports: {} }
	cache.set(archivo, modulo)
	const resolver = nombre => nombre === '@/utils/tracking' ? { trackear() {}, enviar_cola() {}, abrir_vista_de_producto() {}, cerrar_vista() {}, TIPOS_EVENTO: {} }
		: nombre === '@/mixins/payment_set_height' ? { default: {} }
		: nombre === '@/runtime_config' ? { env: () => '' }
		: nombre.startsWith('@/') ? local(path.resolve(raiz, 'src', nombre.slice(2)))
		: nombre.startsWith('.') ? local(path.resolve(path.dirname(archivo), nombre))
		: require(nombre)
	new Function('require', 'module', 'exports', codigo)(resolver, modulo, modulo.exports)
	if (descriptor && descriptor.template) {
		Object.assign(modulo.exports.default, compiler.compileToFunctions(descriptor.template.content))
	}
	return modulo.exports
}
const cargar = nombre => local(path.resolve(raiz, 'src', nombre))

/**
 * Carga un archivo NUEVO de la misión; si todavía no existe falla con un mensaje claro (rojo del commit test:).
 * @param {string} relativa ruta dentro de src/
 * @returns {object} exports
 */
function nuevo(relativa) {
	assert.ok(fs.existsSync(path.join(raiz, 'src', relativa)), 'falta src/' + relativa)
	return cargar(relativa)
}
const helper = () => nuevo('helpers/cantidad_en_carrito.js')
const Stepper = () => nuevo('components/cart/components/CartAmountStepper.vue').default

const cart_modulo = cargar('store/cart')
const modulo_cart = cart_modulo.default
const escapar_html = cart_modulo.escapar_html
const dates = cargar('mixins/dates').default
const cart_mixin = cargar('mixins/cart').default
const ajuste = cargar('helpers/ajuste_de_carrito')

/*
 * Mixin global de main.js (`Vue.mixin(generals)`): se toman sólo sus computed y métodos reales (precio por tramos,
 * flag_activo, commerce...). Se descartan data/created/mixins porque dependen de `window` y de vue-screen-size.
 */
const generales = (() => { const g = cargar('mixins/generals').default; return { computed: g.computed, methods: g.methods } })()
Vue.mixin(generales)
// main.js también registra el mixin de fechas y precios (`price()`), que usan las tarjetas.
Vue.mixin(dates)

// Toasts y ruta: se reemplazan por prototipo para cada test.
let toasts = []
Vue.prototype.$toast = { error(mensaje) { toasts.push(mensaje) }, success() {} }
Vue.prototype.$route = { name: 'Cart' }

// ---------------------------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------------------------

/** Renglón de artículo. `extra` pisa campos de primer nivel; `pivot` pisa campos del pivote. */
function articulo(id, cantidad, extra = {}, pivot = {}) {
	return {
		id, name: 'Artículo ' + id, final_price: 100, stock: 5, online: 1, status: 'active', article_variants: [],
		amount: cantidad, ...extra,
		pivot: { amount: cantidad, price: 100, notes: '', variant_id: null, ...pivot },
	}
}
function promo(id, cantidad, extra = {}) {
	return { id, name: 'Promo ' + id, is_promocion_vinoteca: true, stock: 6, amount: cantidad, ...extra, pivot: { amount: cantidad, price: 15000, notes: '' } }
}
function combo(id, cantidad, extra = {}) {
	return { id, name: 'Combo ' + id, is_combo: true, stock_disponible: 4, articles: [], images: [], amount: cantidad, ...extra, pivot: { amount: cantidad, price: 20000, notes: '' } }
}
function carrito(datos = {}) {
	return { articles: [], promociones_vinoteca: [], combos: [], deliver: 0, ...datos }
}

/**
 * Store real con los módulos que usan el mixin del carrito, el de generals y los componentes.
 * @param {object} cart carrito inicial (con `id` = logueado o con carrito guardado; sin `id` = invitado)
 * @param {object} comercio claves extra del comercio; `online_configuration` se mezcla
 * @returns {Vuex.Store}
 */
function tienda(cart, comercio = {}) {
	const { online_configuration = {}, ...resto } = comercio
	const store = new Vuex.Store({ modules: {
		cart: { ...modulo_cart, state: JSON.parse(JSON.stringify(modulo_cart.state)), actions: { ...modulo_cart.actions, save() { return [] } } },
		commerce: { namespaced: true, state: { commerce: { id: 1, owner_id: 10, extencions: [], online_configuration: { register_to_buy: 0, ignorar_stock: 0, mostrar_stock_disponible: true, ...online_configuration }, ...resto } } },
		delivery_zones: { namespaced: true, state: { models: [] } },
		auth: { namespaced: true, state: { user: null, authenticated: false }, mutations: { setLoading() {}, setMessage() {}, setUser() {} } },
		orders: { namespaced: true, state: { order: null } },
	} })
	store.commit('cart/setCart', cart)
	return store
}

/** Respuesta del servidor con el carrito entero. */
const respuesta = cart => ({ data: { cart } })
/** Error HTTP con cuerpo, como el que arma Axios. */
const error_http = (status, data = {}) => Object.assign(new Error('Fallo ' + status), { response: { status, data } })
const esperar = () => new Promise(resolve => setTimeout(resolve, 15))

/**
 * Reemplaza el adaptador de Axios (sólo la red; request, alias y serialización son los reales) y devuelve el
 * registro de pedidos. `manejadores[metodo](url, cuerpo)` decide la respuesta; sin manejador el pedido falla.
 * @param {object} t contexto del test (restaura el adaptador al terminar)
 * @param {object} manejadores {put, post, patch, delete}
 * @returns {Array} pedidos {metodo, url, cuerpo} en orden
 */
function red(t, manejadores = {}) {
	const registro = []
	const anterior = axios.defaults.adapter
	t.after(() => { axios.defaults.adapter = anterior })
	axios.defaults.adapter = config => {
		const cuerpo = config.data === undefined ? undefined : JSON.parse(config.data)
		registro.push({ metodo: config.method, url: config.url, cuerpo })
		const funcion = manejadores[config.method]
		if (typeof funcion !== 'function') return Promise.reject(new Error('Pedido no previsto: ' + config.method + ' ' + config.url))
		return Promise.resolve(funcion(config.url, cuerpo)).then(res => ({ status: 200, statusText: 'OK', headers: {}, config, ...res }))
	}
	return registro
}

/** La acción debe existir: si no, Vuex sólo avisa por consola y el test fallaría por otro motivo. */
function exigir_accion() {
	assert.equal(typeof modulo_cart.actions.cambiar_cantidad_linea, 'function', 'falta la acción cart/cambiar_cantidad_linea en store/cart.js')
}

// Utilidades de VNodes (sin DOM).
function texto(nodo) { return (nodo.text || '') + (nodo.children || []).map(texto).join('') }
function buscar(nodo, condicion, hallados = []) {
	if (!nodo) return hallados
	if (condicion(nodo)) hallados.push(nodo)
	;(nodo.children || []).forEach(hijo => buscar(hijo, condicion, hallados))
	return hallados
}
const atributo = (nodo, nombre) => (nodo.data && nodo.data.attrs ? nodo.data.attrs[nombre] : undefined)
const botones = nodo => buscar(nodo, n => n.tag === 'button')
const boton = (nodo, etiqueta) => botones(nodo).find(b => atributo(b, 'aria-label') === etiqueta)
const deshabilitado = b => !!atributo(b, 'disabled')
/** Dispara el click de un nodo con un evento simulado y dice si alguien lo frenó (`.stop`). */
function clic(nodo) {
	const evento = { stopped: false, stopPropagation() { this.stopped = true }, preventDefault() {}, target: {} }
	const manejador = nodo.data && nodo.data.on && nodo.data.on.click
	assert.ok(manejador, 'el nodo no tiene manejador de click')
	;(Array.isArray(manejador) ? manejador : [manejador]).forEach(f => f(evento))
	return evento
}

/** Monta un componente real sobre el store y la ruta indicada. */
function montar(Componente, { store, props, ruta = 'Cart' }) {
	Vue.prototype.$route = { name: ruta }
	toasts = []
	return new Vue({ extends: Componente, store, propsData: props })
}

/** ¿Este VNode es el componente CartAmountStepper (instanciado, registrado en kebab o carga asíncrona)? */
function es_stepper(nodo) {
	const etiqueta = (nodo.componentOptions && nodo.componentOptions.tag) || (nodo.asyncMeta && nodo.asyncMeta.tag) || ''
	return /amount-stepper/i.test(etiqueta)
}

/** Mixin del carrito sobre el store real (total, unidades, envío). */
function vm_carrito(store) {
	return new Vue({ store, mixins: [cart_mixin], render(h) { return h('div') } })
}

// ---------------------------------------------------------------------------------------------
// CA1 y CA2: helper puro
// ---------------------------------------------------------------------------------------------

test('CA1 tope de línea espeja a tienda-api', () => {
	const { tope_de_linea } = helper()
	const sin = {}
	// Artículo común: entero hacia abajo y nunca negativo.
	assert.equal(tope_de_linea(articulo(1, 1, { stock: 5 }), sin, false), 5)
	assert.equal(tope_de_linea(articulo(1, 1, { stock: 2.7 }), sin, false), 2)
	assert.equal(tope_de_linea(articulo(1, 1, { stock: -3 }), sin, false), 0)
	// ignorar_stock: sin tope.
	assert.equal(tope_de_linea(articulo(1, 1, { stock: 5 }), { ignorar_stock: 1 }, false), null)
	// stock null: 0 sólo con stock_null_equal_0 = "1".
	assert.equal(tope_de_linea(articulo(1, 1, { stock: null }), { stock_null_equal_0: '1' }, false), 0)
	assert.equal(tope_de_linea(articulo(1, 1, { stock: null }), { stock_null_equal_0: '0' }, false), null)
	// Variante: manda el stock de la variante del renglón.
	const con_variante = articulo(1, 1, { stock: 10, article_variants: [{ id: 7, stock: 3 }, { id: 8, stock: 9 }] }, { variant_id: 7 })
	assert.equal(tope_de_linea(con_variante, sin, false), 3)
	// Artículo con variantes pero renglón sin variante: sin tope.
	assert.equal(tope_de_linea(articulo(1, 1, { stock: 10, article_variants: [{ id: 7, stock: 3 }] }), sin, false), null)
	// Consultas de stock activas con disponible 0: se consulta, sin tope; sin consultas es 0.
	assert.equal(tope_de_linea(articulo(1, 1, { stock: 0 }), sin, true), null)
	assert.equal(tope_de_linea(articulo(1, 1, { stock: 0 }), sin, false), 0)
	// Promo de vinoteca.
	assert.equal(tope_de_linea(promo(4, 1, { stock: 4 }), sin, false), 4)
	assert.equal(tope_de_linea(promo(4, 1, { stock: null }), sin, false), null)
	// Combo: stock_disponible; con ignorar_stock, sin tope.
	assert.equal(tope_de_linea(combo(9, 1, { stock_disponible: 2 }), sin, false), 2)
	assert.equal(tope_de_linea(combo(9, 1, { stock_disponible: null }), sin, false), null)
	assert.equal(tope_de_linea(combo(9, 1, { stock_disponible: 2 }), { ignorar_stock: 1 }, false), null)
})

test('CA2 estado del control y siguiente cantidad', () => {
	const { estado_del_control, siguiente_cantidad } = helper()
	// Cantidad 1 sin tope: no resta, sí suma.
	let estado = estado_del_control(articulo(1, 1), null, false)
	assert.equal(estado.mostrar, true)
	assert.equal(estado.cantidad, 1)
	assert.equal(estado.puede_restar, false)
	assert.equal(estado.puede_sumar, true)
	assert.equal(estado.en_tope, false)
	// 3 con tope 3: no suma y está en el tope.
	estado = estado_del_control(articulo(1, 3), 3, false)
	assert.equal(estado.puede_sumar, false)
	assert.equal(estado.en_tope, true)
	assert.equal(estado.puede_restar, true)
	// 5 con tope 2 (el stock bajó): resta sí, suma no.
	estado = estado_del_control(articulo(1, 5), 2, false)
	assert.equal(estado.puede_restar, true)
	assert.equal(estado.puede_sumar, false)
	// Renglón esperando stock (0 con faltante) y precio pausado: no se muestra el control.
	assert.equal(estado_del_control(articulo(1, 0, {}, { amount_insuficiente: 3 }), null, false).mostrar, false)
	assert.equal(estado_del_control(articulo(1, 2), null, true).mostrar, false)
	// siguiente_cantidad: null si baja de 1 o pasa el tope.
	assert.equal(siguiente_cantidad(1, -1, null), null)
	assert.equal(siguiente_cantidad(3, +1, 3), null)
	assert.equal(siguiente_cantidad(2, +1, null), 3)
})

// ---------------------------------------------------------------------------------------------
// CA3 a CA5, CA7, CA8: acción del store
// ---------------------------------------------------------------------------------------------

test('CA3 logueado cambia la cantidad por update-article-amount y aplica el carrito del servidor', async t => {
	exigir_accion()
	const store = tienda(carrito({ id: 38, total: '22000.00', articles: [articulo(10, 2, {}, { price: 11000, amount_insuficiente: 1 })] }))
	let confirmar
	const pedidos = red(t, { put() { return new Promise(resolve => { confirmar = resolve }) } })
	const item = store.state.cart.cart.articles[0]
	const trabajo = store.dispatch('cart/cambiar_cantidad_linea', { item, amount: 3 })
	await esperar()
	assert.equal(pedidos.length, 1)
	assert.equal(pedidos[0].metodo, 'put')
	assert.equal(pedidos[0].url, '/api/carts/update-article-amount/38')
	assert.deepEqual(pedidos[0].cuerpo, { id: 10, amount: 3, is_combo: false, is_promocion_vinoteca: false, variant_id: null })
	assert.equal(store.state.cart.saving, true)
	// Hasta que el servidor confirma, el carrito visible no cambia.
	assert.equal(store.state.cart.cart.articles[0].pivot.amount, 2)
	confirmar(respuesta(carrito({ id: 38, total: '33000.00', articles: [articulo(10, 3, {}, { price: 11000, amount_insuficiente: 0 })] })))
	await trabajo
	assert.equal(store.state.cart.saving, false)
	const linea = store.state.cart.cart.articles[0]
	assert.equal(linea.amount, 3)
	assert.equal(Number(store.state.cart.cart.total), 33000)
	assert.equal(ajuste.tiene_faltante(linea), false)
})

test('CA4 un segundo clic con un guardado en vuelo no sale', async t => {
	exigir_accion()
	const store = tienda(carrito({ id: 38, articles: [articulo(10, 2)] }))
	let confirmar
	const pedidos = red(t, { put() { return new Promise(resolve => { confirmar = resolve }) } })
	const item = store.state.cart.cart.articles[0]
	const primero = store.dispatch('cart/cambiar_cantidad_linea', { item, amount: 3 })
	await esperar()
	const segundo = await store.dispatch('cart/cambiar_cantidad_linea', { item, amount: 4 })
	assert.equal(segundo, false)
	assert.equal(pedidos.length, 1)
	confirmar(respuesta(carrito({ id: 38, articles: [articulo(10, 3)] })))
	await primero
	// Liberado el guardado, el siguiente clic sí sale.
	const tercero = store.dispatch('cart/cambiar_cantidad_linea', { item: store.state.cart.cart.articles[0], amount: 4 })
	await esperar()
	assert.equal(pedidos.length, 2)
	confirmar(respuesta(carrito({ id: 38, articles: [articulo(10, 4)] }))) // la promesa colgada se resuelve al final
	await tercero
})

test('CA5 error deja el carrito igual y avisa escapado', async t => {
	exigir_accion()
	const mensaje = 'No hay stock suficiente de <b>X</b>.'
	const store = tienda(carrito({ id: 38, total: '22000.00', articles: [articulo(10, 2, {}, { price: 11000 })] }))
	red(t, { put() { return Promise.reject(error_http(422, { codigo: 'consulta_stock', message: mensaje })) } })
	const item = store.state.cart.cart.articles[0]
	await assert.rejects(store.dispatch('cart/cambiar_cantidad_linea', { item, amount: 3 }))
	assert.equal(store.state.cart.cart.articles[0].pivot.amount, 2)
	assert.equal(store.state.cart.cart.total, '22000.00')
	assert.equal(store.state.cart.saving, false)

	// En el componente: el toast recibe el mensaje escapado (el servidor puede traer nombres de artículos).
	const Comp = Stepper()
	const vm = montar(Comp, { store, props: { linea: store.state.cart.cart.articles[0] } })
	clic(boton(vm._render(), 'Sumar una unidad de Artículo 10'))
	await esperar()
	assert.deepEqual(toasts, [escapar_html(mensaje)])
	assert.equal(toasts[0], 'No hay stock suficiente de &lt;b&gt;X&lt;/b&gt;.')

	// Cualquier otro error: texto genérico.
	red(t, { put() { return Promise.reject(error_http(500)) } })
	const vm2 = montar(Comp, { store, props: { linea: store.state.cart.cart.articles[0] } })
	clic(boton(vm2._render(), 'Sumar una unidad de Artículo 10'))
	await esperar()
	assert.deepEqual(toasts, ['No pudimos cambiar la cantidad. Probá de nuevo.'])
	assert.equal(store.state.cart.cart.articles[0].pivot.amount, 2)
})

test('CA7 promo y combo mandan su marca sin variante', async t => {
	exigir_accion()
	const store = tienda(carrito({ id: 38, promociones_vinoteca: [promo(4, 1)], combos: [combo(9, 1)] }))
	const pedidos = red(t, { put() { return respuesta(carrito({ id: 38, promociones_vinoteca: [promo(4, 2)], combos: [combo(9, 2)] })) } })
	await store.dispatch('cart/cambiar_cantidad_linea', { item: store.state.cart.cart.promociones_vinoteca[0], amount: 2 })
	await store.dispatch('cart/cambiar_cantidad_linea', { item: store.state.cart.cart.combos[0], amount: 2 })
	assert.equal(pedidos.length, 2)
	assert.equal(pedidos[0].url, '/api/carts/update-article-amount/38')
	assert.deepEqual(pedidos[0].cuerpo, { id: 4, amount: 2, is_combo: false, is_promocion_vinoteca: true })
	assert.deepEqual(pedidos[1].cuerpo, { id: 9, amount: 2, is_combo: true, is_promocion_vinoteca: false })
	assert.equal('variant_id' in pedidos[0].cuerpo, false)
	assert.equal('variant_id' in pedidos[1].cuerpo, false)
})

test('CA8 dos variantes del mismo artículo van por PUT /api/carts', async t => {
	exigir_accion()
	const variante_1 = articulo(10, 1, { article_variants: [{ id: 1, stock: 9 }, { id: 2, stock: 9 }] }, { variant_id: 1 })
	const variante_2 = articulo(10, 4, { article_variants: [{ id: 1, stock: 9 }, { id: 2, stock: 9 }] }, { variant_id: 2 })
	const store = tienda(carrito({ id: 38, articles: [variante_1, variante_2] }))
	const pedidos = red(t, { put() { return respuesta(carrito({ id: 38, articles: [{ ...variante_1, amount: 2, pivot: { ...variante_1.pivot, amount: 2 } }, variante_2] })) } })
	await store.dispatch('cart/cambiar_cantidad_linea', { item: store.state.cart.cart.articles[0], amount: 2 })
	assert.equal(pedidos.length, 1)
	assert.equal(pedidos[0].metodo, 'put')
	assert.equal(pedidos[0].url, '/api/carts')
	const enviados = pedidos[0].cuerpo.articles
	assert.deepEqual(enviados.map(a => [a.pivot.variant_id, a.pivot.amount]), [[1, 2], [2, 4]])
	assert.ok('envio' in pedidos[0].cuerpo, 'el payload lleva la clave envio')
	// El store aplica la respuesta del servidor.
	assert.equal(store.state.cart.cart.articles[0].pivot.amount, 2)
	assert.equal(store.state.cart.cart.articles[1].pivot.amount, 4)
	assert.equal(store.state.cart.saving, false)
})

// ---------------------------------------------------------------------------------------------
// CA6 y CA12: invitado, recálculo inmediato
// ---------------------------------------------------------------------------------------------

test('CA6 invitado recalcula local con precio por tramo', async t => {
	const Comp = Stepper()
	const linea = articulo(5, 2, { name: 'Vino Malbec', final_price: 100, stock: 10, article_price_ranges: [{ amount: 3, modo: 'Mayor o igual', price: 80 }] }, { price: 100 })
	const store = tienda(carrito({ articles: [linea] }))
	const pedidos = red(t)
	const vm = montar(Comp, { store, props: { linea: store.state.cart.cart.articles[0] } })
	clic(boton(vm._render(), 'Sumar una unidad de Vino Malbec'))
	await esperar()
	assert.equal(pedidos.length, 0)
	const nueva = store.state.cart.cart.articles[0]
	assert.equal(nueva.amount, 3)
	assert.equal(nueva.pivot.amount, 3)
	assert.equal(nueva.pivot.price, 80)
	const mixin = vm_carrito(store)
	assert.equal(mixin.total, 240)
	assert.equal(mixin.cant_cart_items, 3)
})

test('CA12 envío gratis desde $80.000 se recalcula al sumar', async t => {
	exigir_accion()
	const zona = { id: 1, name: 'Envío Truvari', description: '', price: 7000, costo_a_convenir: 0, envio_gratis_desde: 80000, envio_gratis_con_combo: 1 }
	const store = tienda(carrito({ deliver: 1, articles: [articulo(1, 7, { final_price: 11000, stock: 20 }, { price: 11000 })] }))
	store.state.cart.delivery_zone = zona
	red(t)
	const mixin = vm_carrito(store)
	assert.equal(mixin.total, 77000)
	assert.equal(mixin.envio_zona_resuelta.gratis, false)
	assert.equal(mixin.envio_precio_elegido, 7000)
	await store.dispatch('cart/cambiar_cantidad_linea', { item: store.state.cart.cart.articles[0], amount: 8 })
	assert.equal(mixin.total, 88000)
	assert.equal(mixin.envio_zona_resuelta.gratis, true)
	assert.equal(mixin.envio_zona_resuelta.motivo, 'monto')
	assert.equal(mixin.envio_precio_elegido, 0)
})

// ---------------------------------------------------------------------------------------------
// CA9 a CA11: componentes
// ---------------------------------------------------------------------------------------------

test('CA9 botones accesibles, límites y click.stop', () => {
	const Comp = Stepper()
	const tope_3 = cantidad => {
		const store = tienda(carrito({ articles: [articulo(1, cantidad, { name: 'Vino Malbec', stock: 3 })] }))
		return { store, vm: montar(Comp, { store, props: { linea: store.state.cart.cart.articles[0] } }) }
	}
	// Cantidad 1, tope 3.
	let { store, vm } = tope_3(1)
	let nodo = vm._render()
	assert.equal(botones(nodo).length, 2)
	const restar = boton(nodo, 'Restar una unidad de Vino Malbec')
	const sumar = boton(nodo, 'Sumar una unidad de Vino Malbec')
	assert.ok(restar && sumar, 'faltan los aria-label de los botones')
	assert.equal(deshabilitado(restar), true)
	assert.equal(deshabilitado(sumar), false)
	assert.equal(atributo(restar, 'type'), 'button')
	const vivo = buscar(nodo, n => atributo(n, 'aria-live') === 'polite')
	assert.equal(vivo.length >= 1, true, 'la cantidad va en un aria-live="polite"')
	assert.match(texto(vivo[0]), /1/)
	assert.doesNotMatch(texto(nodo), /Máximo disponible/)
	// Un clic en + no llega al padre (la tarjeta navega a la ficha): el evento se frena.
	let padre = 0
	const evento = clic(sumar)
	if (!evento.stopped) padre++
	assert.equal(padre, 0, 'el clic en + burbujeó hasta la tarjeta')
	assert.equal(clic(nodo).stopped, true, 'la raíz del stepper también frena el click')

	// Cantidad 3 = tope: + deshabilitado y el aviso.
	;({ store, vm } = tope_3(3))
	nodo = vm._render()
	assert.equal(deshabilitado(boton(nodo, 'Sumar una unidad de Vino Malbec')), true)
	assert.equal(deshabilitado(boton(nodo, 'Restar una unidad de Vino Malbec')), false)
	assert.match(texto(nodo), /Máximo disponible/)

	// Guardado en vuelo: los dos botones deshabilitados y la raíz ocupada.
	;({ store, vm } = tope_3(2))
	store.commit('cart/setSaving', true)
	nodo = vm._render()
	assert.equal(deshabilitado(boton(nodo, 'Sumar una unidad de Vino Malbec')), true)
	assert.equal(deshabilitado(boton(nodo, 'Restar una unidad de Vino Malbec')), true)
	assert.equal(String(atributo(nodo, 'aria-busy')), 'true')
})

test('CA10 Cantidad.vue muestra stepper o texto según la línea', () => {
	Stepper() // exige que el componente exista
	const Cantidad = cargar('components/common/article-card/body/Cantidad.vue').default
	const montar_cantidad = (linea, ruta = 'Cart') => {
		const store = tienda(carrito({ articles: [linea] }))
		return montar(Cantidad, { store, props: { article: linea }, ruta })._render()
	}
	const tiene_stepper = nodo => buscar(nodo, es_stepper).length > 0

	const normal = montar_cantidad(articulo(1, 2))
	assert.equal(tiene_stepper(normal), true)
	assert.doesNotMatch(texto(normal), /Cantidad:/)

	const pausado = montar_cantidad(articulo(1, 2, { precio_pausado: 1 }))
	assert.equal(tiene_stepper(pausado), false)
	assert.match(texto(pausado), /Cantidad:\s*2/)
	assert.equal(botones(pausado).length, 0)

	const esperando = montar_cantidad(articulo(1, 0, {}, { amount_insuficiente: 3 }))
	assert.equal(tiene_stepper(esperando), false)
	assert.match(texto(esperando), /Cantidad:\s*0/)

	const en_pedidos = montar_cantidad(articulo(1, 2), 'Orders')
	assert.equal(tiene_stepper(en_pedidos), false)
	assert.doesNotMatch(texto(en_pedidos), /Cantidad:/)
})

test('CA11 combo en carrito sí, en checkout compacto no', () => {
	const Comp = Stepper()
	const ComboCard = cargar('components/common/combo-card/Index.vue').default
	const el_combo = combo(9, 2, { stock_disponible: 2, final_price: 20000 })
	const store = tienda(carrito({ id: 38, combos: [el_combo] }), { authenticated: true })
	const render = props => montar(ComboCard, { store, props: { combo: store.state.cart.cart.combos[0], ...props } })._render()

	const en_carrito = render({ en_carrito: true })
	const hallados = buscar(en_carrito, es_stepper)
	assert.equal(hallados.length, 1, 'el combo en /carrito lleva el stepper')
	assert.equal(buscar(render({ en_carrito: true, compacta: true }), es_stepper).length, 0, 'el resumen compacto del checkout no lleva stepper')

	// El stepper del combo usa como tope el stock_disponible: con 2 de 2 no se puede sumar.
	const vm = montar(Comp, { store, props: { linea: store.state.cart.cart.combos[0] } })
	const nodo = vm._render()
	assert.equal(deshabilitado(botones(nodo).find(b => /^Sumar/.test(atributo(b, 'aria-label')))), true)
	assert.match(texto(nodo), /Máximo disponible/)
})
