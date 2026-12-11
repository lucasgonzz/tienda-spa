/*
 * Misión tienda-total-inicial-y-margen-tarjeta: el total inicial del checkout (`total_web`) no puede volver a
 * sumar el recargo web (`online_price_surchage`) a los artículos de un carrito LOCAL, cuyo `pivot.price` ya lo
 * trae (articlePriceEfectivo). Los carritos con `cart.total` del servidor (incluidos los persistidos mixtos con
 * combos y promos) conservan `total * (1 + recargo / 100)`, y los combos/promos locales (precio crudo) conservan
 * su ajuste. Además, el margen entre el selector de cuotas y el formulario de tarjeta.
 *
 * Patrón de carga: babel + commonjs sobre el mixin y el store reales (igual que `envio-gratis-forma-propia`).
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')
const Vuex = require('vuex')
Vue.use(Vuex)
Vue.config.productionTip = false
Vue.config.devtools = false

const raiz = path.resolve(__dirname, '..')
const cache = new Map()
/**
 * Carga un módulo (o el script de un .vue) de src/ transformado con babel a commonjs.
 * @param {string} archivo ruta absoluta
 * @returns {object} exports
 */
function local(archivo) {
	// Sin extensión: .js y, si no existe, .vue (los imports de componentes no llevan extensión).
	if (!path.extname(archivo)) archivo += fs.existsSync(archivo + '.js') ? '.js' : '.vue'
	if (cache.has(archivo)) return cache.get(archivo).exports
	let fuente = fs.readFileSync(archivo, 'utf8')
	if (archivo.endsWith('.vue')) fuente = compiler.parseComponent(fuente).script.content
	const codigo = babel.transformSync(fuente, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
	const modulo = { exports: {} }
	cache.set(archivo, modulo)
	const resolver = nombre => nombre === '@/utils/tracking' ? { trackear() {}, enviar_cola() {}, TIPOS_EVENTO: {} }
		: nombre === '@/mixins/payment_set_height' ? { default: {} }
		: nombre === '@/runtime_config' ? { env: () => '' }
		: nombre.startsWith('@/') ? local(path.resolve(raiz, 'src', nombre.slice(2)))
		: nombre.startsWith('.') ? local(path.resolve(path.dirname(archivo), nombre))
		: require(nombre)
	new Function('require', 'module', 'exports', codigo)(resolver, modulo, modulo.exports)
	return modulo.exports
}
const load = nombre => local(path.resolve(raiz, 'src', nombre))

/**
 * Store real (módulos cart/commerce/delivery_zones/auth/orders) con recargo web configurable.
 * @param {object} o {carrito, recargo, zona, medio_de_pago}
 * @returns {Vuex.Store}
 */
function store_checkout({ carrito = {}, recargo = 5, zona = null, medio_de_pago = null } = {}) {
	const Cart = load('store/cart').default
	const store = new Vuex.Store({ modules: {
		cart: { ...Cart, state: JSON.parse(JSON.stringify(Cart.state)), actions: { ...Cart.actions, save() { return [] } } },
		commerce: { namespaced: true, state: { commerce: { id: 1, owner_id: 10, online_configuration: { online_price_surchage: recargo } } } },
		delivery_zones: { namespaced: true, state: { models: zona ? [zona] : [] } },
		auth: { namespaced: true, state: { user: null, authenticated: false }, mutations: { setLoading() {}, setMessage() {}, setUser() {} } },
		orders: { namespaced: true, state: { order: null } },
	} })
	store.commit('cart/setCart', { id: 20, articles: [], promociones_vinoteca: [], combos: [], deliver: zona ? 1 : 0, ...carrito })
	if (zona) store.commit('cart/setDeliveryZone', zona)
	if (medio_de_pago) store.commit('cart/setPaymentMethod', medio_de_pago)
	return store
}

const dates = load('mixins/dates').default
const cart_mixin = load('mixins/cart').default
const globales = { methods: { setTitle() {}, flag_activo(v) { return Number(v) === 1 || v === true } }, computed: { commerce() { return this.$store.state.commerce.commerce } } }
const vm_mixin = store => new Vue({ store, mixins: [dates, globales, cart_mixin], render(h) { return h('div') } })
const cerca = (real, esperado, mensaje) => assert.ok(Math.abs(real - esperado) < 1e-6, `${mensaje}: esperado ${esperado}, real ${real}`)
// Envío propio de $2.000, sin envío gratis.
const zona_2000 = { id: 1, name: 'Envío', description: '', price: 2000, costo_a_convenir: 0, envio_gratis_desde: null, envio_gratis_con_combo: 0 }

test('caso Masquito: carrito local, un artículo con pivot 399106 (ya con 5%) -> total_web 399106, no 419061.3', () => {
	const vm = vm_mixin(store_checkout({ carrito: { articles: [{ id: 1, pivot: { amount: 1, price: 399106 } }] } }))
	assert.equal(vm.total, 399106)
	cerca(vm.total_web, 399106, 'total_web local')
})

test('carrito local con cantidad: 2 x 105000 (ya con 5%) -> total_web 210000', () => {
	const vm = vm_mixin(store_checkout({ carrito: { articles: [{ id: 1, pivot: { amount: 2, price: 105000 } }] } }))
	cerca(vm.total_web, 210000, 'total_web local x2')
})

test('variantes locales: dos líneas del mismo artículo con distinto variant_id suman cada una una sola vez', () => {
	const vm = vm_mixin(store_checkout({ carrito: { articles: [
		{ id: 1, pivot: { amount: 1, price: 105000, variant_id: 11 } },
		{ id: 1, pivot: { amount: 2, price: 52500, variant_id: 12 } },
	] } }))
	cerca(vm.total_web, 210000, 'total_web variantes')
})

test('carrito persistido (cart.total "380101.08" del servidor): conserva total * 1.05 = 399106.134', () => {
	const vm = vm_mixin(store_checkout({ carrito: { total: '380101.08', articles: [{ id: 1, pivot: { amount: 1, price: 380101.08 } }] } }))
	cerca(vm.total_web, 399106.134, 'total_web persistido')
})

test('carrito personalizado usa el subtotal web de los unitarios que se guardan y cobran', () => {
	const vm = vm_mixin(store_checkout({ recargo: 7.5, carrito: {
		total: '270.15',
		precio_web_ajustado: { subtotal: 290.4, recargo: 7.5 },
		articles: [{ id: 1, pivot: { amount: 3, price: 90.05 } }],
	} }))

	assert.equal(vm.total_web, 290.4)
	assert.equal(vm.total_final, 290.4)
})

test('carrito persistido mixto (cart.total con artículo, promo y combo): todo el total lleva el recargo, sin cambio', () => {
	const vm = vm_mixin(store_checkout({ carrito: {
		total: '170000.00',
		articles: [{ id: 1, pivot: { amount: 1, price: 100000 } }],
		promociones_vinoteca: [{ id: 9, pivot: { amount: 1, price: 20000 } }],
		combos: [{ id: 4, pivot: { amount: 1, price: 50000 } }],
	} }))
	cerca(vm.total_web, 178500, 'total_web persistido mixto')
})

test('carrito local con combo y promo (precio crudo): el artículo no se recarga de nuevo, combo y promo conservan el ajuste', () => {
	const vm = vm_mixin(store_checkout({ carrito: {
		articles: [{ id: 1, pivot: { amount: 1, price: 105000 } }],
		promociones_vinoteca: [{ id: 9, pivot: { amount: 1, price: 20000 } }],
		combos: [{ id: 4, pivot: { amount: 1, price: 50000 } }],
	} }))
	// 105000 (artículo ya recargado) + (20000 + 50000) * 1.05
	cerca(vm.total_web, 105000 + 70000 * 1.05, 'total_web local mixto')
})

test('sin recargo configurado (0 o null) total_web es igual a total', () => {
	for (const recargo of [0, null]) {
		const vm = vm_mixin(store_checkout({ recargo, carrito: { articles: [{ id: 1, pivot: { amount: 1, price: 399106 } }] } }))
		cerca(vm.total_web, vm.total, 'recargo=' + recargo)
	}
})

test('local 399106 con medio de pago -10% y envío 2000: descuento y total_with_deliver parten de 399106', () => {
	const vm = vm_mixin(store_checkout({ zona: zona_2000, medio_de_pago: { id: 1, discount: 10, surchage: 0 },
		carrito: { articles: [{ id: 1, pivot: { amount: 1, price: 399106 } }] } }))
	cerca(vm.total_with_payment_method_discount, 399106 * 0.9, 'con descuento')
	cerca(vm.total_with_deliver, 399106 * 0.9 + 2000, 'total_with_deliver con descuento')
})

test('local 399106 con medio de pago +10% y envío 2000: recargo y total_with_deliver parten de 399106', () => {
	const vm = vm_mixin(store_checkout({ zona: zona_2000, medio_de_pago: { id: 2, discount: 0, surchage: 10 },
		carrito: { articles: [{ id: 1, pivot: { amount: 1, price: 399106 } }] } }))
	cerca(vm.total_with_payment_method_surchage, 399106 * 1.1, 'con recargo de medio')
	cerca(vm.total_with_deliver, 399106 * 1.1 + 2000, 'total_with_deliver con recargo de medio')
})

test('persistido 380101.08 con medio -10% y envío 2000: sin cambio, parte de 399106.134', () => {
	const vm = vm_mixin(store_checkout({ zona: zona_2000, medio_de_pago: { id: 1, discount: 10, surchage: 0 },
		carrito: { total: '380101.08', articles: [{ id: 1, pivot: { amount: 1, price: 380101.08 } }] } }))
	cerca(vm.total_with_deliver, 399106.134 * 0.9 + 2000, 'total_with_deliver persistido')
})

test('el umbral de envío gratis sigue comparando contra total (sin recargo web)', () => {
	const zona = { ...zona_2000, envio_gratis_desde: 399106 }
	const vm = vm_mixin(store_checkout({ zona, carrito: { articles: [{ id: 1, pivot: { amount: 1, price: 399106 } }] } }))
	assert.equal(vm.envio_zona_resuelta.gratis, true)
	assert.equal(vm.envio_precio_elegido, 0)
})

test('margen: .checkout-tarjeta define margin-top >= .9rem en _checkout.sass', () => {
	const sass = fs.readFileSync(path.join(raiz, 'src/sass/_checkout.sass'), 'utf8')
	const bloque = sass.match(/^\.checkout-tarjeta[ \t]*\r?\n((?:[\t ]+.*\r?\n?|\r?\n)*)/m)
	assert.ok(bloque, '_checkout.sass no define el bloque .checkout-tarjeta')
	const margen = bloque[1].match(/^\t+margin-top:\s*([\d.]+)rem/m)
	assert.ok(margen, '.checkout-tarjeta no define margin-top en rem')
	assert.ok(parseFloat(margen[1]) >= 0.9, 'margin-top menor a .9rem: ' + margen[1])
})

/**
 * Renderiza el orquestador real de tarjeta (Index.vue) con sub-componentes de mentira y devuelve los nombres
 * de los hijos de primer nivel que arma el layout.
 * @param {Array} opciones opciones de pago que devolvió el servidor
 * @returns {string[]} nombres de los componentes hijos renderizados
 */
function hijos_de_tarjeta(opciones) {
	const archivo = path.resolve(raiz, 'src/components/payment/components/payment-method/tarjeta-mercado-pago/Index.vue')
	const sfc = compiler.parseComponent(fs.readFileSync(archivo, 'utf8'))
	const componente = local(archivo).default
	const { render, staticRenderFns } = compiler.compileToFunctions(sfc.template.content)
	const hijo = nombre => ({ name: nombre, render: h => h('div') })
	const store = store_checkout()
	store.state.cart.tarjeta_mp.opciones = opciones
	const vm = new Vue({
		store,
		...componente,
		render, staticRenderFns,
		components: { SelectorDeCuotas: hijo('selector-de-cuotas'), FormularioDeTarjeta: hijo('formulario-de-tarjeta') },
		propsData: { payment_method: { public_key: 'pk' } },
		created() {},
	})
	const raiz_vnode = vm._render()
	return (raiz_vnode.children || []).filter(v => v.componentOptions).map(v => v.componentOptions.Ctor.options.name)
}

test('tarjeta con una sola opción (1 pago): no hay selector de cuotas, sólo el formulario', () => {
	assert.deepEqual(hijos_de_tarjeta([{ cuotas: 1, valor_cuota: 105000, total: 105000 }]), ['formulario-de-tarjeta'])
})

test('tarjeta con varias opciones: selector de cuotas y formulario, en ese orden', () => {
	const opciones = [{ cuotas: 1, valor_cuota: 105000, total: 105000 }, { cuotas: 3, valor_cuota: 38000, total: 114000 }]
	assert.deepEqual(hijos_de_tarjeta(opciones), ['selector-de-cuotas', 'formulario-de-tarjeta'])
})

test('margen: sin selector (formulario primer hijo) .checkout-tarjeta no reserva margen superior', () => {
	const sass = fs.readFileSync(path.join(raiz, 'src/sass/_checkout.sass'), 'utf8')
	const bloque = sass.match(/^\.checkout-tarjeta[ \t]*\r?\n((?:[\t ]+.*\r?\n?|\r?\n)*)/m)
	assert.ok(bloque, '_checkout.sass no define el bloque .checkout-tarjeta')
	assert.match(bloque[1], /^\t&:first-child[ \t]*\r?\n\t\tmargin-top:[ \t]*0[ \t]*(\r?\n|$)/m)
})
