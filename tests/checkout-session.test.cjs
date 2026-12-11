const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const Vue = require('vue')
const Vuex = require('vuex')
const axios = require('axios')
Vue.use(Vuex)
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
const Buyer = load('components/payment/components/Buyer.vue').default
function caso() {
	const store = new Vuex.Store({ modules: {
		cart: { ...Cart, state: JSON.parse(JSON.stringify(Cart.state)), actions: { ...Cart.actions, save() { return [] } } },
		auth: { namespaced: true, state: { user: null, authenticated: false }, mutations: {
			setUser(s, u) { s.user = u }, setAuthenticated(s, v) { s.authenticated = v }, setLoading() {}, setMessage() {},
		} },
		commerce: { namespaced: true, state: { commerce: { id: 1, owner_id: 10 } }, mutations: { setCommerce(s, v) { s.commerce = v } } },
		buyer_addresses: { ...Addresses, state: JSON.parse(JSON.stringify(Addresses.state)) },
		orders: { namespaced: true, state: { order: null }, actions: { getCurrentOrder() { return Promise.reject(new Error('auxiliar')) } } },
	}, plugins: [Session.observar_checkout] })
	store.commit('cart/set_buyer_field', { field: 'email', value: 'prueba@example.test' })
	store.commit('cart/set_buyer_field', { field: 'address', value: 'Borrador' })
	store.commit('cart/setCart', { id: 20, articles: [{ id: 1, pivot: { amount: 1, price: 50 } }], promociones_vinoteca: [], payment_id: 'pago-1', payment_status: 'pending' })
	const vm = {
		...methods, $store: store, user: { id: 4 }, total: 50, canMakeOrder() { return true },
		verificar_modo_del_pedido() {}, $api: { post() { return Promise.resolve({ data: { order_id: 30 } }) } },
		$router: { push() {}, replace() { return Promise.resolve() } }, deleteCartAfterOrder() { return Promise.reject(new Error('delete auxiliar')) },
		logoutGuestAfterOrder() { return Promise.reject(new Error('logout auxiliar')) },
		es_corte_por_articulos_no_disponibles() { return false }, manejar_articulos_no_disponibles() { return false },
		manejar_error_consulta_stock() { return false }, manejar_error_de_direccion() { return false }, manejar_error_de_envio() { return false },
	}
	Object.defineProperty(vm, 'cart', { get: () => store.state.cart.cart })
	return { store, vm }
}
test('U2-01 segundo pedido vacío; éxito y fallos auxiliares no se convierten en compra fallida', async () => {
	const { store, vm } = caso()
	assert.equal(await vm.makeOrder(), true)
	assert.deepEqual({ ...store.state.cart.buyer }, Session.comprador_vacio())
	assert.equal(store.state.cart.cart.articles.length, 0)
	assert.equal(store.state.cart.checkout_completado.order_id, 30)
	assert.equal(store.state.cart.checkout_generation, 1)
	assert.equal(await vm.makeOrder(), false)
})
test('U2-02 éxito antes del pago vacía borrador y conserva identificador y total', async () => {
	const { store, vm } = caso()
	assert.equal(await vm.makeOrder(true), true)
	assert.equal(store.state.cart.buyer.email, '')
	assert.equal(store.state.cart.checkout_completado.payment_id, 'pago-1')
	assert.equal(store.state.cart.checkout_completado.total, 50)
})
test('U2-03 error del endpoint conserva borrador para reintentar', async () => {
	const { store, vm } = caso()
	vm.$api.post = () => Promise.reject(new Error('endpoint falso'))
	assert.equal(await vm.makeOrder(), null)
	assert.equal(store.state.cart.buyer.address, 'Borrador')
	assert.equal(store.state.cart.cart.id, 20)
	assert.equal(store.state.cart.checkout_generation, 0)
})
test('U2-04 buyer, owner, cliente vendedor y logout invalidan datos sin modificar perfil', () => {
	for (const tipo of ['buyer', 'owner', 'cliente', 'logout']) {
		const { store } = caso()
		store.commit('auth/setUser', { id: 2, email: 'prueba@example.test', name: 'Perfil' })
		store.commit('cart/set_buyer_field', { field: 'address', value: 'Vieja' })
		if (tipo === 'buyer') store.commit('auth/setUser', { id: 3 })
		if (tipo === 'owner') store.commit('commerce/setCommerce', { id: 1, owner_id: 99 })
		if (tipo === 'cliente') {
			store.commit('cart/set_buyer_id', 7)
			store.commit('cart/set_selected_buyer', { id: 7 })
			assert.equal(store.state.cart.buyer_id, 7)
		}
		if (tipo === 'logout') store.commit('auth/setUser', null)
		assert.equal(store.state.cart.buyer.address, '', tipo)
		assert.equal(store.state.cart.checkout_generation, 1, tipo)
		if (tipo !== 'buyer' && tipo !== 'logout') assert.equal(store.state.auth.user.name, 'Perfil')
	}
})
test('U2-05 identidad transitoria invitada preserva dirección y borrador', () => {
	const { store } = caso()
	store.commit('auth/setUser', { id: 2, email: 'prueba@example.test' })
	assert.equal(store.state.cart.buyer.address, 'Borrador')
	assert.equal(store.state.cart.checkout_generation, 0)
})
function prefill(store, api) {
	return new Vue({
		store, data: Buyer.data, computed: { buyer() { return store.state.cart.buyer }, commerce() { return store.state.commerce.commerce } },
		watch: Buyer.watch, methods: Buyer.methods, beforeCreate() { this.$api = api },
	})
}
test('U2-06 prefill tardío ignora email, generación y owner distintos', async () => {
	for (const cambio of ['email', 'generacion', 'owner']) {
		const { store } = caso()
		let resolver
		const vm = prefill(store, { post: () => new Promise(r => { resolver = r }) })
		store.commit('cart/set_buyer_field', { field: 'address', value: '' })
		vm.buscar_direccion_guardada()
		if (cambio === 'email') store.commit('cart/set_buyer_field', { field: 'email', value: 'otra@example.test' })
		if (cambio === 'generacion') store.commit('cart/reset_checkout')
		if (cambio === 'owner') store.commit('commerce/setCommerce', { id: 2, owner_id: 20 })
		resolver({ data: { found: true, address: 'Tardía' } })
		await new Promise(r => setImmediate(r))
		assert.equal(store.state.cart.buyer.address, '', cambio)
		vm.$destroy()
	}
})
test('U2-07 prefill legítimo completa vacíos y respeta edición manual', async () => {
	const { store } = caso()
	let resolver
	const vm = prefill(store, { post: () => new Promise(r => { resolver = r }) })
	vm.buscar_direccion_guardada()
	store.commit('cart/set_buyer_field', { field: 'address', value: 'Manual' })
	resolver({ data: { found: true, address: 'Guardada', ciudad: 'Ciudad' } })
	await new Promise(r => setImmediate(r))
	assert.equal(store.state.cart.buyer.address, 'Manual')
	assert.equal(store.state.cart.buyer.ciudad, 'Ciudad')
	vm.$destroy()
})
test('U2-08 direcciones de cuenta tardías no contaminan otra generación', async t => {
	const { store } = caso()
	const anterior = axios.defaults.adapter
	t.after(() => { axios.defaults.adapter = anterior })
	let resolver
	axios.defaults.adapter = config => new Promise(r => { resolver = data => r({ data, status: 200, headers: {}, config }) })
	const pendiente = store.dispatch('buyer_addresses/fetch')
	await new Promise(r => setImmediate(r))
	store.commit('commerce/setCommerce', { id: 2 })
	resolver({ models: [{ id: 5, street: 'Anterior' }] })
	await pendiente
	assert.equal(store.state.buyer_addresses.models.length, 0)
	assert.equal(store.state.buyer_addresses.loading, false)
})
test('U2-09 éxito tardío no borra el nuevo borrador', async () => {
	const { store, vm } = caso()
	let resolver
	vm.$api.post = () => new Promise(r => { resolver = r })
	const pendiente = vm.makeOrder(true)
	await new Promise(r => setImmediate(r))
	store.commit('cart/reset_checkout')
	store.commit('cart/set_buyer_field', { field: 'address', value: 'Nuevo' })
	resolver({ data: { order_id: 30 } })
	assert.equal(await pendiente, true)
	assert.equal(store.state.cart.buyer.address, 'Nuevo')
})

// QA2: auxiliares productivos, HTTP diferido y store con la frontera real de sesión.
function diferida() {
	let resolve, reject
	const promise = new Promise((r, j) => { resolve = r; reject = j })
	return { promise, resolve, reject }
}
const turno = () => new Promise(r => setImmediate(r))
function postOrden(t, { invitado = true, resumen = null, borrado = null, logout = null } = {}) {
	const { store, vm } = caso()
	const Orders = load('store/orders').default
	store.hotUpdate({ modules: { orders: Orders } })
	store.commit('auth/setUser', { id: 4, email: 'prueba@example.test' })
	if (!invitado) store.commit('auth/setAuthenticated', true)
	// Preparar pedido después de los cambios iniciales de identidad.
	store.commit('cart/setCart', { id: 20, articles: [{ id: 1, pivot: { amount: 1, price: 50 } }], promociones_vinoteca: [] })
	const llamadas = [], efectos = []
	store.subscribe(m => { if (['auth/setLoading', 'auth/setMessage', 'orders/setOrder'].includes(m.type)) efectos.push(m.type) })
	const anterior = axios.defaults.adapter
	t.after(() => { axios.defaults.adapter = anterior })
	axios.defaults.adapter = config => {
		llamadas.push('resumen')
		return (resumen ? resumen.promise : Promise.resolve({ id: 30 })).then(order => ({ data: { order }, status: 200, headers: {}, config }))
	}
	vm.puede_comprar_sin_login = invitado
	vm.deleteCartAfterOrder = methods.deleteCartAfterOrder
	vm.logoutGuestAfterOrder = methods.logoutGuestAfterOrder
	vm.$router.push = () => llamadas.push('Thanks')
	vm.$api = {
		post(url) {
			llamadas.push(url)
			return url === '/orders' ? Promise.resolve({ data: { order_id: 30 } }) : logout ? logout.promise : Promise.resolve()
		},
		delete() { llamadas.push('delete'); return borrado ? borrado.promise : Promise.resolve() },
	}
	return { store, vm, llamadas, efectos }
}
function sesionB(store, cambio = 'auth') {
	if (cambio === 'auth') { store.commit('auth/setAuthenticated', true); store.commit('auth/setUser', { id: 99 }) }
	if (cambio === 'comercio') store.commit('commerce/setCommerce', { id: 2, owner_id: 90 })
	if (cambio === 'owner') store.commit('commerce/setCommerce', { id: 1, owner_id: 90 })
	if (cambio === 'generacion') store.commit('cart/reset_checkout')
	if (cambio === 'ida-vuelta') { const a = store.state.auth.user; store.commit('auth/setUser', { id: 99 }); store.commit('auth/setUser', a) }
	store.commit('cart/set_buyer_field', { field: 'address', value: 'B' })
	store.commit('cart/set_buyer_field', { field: 'email', value: 'b@example.test' })
}
for (const cambio of ['auth', 'comercio', 'owner', 'generacion', 'ida-vuelta']) {
	test(`QA2 resumen tardío no publica ni continúa sobre B: ${cambio}`, async t => {
		const resumen = diferida()
		const { store, vm, llamadas, efectos } = postOrden(t, { resumen })
		const p = vm.makeOrder()
		await turno()
		assert.deepEqual(llamadas, ['/orders', 'resumen'])
		sesionB(store, cambio)
		const tokenB = Session.capturar_checkout(store.state), n = efectos.length
		resumen.resolve({ id: 30 })
		assert.equal(await p, true)
		assert.equal(store.state.orders.order, null)
		assert.deepEqual(llamadas, ['/orders', 'resumen'])
		assert.equal(Session.capturar_checkout(store.state), tokenB)
		assert.equal(store.state.cart.buyer.address, 'B')
		assert.equal(efectos.length, n)
	})
}
for (const rechazo of [false, true]) {
	test(`QA2 logout tardío conserva auth y borrador B: rechazo=${rechazo}`, async t => {
		const logout = diferida()
		const { store, vm, llamadas, efectos } = postOrden(t, { logout })
		const p = vm.makeOrder()
		await turno()
		assert.ok(llamadas.includes('buyer/logout'))
		sesionB(store)
		const tokenB = Session.capturar_checkout(store.state), n = efectos.length
		if (rechazo) logout.reject(new Error('logout falló')); else logout.resolve()
		assert.equal(await p, true)
		assert.equal(store.state.auth.user.id, 99)
		assert.equal(store.state.auth.authenticated, true)
		assert.equal(store.state.cart.buyer.address, 'B')
		assert.equal(Session.capturar_checkout(store.state), tokenB)
		assert.ok(!llamadas.includes('Thanks'))
		assert.equal(efectos.length, n)
	})
}
test('QA2 cambio durante delete no envía logout con B', async t => {
	const borrado = diferida()
	const { store, vm, llamadas } = postOrden(t, { borrado })
	const p = vm.makeOrder()
	await turno()
	assert.ok(llamadas.includes('delete'))
	sesionB(store)
	borrado.resolve()
	assert.equal(await p, true)
	assert.ok(!llamadas.includes('buyer/logout'))
	assert.ok(!llamadas.includes('Thanks'))
	assert.equal(store.state.cart.buyer.address, 'B')
})
for (const invitado of [true, false]) {
	test(`QA2 estable conserva resumen y Thanks, invitado=${invitado}`, async t => {
		const { store, vm, llamadas } = postOrden(t, { invitado })
		assert.equal(await vm.makeOrder(), true)
		assert.equal(store.state.orders.order.id, 30)
		assert.equal(llamadas.filter(x => x === '/orders').length, 1)
		assert.equal(llamadas.includes('buyer/logout'), invitado)
		assert.ok(llamadas.includes('Thanks'))
		assert.equal(store.state.auth.user === null, invitado)
		assert.equal(store.state.cart.checkout_completado.order_id, 30)
	})
}
test('QA2 action sin token captura defensivamente y no publica resumen tardío', async t => {
	const resumen = diferida()
	const { store, llamadas } = postOrden(t, { resumen })
	const p = store.dispatch('orders/getCurrentOrder')
	await turno()
	sesionB(store)
	resumen.resolve({ id: 30 })
	await p
	assert.deepEqual(llamadas, ['resumen'])
	assert.equal(store.state.orders.order, null)
})
for (const cambio of ['ida-vuelta', 'generacion', 'solo-auth-ida-vuelta']) {
	test(`QA2 logout pendiente no resucita continuación: ${cambio}`, async t => {
		const logout = diferida()
		const { store, vm, llamadas } = postOrden(t, { logout })
		const p = vm.makeOrder()
		await turno()
		if (cambio === 'solo-auth-ida-vuelta') {
			store.commit('auth/setAuthenticated', true)
			store.commit('auth/setAuthenticated', false)
			sesionB(store, 'sin-cambio')
		} else sesionB(store, cambio)
		const tokenB = Session.capturar_checkout(store.state)
		logout.resolve()
		assert.equal(await p, true)
		assert.equal(Session.capturar_checkout(store.state), tokenB)
		assert.equal(store.state.auth.user.id, 4)
		assert.equal(store.state.cart.buyer.address, 'B')
		assert.ok(!llamadas.includes('Thanks'))
	})
}
test('QA2 auxiliares con captura obsoleta no inician HTTP', async t => {
	const { store, vm, llamadas } = postOrden(t)
	const sesion = Session.capturar_checkout(store.state)
	sesionB(store)
	await store.dispatch('orders/getCurrentOrder', sesion)
	await vm.deleteCartAfterOrder(20, { sesion })
	await vm.logoutGuestAfterOrder({ sesion })
	assert.deepEqual(llamadas, [])
	assert.equal(store.state.cart.buyer.address, 'B')
})
test('QA2 fallos delete y logout estables conservan éxito y navegación única', async t => {
	const borrado = diferida(), logout = diferida()
	const { store, vm, llamadas } = postOrden(t, { borrado, logout })
	const p = vm.makeOrder()
	await turno()
	borrado.reject(new Error('borrado falló'))
	await turno()
	logout.reject(new Error('logout falló'))
	assert.equal(await p, true)
	assert.equal(store.state.auth.user, null)
	assert.equal(store.state.cart.checkout_completado.order_id, 30)
	assert.deepEqual(llamadas, ['/orders', 'resumen', 'delete', 'buyer/logout', 'Thanks'])
})

// QA2 síncrono: configuración de comercio independiente del estado autenticado.
function postOrdenSync(t, autenticado = false, guest = true) {
	const caso = postOrden(t)
	const { store, vm, llamadas } = caso
	store.commit('auth/setAuthenticated', autenticado)
	store.commit('cart/setCart', { id: 20, articles: [{ id: 1, pivot: { amount: 1, price: 50 } }], promociones_vinoteca: [] })
	store.commit('commerce/setCommerce', { id: 1, owner_id: 10, online_configuration: { register_to_buy: guest ? 0 : 1 } })
	const Generals = load('mixins/generals').default
	Object.defineProperty(vm, 'puede_comprar_sin_login', { get: () => Generals.computed.puede_comprar_sin_login.call({ commerce: store.state.commerce.commerce }) })
	const Router = require('vue-router')
	Vue.use(Router)
	const router = new Router({ mode: 'abstract', routes: [{ name: 'Thanks', path: '/gracias', component: {} }] })
	vm.$router = router
	router.afterEach(() => llamadas.push('Thanks'))
	store.hotUpdate({ modules: { auth: { namespaced: true, mutations: {
		setUser(s, u) { s.user = u }, setAuthenticated(s, v) { s.authenticated = v },
		setLoading(s, v) { Vue.set(s, 'loading', v) }, setMessage(s, v) { Vue.set(s, 'message', v) },
	} } } })
	return caso
}
for (const cambio of ['auth', 'ida-vuelta', 'generacion']) {
	test(`QA2 sync reset exitoso no adopta sesión interpuesta: ${cambio}`, async t => {
		const { store, vm, llamadas } = postOrdenSync(t)
		let tokenB, efectosB
		const posteriores = []
		store.subscribe(m => {
			if (tokenB) posteriores.push(m.type)
			if (m.type !== 'cart/reset_checkout' || !m.payload || !m.payload.completado) return
			sesionB(store, cambio)
			tokenB = Session.capturar_checkout(store.state)
			efectosB = JSON.stringify(store.state.cart)
		})
		assert.equal(await vm.makeOrder(), true)
		assert.deepEqual(llamadas, ['/orders'])
		assert.equal(Session.capturar_checkout(store.state), tokenB)
		assert.equal(JSON.stringify(store.state.cart), efectosB)
		assert.deepEqual(posteriores, [])
	})
}
test('QA2 sync overlay revalida antes de borrar mensaje de B', async t => {
	const { store, vm, llamadas } = postOrdenSync(t)
	let abierta = false
	const posteriores = []
	store.subscribe(m => {
		if (abierta) posteriores.push(m.type)
		if (m.type !== 'auth/setLoading' || m.payload !== false || abierta) return
		sesionB(store)
		store.commit('auth/setMessage', 'Mensaje privado B')
		abierta = true
	})
	assert.equal(await vm.makeOrder(), true)
	assert.equal(store.state.auth.message, 'Mensaje privado B')
	assert.deepEqual(posteriores, [])
	assert.ok(!llamadas.includes('Thanks'))
	assert.equal(store.state.cart.buyer.address, 'B')
})
for (const autenticado of [true, false]) for (const guest of [true, false]) {
	test(`QA2 sync matriz auth=${autenticado} config guest=${guest} conserva resumen legítimo`, async t => {
		const { store, vm, llamadas } = postOrdenSync(t, autenticado, guest)
		assert.equal(await vm.makeOrder(), true)
		assert.equal(store.state.cart.checkout_completado.order_id, 30)
		assert.equal(store.state.orders.order.id, 30)
		assert.equal(llamadas.includes('buyer/logout'), guest)
		assert.ok(llamadas.includes('Thanks'))
		assert.equal(store.state.auth.user === null, guest)
	})
}
for (const tipo of ['auth/setAuthenticated', 'auth/setUser']) {
	test(`QA2 sync logout propio interrumpido por B en ${tipo} no preserva resumen privado`, async t => {
		const { store, vm, llamadas } = postOrdenSync(t, true, true)
		let abierta = false, tokenB, borradorB
		store.subscribe(m => {
			if (abierta || m.type !== tipo || m.payload) return
			abierta = true
			sesionB(store)
			tokenB = Session.capturar_checkout(store.state)
			borradorB = JSON.stringify(store.state.cart)
		})
		assert.equal(await vm.makeOrder(), true)
		assert.equal(Session.capturar_checkout(store.state), tokenB)
		assert.equal(JSON.stringify(store.state.cart), borradorB)
		assert.equal(store.state.cart.checkout_completado, null)
		assert.equal(store.state.auth.user.id, 99)
		assert.ok(!llamadas.includes('Thanks'))
	})
}
for (const tipo of ['auth/setAuthenticated', 'auth/setUser']) {
	test(`QA2 sync cierre externo ${tipo} no conserva resumen fuera de la excepción propia`, async t => {
		const { store, vm } = postOrdenSync(t, true, false)
		assert.equal(await vm.makeOrder(), true)
		assert.equal(store.state.cart.checkout_completado.order_id, 30)
		store.commit(tipo, tipo === 'auth/setUser' ? null : false)
		assert.equal(store.state.cart.checkout_completado, null)
	})
}

// QA2 direcciones: interposición dentro del reset del observer, no después del logout.
function direccionesQA2(store, id = 999, comprador = 99) {
	store.commit('buyer_addresses/set_models', [{ id }])
	store.commit('buyer_addresses/set_cargada_para', comprador)
}
for (const autenticado of [true, false]) for (const cambio of ['auth', 'ida-vuelta', 'generacion']) {
	test(`QA2 direcciones reset anidado auth=${autenticado} cambio=${cambio} no limpia contexto interpuesto`, async t => {
		const { store, vm, llamadas } = postOrdenSync(t, autenticado, true)
		let interpuesto = false, foto, token, direccion, mensaje
		const tardios = []
		store.subscribe(m => {
			if (foto && ['buyer_addresses/limpiar', 'cart/reset_checkout'].includes(m.type)) tardios.push(m.type)
			if (interpuesto || m.type !== 'cart/reset_checkout' || !m.payload || !m.payload.conservar_resumen) return
			interpuesto = true
			if (cambio === 'auth') sesionB(store)
			if (cambio === 'ida-vuelta') sesionB(store, 'ida-vuelta')
			if (cambio === 'generacion') sesionB(store, 'generacion')
			store.commit('auth/setMessage', 'Mensaje privado interpuesto')
			direccionesQA2(store)
			token = Session.capturar_checkout(store.state)
			foto = JSON.stringify({ auth: store.state.auth, cart: store.state.cart })
			direccion = JSON.stringify(store.state.buyer_addresses)
			mensaje = store.state.auth.message
		})
		assert.equal(await vm.makeOrder(), true)
		assert.equal(interpuesto, true)
		assert.equal(Session.capturar_checkout(store.state), token)
		assert.equal(JSON.stringify({ auth: store.state.auth, cart: store.state.cart }), foto)
		assert.equal(JSON.stringify(store.state.buyer_addresses), direccion)
		assert.deepEqual(store.state.buyer_addresses.models.map(m => ({ ...m })), [{ id: 999 }])
		assert.equal(store.state.buyer_addresses.cargada_para, 99)
		assert.equal(store.state.auth.message, mensaje)
		assert.equal(store.state.cart.checkout_completado, null)
		assert.equal(store.state.cart.buyer.address, 'B')
		if (cambio === 'auth') {
			assert.equal(store.state.auth.user.id, 99)
			assert.equal(store.state.auth.authenticated, true)
		}
		assert.ok(!llamadas.includes('Thanks'))
		assert.deepEqual(tardios, [])
	})
}
for (const autenticado of [true, false]) for (const guest of [true, false]) {
	test(`QA2 direcciones matriz estable auth=${autenticado} guest=${guest} conserva limpieza legítima`, async t => {
		const { store, vm, llamadas } = postOrdenSync(t, autenticado, guest)
		direccionesQA2(store, 444, 4)
		assert.equal(await vm.makeOrder(), true)
		assert.equal(store.state.cart.checkout_completado.order_id, 30)
		assert.equal(store.state.orders.order.id, 30)
		assert.equal(llamadas.includes('buyer/logout'), guest)
		assert.equal(llamadas.filter(x => x === 'Thanks').length, 1)
		assert.equal(store.state.auth.user === null, guest)
		assert.deepEqual(store.state.buyer_addresses.models.map(m => ({ ...m })), guest ? [] : [{ id: 444 }])
		assert.equal(store.state.buyer_addresses.cargada_para, guest ? null : 4)
	})
}
for (const cambio of ['comprador', 'comercio', 'cliente', 'logout']) {
	test(`QA2 direcciones cambio externo ${cambio} limpia datos privados`, async t => {
		const { store, vm } = postOrdenSync(t, true, false)
		assert.equal(await vm.makeOrder(), true)
		direccionesQA2(store, 444, 4)
		store.commit('cart/set_buyer_field', { field: 'address', value: 'Privada A' })
		if (cambio === 'comprador') store.commit('auth/setUser', { id: 99 })
		if (cambio === 'comercio') store.commit('commerce/setCommerce', { id: 2, owner_id: 90 })
		if (cambio === 'cliente') store.commit('cart/set_selected_buyer', { id: 99 })
		if (cambio === 'logout') store.commit('auth/setAuthenticated', false)
		assert.deepEqual(store.state.buyer_addresses.models, [])
		assert.equal(store.state.buyer_addresses.cargada_para, null)
		assert.equal(store.state.cart.buyer.address, '')
		assert.equal(store.state.cart.checkout_completado, null)
		if (cambio === 'cliente') assert.equal(store.state.cart.selected_buyer.id, 99)
	})
}

// QA3: ready/check/confirmar y observer reales; sólo transporte y navegación sintéticos.
const BtnIdentificacion = load('components/payment/components/BtnSave.vue').default

test('un cambio tardío del importe de Mercado Pago no repone el carrito de la cuenta anterior', async () => {
	const { store, vm } = caso()
	const respuesta = diferida()
	const avisos = []
	const llamadas = []
	store.commit('cart/setCart', { ...vm.cart, precio_web_ajustado: { subtotal: 50 } })
	vm.cuotas_mp_elegida = null
	vm.cortar_si_el_guardado_descarto = () => {}
	vm.$toast = { error(mensaje) { avisos.push(mensaje) } }
	vm.$api.post = (url, body) => {
		llamadas.push({ url, esperado: body.subtotal_ajustado_esperado })
		return respuesta.promise
	}

	const pendiente = BtnIdentificacion.methods.pagar_con_mercado_pago.call(vm)
	await turno()
	assert.deepEqual(llamadas, [{ url: 'mercado-pago/preference', esperado: 50 }])
	sesionB(store)
	store.commit('cart/setCart', { id: 99, articles: [], promociones_vinoteca: [] })
	respuesta.reject({ response: { status: 409, data: {
		codigo: 'subtotal_ajustado_cambio', cart: { id: 20, articles: [], promociones_vinoteca: [] },
	} } })
	await pendiente

	assert.equal(store.state.cart.cart.id, 99)
	assert.deepEqual(avisos, [])
})

test('el pedido valida lo que se vio si el primer ajuste apareció al guardar el carrito', async () => {
	const { store, vm } = caso()
	const solicitudes = []
	vm.total_web = 50
	vm.$toast = { error() {} }
	vm.cortar_si_el_guardado_descarto = () => {}
	store._actions['cart/save'] = [() => {
		store.commit('cart/setCart', { ...vm.cart, total: 75, precio_web_ajustado: { subtotal: 75 } })
		return Promise.resolve([])
	}]
	vm.$api.post = (url, body) => {
		solicitudes.push({ url, esperado: body.subtotal_ajustado_esperado })
		return Promise.reject({ response: { status: 409, data: { codigo: 'subtotal_ajustado_cambio' } } })
	}

	assert.equal(await vm.makeOrder(false, false, true), false)
	assert.deepEqual(solicitudes, [{ url: '/orders', esperado: 50 }])
})

function identificacionQA3() {
 const { store, vm } = caso(), requests = [], routes = [], errors = []
 Object.assign(vm, BtnIdentificacion.methods, { procesando: false, captcha_listo: true,
  puede_comprar_sin_login: true, payment_methods: [{}], cart_payment_method: { id: 1 },
  direcciones_de_envio_activas: false, envio_zipnova_elegido: false, pedido_a_consultar: false,
  is_mp: false, is_payway: true, flag_activo() { return false },
  $toast: { error(m) { errors.push(m) } },
  $router: { push(r) { routes.push(r.name); return Promise.resolve() } },
 })
 for (const key of ['user', 'authenticated']) Object.defineProperty(vm, key, { configurable: true, get: () => store.state.auth[key] })
 Object.defineProperty(vm, 'commerce', { get: () => ({ ...store.state.commerce.commerce, online_configuration: {} }) })
 store.state.delivery_day = { models: [] }
 store.commit('cart/setCart', { ...store.state.cart.cart, deliver: 0 })
 for (const [field, value] of Object.entries({ name: 'Invitado', phone: '123', ciudad: 'Córdoba' })) store.commit('cart/set_buyer_field', { field, value })
 let resolve, reject
 vm.$api.post = (url, body) => { requests.push({ url, body }); return url === 'buyer' ? new Promise((r, j) => { resolve = r; reject = j }) : Promise.resolve({ data: { order_id: 30 } }) }
 return { store, vm, requests, routes, errors, ok(model = { id: 7, email: 'prueba@example.test' }) { resolve({ data: { model } }) }, fail() { reject(new Error('HTTP sintético')) } }
}
function interponerQA3(f, tipo) {
 const s = f.store, original = s.state.commerce.commerce
 if (tipo === 'comercio') s.commit('commerce/setCommerce', { id: 2, owner_id: 20 })
 if (tipo === 'owner') s.commit('commerce/setCommerce', { id: 1, owner_id: 20 })
 if (tipo === 'B' || tipo === 'ABA') {
  s.commit('auth/setUser', { id: 99, email: 'b@example.test' })
  s.commit('auth/setAuthenticated', true)
 }
 if (tipo === 'ABA') {
  s.commit('auth/setAuthenticated', false)
  s.commit('auth/setUser', null)
  s.commit('commerce/setCommerce', original)
 }
 if (tipo === 'reset') s.commit('cart/reset_checkout')
 if (tipo === 'email') s.commit('cart/set_buyer_field', { field: 'email', value: 'otro@example.test' })
 s.commit('cart/set_buyer_field', { field: 'address', value: 'Borrador B' })
 s.commit('buyer_addresses/set_models', [{ id: 999 }])
 s.commit('buyer_addresses/set_cargada_para', 99)
 s.state.auth.message = 'Mensaje B'
}
const snapshotQA3 = f => JSON.stringify(f.store.state)
for (const tipo of ['B', 'comercio', 'owner', 'reset', 'ABA', 'email']) {
 for (const resultado of ['ok', 'error', 'incompleto']) test(`QA3 buyer diferido ${tipo} ${resultado}: sin efectos sobre contexto nuevo`, async () => {
  const f = identificacionQA3(), pending = f.vm.payway()
  interponerQA3(f, tipo)
  const before = snapshotQA3(f), commits = []
  f.store.subscribe(m => commits.push(m.type))
  if (resultado === 'error') f.fail()
  else f.ok(resultado === 'incompleto' ? {} : undefined)
  await pending
  assert.equal(snapshotQA3(f), before)
  assert.deepEqual(commits, [])
  assert.deepEqual(f.routes, [])
  assert.deepEqual(f.errors, [])
  assert.deepEqual(f.requests.map(r => r.url), ['buyer'])
 })
}
for (const tipo of ['B', 'ABA', 'reset', 'comercio']) test(`QA3 subscriber síncrono setUser ${tipo}: no adopta estado posterior`, async () => {
 const f = identificacionQA3(), pending = f.vm.payway()
 let before, armed = true
 const commits = []
 f.store.subscribe(m => {
  if (armed && m.type === 'auth/setUser' && m.payload.id === 7) {
   armed = false
   interponerQA3(f, tipo)
   if (tipo === 'ABA') {
    // Volver exactamente a la identidad/email previstos, pero con generación nueva.
    f.store.commit('cart/set_buyer_field', { field: 'email', value: 'prueba@example.test' })
    f.store.commit('auth/setUser', { id: 7, email: 'prueba@example.test' })
   }
   before = snapshotQA3(f)
  } else if (before) commits.push(m.type)
 })
 f.ok(); await pending
 assert.ok(before)
 assert.equal(snapshotQA3(f), before)
 assert.deepEqual(commits, [])
 assert.deepEqual(f.routes, [])
 assert.deepEqual(f.errors, [])
 assert.deepEqual(f.requests.map(r => r.url), ['buyer'])
})
test('QA3 identificación legítima desde null conserva generación/dirección y navega Payway', async () => {
 const f = identificacionQA3(), before = f.store.state.cart.checkout_generation
 const pending = f.vm.payway()
 f.vm.payway()
 assert.equal(f.requests.length, 1)
 f.ok(); await pending
 assert.equal(f.store.state.auth.user.id, 7)
 assert.equal(f.store.state.auth.authenticated, false)
 assert.equal(f.store.state.cart.checkout_generation, before)
 assert.equal(f.store.state.cart.buyer.address, 'Borrador')
 assert.deepEqual(f.routes, ['PaymentCard'])
 assert.equal(f.vm.procesando, false)
})
test('QA3 identificación legítima continúa pedido común con makeOrder real y token CAPTCHA', async () => {
 const f = identificacionQA3()
 load('store/cart').recibir_token_captcha(f.store.state, load('store/cart').contexto_captcha(f.store.state), 'token-sintetico')
 const pending = f.vm.ready(false)
 f.ok(); await pending
 assert.deepEqual(f.requests.map(r => r.url), ['buyer', '/orders'])
 assert.equal(f.requests[1].body.buyer.id, 7)
 assert.equal(f.requests[1].body.captcha_token, 'token-sintetico')
 assert.deepEqual(f.routes, ['Thanks'])
 assert.equal(f.store.state.cart.buyer.address, '')
})
test('QA3 error estable conserva datos y habilita reintento real sin identificación duplicada', async () => {
 const f = identificacionQA3(), before = snapshotQA3(f)
 let pending = f.vm.payway(); f.fail(); await pending
 assert.equal(snapshotQA3(f), before)
 assert.equal(f.vm.procesando, false)
 assert.equal(f.errors.length, 1)
 pending = f.vm.payway(); f.vm.payway(); f.ok(); await pending
 assert.equal(f.requests.length, 2)
 assert.deepEqual(f.routes, ['PaymentCard'])
})
