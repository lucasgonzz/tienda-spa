/*
 * Misión soporte-t201-m55, CA12–CA16: «Confirmar contraseña» opcional en el registro de la tienda.
 *
 * Qué fija (monta el Form.vue real del registro, con el template compilado, sin DOM):
 *  - CA12: el campo #register_password_confirmation sólo existe si la opción
 *    `commerce.online_configuration.confirmar_password_al_registrarse` está activa (1, "1", true);
 *    con undefined, null, 0, "0" o false no se dibuja.
 *  - CA13: con la opción activa y la confirmación vacía o distinta, avisa con el toast exacto y NO llama al servidor.
 *  - CA14: con la opción activa y coincidencia, envía `password_confirmation` igual a `password`.
 *  - CA15: con la opción apagada el payload sale con las mismas claves de hoy (sin `password_confirmation`).
 *  - CA16: si el servidor responde 422 con errors.password_confirmation, se muestra ese texto y `loading` vuelve a false.
 *
 * No acredita la mirada en el navegador (tres anchos): eso lo hace el Coordinador.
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

const archivo = path.join(__dirname, '../src/components/register/components/Form.vue')
const sfc = compiler.parseComponent(fs.readFileSync(archivo, 'utf8'))
assert.deepEqual(compiler.compile(sfc.template.content).errors, [])
const codigo = babel.transformSync(sfc.script.content, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
const modulo = { exports: {} }

// Mixins de apoyo: `flag_activo` idéntico al de generals.js; `commerce` sale del store y `view` de la ruta.
const apoyo = {
	computed: {
		commerce() { return this.$store.state.commerce.commerce },
		view() { return this.$route.params.view },
	},
	methods: { flag_activo(valor) { return Number(valor) === 1 } },
}
new Function('require', 'module', 'exports', codigo)(nombre => {
	if (nombre === '@/runtime_config') return { env: clave => clave === 'VUE_APP_COMMERCE_ID' ? '5100' : '' }
	if (nombre === '@/mixins/auth') return apoyo
	if (nombre === '@/mixins/nav') return {}
	if (nombre === '@/components/common/BtnLoader') return {}
	throw new Error('Dependencia inesperada: ' + nombre)
}, modulo, modulo.exports)
const componente = modulo.exports.default
Object.assign(componente, compiler.compileToFunctions(sfc.template.content))

const pausa = () => new Promise(resolve => setImmediate(resolve))
const MSG_VACIA = 'Repetí la contraseña en «Confirmar contraseña».'
const MSG_DISTINTA = 'Las contraseñas no coinciden. Escribí la misma contraseña en los dos campos.'

/** Crea el formulario con la opción dada (`'sin_clave'` = la clave ni existe en la configuración). */
function formulario(opcion, { responder } = {}) {
	const configuracion = { pedir_barrio_al_registrarse: 0, logear_cliente_al_registrar: 0 }
	if (opcion !== 'sin_clave') configuracion.confirmar_password_al_registrarse = opcion
	const store = new Vuex.Store({ modules: { commerce: { state: { commerce: { id: 1, online_configuration: configuracion } } } } })
	const vm = new Vue(Object.assign({ store }, componente))
	vm.$route = { params: { view: 'formulario' } }
	const mensajes = []
	const pedidos = []
	vm.$toast = { error: texto => mensajes.push(texto) }
	vm.$axios = { post: (url, payload) => {
		pedidos.push({ url, payload })
		return responder ? responder() : Promise.resolve({ status: 201, data: {} })
	} }
	vm.register_user.name = 'Comprador Prueba'
	vm.register_user.phone = '3444622139'
	vm.register_user.email = 'comprador@test.local'
	vm.register_user.password = 'clave-segura-1'
	return { vm, mensajes, pedidos }
}

/** Renderiza a vnodes (sin DOM) y busca el que tenga ese id. */
function buscar_por_id(vnode, id) {
	if (!vnode) return null
	if (vnode.data && vnode.data.attrs && vnode.data.attrs.id === id) return vnode
	for (const hijo of vnode.children || []) {
		const hallado = buscar_por_id(hijo, id)
		if (hallado) return hallado
	}
	return null
}
const texto_de = vnode => !vnode ? '' : (typeof vnode.text === 'string' ? vnode.text : (vnode.children || []).map(texto_de).join(' ')).replace(/\s+/g, ' ')
/** Busca el label que apunta (for) a ese id. */
function label_de(vnode, id) {
	if (!vnode) return null
	if (vnode.tag === 'label' && vnode.data && vnode.data.attrs && vnode.data.attrs.for === id) return vnode
	for (const hijo of vnode.children || []) {
		const hallado = label_de(hijo, id)
		if (hallado) return hallado
	}
	return null
}

test('CA12 el campo «Confirmar contraseña» no existe con la opción apagada', () => {
	for (const apagada of ['sin_clave', undefined, null, 0, '0', false]) {
		const { vm } = formulario(apagada)
		assert.equal(buscar_por_id(vm._render(), 'register_password_confirmation'), null, 'opción: ' + String(apagada))
		vm.$destroy()
	}
})

test('CA12 el campo existe con la opción activa, de tipo password y con su label', () => {
	for (const activa of [1, '1', true]) {
		const { vm } = formulario(activa)
		const arbol = vm._render()
		const campo = buscar_por_id(arbol, 'register_password_confirmation')
		assert.ok(campo, 'opción: ' + String(activa))
		assert.equal(campo.data.attrs.type, 'password')
		assert.equal(campo.data.attrs.autocomplete, 'new-password')
		assert.match(campo.data.staticClass, /login-form__control/)
		assert.equal(texto_de(label_de(arbol, 'register_password_confirmation')).trim(), 'Confirmar contraseña')
		vm.$destroy()
	}
})

test('CA13 activa y confirmación vacía: avisa y no llama al servidor', () => {
	const { vm, mensajes, pedidos } = formulario(1)
	vm.register()
	assert.deepEqual(mensajes, [MSG_VACIA])
	assert.equal(pedidos.length, 0)
	vm.$destroy()
})

test('CA13 activa y confirmación distinta: avisa y no llama al servidor', () => {
	const { vm, mensajes, pedidos } = formulario(1)
	vm.password_confirmation = 'otra-clave-distinta'
	vm.register()
	assert.deepEqual(mensajes, [MSG_DISTINTA])
	assert.equal(pedidos.length, 0)
	vm.$destroy()
})

test('CA14 activa y coinciden: una llamada a /register con password_confirmation igual a password', () => {
	const { vm, mensajes, pedidos } = formulario(1)
	vm.password_confirmation = 'clave-segura-1'
	vm.register()
	assert.deepEqual(mensajes, [])
	assert.equal(pedidos.length, 1)
	assert.equal(pedidos[0].url, '/register')
	assert.equal(pedidos[0].payload.password_confirmation, 'clave-segura-1')
	assert.equal(pedidos[0].payload.password_confirmation, pedidos[0].payload.password)
	vm.$destroy()
})

test('CA15 apagada: el payload conserva exactamente las claves de hoy, aunque haya texto en la confirmación', () => {
	for (const apagada of ['sin_clave', undefined, null, 0, '0', false]) {
		const { vm, mensajes, pedidos } = formulario(apagada)
		vm.password_confirmation = 'texto-que-no-se-envia'
		vm.register()
		assert.deepEqual(mensajes, [], 'opción: ' + String(apagada))
		assert.equal(pedidos.length, 1)
		assert.deepEqual(Object.keys(pedidos[0].payload).sort(),
			['name', 'surname', 'phone', 'email', 'ciudad', 'barrio', 'address', 'password', 'confirm_password', 'terminos_y_condiciones', 'commerce_id'].sort())
		assert.equal(pedidos[0].payload.commerce_id, '5100')
		vm.$destroy()
	}
})

test('CA16 el 422 del servidor sobre password_confirmation se muestra y el loading vuelve a false', async () => {
	const texto = 'Las contraseñas no coinciden. Escribí la misma contraseña en los dos campos.'
	const { vm, mensajes, pedidos } = formulario(1, {
		responder: () => Promise.reject({ response: { status: 422, data: { errors: { password_confirmation: [texto] } } } }),
	})
	vm.password_confirmation = 'clave-segura-1'
	vm.register()
	await pausa()
	assert.equal(pedidos.length, 1)
	assert.deepEqual(mensajes, [texto])
	assert.equal(vm.loading, false)
	vm.$destroy()
})
