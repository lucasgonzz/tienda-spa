/*
 * Misión tienda-tarjeta-unificada: UN solo método «Tarjeta» que detecta crédito o débito por el BIN.
 *
 * Contrato (coordinación, hallazgo vivo de Masquito): el comercio tiene un único método «Tarjeta Mercado Pago» con
 * planes; las filas y cuentas antiguas se mantienen. tienda-api marca `tarjeta_unificada: true` en
 * GET /payment-methods SOLO a esa única fila; la tienda reacciona a la marca y a nada más.
 *
 * Qué fijan estos tests (componentes reales con Vue 2 + Vuex reales; Mercado Pago, SDK y red simulados):
 *  1. Etiqueta: con la marca el método se llama «Tarjeta»; sin ella (varias filas legacy) y en otros tipos, intacto.
 *  2. Un solo Brick, con título visual «Tarjeta», y sin selector de cuotas hasta detectar la tarjeta.
 *  3. Detección por BIN con `onBinChange` del Brick + `getPaymentMethods({bin})` del SDK:
 *     - crédito: ofrece la intersección entre las opciones del servidor y lo que el proveedor ofrece para el monto
 *       de CADA opción (`getInstallments`), sólo si es crédito y sin interés para el comprador;
 *     - débito, prepaga, desconocido, error o una sola opción: sólo el formulario, 1 pago.
 *  4. Reset al editar o limpiar el BIN y respuestas fuera de orden (la última tarjeta escrita manda).
 *  5. Al pagar con más de 1 cuota se revalida el tipo FINAL con `getAdditionalData()` después de tokenizar; si ya no
 *     es crédito no se envía nada (ni otro monto). Al servidor viaja SOLO el tipo (`tarjeta.payment_type_id`):
 *     nunca BIN, últimos dígitos ni titular, y el BIN no se guarda en el store.
 *  6. Un reintento por falta de respuesta reusa el token y el mismo cuerpo, sin revalidar.
 *  7. Controles: el flujo legacy (sin marca) no cambia.
 *
 * Supuestos de nombres (SDK de Mercado Pago, no de la implementación): callback `onBinChange(bin|null)` del Brick,
 * `mp.getPaymentMethods({bin})` → {results:[{payment_type_id}]}, `mp.getInstallments({amount, bin})` →
 * [{payer_costs:[{installments, installment_rate}]}], `controlador.getAdditionalData()` → {paymentTypeId, ...}
 * y `visual.texts.formTitle` del Brick para el título.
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
Vue.config.warnHandler = () => {}

// El store de la tienda deja console.log de depuración al guardar el carrito: se callan para leer los resultados.
console.log = function() {}

const raiz = path.resolve(__dirname, '..')
const cache = new Map()

/** Carga un módulo de src/ (js o .vue con su template compilado) con babel, sin webpack. */
function cargar(nombre, desde) {
	if (nombre === '@/utils/tracking') return { trackear() {}, enviar_cola() {}, TIPOS_EVENTO: {} }
	if (nombre === 'vue-load-image') return {}
	let archivo
	if (nombre.startsWith('@/')) archivo = path.join(raiz, 'src', nombre.slice(2))
	else if (nombre.startsWith('.')) archivo = path.resolve(path.dirname(desde), nombre)
	else return require(nombre)
	const sin_extension = !path.extname(archivo)
	if (sin_extension) archivo += fs.existsSync(archivo + '.js') ? '.js' : '.vue'
	if (!fs.existsSync(archivo)) throw new Error('No existe el módulo ' + path.relative(raiz, sin_extension ? archivo.replace(/\.vue$/, '') : archivo) + ' (lo tiene que crear la implementación)')
	if (cache.has(archivo)) return cache.get(archivo).exports
	let fuente = fs.readFileSync(archivo, 'utf8')
	let compilado = null
	if (archivo.endsWith('.vue')) {
		const sfc = compiler.parseComponent(fuente)
		fuente = sfc.script ? sfc.script.content : 'export default {}'
		if (sfc.template) {
			assert.deepEqual(compiler.compile(sfc.template.content).errors, [], archivo)
			compilado = compiler.compileToFunctions(sfc.template.content)
		}
	}
	const codigo = babel.transformSync(fuente, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
	const modulo = { exports: {} }
	cache.set(archivo, modulo)
	new Function('require', 'module', 'exports', codigo)(n => cargar(n, archivo), modulo, modulo.exports)
	if (compilado && modulo.exports.default) Object.assign(modulo.exports.default, compilado)
	return modulo.exports
}
const src = ruta => cargar('@/' + ruta)

// Mixins globales de la app (main.js los registra con Vue.mixin): precios, helpers y datos del store.
Vue.mixin(src('mixins/dates').default)
Vue.mixin(src('mixins/generals').default)

const Cart = src('store/cart')
const CardPaymentMethod = () => src('components/payment/components/payment-method/CardPaymentMethod.vue').default
const Total = () => src('components/payment/components/payment-method/Total.vue').default
const BtnSave = () => src('components/payment/components/BtnSave.vue').default

// ---------------------------------------------------------------------------------------------------------------
// Datos del escenario E1 (PLAN.md §6)
// ---------------------------------------------------------------------------------------------------------------

const CART_ID = 77
const PUBLIC_KEY = 'TEST-PK-C'

/** Lo que responde el servidor a /montos para E1: recargo de tienda 5, envío 10.000, cuotas 3 (+10 %) y 6 (+20 %). */
const OPCIONES = [
	{ cuotas: 1, valor_cuota: 115000.00, total: 115000.00 },
	{ cuotas: 3, valor_cuota: 42166.67, total: 126500.00 },
	{ cuotas: 6, valor_cuota: 23000.00, total: 138000.00 },
]
const TARJETA = {
	id: 5, name: 'Tarjeta de crédito o débito', description: null, discount: null, surchage: null,
	public_key: PUBLIC_KEY, type: { id: 9, name: 'Tarjeta Mercado Pago' },
	cuotas_disponibles: [{ cantidad_cuotas: 3, recargo: '10.00' }, { cantidad_cuotas: 6, recargo: '20.00' }],
}
const TRANSFERENCIA = { id: 2, name: 'Transferencia', description: null, discount: '10.00', surchage: null, type: { id: 3, name: 'Transferencia' } }
const MERCADO_PAGO = {
	id: 7, name: 'Mercado Pago', description: null, discount: null, surchage: null, public_key: 'TEST-PK-C', type: { id: 1, name: 'MercadoPago' },
	cuotas_disponibles: [{ cantidad_cuotas: 3, recargo: '10.00' }],
}

/** Carrito de E1: un artículo a 100.000 (contado), con envío a domicilio por zona propia de 10.000. */
function carrito_e1(deliver = 1) {
	return { id: CART_ID, total: '100000.00', deliver, description: '', payment_id: '', payment_status: '', address_id: '', payment_card_info_id: null,
		fecha_entrega: 0, envio: null, articles: [{ id: 1, name: 'Artículo A', pivot: { amount: 1, price: 100000 } }], promociones_vinoteca: [], combos: [] }
}

// ---------------------------------------------------------------------------------------------------------------
// Parche mínimo de DOM (mismo criterio que checkout-captcha.test.cjs): Vue mantiene componentes, hooks,
// reactividad y refs reales; el elemento es un doble. Con él se monta el árbol completo y se lee lo que ve el comprador.
// ---------------------------------------------------------------------------------------------------------------

function parche(old, vnode) {
	function destruir(n) {
		if (!n) return
		if (n.componentInstance) n.componentInstance.$destroy()
		else (n.children || []).forEach(destruir)
	}
	if (!vnode) { destruir(old); return }
	if (old && old.tag !== vnode.tag) { destruir(old); old = null }
	if (vnode.componentOptions) {
		if (old && old.componentInstance) vnode.data.hook.prepatch(old, vnode)
		else { vnode.data.hook.init(vnode, false); vnode.data.hook.insert(vnode) }
		vnode.elm = vnode.componentInstance.$el
	} else {
		vnode.elm = old && old.elm || { querySelector() { return {} }, focus() {}, scrollIntoView() {} }
		const anteriores = old && old.children || []
		;(vnode.children || []).forEach((child, i) => parche(anteriores[i], child))
		anteriores.slice((vnode.children || []).length).forEach(destruir)
	}
	if (vnode.data && vnode.data.ref) vnode.context.$refs[vnode.data.ref] = vnode.elm
	return vnode.elm
}

/** Texto visible de un vnode (baja por los componentes hijos), con los espacios colapsados. */
function texto_de(vnode) {
	if (!vnode) return ''
	if (vnode.componentInstance) return texto_de(vnode.componentInstance._vnode)
	if (vnode.isComment) return ''
	if (vnode.tag === undefined && typeof vnode.text === 'string') return vnode.text
	return (vnode.children || []).map(texto_de).join(' ')
}
const texto = vm => texto_de(vm._vnode).replace(/\s+/g, ' ').trim()

/**
 * Busca lo que el comprador tocaría para elegir una opción con ese texto y lo dispara: el elemento más
 * específico cuyo texto contiene `buscado` y que tiene un manejador click/change/input. Para un `<input>` cuenta
 * el texto de su contenedor (radio dentro de un label).
 */
function tocar(vm, buscado) {
	const candidatos = []
	;(function recorrer(vnode, padre) {
		if (!vnode) return
		if (vnode.componentInstance) { recorrer(vnode.componentInstance._vnode, padre); return }
		const on = vnode.data && (vnode.data.on || vnode.data.nativeOn)
		if (on && (on.click || on.change || on.input)) {
			const propio = texto_de(vnode).replace(/\s+/g, ' ')
			const base = vnode.tag === 'input' && padre ? texto_de(padre).replace(/\s+/g, ' ') : propio
			if (base.includes(buscado)) candidatos.push({ on, largo: base.length })
		}
		;(vnode.children || []).forEach(h => recorrer(h, vnode))
	})(vm._vnode, null)
	assert.ok(candidatos.length, 'no hay nada tocable que diga «' + buscado + '». Se ve: ' + texto(vm))
	candidatos.sort((a, b) => a.largo - b.largo)
	const manejador = candidatos[0].on.click || candidatos[0].on.change || candidatos[0].on.input
	;[].concat(manejador).forEach(f => f({ type: 'click', target: { checked: true }, preventDefault() {}, stopPropagation() {} }))
}

const tick = () => new Promise(r => setImmediate(r))
/** Deja correr las cadenas de promesas y los re-render (el cobro y la carga de montos encadenan varias). */
async function esperar() { for (let i = 0; i < 8; i++) await tick() }

// ---------------------------------------------------------------------------------------------------------------
// Entorno de cada test: store real, axios interceptado, Mercado Pago falso con su Brick simulado.
// ---------------------------------------------------------------------------------------------------------------

/**
 * Arma todo lo que rodea al componente bajo prueba y lo deshace al terminar el test.
 *
 * @param {object} t Contexto del test (para t.after).
 * @param {object} cfg
 *   - metodos: lista de métodos de pago de la tienda (store payment_methods).
 *   - elegido: método elegido en el checkout (o null).
 *   - recargo_tienda: online_price_surchage del comercio.
 *   - cart: carrito (por defecto el de E1).
 *   - zona: zona de envío propia elegida (por defecto 10.000).
 *   - forma_brick: 'plano' (getFormData devuelve los campos) o 'envuelto' ({ formData: {...} }).
 * @returns {object} ctx con store, requests, toasts, pushes, brick, respuestas y montar().
 */
function entorno(t, cfg = {}) {
	const { metodos = [TARJETA, TRANSFERENCIA, MERCADO_PAGO], elegido = null, recargo_tienda = 5, forma_brick = 'plano' } = cfg
	const requests = [], toasts = [], pushes = [], raices = []
	const guardados = { cantidad: 0 }
	// Respuestas que arma el servidor falso. `pagar` es una cola: cada POST de pago consume una; si no queda, 201.
	const respuestas = {
		montos: () => ({ status: 200, data: { opciones: OPCIONES } }),
		pagar: [],
		orders: () => ({ status: 200, data: { order_id: 90 } }),
	}
	/** Resuelve cualquier request (axios del store o $api del mixin) contra el servidor falso. */
	function atender(metodo, url, body) {
		const limpia = String(url).replace(/^https?:\/\/[^/]+/, '').replace(/^\/?api\//, '').replace(/^\/+/, '')
		requests.push({ metodo: metodo.toLowerCase(), url: limpia, body })
		if (limpia === 'mercado-pago/tarjeta/montos') return respuestas.montos(body)
		if (limpia === 'mercado-pago/tarjeta/pagar') return respuestas.pagar.length ? respuestas.pagar.shift()(body) : { status: 201, data: { order_id: 90 } }
		if (limpia === 'orders') return respuestas.orders(body)
		return { status: 200, data: {} }
	}
	function como_axios(metodo, url, body) {
		const r = atender(metodo, url, body)
		if (r.status === 0) return Promise.reject({ message: 'Network Error' })
		if (r.status >= 400) return Promise.reject({ response: { status: r.status, data: r.data }, message: 'HTTP ' + r.status })
		return Promise.resolve({ status: r.status, data: r.data })
	}
	const adaptador_previo = axios.defaults.adapter
	axios.defaults.adapter = config => como_axios(config.method, config.url, typeof config.data === 'string' ? JSON.parse(config.data) : config.data)
		.then(res => ({ ...res, statusText: 'OK', headers: {}, config }), err => Promise.reject(Object.assign(err, { config })))
	const api = {
		get: (url) => como_axios('get', url), post: (url, body) => como_axios('post', url, body),
		put: (url, body) => como_axios('put', url, body), delete: (url) => como_axios('delete', url),
	}

	// Brick simulado de Mercado Pago (Card Payment Brick): sólo existe lo que la tienda usa.
	const brick = { onsubmit: [], instancias: [], creados: [], desmontados: 0, llamadas_a_form_data: 0, llamadas_a_datos_adicionales: 0, consultas_de_bin: [], consultas_de_cuotas: [], bin_actual: null, tokens: ['tok_1', 'tok_2', 'tok_3', 'tok_4'] }
	function MercadoPagoFalso(public_key, opciones) {
		brick.instancias.push({ public_key, opciones })
		// SDK: tipo de tarjeta por BIN. Por defecto responde según TIPO_POR_BIN; un test puede reemplazar `metodos_por_bin`.
		this.getPaymentMethods = function(args) {
			brick.consultas_de_bin.push(args && args.bin)
			if (brick.metodos_por_bin) return brick.metodos_por_bin(args.bin)
			const tipo = TIPO_POR_BIN[args.bin]
			return Promise.resolve({ results: tipo ? [{ id: 'visa', payment_type_id: tipo }] : [] })
		}
		// SDK: cuotas que ofrece el proveedor para un monto y un BIN. Por defecto ofrece 1, 3, 6 y 12 sin interés.
		this.getInstallments = function(args) {
			brick.consultas_de_cuotas.push({ amount: Number(args.amount), bin: args.bin })
			if (brick.cuotas_del_proveedor) return brick.cuotas_del_proveedor(Number(args.amount), args.bin)
			return Promise.resolve([{ payment_method_id: 'visa', payment_type_id: 'credit_card', payer_costs: costos([1, 3, 6, 12]) }])
		}
		this.bricks = function() {
			return {
				create(tipo, id, settings) {
					brick.creados.push({ tipo, id, settings })
					if (cfg.sdk_tira) throw new Error('SDK roto')
					const controlador = {
						getFormData() {
							brick.llamadas_a_form_data++
							if (brick.al_tokenizar) brick.al_tokenizar()
							const datos = { token: brick.tokens.shift(), issuer_id: '310', payment_method_id: 'visa', transaction_amount: 1, installments: 1,
								payer: { ...(cfg.brick_sin_email ? {} : { email: 'comprador@example.test' }), identification: { type: 'DNI', number: '30123456' } } }
							return Promise.resolve(forma_brick === 'envuelto' ? { formData: datos } : datos)
						},
						// Datos adicionales del Brick: en el SDK real traen también bin, últimos 4 y titular; acá se simulan
						// completos para comprobar que la tienda se queda SOLO con el tipo.
						getAdditionalData() {
							brick.llamadas_a_datos_adicionales++
							if (brick.datos_adicionales_fallan) return Promise.reject(new Error('sin datos adicionales'))
							const tipo = brick.tipo_final_forzado !== undefined ? brick.tipo_final_forzado : (TIPO_POR_BIN[brick.bin_actual] || null)
							const respuesta = { bin: brick.bin_actual, lastFourDigits: ULTIMOS_4, cardholderName: TITULAR, paymentTypeId: tipo }
							// Un test puede dejar esta respuesta en espera (promesa diferida) para cambiar el checkout en el medio.
							return brick.espera_datos_adicionales ? brick.espera_datos_adicionales.then(() => respuesta) : Promise.resolve(respuesta)
						},
						unmount() { brick.desmontados++ },
					}
					if (settings && settings.callbacks && settings.callbacks.onReady) Promise.resolve().then(() => settings.callbacks.onReady())
					return Promise.resolve(controlador)
				},
			}
		}
	}
	const previos = {
		patch: Vue.prototype.__patch__, api: Vue.prototype.$api, toast: Vue.prototype.$toast, router: Vue.prototype.$router,
		window: global.window, mp: global.MercadoPago, localStorage: global.localStorage,
	}
	Vue.prototype.__patch__ = parche
	Vue.prototype.$api = api
	Vue.prototype.$toast = { error(m) { toasts.push(String(m)) }, warning(m) { toasts.push(String(m)) }, success(m) { toasts.push(String(m)) } }
	Vue.prototype.$router = { push(destino) { pushes.push(destino); return Promise.resolve() } }
	global.MercadoPago = MercadoPagoFalso
	// El mixin global de generals.js lee window.innerWidth y escucha 'resize' al crear cada componente.
	global.window = { MercadoPago: MercadoPagoFalso, __CC_CONFIG__: {}, innerWidth: 1280, addEventListener() {}, removeEventListener() {} }

	// Store: el módulo cart es el real (con su estado propio); sólo se simula el guardado del carrito.
	const store = new Vuex.Store({ modules: {
		cart: { ...Cart.default, state: JSON.parse(JSON.stringify(Cart.default.state)),
			actions: { ...Cart.default.actions, save() { guardados.cantidad++; return [] } } },
		commerce: { state: { commerce: { id: 1, owner_id: 10, name: 'Masquito', consultas_de_stock: !!cfg.consultas, online_configuration: { online_price_surchage: recargo_tienda, register_to_buy: 0 } }, workdays: [] },
			actions: { getCommerce() {} } },
		auth: { namespaced: true, state: { user: { id: 3, seller_id: null, email: 'comprador@example.test' }, authenticated: true }, mutations: { setLoading() {}, setMessage() {}, setUser() {} } },
		orders: { namespaced: true, state: { order: null }, actions: { getCurrentOrder() {} } },
		payment_methods: { namespaced: true, state: { models: metodos, loading: false } },
		delivery_zones: { namespaced: true, state: { models: [] } },
		articles: { namespaced: true, state: { articles: [] } },
		coins: { state: { dolar: { compra: 1, venta: 1 } } },
	} })
	store.commit('cart/setCart', cfg.cart || carrito_e1())
	if (cfg.zona !== null) store.commit('cart/setDeliveryZone', cfg.zona || { id: 1, name: 'Zona propia', price: '10000.00' })
	if (elegido) store.commit('cart/setPaymentMethod', elegido)

	const ctx = {
		store, requests, toasts, pushes, brick, respuestas, guardados,
		/** Monta un componente real con sus props; devuelve el vm raíz del componente (hijo del host). */
		montar(componente, props = {}) {
			const host = new Vue({ store, render: h => h(componente, { props }) })
			host.$mount()
			raices.push(host)
			host.componente = host.$children[0]
			return host
		},
		/** Pedidos POST de pago / de creación de pedido ya hechos. */
		posts_a(url) { return requests.filter(r => r.metodo === 'post' && r.url === url) },
	}
	t.after(() => {
		raices.forEach(r => { try { r.$destroy() } catch (e) { /* ya destruido */ } })
		axios.defaults.adapter = adaptador_previo
		Vue.prototype.__patch__ = previos.patch
		Vue.prototype.$api = previos.api
		Vue.prototype.$toast = previos.toast
		Vue.prototype.$router = previos.router
		if (previos.window === undefined) delete global.window; else global.window = previos.window
		if (previos.mp === undefined) delete global.MercadoPago; else global.MercadoPago = previos.mp
	})
	return ctx
}

// Dobles de componentes de bootstrap-vue y del CAPTCHA (no son lo que se prueba: el CAPTCHA tiene sus propios tests).
const pasa_contenido = { render(h) { return h('div', this.$slots.default) } }
const captcha_listo = { render: h => h('span'), created() { this.$emit('ready', true) } }

/** El botón real de confirmar (BtnSave.vue + el mixin cart.js reales) con el CAPTCHA listo y los b-* transparentes. */
function boton_real() {
	const Btn = BtnSave()
	return { ...Btn, components: { CheckoutCaptcha: captcha_listo, 'b-button': { render(h) { return h('button', this.$slots.default) } }, 'b-spinner': pasa_contenido },
		methods: { ...Btn.methods, check() { return true } } }
}

/** Elige el método y espera a que el componente cargue lo que tenga que cargar (montos, Brick). */
async function montar_opcion_de_pago(ctx, metodo) {
	ctx.store.commit('cart/setPaymentMethod', metodo)
	const opcion = ctx.montar(CardPaymentMethod(), { payment_method: metodo })
	await esperar()
	return opcion
}


// ---------------------------------------------------------------------------------------------------------------
// Datos propios de la misión
// ---------------------------------------------------------------------------------------------------------------

// BINs de prueba (8 dígitos) y su tipo según el proveedor. Ninguno es un número de tarjeta real.
const BIN_CREDITO = '45011234'
const BIN_CREDITO_2 = '51051234'
const BIN_DEBITO = '45099999'
const BIN_PREPAGA = '45055555'
const BIN_DESCONOCIDO = '99999999'
const TIPO_POR_BIN = {
	[BIN_CREDITO]: 'credit_card', [BIN_CREDITO_2]: 'credit_card', [BIN_DEBITO]: 'debit_card', [BIN_PREPAGA]: 'prepaid_card',
}
// Lo que el SDK real también entrega en getAdditionalData y que la tienda NO puede guardar ni enviar.
const ULTIMOS_4 = '4321'
const TITULAR = 'JUAN PEREZ TEST'

/** payer_costs del proveedor: una entrada por cantidad de cuotas, con la tasa que paga el comprador. */
function costos(cantidades, tasa = 0) {
	return cantidades.map(n => ({ installments: n, installment_rate: tasa }))
}

/** El método unificado tal como lo entrega tienda-api en Masquito (ID4, con la marca) y la misma fila sin marca. */
const UNIFICADA = { ...TARJETA, id: 4, name: 'Tarjeta Mercado Pago', tarjeta_unificada: true }
const LEGACY = { ...TARJETA, id: 4, name: 'Tarjeta Mercado Pago' }

/** Promesa que se resuelve a mano: sirve para ordenar respuestas fuera de orden. */
function diferido() {
	const d = {}
	d.promise = new Promise((resolve, reject) => { d.resolve = resolve; d.reject = reject })
	return d
}

/** Nombres visibles de las opciones de pago montadas (el rótulo grande de cada método). */
function nombres_visibles(vm) {
	const nombres = []
	;(function recorrer(v) {
		if (!v) return
		if (v.componentInstance) return recorrer(v.componentInstance._vnode)
		if (v.data && /checkout-option__name/.test(v.data.staticClass || '') && !/checkout-option--cuotas/.test(v.data.staticClass || '')) {
			nombres.push(texto_de(v).replace(/\s+/g, ' ').trim())
		}
		;(v.children || []).forEach(recorrer)
	})(vm._vnode)
	return nombres
}

/** Lo que el comprador escribe: avisa el BIN al Brick con su callback real y deja correr las promesas. */
async function escribir_bin(ctx, bin) {
	const creado = ctx.brick.creados[ctx.brick.creados.length - 1]
	assert.ok(creado, 'no hay Brick creado')
	const callback = creado.settings && creado.settings.callbacks && creado.settings.callbacks.onBinChange
	assert.equal(typeof callback, 'function', 'el Brick tiene que recibir callbacks.onBinChange para detectar la tarjeta')
	ctx.brick.bin_actual = bin
	callback(bin)
	await esperar()
}

/** Elige el método unificado, monta el botón real y deja todo cargado (montos y Brick). */
async function unificada_lista(t, cfg = {}) {
	const ctx = entorno(t, { metodos: [UNIFICADA, TRANSFERENCIA], ...cfg })
	const opcion = await montar_opcion_de_pago(ctx, cfg.metodo || UNIFICADA)
	const boton = ctx.montar(boton_real())
	await esperar()
	return { ctx, opcion, boton }
}

/** Que no haya ninguna opción de cuotas a la vista. */
function sin_selector(vm) {
	assert.doesNotMatch(texto(vm), /\d+ cuotas de|1 pago de/, 'no tiene que haber selector de cuotas. Se ve: ' + texto(vm))
}

/** Los POST de pago hechos. */
const pagos = ctx => ctx.posts_a('mercado-pago/tarjeta/pagar')

// ---------------------------------------------------------------------------------------------------------------
// 1. Etiqueta
// ---------------------------------------------------------------------------------------------------------------

test('U1 con la marca tarjeta_unificada el método se muestra como «Tarjeta», sea cual sea el nombre cargado', async t => {
	const ctx = entorno(t)
	for (const nombre of ['Tarjeta Mercado Pago', 'Tarjeta de crédito o débito']) {
		const vista = ctx.montar(CardPaymentMethod(), { payment_method: { ...UNIFICADA, name: nombre } })
		await esperar()
		assert.deepEqual(nombres_visibles(vista.componente), ['Tarjeta'], 'nombre cargado: ' + nombre)
	}
})

test('U1 sin la marca (o con false) el nombre queda como lo cargó el comercio, también con varias filas legacy', async t => {
	const ctx = entorno(t)
	const filas = [
		{ ...LEGACY, id: 4 },
		{ ...LEGACY, id: 3, name: 'Tarjeta Mercado Pago Cuotas', tarjeta_unificada: false },
	]
	for (const fila of filas) {
		const vista = ctx.montar(CardPaymentMethod(), { payment_method: fila })
		await esperar()
		assert.deepEqual(nombres_visibles(vista.componente), [fila.name])
	}
})

test('U1 la marca no cambia el nombre de métodos de otro tipo', async t => {
	const ctx = entorno(t)
	for (const metodo of [{ ...TRANSFERENCIA, tarjeta_unificada: true }, { ...MERCADO_PAGO, tarjeta_unificada: true }]) {
		const vista = ctx.montar(CardPaymentMethod(), { payment_method: metodo })
		await esperar()
		assert.deepEqual(nombres_visibles(vista.componente), [metodo.name])
	}
})

// ---------------------------------------------------------------------------------------------------------------
// 2. Un solo Brick, con título «Tarjeta», y sin cuotas antes de detectar
// ---------------------------------------------------------------------------------------------------------------

test('U2 elegida la tarjeta unificada hay UN solo Brick con el título visual «Tarjeta» y sin selector de cuotas', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	assert.equal(ctx.brick.instancias[0].public_key, PUBLIC_KEY)
	assert.equal(ctx.brick.creados.length, 1, 'tiene que haber un solo Brick')
	const config = ctx.brick.creados[0].settings
	assert.equal(config.customization.visual.texts.formTitle, 'Tarjeta')
	assert.equal(config.customization.visual.hidePaymentButton, true)
	assert.equal(config.customization.paymentMethods.maxInstallments, 1)
	assert.equal(typeof config.callbacks.onBinChange, 'function')
	sin_selector(opcion)
	assert.equal(ctx.brick.consultas_de_cuotas.length, 0, 'sin tarjeta detectada no se consulta ninguna cuota al proveedor')
})

test('U2 detectar crédito, débito o limpiar nunca crea un segundo Brick', async t => {
	const { ctx } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	await escribir_bin(ctx, BIN_DEBITO)
	await escribir_bin(ctx, null)
	await escribir_bin(ctx, BIN_CREDITO_2)
	assert.equal(ctx.brick.creados.length, 1)
	assert.equal(ctx.brick.desmontados, 0)
})

// ---------------------------------------------------------------------------------------------------------------
// 3. Detección por BIN
// ---------------------------------------------------------------------------------------------------------------

test('U3 con una tarjeta de crédito ofrece las opciones del servidor que el proveedor ofrece para el monto de CADA una', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)

	assert.deepEqual(ctx.brick.consultas_de_bin, [BIN_CREDITO])
	const visto = texto(opcion)
	assert.match(visto, /1 pago de \$115\.000,00/)
	assert.match(visto, /3 cuotas de \$42\.166,67/)
	assert.match(visto, /6 cuotas de \$23\.000,00/)
	assert.doesNotMatch(visto, /12 cuotas/, 'el proveedor ofrece 12 pero el servidor no: no se muestra')
	assert.doesNotMatch(visto, /total financiado/i)
	// El proveedor se consulta con el monto total de cada opción del servidor y con el BIN escrito.
	const montos = ctx.brick.consultas_de_cuotas.filter(c => c.bin === BIN_CREDITO).map(c => c.amount)
	for (const total of [115000, 126500, 138000]) assert.ok(montos.includes(total), 'no consultó cuotas para $' + total + '. Consultó: ' + montos)
})

test('U3 el comprador elige cuotas y el botón dice qué se va a pagar', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '6 cuotas de $23.000,00')
	await esperar()
	assert.match(texto(boton), /Pagar 6 cuotas de \$23\.000,00/)
})

test('U3 sólo crédito: una opción que el proveedor no ofrece para su monto no se muestra', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	// Para $138.000 el proveedor no tiene 6 cuotas; para el resto ofrece lo de siempre.
	ctx.brick.cuotas_del_proveedor = amount => Promise.resolve([{ payer_costs: costos(amount === 138000 ? [1, 3] : [1, 3, 6]) }])
	await escribir_bin(ctx, BIN_CREDITO)
	const visto = texto(opcion)
	assert.match(visto, /1 pago de/)
	assert.match(visto, /3 cuotas de \$42\.166,67/)
	assert.doesNotMatch(visto, /6 cuotas/)
})

test('U3 una opción con interés para el comprador (tasa del proveedor mayor que 0) no se ofrece: el recargo ya lo puso el servidor', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	ctx.brick.cuotas_del_proveedor = amount => Promise.resolve([{ payer_costs: [
		{ installments: 1, installment_rate: 0 },
		{ installments: 3, installment_rate: amount === 126500 ? 12.5 : 0 },
		{ installments: 6, installment_rate: 0 },
	] }])
	await escribir_bin(ctx, BIN_CREDITO)
	const visto = texto(opcion)
	assert.match(visto, /6 cuotas de \$23\.000,00/)
	assert.doesNotMatch(visto, /3 cuotas/)
})

test('U3 con débito: sólo el formulario, sin selector ni consultas de cuotas, y se paga en 1 pago', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_DEBITO)
	sin_selector(opcion)
	assert.equal(ctx.brick.consultas_de_cuotas.length, 0)
	assert.match(texto(boton), /Pagar \$115\.000,00/)

	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)
	const cuerpo = pagos(ctx)[0].body
	assert.equal(cuerpo.cuotas, 1)
	assert.equal(Number(cuerpo.monto_esperado), 115000)
	assert.equal(cuerpo.tarjeta.payment_type_id, 'debit_card')
	assert.deepEqual(ctx.pushes, [{ name: 'Thanks' }])
})

for (const [nombre, bin, ajuste] of [
	['prepaga', BIN_PREPAGA, null],
	['desconocida (el proveedor no la reconoce)', BIN_DESCONOCIDO, null],
	['con error al consultar el tipo', BIN_CREDITO, ctx => { ctx.brick.metodos_por_bin = () => Promise.reject(new Error('MP caído')) }],
	['con error al consultar las cuotas', BIN_CREDITO, ctx => { ctx.brick.cuotas_del_proveedor = () => Promise.reject(new Error('MP caído')) }],
	['con una sola opción que sobrevive (sólo 1 pago)', BIN_CREDITO, ctx => { ctx.brick.cuotas_del_proveedor = () => Promise.resolve([{ payer_costs: costos([1]) }]) }],
]) {
	test('U3 tarjeta ' + nombre + ': sólo el formulario y se puede pagar en 1 pago', async t => {
		const { ctx, opcion, boton } = await unificada_lista(t)
		if (ajuste) ajuste(ctx)
		await escribir_bin(ctx, bin)
		sin_selector(opcion)
		assert.match(texto(boton), /Pagar \$115\.000,00/)
		boton.componente.confirmar()
		await esperar()
		assert.equal(pagos(ctx).length, 1)
		assert.equal(pagos(ctx)[0].body.cuotas, 1)
		assert.equal(Number(pagos(ctx)[0].body.monto_esperado), 115000)
	})
}

// ---------------------------------------------------------------------------------------------------------------
// 4. Reset y respuestas fuera de orden
// ---------------------------------------------------------------------------------------------------------------

test('U4 al limpiar el BIN desaparece el selector y la elección vuelve a 1 pago', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	assert.match(texto(boton), /Pagar 3 cuotas/)

	await escribir_bin(ctx, null)
	sin_selector(opcion)
	assert.match(texto(boton), /Pagar \$115\.000,00/)
	assert.equal(ctx.store.state.cart.tarjeta_mp.cuotas, 1)
})

test('U4 al editar el BIN a otra tarjeta de crédito las cuotas se vuelven a calcular y la elección anterior se descarta', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '6 cuotas de $23.000,00')
	await esperar()

	ctx.brick.cuotas_del_proveedor = amount => Promise.resolve([{ payer_costs: costos(amount === 138000 ? [1] : [1, 3]) }])
	await escribir_bin(ctx, BIN_CREDITO_2)
	assert.ok(ctx.brick.consultas_de_cuotas.some(c => c.bin === BIN_CREDITO_2), 'no volvió a consultar con el BIN nuevo')
	assert.doesNotMatch(texto(opcion), /6 cuotas/)
	assert.match(texto(opcion), /3 cuotas de/)
	assert.match(texto(boton), /Pagar \$115\.000,00/, 'no puede quedar elegida una opción que ya no existe')
})

test('U4 de crédito con cuotas elegidas a débito: sin selector y se cobra 1 pago', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	await escribir_bin(ctx, BIN_DEBITO)
	sin_selector(opcion)
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)
	assert.equal(pagos(ctx)[0].body.cuotas, 1)
	assert.equal(Number(pagos(ctx)[0].body.monto_esperado), 115000)
})

test('U4 la respuesta tardía de una tarjeta anterior no pisa a la última escrita (tipo fuera de orden)', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	const lenta = diferido()
	ctx.brick.metodos_por_bin = bin => bin === BIN_CREDITO ? lenta.promise : Promise.resolve({ results: [{ payment_type_id: TIPO_POR_BIN[bin] }] })
	await escribir_bin(ctx, BIN_CREDITO)
	await escribir_bin(ctx, BIN_DEBITO)
	lenta.resolve({ results: [{ payment_type_id: 'credit_card' }] })
	await esperar()
	sin_selector(opcion)
})

test('U4 la respuesta tardía de las cuotas de una tarjeta anterior no pisa a la última escrita (cuotas fuera de orden)', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	const lenta = diferido()
	ctx.brick.cuotas_del_proveedor = (amount, bin) => bin === BIN_CREDITO ? lenta.promise : Promise.resolve([{ payer_costs: costos([1, 3]) }])
	await escribir_bin(ctx, BIN_CREDITO)
	await escribir_bin(ctx, BIN_DEBITO)
	lenta.resolve([{ payer_costs: costos([1, 3, 6]) }])
	await esperar()
	sin_selector(opcion)
})

test('U4 si el comprador borró la tarjeta mientras se consultaba, la respuesta que llega después no muestra cuotas', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	const lenta = diferido()
	ctx.brick.metodos_por_bin = () => lenta.promise
	await escribir_bin(ctx, BIN_CREDITO)
	await escribir_bin(ctx, null)
	lenta.resolve({ results: [{ payment_type_id: 'credit_card' }] })
	await esperar()
	sin_selector(opcion)
})

test('U4 entre dos tarjetas de crédito gana la última aunque la anterior conteste después', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	const lenta = diferido()
	ctx.brick.cuotas_del_proveedor = (amount, bin) => bin === BIN_CREDITO ? lenta.promise : Promise.resolve([{ payer_costs: costos([1, 3]) }])
	await escribir_bin(ctx, BIN_CREDITO)
	await escribir_bin(ctx, BIN_CREDITO_2)
	lenta.resolve([{ payer_costs: costos([1, 3, 6]) }])
	await esperar()
	assert.match(texto(opcion), /3 cuotas de/)
	assert.doesNotMatch(texto(opcion), /6 cuotas/, 'se ve lo de la tarjeta anterior')
})

test('U4 una respuesta que llega con el checkout ya cerrado no rompe nada', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	const lenta = diferido()
	ctx.brick.metodos_por_bin = () => lenta.promise
	await escribir_bin(ctx, BIN_CREDITO)
	ctx.store.commit('cart/setPaymentMethod', TRANSFERENCIA)
	await esperar()
	lenta.resolve({ results: [{ payment_type_id: 'credit_card' }] })
	await esperar()
	assert.doesNotMatch(texto(opcion), /cuotas de/)
})

// ---------------------------------------------------------------------------------------------------------------
// 5. Pago: lo que viaja, revalidación del tipo final y privacidad
// ---------------------------------------------------------------------------------------------------------------

test('U5 pago en cuotas: viaja método, cuotas, monto de la opción y SOLO el tipo; ni BIN, ni últimos dígitos, ni titular', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	boton.componente.confirmar()
	await esperar()

	assert.equal(pagos(ctx).length, 1)
	const cuerpo = pagos(ctx)[0].body
	assert.equal(cuerpo.payment_method_id, UNIFICADA.id)
	assert.equal(cuerpo.cuotas, 3)
	assert.equal(Number(cuerpo.monto_esperado), 126500)
	assert.equal(cuerpo.tarjeta.token, 'tok_1')
	assert.equal(cuerpo.tarjeta.payment_type_id, 'credit_card')
	assert.ok(ctx.brick.llamadas_a_datos_adicionales >= 1, 'con cuotas tiene que revalidar el tipo final con getAdditionalData')
	for (const prohibido of [BIN_CREDITO, ULTIMOS_4, TITULAR, 'lastFourDigits', 'cardholderName', 'bin']) {
		assert.ok(!JSON.stringify(ctx.requests.map(r => r.body)).includes(prohibido), 'salió «' + prohibido + '» hacia el servidor')
	}
	assert.deepEqual(ctx.pushes, [{ name: 'Thanks' }])
})

test('U5 el BIN y los datos adicionales no se guardan en el store ni se mandan a ninguna otra request', async t => {
	const { ctx, opcion } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	const estado = JSON.stringify(ctx.store.state)
	for (const prohibido of [BIN_CREDITO, ULTIMOS_4, TITULAR]) assert.ok(!estado.includes(prohibido), 'el store guarda «' + prohibido + '»')
	assert.deepEqual(ctx.requests.filter(r => JSON.stringify(r.body || '').includes(BIN_CREDITO)), [])
})

test('U5 si al pagar en cuotas el tipo final ya no es crédito NO se cobra nada, se avisa y no queda elegida una cuota', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	// El comprador cambió la tarjeta por una de débito sin que el BIN llegara a avisar.
	ctx.brick.tipo_final_forzado = 'debit_card'
	boton.componente.confirmar()
	await esperar()

	assert.equal(pagos(ctx).length, 0, 'no se puede cobrar con cuotas una tarjeta que no es de crédito')
	assert.ok(ctx.toasts.length >= 1, 'tiene que avisar al comprador')
	assert.equal(boton.componente.procesando, false)
	assert.doesNotMatch(texto(boton), /3 cuotas/)
	assert.equal(ctx.store.state.cart.tarjeta_mp.cuotas, 1)

	// Recién con un nuevo toque del comprador sobre el botón con el importe de 1 pago a la vista se cobra, y es ese importe.
	assert.match(texto(boton), /Pagar \$115\.000,00/)
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)
	assert.equal(pagos(ctx)[0].body.cuotas, 1)
	assert.equal(Number(pagos(ctx)[0].body.monto_esperado), 115000)
	assert.equal(pagos(ctx)[0].body.tarjeta.payment_type_id, 'debit_card')
})

test('U5 el tipo se revalida DESPUÉS de tokenizar: si cambia durante el pago no se envía nada', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	ctx.brick.al_tokenizar = () => { ctx.brick.tipo_final_forzado = 'debit_card' }
	boton.componente.confirmar()
	await esperar()
	assert.equal(ctx.brick.llamadas_a_form_data, 1)
	assert.equal(pagos(ctx).length, 0)
	assert.ok(ctx.toasts.length >= 1)
})

for (const [nombre, preparar] of [
	['prepaga', ctx => { ctx.brick.tipo_final_forzado = 'prepaid_card' }],
	['sin tipo', ctx => { ctx.brick.tipo_final_forzado = null }],
	['con error al pedir los datos adicionales', ctx => { ctx.brick.datos_adicionales_fallan = true }],
]) {
	test('U5 con cuotas, un tipo final ' + nombre + ' no permite cobrar', async t => {
		const { ctx, opcion, boton } = await unificada_lista(t)
		await escribir_bin(ctx, BIN_CREDITO)
		tocar(opcion, '3 cuotas de $42.166,67')
		await esperar()
		preparar(ctx)
		boton.componente.confirmar()
		await esperar()
		assert.equal(pagos(ctx).length, 0)
		assert.ok(ctx.toasts.length >= 1)
	})
}

test('U5 en 1 pago el tipo es sólo una etiqueta: si no se puede obtener igual se cobra, sin la etiqueta', async t => {
	const { ctx, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_DEBITO)
	ctx.brick.datos_adicionales_fallan = true
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)
	assert.ok(!pagos(ctx)[0].body.tarjeta.payment_type_id)
	assert.equal(pagos(ctx)[0].body.cuotas, 1)
})

test('U5 el pago sin tarjeta detectada (1 pago) conserva método, importe y token', async t => {
	const { ctx, boton } = await unificada_lista(t)
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)
	const cuerpo = pagos(ctx)[0].body
	assert.equal(cuerpo.payment_method_id, UNIFICADA.id)
	assert.equal(cuerpo.cuotas, 1)
	assert.equal(Number(cuerpo.monto_esperado), 115000)
	assert.equal(cuerpo.tarjeta.token, 'tok_1')
})

// ---------------------------------------------------------------------------------------------------------------
// 6. Reintentos inciertos e idempotencia
// ---------------------------------------------------------------------------------------------------------------

test('U6 sin respuesta del servidor el reintento reenvía el MISMO cuerpo (token, cuotas, monto y tipo) sin revalidar ni tokenizar de nuevo', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	ctx.respuestas.pagar.push(() => ({ status: 0, data: {} }))
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)

	// Entre un intento y el otro el formulario cambió: el reintento es del pago anterior y no se toca.
	ctx.brick.tipo_final_forzado = 'debit_card'
	boton.componente.confirmar()
	await esperar()

	assert.equal(pagos(ctx).length, 2)
	assert.deepEqual(pagos(ctx)[1].body.tarjeta, pagos(ctx)[0].body.tarjeta)
	assert.equal(pagos(ctx)[1].body.cuotas, 3)
	assert.equal(Number(pagos(ctx)[1].body.monto_esperado), 126500)
	assert.equal(ctx.brick.llamadas_a_form_data, 1)
	assert.deepEqual(ctx.pushes, [{ name: 'Thanks' }])
})

test('U6 un rechazo cierto del servidor deja reintentar con un token nuevo y revalida de nuevo', async t => {
	const { ctx, opcion, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	ctx.respuestas.pagar.push(() => ({ status: 422, data: { message: 'Tarjeta rechazada' } }))
	boton.componente.confirmar()
	await esperar()
	assert.ok(ctx.toasts.includes('Tarjeta rechazada'))
	boton.componente.confirmar()
	await esperar()
	assert.deepEqual(pagos(ctx).map(p => p.body.tarjeta.token), ['tok_1', 'tok_2'])
	assert.equal(pagos(ctx)[1].body.tarjeta.payment_type_id, 'credit_card')
})

// ---------------------------------------------------------------------------------------------------------------
// 7. Controles: sin la marca nada cambia
// ---------------------------------------------------------------------------------------------------------------

test('CONTROL sin la marca el selector aparece al elegir el método con las opciones del servidor y no se detecta nada', async t => {
	const ctx = entorno(t, { metodos: [LEGACY, TRANSFERENCIA] })
	const opcion = await montar_opcion_de_pago(ctx, LEGACY)
	assert.match(texto(opcion), /3 cuotas de \$42\.166,67/)
	assert.match(texto(opcion), /6 cuotas de \$23\.000,00/)
	assert.equal(ctx.brick.creados.length, 1)
	assert.equal(ctx.brick.consultas_de_bin.length, 0)
	assert.equal(ctx.brick.consultas_de_cuotas.length, 0)
})

test('CONTROL sin la marca el pago en cuotas se envía como siempre, sin consultar el tipo', async t => {
	const ctx = entorno(t, { metodos: [LEGACY, TRANSFERENCIA] })
	const opcion = await montar_opcion_de_pago(ctx, LEGACY)
	const boton = ctx.montar(boton_real())
	await esperar()
	tocar(opcion, '3 cuotas de $42.166,67')
	await esperar()
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)
	assert.equal(pagos(ctx)[0].body.cuotas, 3)
	assert.equal(Number(pagos(ctx)[0].body.monto_esperado), 126500)
	assert.equal(ctx.brick.llamadas_a_datos_adicionales, 0)
})

// ---------------------------------------------------------------------------------------------------------------
// Ronda 2: el pago captura checkout y componente antes de tokenizar y corta tras CADA espera; el intento incierto
// no se reemplaza; la detección no cuenta una tasa vacía como 0.
// ---------------------------------------------------------------------------------------------------------------

/** El intento recordado vive en el módulo del Brick (fuera del store): cada test lo deja limpio al empezar y al terminar. */
function limpiar_intento(t) {
	const brick_de_tarjeta = cargar('@/utils/brick_de_tarjeta')
	brick_de_tarjeta.olvidar_intento()
	t.after(() => brick_de_tarjeta.olvidar_intento())
}

const otro_carrito = () => ({ ...carrito_e1(), id: CART_ID + 1, articles: [{ id: 2, name: 'Artículo B', pivot: { amount: 1, price: 100000 } }] })

/** Cambios que invalidan un pago ya iniciado: sesión, carrito, comprador, método o checkout destruido. */
const CAMBIOS_DURANTE_EL_PAGO = [
	['de carrito', ctx => ctx.store.commit('cart/setCart', otro_carrito())],
	['de método', ctx => ctx.store.commit('cart/setPaymentMethod', TRANSFERENCIA)],
	['de comprador', ctx => ctx.store.commit('cart/set_selected_buyer', { id: 55, name: 'Otro cliente' })],
	['de sesión (reinicio del checkout)', ctx => ctx.store.commit('cart/reset_checkout')],
	['de comprador identificado (otro usuario)', ctx => { ctx.store.state.auth.user = { id: 99, email: 'otro@example.test' } }]  // la mutación del doble de auth no guarda nada,
]

for (const [cuotas_texto, cuotas] of [['3 cuotas de $42.166,67', 3], [null, 1]]) {
	for (const [nombre, cambiar] of CAMBIOS_DURANTE_EL_PAGO) {
		test('R2 un cambio ' + nombre + ' mientras espera getAdditionalData (' + cuotas + ' pago/s) no envía ni avisa nada', async t => {
			limpiar_intento(t)
			const { ctx, opcion, boton } = await unificada_lista(t)
			await escribir_bin(ctx, BIN_CREDITO)
			if (cuotas_texto) { tocar(opcion, cuotas_texto); await esperar() }
			const espera = diferido()
			ctx.brick.espera_datos_adicionales = espera.promise
			boton.componente.confirmar()
			await esperar()
			assert.equal(ctx.brick.llamadas_a_datos_adicionales >= 1, true, 'tiene que estar esperando getAdditionalData')
			cambiar(ctx)
			const toasts_antes = ctx.toasts.length
			espera.resolve()
			await esperar()
			assert.equal(pagos(ctx).length, 0, 'no puede haber POST de pago')
			assert.equal(ctx.posts_a('orders').length, 0)
			assert.equal(ctx.toasts.length, toasts_antes, 'no tiene que avisar nada del pago cortado: ' + ctx.toasts.join('|'))
			assert.deepEqual(ctx.pushes, [])
		})
	}
	test('R2 si se destruye el checkout mientras espera getAdditionalData (' + cuotas + ' pago/s) no envía ni avisa nada', async t => {
		limpiar_intento(t)
		const { ctx, opcion, boton } = await unificada_lista(t)
		await escribir_bin(ctx, BIN_CREDITO)
		if (cuotas_texto) { tocar(opcion, cuotas_texto); await esperar() }
		const espera = diferido()
		ctx.brick.espera_datos_adicionales = espera.promise
		boton.componente.confirmar()
		await esperar()
		boton.$destroy()
		const toasts_antes = ctx.toasts.length
		espera.resolve()
		await esperar()
		assert.equal(pagos(ctx).length, 0)
		assert.equal(ctx.toasts.length, toasts_antes)
	})
}

test('R2 un cambio de carrito durante getFormData (antes de tener el token) tampoco envía nada', async t => {
	limpiar_intento(t)
	const { ctx, boton } = await unificada_lista(t)
	await escribir_bin(ctx, BIN_CREDITO)
	ctx.brick.al_tokenizar = () => ctx.store.commit('cart/setCart', otro_carrito())
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 0)
})

/** Deja un pago de 3 cuotas con resultado incierto (el servidor no contestó). */
async function pago_incierto(t) {
	limpiar_intento(t)
	const base = await unificada_lista(t)
	await escribir_bin(base.ctx, BIN_CREDITO)
	tocar(base.opcion, '3 cuotas de $42.166,67')
	await esperar()
	base.ctx.respuestas.pagar.push(() => ({ status: 0, data: {} }))
	base.boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(base.ctx).length, 1)
	return base
}

test('R2 con un intento incierto el selector queda congelado: cambiar el radio no cambia la elección y se reenvía el MISMO intento', async t => {
	const { ctx, opcion, boton } = await pago_incierto(t)
	tocar(opcion, '1 pago de $115.000,00')
	await esperar()
	assert.equal(ctx.store.state.cart.tarjeta_mp.cuotas, 3, 'el selector tiene que seguir en 3 cuotas')
	boton.componente.confirmar()
	await esperar()

	assert.equal(pagos(ctx).length, 2)
	assert.equal(ctx.brick.llamadas_a_form_data, 1, 'no se tokeniza otra vez')
	assert.deepEqual(pagos(ctx)[1].body, pagos(ctx)[0].body)
	assert.equal(pagos(ctx)[1].body.cuotas, 3)
	assert.equal(Number(pagos(ctx)[1].body.monto_esperado), 126500)
	assert.equal(pagos(ctx)[1].body.tarjeta.token, 'tok_1')
	assert.equal(pagos(ctx)[1].body.tarjeta.payment_type_id, 'credit_card')
})

test('R3 con un intento incierto el botón dice «Reintentar pago anterior» y avisa, no «Pagar N cuotas»', async t => {
	const { ctx, boton } = await pago_incierto(t)
	const visible = texto(boton)
	assert.match(visible, /Reintentar pago anterior/)
	assert.match(visible, /no tuvo respuesta/)
	assert.doesNotMatch(visible, /Pagar 3 cuotas/)
})

test('R3 el mismo carrito con otra entrega conserva el intento incierto y lo reenvía intacto', async t => {
	const { ctx, boton } = await pago_incierto(t)
	ctx.store.state.cart.cart.deliver = 2
	await esperar()
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 2)
	assert.deepEqual(pagos(ctx)[1].body, pagos(ctx)[0].body)
	assert.equal(ctx.brick.llamadas_a_form_data, 1)
})

test('R2 aunque el store reciba otro monto/cuotas, el reintento incierto manda exactamente el monto y las cuotas del intento', async t => {
	const { ctx, boton } = await pago_incierto(t)
	ctx.store.commit('cart/set_cuotas_de_tarjeta', 1)
	ctx.store.commit('cart/set_opciones_de_tarjeta', [{ cuotas: 1, valor_cuota: 99, total: 99 }])
	boton.componente.confirmar()
	await esperar()
	const cuerpo = pagos(ctx)[1].body
	assert.equal(pagos(ctx).length, 2)
	assert.equal(cuerpo.cuotas, 3)
	assert.equal(Number(cuerpo.monto_esperado), 126500)
	assert.equal(cuerpo.tarjeta.token, 'tok_1')
	assert.equal(ctx.brick.llamadas_a_form_data, 1)
})

test('R2 una detección en vuelo que contesta cuando el intento ya quedó incierto no cambia las cuotas', async t => {
	limpiar_intento(t)
	const { ctx, boton } = await unificada_lista(t)
	// El comprador escribe una tarjeta y el proveedor no contesta todavía: se paga en 1 pago.
	const espera = diferido()
	ctx.brick.metodos_por_bin = () => espera.promise
	await escribir_bin(ctx, BIN_CREDITO)
	ctx.respuestas.pagar.push(() => ({ status: 0, data: {} }))
	boton.componente.confirmar()
	await esperar()
	assert.equal(pagos(ctx).length, 1)
	espera.resolve({ results: [{ id: 'visa', payment_type_id: 'credit_card' }] })
	await esperar()
	assert.equal(ctx.store.state.cart.tarjeta_mp.cuotas_permitidas, null)
	assert.deepEqual(ctx.store.state.cart.tarjeta_mp.opciones.map(o => o.cuotas), [1])
})

test('R2 el intento incierto de un carrito no se reenvía a otro carrito: se tokeniza de nuevo con ese carrito', async t => {
	const { ctx, boton } = await pago_incierto(t)
	ctx.store.commit('cart/setCart', otro_carrito())
	await esperar()
	boton.componente.confirmar()
	await esperar()
	assert.ok(pagos(ctx).every(p => p.body.tarjeta.token !== 'tok_1') || pagos(ctx).length === 1, 'el token del carrito anterior no puede viajar con otro carrito')
	assert.equal(pagos(ctx).filter(p => p.body.tarjeta.token === 'tok_1').length, 1)
})

for (const [nombre, tasa] of [['null', null], ['vacía', ''], ['booleana false', false], ['sin la clave', undefined]]) {
	test('R2 una tasa de cuota ' + nombre + ' del proveedor no cuenta como 0: la opción no se ofrece', async t => {
		limpiar_intento(t)
		const { ctx, opcion } = await unificada_lista(t)
		ctx.brick.cuotas_del_proveedor = () => Promise.resolve([{ payment_type_id: 'credit_card', payer_costs: [
			{ installments: 1, installment_rate: 0 }, { installments: 3, installment_rate: tasa }, { installments: 6, installment_rate: 0 }] }])
		await escribir_bin(ctx, BIN_CREDITO)
		assert.doesNotMatch(texto(opcion), /3 cuotas de/)
		assert.match(texto(opcion), /6 cuotas de/)
	})
}
