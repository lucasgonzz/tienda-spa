/*
 * Misión tienda-mis-vehiculos-y-equivalencias, ronda 2 (10/12/2026) — archivo NUEVO (no toca los tests
 * de aceptación e2909f5):
 *   - con la sesión restaurada (auth/me) el bloque del vehículo y el de la ficha traen «Mis vehículos»
 *     SIN aplicar el predeterminado (sin after_login, sin select_vehicle);
 *   - sin sesión, sin la capacidad o con `sin_cuenta`: ningún pedido a buyer/vehicles;
 *   - el texto de stock de las equivalencias respeta `mostrar_stock_disponible`.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { transformSync } = require('@babel/core')
const { parseComponent } = require('vue-template-compiler')
const Vue = require('vue')
const Vuex = require('vuex')

Vue.use(Vuex)

const SRC = path.join(__dirname, '../src')

/* Ejecuta el mismo código de los módulos productivos con transporte y navegador de prueba. */
function load(relative_path, mocks = {}) {
	const filename = path.join(SRC, relative_path)
	assert.ok(fs.existsSync(filename), 'falta el archivo src/' + relative_path)
	let source = fs.readFileSync(filename, 'utf8')
	if (filename.endsWith('.vue')) source = parseComponent(source).script.content
	const code = transformSync(source, {
		babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
	}).code
	const module = { exports: {} }
	const resolve = name => {
		if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name]
		if (name === '@/runtime_config') return { env: () => '1717' }
		if (name === '@/utils/tracking') return { trackear() {}, TIPOS_EVENTO: {} }
		if (name === '@/store/last_searchs') return { state: { last_searchs: [] } }
		if (name === 'vue-screen-size') return { VueScreenSizeMixin: {} }
		if (name.startsWith('@/') || name.startsWith('./')) {
			const relative = name.startsWith('@/')
				? name.slice(2)
				: path.posix.join(path.posix.dirname(relative_path), name)
			if (/\.vue$/.test(relative)) return {}
			const candidates = /\.js$/.test(relative) ? [relative] : [relative + '.js', relative + '/index.js']
			const found = candidates.find(candidate => fs.existsSync(path.join(SRC, candidate)))
			if (found) return load(found, mocks)
		}
		return {}
	}
	new Function('require', 'module', 'exports', code)(resolve, module, module.exports)
	return module.exports
}


const MI_GOL = {
	id: 5, alias: 'Mi Gol', brand_id: 1, brand: 'Volkswagen', model_id: 2, model: 'Gol',
	version_id: 9, version: '1.6 8V', year: 2010, plate: null, is_default: true, in_catalog: true, has_parts: true,
}

/* Una tienda con auth, el módulo real buyer_vehicles y el vehículo activo/capacidad como getters de prueba. */
function session_store(calls, { authenticated = true, user = { id: 7 }, autoparts_enabled = true, answer } = {}) {
	const axios = {
		defaults: {},
		get: url => {
			calls.push(String(url))
			return answer ? answer() : Promise.resolve({ data: { models: [MI_GOL] } })
		},
	}
	const vehicles = load('store/buyer_vehicles.js', { axios })
	const selections = []
	const store = new Vuex.Store({ modules: {
		auth: { namespaced: true, state: { authenticated, user }, mutations: {
			setUser(state, value) { state.user = value },
			setAuthenticated(state, value) { state.authenticated = value },
		} },
		vehicle_compatibility: { namespaced: true, state: { commerce_id: 17 }, getters: {
			enabled: () => true, plate_enabled: () => false, active_vehicle: () => null,
			autoparts_enabled: () => autoparts_enabled,
		}, actions: { select_vehicle(context, payload) { selections.push(payload) } } },
		buyer_vehicles: vehicles.default,
	} })
	return { store, selections }
}

const API = { get: () => Promise.resolve({ data: { brands: [] } }), post: () => Promise.reject({}) }

test('el bloque del vehículo trae Mis vehículos al montarse con la sesión restaurada, sin aplicar el predeterminado', async () => {
	const selector = load('components/vehicle-compatibility/Index.vue').default
	const calls = []
	const { store, selections } = session_store(calls)
	const vm = new Vue({ ...selector, store, beforeCreate() { this.$api = API } })
	await new Promise(done => setTimeout(done, 0))
	assert.deepEqual(calls, ['/api/buyer/vehicles'])
	assert.equal(store.state.buyer_vehicles.models.length, 1)
	assert.deepEqual(selections, [], 'restaurar la sesión no aplica el predeterminado')
	assert.equal(store.state.buyer_vehicles.offer, null)
	vm.$destroy()
})

test('si la sesión llega después de montar, se pide en ese momento y una sola vez', async () => {
	const selector = load('components/vehicle-compatibility/Index.vue').default
	const calls = []
	const { store } = session_store(calls, { authenticated: false, user: null })
	const vm = new Vue({ ...selector, store, beforeCreate() { this.$api = API } })
	await new Promise(done => setTimeout(done, 0))
	assert.deepEqual(calls, [], 'sin sesión no hay pedido')
	store.commit('auth/setUser', { id: 7 })
	store.commit('auth/setAuthenticated', true)
	await new Promise(done => setTimeout(done, 0))
	assert.deepEqual(calls, ['/api/buyer/vehicles'])
	vm.$destroy()
})

test('sin capacidad o con sin_cuenta no hay ningún pedido a buyer/vehicles', async () => {
	const selector = load('components/vehicle-compatibility/Index.vue').default
	const calls = []
	const apagada = session_store(calls, { autoparts_enabled: false })
	new Vue({ ...selector, store: apagada.store, beforeCreate() { this.$api = API } }).$destroy()
	await new Promise(done => setTimeout(done, 0))
	assert.deepEqual(calls, [])

	/* sin_cuenta: se pide una vez, se recuerda y no se repite al volver a montar. */
	const invitado = session_store(calls, { answer: () => Promise.reject({ response: { status: 422, data: { codigo: 'sin_cuenta' } } }) })
	new Vue({ ...selector, store: invitado.store, beforeCreate() { this.$api = API } }).$destroy()
	await new Promise(done => setTimeout(done, 0))
	assert.equal(calls.length, 1)
	new Vue({ ...selector, store: invitado.store, beforeCreate() { this.$api = API } }).$destroy()
	await new Promise(done => setTimeout(done, 0))
	assert.equal(calls.length, 1, 'ya se sabe que no es una cuenta')
})

test('el bloque de la ficha también trae la lista (para el alias del chip)', async () => {
	const autoparts = load('components/article/components/autoparts/Index.vue').default
	const calls = []
	const { store } = session_store(calls)
	store.registerModule('article_autoparts', { namespaced: true, state: { fitments: [], equivalents: [] }, getters: { has_equivalents: () => false } })
	const vm = new Vue({ ...autoparts, store })
	await new Promise(done => setTimeout(done, 0))
	assert.deepEqual(calls, ['/api/buyer/vehicles'])
	vm.$destroy()
})

test('equivalent_stock_text respeta mostrar_stock_disponible y los criterios de la caja de compra', () => {
	const { equivalent_stock_text } = load('helpers/buyer_vehicles.js')
	const on = { online_configuration: {} }
	assert.equal(equivalent_stock_text({ stock: 8 }, on), 'Stock disponible')
	assert.equal(equivalent_stock_text({ stock: 0 }, on), '')
	assert.equal(equivalent_stock_text({ stock: null }, on), 'Stock disponible')
	assert.equal(equivalent_stock_text({ stock: null }, { online_configuration: { stock_null_equal_0: 1 } }), '')
	assert.equal(equivalent_stock_text({ stock: 0 }, { online_configuration: { ignorar_stock: 1 } }), 'Stock disponible')
	assert.equal(equivalent_stock_text({ stock: 8 }, { online_configuration: { mostrar_stock_disponible: false } }), '', 'el comercio lo apagó')
	assert.equal(equivalent_stock_text({ stock: 8 }, { online_configuration: { mostrar_stock_disponible: true } }), 'Stock disponible')
	assert.equal(equivalent_stock_text({ article_variants: [{ stock: 0 }, { stock: 3 }] }, on), 'Stock disponible')
	assert.equal(equivalent_stock_text({ article_variants: [{ stock: 0 }] }, on), '')
})
