/*
 * Misión soporte-t179-m56 (ticket #179, Golonorte): el vendedor que elige el cliente en el pago dejaba
 * una COPIA del carrito abierta en el servidor, y al reabrir la tienda reaparecían productos ya enviados.
 *
 * Causa: `cart/reset_checkout` (con `conservar_lineas`) suelta el `id` del carrito; el siguiente guardado
 * hace POST /api/carts y crea un carrito nuevo, y el anterior (mismas líneas) queda recuperable por
 * `lastCart`. Además `PaymentMethod.vue` despacha dos `cart/save` seguidos: sin id salen dos POST.
 *
 * Diseño: el store recuerda el id del carrito que quedó sin id (`carrito_a_reemplazar_id`) y el POST
 * lo manda como `reemplaza_cart_id`; el servidor decide si puede borrarlo. Guardados sin id se serializan.
 * Un carrito inexistente al pedir/guardar muestra un mensaje claro en vez de un falso éxito.
 *
 * Usa el store real (Vuex + store/cart.js + checkout_session.js) y `makeOrder` real; sólo la red es un
 * stub (adaptador de axios para /api/carts y `$api.post` para /orders), igual que checkout-session.test.cjs.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test, after } = require('node:test')
// El POST de /api/carts lleva `commerce_id: env('VUE_APP_COMMERCE_ID')`: sin esta variable (los tests node no
// tienen .env) la clave queda undefined y JSON.stringify la descarta. Se define ANTES de cargar el store y se
// restaura el valor original al terminar el archivo.
const commerce_id_original = process.env.VUE_APP_COMMERCE_ID
process.env.VUE_APP_COMMERCE_ID = '1'
after(() => {
	if (commerce_id_original === undefined) delete process.env.VUE_APP_COMMERCE_ID
	else process.env.VUE_APP_COMMERCE_ID = commerce_id_original
})
const babel = require('@babel/core')
const Vue = require('vue')
const Vuex = require('vuex')
const axios = require('axios')
Vue.use(Vuex)
Vue.config.productionTip = false
// El store escribe mucho en consola (carrito antes de guardar…): se silencia para leer el reporte.
console.log = () => {}

// ---------------------------------------------------------------------------------------------
// Carga de los módulos reales (mismo mecanismo que checkout-session.test.cjs)
// ---------------------------------------------------------------------------------------------
const cache = new Map()
function cargar(nombre) {
	if (nombre === '@/utils/tracking') return { trackear() {}, enviar_cola() {}, TIPOS_EVENTO: {} }
	if (!nombre.startsWith('@/') && !nombre.startsWith('.')) return require(nombre)
	throw new Error('Usar resolver local')
}
function local(archivo) {
	if (!path.extname(archivo)) archivo += '.js'
	if (cache.has(archivo)) return cache.get(archivo).exports
	let fuente = fs.readFileSync(archivo, 'utf8')
	if (archivo.endsWith('.vue')) fuente = require('vue-template-compiler').parseComponent(fuente).script.content
	const codigo = babel.transformSync(fuente, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
	const modulo = { exports: {} }
	cache.set(archivo, modulo)
	const resolver = nombre => nombre === '@/utils/tracking' ? cargar(nombre) : nombre === '@/mixins/payment_set_height' ? { default: {} } : nombre.startsWith('@/') ? local(path.resolve(__dirname, '../src', nombre.slice(2))) : nombre.startsWith('.') ? local(path.resolve(path.dirname(archivo), nombre)) : cargar(nombre)
	new Function('require', 'module', 'exports', codigo)(resolver, modulo, modulo.exports)
	return modulo.exports
}
const load = nombre => local(path.resolve(__dirname, '../src', nombre))
const Cart = load('store/cart').default
const Session = load('store/checkout_session')
const Addresses = load('store/buyer_addresses').default
const methods = load('mixins/cart').default.methods

const MENSAJE_CARRITO = 'No encontramos tu carrito. Revisalo y volvé a enviar el pedido.'
const turno = () => new Promise(r => setImmediate(r))
function diferida() {
	let resolve, reject
	const promise = new Promise((r, j) => { resolve = r; reject = j })
	return { promise, resolve, reject }
}
/** Línea de carrito tal como la devuelve el servidor (con `pivot`). */
function linea(id, cantidad = 1, variante = null) {
	return { id, name: 'Artículo ' + id, pivot: { amount: cantidad, price: 50, notes: '', variant_id: variante } }
}
/** Error con la forma del de axios (config + response), para que los manejadores lo reconozcan. */
function error_http(status, data, metodo = 'post', url = '/orders') {
	const config = { method: metodo, url }
	return Object.assign(new Error('Request failed with status code ' + status), { config, response: { status, data, config } })
}

/**
 * Arma el entorno: store real con el módulo cart y la sesión de checkout, `makeOrder` real sobre un vm
 * mínimo, y una red falsa que anota cada pedido HTTP EN ORDEN.
 * `guion(pedido)` puede devolver {data}, una promesa, o lanzar/rechazar con error_http; por defecto
 * responde como un servidor sano (POST /api/carts crea el id siguiente, PUT devuelve el mismo).
 */
function armar(t, { guion = null, siguiente_id = 21, vendedor = true } = {}) {
	const pedidos = []
	let proximo_id = siguiente_id
	const toasts = { error: [], warning: [], success: [] }
	const navegaciones = []
	const store = new Vuex.Store({ modules: {
		cart: { ...Cart, state: JSON.parse(JSON.stringify(Cart.state)) },
		auth: { namespaced: true, state: { user: null, authenticated: false }, mutations: {
			setUser(s, u) { s.user = u }, setAuthenticated(s, v) { s.authenticated = v }, setLoading() {}, setMessage() {},
		} },
		commerce: { namespaced: true, state: { commerce: { id: 1, owner_id: 10 } }, mutations: { setCommerce(s, v) { s.commerce = v } } },
		buyer_addresses: { ...Addresses, state: JSON.parse(JSON.stringify(Addresses.state)) },
		orders: { namespaced: true, state: { order: null }, actions: { getCurrentOrder() { return Promise.reject(new Error('auxiliar')) } } },
	}, plugins: [Session.observar_checkout] })

	/** Respuesta por defecto de un servidor sano. */
	function servidor_sano(pedido) {
		if (pedido.url === '/api/carts' && pedido.metodo === 'POST') {
			const id = proximo_id++
			const lineas = JSON.parse(JSON.stringify(pedido.body.cart.articles || []))
			return { data: { cart: { id, articles: lineas, promociones_vinoteca: [], combos: [] } } }
		}
		if (pedido.url === '/api/carts' && pedido.metodo === 'PUT') {
			const lineas = JSON.parse(JSON.stringify(pedido.body.articles || []))
			return { data: { cart: { id: pedido.body.id, articles: lineas, promociones_vinoteca: [], combos: [] } } }
		}
		if (pedido.url.indexOf('/api/carts/last-cart/') === 0) return { data: { has_last_cart: false } }
		if (pedido.url === '/orders') return { data: { order_id: 30 } }
		return { data: {} }
	}
	function responder(pedido) {
		pedidos.push(pedido)
		const salida = guion ? guion(pedido, servidor_sano) : undefined
		return salida === undefined ? servidor_sano(pedido) : salida
	}

	const anterior = axios.defaults.adapter
	t.after(() => { axios.defaults.adapter = anterior })
	axios.defaults.adapter = config => {
		const pedido = { metodo: config.method.toUpperCase(), url: config.url, body: config.data ? JSON.parse(config.data) : null }
		return Promise.resolve(responder(pedido)).then(res => ({ data: res.data, status: 200, headers: {}, config }))
	}
	const vm = {
		...methods, $store: store, total: 100, canMakeOrder() { return true },
		user: vendedor ? { id: 4, seller_id: 3 } : { id: 4 },
		verificar_modo_del_pedido() {},
		$api: { post(url, body) { return Promise.resolve(responder({ metodo: 'POST', url, body })).then(res => res) } },
		$router: { push(destino) { navegaciones.push(destino) }, replace() { return Promise.resolve() } },
		$toast: { error(m) { toasts.error.push(m) }, warning(m) { toasts.warning.push(m) }, success(m) { toasts.success.push(m) } },
		deleteCartAfterOrder() { return Promise.resolve() }, logoutGuestAfterOrder() { return Promise.resolve() },
		llevar_al_carrito_vacio() {},
	}
	Object.defineProperty(vm, 'cart', { get: () => store.state.cart.cart })
	Object.defineProperty(vm, 'buyer_id', { get: () => store.state.cart.buyer_id })
	Object.defineProperty(vm, 'selected_buyer', { get: () => store.state.cart.selected_buyer })
	store.commit('auth/setUser', { id: 4, email: 'vendedor@example.test' })
	return { store, vm, pedidos, toasts, navegaciones }
}
/** Carga en el store un carrito ya guardado (id) con dos líneas, como el del vendedor del ticket. */
function carrito_guardado(store, id = 20) {
	store.commit('cart/setCart', { id, articles: [linea(1, 3, 77), linea(2, 1)], promociones_vinoteca: [], combos: [] })
}
/** El vendedor elige el cliente en el pago (SellerSelectClient.vue): dispara el reinicio del checkout. */
function elegir_cliente(store, id) {
	store.commit('cart/set_buyer_id', id)
	store.commit('cart/set_selected_buyer', { id })
}
const tiene_marca = body => Object.prototype.hasOwnProperty.call(body, 'reemplaza_cart_id')
const solo_carts = pedidos => pedidos.filter(p => p.url === '/api/carts')

// ---------------------------------------------------------------------------------------------
// CA8
// ---------------------------------------------------------------------------------------------
test('CA8 elegir cliente manda reemplaza_cart_id', async t => {
	const { store, pedidos } = armar(t)
	carrito_guardado(store, 20)
	elegir_cliente(store, 7)
	// El reinicio conserva las líneas pero suelta el id (es lo que separa el checkout de cada cliente)…
	assert.equal(store.state.cart.cart.id, undefined)
	assert.equal(store.state.cart.cart.articles.length, 2)
	assert.equal(store.state.cart.cart.articles[0].pivot.variant_id, 77)
	// …y se acuerda de cuál era el carrito que dejó.
	assert.equal(store.state.cart.carrito_a_reemplazar_id, 20)
	await store.dispatch('cart/save')
	const cartas = solo_carts(pedidos)
	assert.equal(cartas.length, 1)
	assert.equal(cartas[0].metodo, 'POST')
	assert.equal(cartas[0].body.reemplaza_cart_id, 20)
	// Con la respuesta el store pasó a reflejar el carrito nuevo: no queda nada que reemplazar.
	assert.equal(store.state.cart.cart.id, 21)
	assert.equal(store.state.cart.carrito_a_reemplazar_id, null)
})
test('CA8b la marca sobrevive a otro reinicio mientras el carrito sigue sin id y sin marca el POST es el de hoy', async t => {
	const { store, pedidos } = armar(t)
	carrito_guardado(store, 20)
	elegir_cliente(store, 7)
	elegir_cliente(store, 8)
	assert.equal(store.state.cart.cart.id, undefined)
	assert.equal(store.state.cart.carrito_a_reemplazar_id, 20)
	await store.dispatch('cart/save')
	assert.equal(solo_carts(pedidos)[0].body.reemplaza_cart_id, 20)
	// Un carrito que nunca tuvo id (invitado sin guardar) no inventa ninguna marca.
	const otro = armar(t)
	otro.store.commit('cart/setCart', null)
	otro.store.state.cart.cart.articles.push(linea(1))
	await otro.store.dispatch('cart/save')
	const cuerpo = solo_carts(otro.pedidos)[0].body
	assert.equal(tiene_marca(cuerpo), false)
	assert.deepEqual(Object.keys(cuerpo).sort(), ['cart', 'commerce_id'])
})

// ---------------------------------------------------------------------------------------------
// CA9
// ---------------------------------------------------------------------------------------------
for (const caso_limpieza of ['cierre de pedido', 'separar carrito del pago', 'setCart(null)', 'setCart con carrito']) {
	test('CA9 ' + caso_limpieza + ' limpia la marca y el próximo POST no lleva reemplaza_cart_id', async t => {
		const { store, pedidos } = armar(t)
		carrito_guardado(store, 20)
		elegir_cliente(store, 7)
		// Precondición: hay marca pendiente (si no, el resto no demuestra nada).
		assert.equal(store.state.cart.carrito_a_reemplazar_id, 20)
		if (caso_limpieza === 'cierre de pedido') store.commit('cart/reset_checkout', { completado: { order_id: 30 } })
		if (caso_limpieza === 'separar carrito del pago') store.commit('cart/separar_carrito_del_pago')
		if (caso_limpieza === 'setCart(null)') store.commit('cart/setCart', null)
		if (caso_limpieza === 'setCart con carrito') store.commit('cart/setCart', { id: 99, articles: [linea(5)], promociones_vinoteca: [], combos: [] })
		assert.equal(store.state.cart.carrito_a_reemplazar_id, null)
		if (caso_limpieza === 'setCart con carrito') {
			// Ese carrito tiene id: el guardado es un PUT y nunca lleva la marca.
			await store.dispatch('cart/save')
			assert.equal(pedidos[0].metodo, 'PUT')
			assert.equal(tiene_marca(pedidos[0].body), false)
			return
		}
		store.state.cart.cart.articles.push(linea(9))
		await store.dispatch('cart/save')
		assert.equal(pedidos[0].metodo, 'POST')
		assert.equal(tiene_marca(pedidos[0].body), false)
	})
}

// ---------------------------------------------------------------------------------------------
// CA10
// ---------------------------------------------------------------------------------------------
test('CA10 dos guardados sin id seguidos: 1 POST y después 1 PUT con el id que devolvió', async t => {
	const post = diferida()
	const { store, pedidos } = armar(t, { guion: (p, sano) => p.metodo === 'POST' && p.url === '/api/carts' ? post.promise : undefined })
	// Carrito con líneas y sin id (como tras el reinicio del vendedor), sin marca.
	store.commit('cart/setCart', null)
	store.state.cart.cart.articles.push(linea(1, 2))
	const primero = store.dispatch('cart/save')
	const segundo = store.dispatch('cart/save')
	await turno()
	// Sin serialización salen DOS POST (dos carritos: uno queda huérfano con el mismo contenido).
	assert.deepEqual(pedidos.map(p => p.metodo), ['POST'])
	post.resolve({ data: { cart: { id: 50, articles: [linea(1, 2)], promociones_vinoteca: [], combos: [] } } })
	await Promise.all([primero, segundo])
	assert.deepEqual(pedidos.map(p => p.metodo), ['POST', 'PUT'])
	assert.equal(pedidos[1].body.id, 50)
	assert.equal(store.state.cart.saving, false)
})
test('CA10b si el POST falla el segundo guardado igual sale y ninguna promesa queda colgada', async t => {
	const primero_post = diferida()
	let posts = 0
	const { store, pedidos } = armar(t, { guion: (p, sano) => {
		if (p.metodo === 'POST' && p.url === '/api/carts') { posts++; return posts === 1 ? primero_post.promise : undefined }
		return undefined
	} })
	store.commit('cart/setCart', null)
	store.state.cart.cart.articles.push(linea(1))
	const primero = store.dispatch('cart/save')
	const segundo = store.dispatch('cart/save')
	await turno()
	assert.deepEqual(pedidos.map(p => p.metodo), ['POST'])
	primero_post.reject(error_http(500, { message: 'Server Error' }, 'post', '/api/carts'))
	// Ninguna queda colgada: el primero rechaza con su error, el segundo reintenta (POST) y resuelve.
	const resultado = await Promise.race([
		Promise.allSettled([primero, segundo]),
		new Promise(r => setTimeout(() => r('colgado'), 1000)),
	])
	assert.notEqual(resultado, 'colgado')
	assert.equal(resultado[0].status, 'rejected')
	assert.equal(resultado[1].status, 'fulfilled')
	assert.deepEqual(pedidos.map(p => p.metodo), ['POST', 'POST'])
	assert.equal(store.state.cart.cart.id, 21)
})

// ---------------------------------------------------------------------------------------------
// CA11
// ---------------------------------------------------------------------------------------------
test('CA11 dos pedidos consecutivos del vendedor (makeOrder real)', async t => {
	const { store, vm, pedidos } = armar(t)
	carrito_guardado(store, 20)
	// Pedido 1: elige el cliente 7 y confirma.
	elegir_cliente(store, 7)
	assert.equal(await vm.makeOrder(), true)
	// Sigue vendiendo en la misma sesión: agrega líneas (se guarda solo, sin marca) y elige el cliente 8.
	assert.equal(store.state.cart.cart.id, undefined)
	store.state.cart.cart.articles.push(linea(3, 2), linea(4, 1))
	await store.dispatch('cart/save')
	assert.equal(store.state.cart.cart.id, 22)
	elegir_cliente(store, 8)
	assert.equal(await vm.makeOrder(), true)
	const resumen = pedidos.map(p => {
		if (p.url === '/orders') return 'POST /orders cart=' + p.body.cart_id + ' buyer=' + p.body.buyer_id
		return p.metodo + ' ' + p.url + (p.body && tiene_marca(p.body) ? ' reemplaza=' + p.body.reemplaza_cart_id : ' sin-marca')
	})
	assert.deepEqual(resumen, [
		'POST /api/carts reemplaza=20',
		'POST /orders cart=21 buyer=7',
		'POST /api/carts sin-marca',
		'POST /api/carts reemplaza=22',
		'POST /orders cart=23 buyer=8',
	])
	assert.equal(pedidos.filter(p => p.url === '/orders').length, 2)
})

// ---------------------------------------------------------------------------------------------
// CA12
// ---------------------------------------------------------------------------------------------
test('CA12 pedido con carrito inexistente (422 carrito): mensaje claro, recarga y no va a Gracias', async t => {
	const { store, vm, pedidos, toasts, navegaciones } = armar(t, { guion: p => {
		if (p.url === '/orders') return Promise.reject(error_http(422, { codigo: 'carrito', message: MENSAJE_CARRITO }, 'post', '/orders'))
		return undefined
	} })
	carrito_guardado(store, 20)
	assert.equal(await vm.makeOrder(), false)
	assert.deepEqual(toasts.error, [MENSAJE_CARRITO])
	assert.ok(pedidos.some(p => p.metodo === 'GET' && p.url.indexOf('/api/carts/last-cart/') === 0), 'tenía que recargar el carrito del servidor')
	assert.equal(navegaciones.filter(n => n && n.name === 'Thanks').length, 0)
	assert.equal(store.state.cart.checkout_completado, null)
	// El servidor ya no tiene ese carrito: el store no puede seguir apuntando a un id muerto, o el
	// próximo envío vuelve a chocar. Las líneas quedan para que el comprador revise y reenvíe.
	assert.equal(store.state.cart.cart.id, undefined)
	assert.equal(store.state.cart.cart.articles.length, 2)
})
test('CA12b el mensaje del servidor se escapa y sin mensaje sale el texto de siempre', async t => {
	for (const [data, esperado] of [
		[{ codigo: 'carrito', message: '<img src=x onerror=alert(1)>' }, '&lt;img src=x onerror=alert(1)&gt;'],
		[{ codigo: 'carrito' }, MENSAJE_CARRITO],
	]) {
		const { store, vm, toasts } = armar(t, { guion: p => p.url === '/orders' ? Promise.reject(error_http(422, data, 'post', '/orders')) : undefined })
		carrito_guardado(store, 20)
		assert.equal(await vm.makeOrder(), false)
		assert.deepEqual(toasts.error, [esperado])
	}
})
test('CA12c el PUT del guardado con 404 (carrito borrado) muestra el mismo mensaje, recarga y no va a Gracias', async t => {
	const { store, vm, pedidos, toasts, navegaciones } = armar(t, { guion: p => {
		if (p.metodo === 'PUT') return Promise.reject(error_http(404, { codigo: 'carrito', message: MENSAJE_CARRITO }, 'put', '/api/carts'))
		return undefined
	} })
	carrito_guardado(store, 20)
	assert.equal(await vm.makeOrder(), false)
	assert.deepEqual(toasts.error, [MENSAJE_CARRITO])
	assert.ok(pedidos.some(p => p.metodo === 'GET' && p.url.indexOf('/api/carts/last-cart/') === 0))
	assert.equal(pedidos.filter(p => p.url === '/orders').length, 0)
	assert.equal(navegaciones.filter(n => n && n.name === 'Thanks').length, 0)
})
test('CA12d un 404 técnico (sin codigo carrito) no se le muestra tal cual al comprador', async t => {
	const { store, vm, toasts } = armar(t, { guion: p => {
		if (p.metodo === 'PUT') return Promise.reject(error_http(404, { message: 'No query results for model [App\\Cart] 20' }, 'put', '/api/carts'))
		return undefined
	} })
	carrito_guardado(store, 20)
	assert.equal(await vm.makeOrder(), false)
	assert.deepEqual(toasts.error, [MENSAJE_CARRITO])
})
