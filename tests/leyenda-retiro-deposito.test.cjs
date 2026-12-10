/*
 * Misión soporte-t190-m66, CA6-CA11: la leyenda de retiro de la ficha («Retirá gratis por el local» o, si el comercio
 * lo prende, «Retirá gratis por nuestro depósito»).
 *
 * Qué fija:
 *  - El computed `renglones` del componente real `components/article/components/data/Envio.vue`, montado de verdad
 *    con Vue 2 + Vuex y el mixin global REAL de `mixins/generals.js` (`flag_activo` y `commerce` reales).
 *  - CA6 apagada (ausente/undefined/null/0/"0"/false): sigue la leyenda del local (regresión).
 *  - CA7 prendida (1/"1"/true): leyenda del depósito, en `renglones` y en el render.
 *  - CA8 retiro deshabilitado: no hay renglón de retiro aunque la opción esté prendida (regresión).
 *  - CA9 envíos a domicilio iguales en los dos estados (regresión).
 *  - CA10 sin comercio no dibuja nada (regresión).
 *  - CA11 checkout y mensaje de WhatsApp intactos, por lectura estática (regresión).
 * Sólo CA7 falla antes de la implementación; el resto fija que nada existente se rompa.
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
Vue.config.warnHandler = () => {}

const raiz = path.resolve(__dirname, '..')
const cache = new Map()

/** Carga un módulo de src/ (js o .vue con su template compilado) con babel, sin webpack. */
function cargar(nombre, desde) {
	if (nombre === '@/utils/tracking') return { trackear() {}, enviar_cola() {}, TIPOS_EVENTO: {} }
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

Vue.mixin(src('mixins/dates').default)
Vue.mixin(src('mixins/generals').default)

/**
 * Parche mínimo de DOM: Vue mantiene componentes, hooks y reactividad reales; el elemento es un doble.
 * Es el mismo criterio de checkout-captcha.test.cjs.
 */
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

/** Store mínimo: el mixin global lee `commerce` de state.commerce.commerce. */
function armar_store(commerce) {
	return new Vuex.Store({ modules: {
		commerce: { state: { commerce, workdays: [] } },
		auth: { namespaced: true, state: { authenticated: false, user: null } },
		articles: { namespaced: true, state: { articles: [] } },
	} })
}

/**
 * Monta el Envio.vue real con el comercio dado y devuelve `renglones` y el render (texto + si dibuja el contenedor).
 * Todo en una llamada para que montajes seguidos no se pisen los globales.
 */
function envio_montado(commerce) {
	const previo = Vue.prototype.__patch__
	const ventana_previa = global.window
	Vue.prototype.__patch__ = parche
	global.window = { innerWidth: 1280, addEventListener() {}, removeEventListener() {} }
	try {
		const Envio = src('components/article/components/data/Envio.vue').default
		const vm = new Vue({ store: armar_store(commerce), render: h => h(Envio, { props: { article: { id: 1 } } }) })
		vm.$mount()
		const hijo = vm.$children[0]
		const resultado = {
			renglones: JSON.parse(JSON.stringify(hijo.renglones)),
			texto: texto(vm),
			dibuja_contenedor: !!(hijo._vnode && hijo._vnode.tag === 'div'),
		}
		vm.$destroy()
		return resultado
	} finally {
		Vue.prototype.__patch__ = previo
		if (ventana_previa === undefined) delete global.window; else global.window = ventana_previa
	}
}

/** Arma el comercio con la configuración online pedida; las claves con valor AUSENTE no se incluyen. */
function comercio(config) {
	return { id: 1, online_configuration: config }
}
const AUSENTE = Symbol('ausente')
function config_con({ retiro = 1, deposito = AUSENTE, delivery = 0 } = {}) {
	const config = { has_delivery: delivery }
	if (retiro !== AUSENTE) config.retiro_por_local = retiro
	if (deposito !== AUSENTE) config.leyenda_retiro_deposito = deposito
	return config
}

const RETIRO_LOCAL = { texto: 'Retirá gratis por el local', icono: 'bi bi-shop' }
const RETIRO_DEPOSITO = { texto: 'Retirá gratis por nuestro depósito', icono: 'bi bi-shop' }
const DOMICILIO = { texto: 'Hacemos envíos a domicilio', icono: 'bi bi-truck' }

test('CA6 apagada: leyenda del local', () => {
	for (const valor of [AUSENTE, undefined, null, 0, '0', false]) {
		const { renglones, texto: visto } = envio_montado(comercio(config_con({ deposito: valor })))
		assert.deepEqual(renglones, [RETIRO_LOCAL], 'valor=' + String(valor))
		assert.match(visto, /Retirá gratis por el local/, 'render, valor=' + String(valor))
		assert.doesNotMatch(visto, /depósito/, 'render, valor=' + String(valor))
	}
})

test('CA7 prendida: leyenda del depósito', () => {
	for (const valor of [1, '1', true]) {
		const { renglones, texto: visto } = envio_montado(comercio(config_con({ deposito: valor })))
		assert.deepEqual(renglones, [RETIRO_DEPOSITO], 'valor=' + String(valor))
		assert.ok(renglones.every(r => !r.texto.includes('por el local')), 'ningún renglón dice «por el local», valor=' + String(valor))
		assert.match(visto, /Retirá gratis por nuestro depósito/, 'render, valor=' + String(valor))
		assert.doesNotMatch(visto, /por el local/, 'render, valor=' + String(valor))
	}
})

test('CA8 retiro deshabilitado: sin renglón de retiro aunque la opción esté prendida', () => {
	for (const retiro of [0, '0', false, null, AUSENTE]) {
		// Con la opción prendida y sin envío a domicilio: no se dibuja nada.
		const solo = envio_montado(comercio(config_con({ retiro, deposito: 1, delivery: 0 })))
		assert.deepEqual(solo.renglones, [], 'retiro=' + String(retiro))
		assert.equal(solo.dibuja_contenedor, false, 'render, retiro=' + String(retiro))
		assert.doesNotMatch(solo.texto, /Retirá gratis/, 'render, retiro=' + String(retiro))
		// Con envío a domicilio queda sólo ese renglón, sin ningún «Retirá gratis».
		const con_envio = envio_montado(comercio(config_con({ retiro, deposito: 1, delivery: 1 })))
		assert.deepEqual(con_envio.renglones, [DOMICILIO], 'retiro=' + String(retiro))
		assert.ok(con_envio.renglones.every(r => !r.texto.startsWith('Retirá gratis')), 'retiro=' + String(retiro))
	}
})

test('CA9 envíos a domicilio iguales en los dos estados', () => {
	for (const delivery of [1, '1']) {
		const apagada = envio_montado(comercio(config_con({ delivery, deposito: 0 })))
		assert.deepEqual(apagada.renglones, [DOMICILIO, RETIRO_LOCAL], 'apagada, delivery=' + String(delivery))
		const prendida = envio_montado(comercio(config_con({ delivery, deposito: 1 })))
		assert.deepEqual(prendida.renglones, [DOMICILIO, RETIRO_DEPOSITO], 'prendida, delivery=' + String(delivery))
	}
	// Con envíos por correo el Cotizador ya habla de domicilio: no aparece el renglón en ningún estado.
	for (const deposito of [0, 1]) {
		const con_correo = envio_montado({ id: 1, envios_correo: 1, online_configuration: config_con({ delivery: 1, deposito }) })
		assert.ok(!con_correo.renglones.some(r => r.texto === DOMICILIO.texto), 'envios_correo, deposito=' + deposito)
		assert.equal(con_correo.renglones.length, 1, 'envios_correo, deposito=' + deposito)
	}
})

test('CA10 sin comercio no dibuja nada', () => {
	for (const sin_comercio of [null, { id: 1 }, { id: 1, online_configuration: null }]) {
		const { renglones, dibuja_contenedor } = envio_montado(sin_comercio)
		assert.deepEqual(renglones, [])
		assert.equal(dibuja_contenedor, false)
	}
})

test('CA11 checkout y mensaje de WhatsApp siguen diciendo Retiro por el local', () => {
	const deliver = fs.readFileSync(path.join(raiz, 'src/components/payment/components/Deliver.vue'), 'utf8')
	const whatsapp = fs.readFileSync(path.join(raiz, 'src/helpers/mensaje_pedido_whatsapp.js'), 'utf8')
	assert.ok(deliver.includes("name: 'Retiro por el local'"))
	assert.ok(whatsapp.includes("'*Entrega:* Retiro por el local'"))
	assert.ok(!deliver.includes('leyenda_retiro_deposito'))
	assert.ok(!whatsapp.includes('leyenda_retiro_deposito'))
})
