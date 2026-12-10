/*
 * Misión tienda-mis-vehiculos-y-equivalencias (10/12/2026) — CA2 y CA8 (d), lado SPA.
 *
 * - La versión del vehículo (`version_id` + `version`) viaja en el filtro de las cuatro rutas de listado,
 *   en el autocompletado y en la segunda página, y se guarda en el localStorage SOLO si vienen las dos
 *   cosas. Sin versión, todo es idéntico a 1.6.9: el objeto guardado tiene 5 claves.
 * - La capacidad `commerce.vehicle_autoparts` (E0) enciende el getter `autoparts_enabled` junto con
 *   `vehicle_compatibility`. Sin ella, el selector no pide el catálogo completo (E1b).
 *
 * `tests/vehicle-compatibility.test.cjs` NO se toca (es el contrato de 1.6.9): el cargador de abajo está
 * copiado de ese archivo, con una sola ampliación: los imports `@/...` y `./...` que son archivos .js de
 * `src` se cargan de verdad (el original devuelve `{}`), para que los módulos nuevos puedan importarse
 * entre sí.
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

const FORD = { brand_id: 1, brand: 'Ford', model_id: 2, model: 'Focus', year: 2012 }
const FORD_16 = { ...FORD, version_id: 9, version: '1.6 8V' }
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

/* Una respuesta controlada permite hacer que la operación más vieja llegue al final. */
function deferred() {
	let resolve
	const promise = new Promise(done => { resolve = done })
	return { promise, resolve }
}

/* Un navegador de prueba: el localStorage vive en un Map y se restaura al terminar. */
async function with_storage(initial, callback) {
	const previous_window = global.window
	const stored = new Map(Object.entries(initial))
	global.window = { localStorage: {
		getItem: key => stored.get(key) || null,
		setItem: (key, value) => stored.set(key, value),
		removeItem: key => stored.delete(key),
	} }
	try {
		await callback(stored)
	} finally {
		global.window = previous_window
	}
}

/* Una tienda con el módulo real del vehículo, el comercio y un refresco de catálogo que no hace nada. */
function vehicle_store() {
	const vehicle_module = load('store/vehicle_compatibility.js')
	return new Vuex.Store({
		modules: {
			vehicle_compatibility: vehicle_module.default,
			commerce: { namespaced: true, state: { commerce: null }, mutations: {
				setCommerce(state, commerce) { state.commerce = commerce },
			} },
			categories: { namespaced: true, actions: { refresh_for_vehicle() {} } },
		},
		plugins: [vehicle_module.observe_vehicle_commerce],
	})
}

function categoryStore(transport, vehicle) {
	const categories = load('store/categories.js', { axios: { defaults: {}, get: transport } }).default
	return new Vuex.Store({ modules: {
		categories: { ...categories, state: { ...categories.state } },
		vehicle_compatibility: { namespaced: true, getters: { active_vehicle: () => vehicle } },
	} })
}

test('with_vehicle_filter agrega la versión sólo si el vehículo la tiene', () => {
	const { with_vehicle_filter } = load('store/vehicle_compatibility.js')
	assert.equal(with_vehicle_filter('api/x?page=1', null), 'api/x?page=1')
	assert.equal(with_vehicle_filter('api/x?page=1', FORD), 'api/x?page=1&vehicle_model_id=2&vehicle_year=2012')
	assert.equal(
		with_vehicle_filter('api/x?page=1', FORD_16),
		'api/x?page=1&vehicle_model_id=2&vehicle_year=2012&vehicle_version_id=9'
	)
	assert.equal(
		with_vehicle_filter('api/x', FORD_16),
		'api/x?vehicle_model_id=2&vehicle_year=2012&vehicle_version_id=9'
	)
})

test('el vehículo con versión se guarda y se restaura completo; sin las dos claves vuelve a 5', async () => {
	await with_storage({}, async stored => {
		const key = 'comerciocity:vehicle:17'
		const store = vehicle_store()
		store.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true, vehicle_autoparts: true })

		await store.dispatch('vehicle_compatibility/select_vehicle', { vehicle: FORD_16 })
		assert.deepEqual(JSON.parse(stored.get(key)), FORD_16)

		const reloaded = vehicle_store()
		reloaded.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true, vehicle_autoparts: true })
		assert.deepEqual({ ...reloaded.getters['vehicle_compatibility/active_vehicle'] }, FORD_16)

		/* Una versión incompleta o inválida no se guarda: queda el objeto de 5 claves de 1.6.9. */
		const incompletas = [
			{ ...FORD, version_id: 9 },
			{ ...FORD, version: '1.6 8V' },
			{ ...FORD, version_id: 0, version: '1.6 8V' },
			{ ...FORD, version_id: -4, version: '1.6 8V' },
			{ ...FORD, version_id: '9', version: '1.6 8V' },
			{ ...FORD, version_id: 1.5, version: '1.6 8V' },
			{ ...FORD, version_id: 9, version: '' },
		]
		for (const vehicle of incompletas) {
			await store.dispatch('vehicle_compatibility/select_vehicle', { vehicle })
			assert.deepEqual(JSON.parse(stored.get(key)), FORD, JSON.stringify(vehicle))
			assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, FORD, JSON.stringify(vehicle))
		}
	})
})

test('sin vehicle_autoparts no hay capacidad nueva y el objeto guardado tiene 5 claves', async () => {
	await with_storage({}, async stored => {
		const store = vehicle_store()

		/* API anterior: la capacidad no viene. */
		store.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true })
		assert.equal(store.getters['vehicle_compatibility/autoparts_enabled'], false)
		await store.dispatch('vehicle_compatibility/select_vehicle', { vehicle: FORD })
		assert.deepEqual(Object.keys(JSON.parse(stored.get('comerciocity:vehicle:17'))).sort(),
			['brand', 'brand_id', 'model', 'model_id', 'year'])

		/* La capacidad nueva sola no alcanza: depende de la de 1.6.9. */
		store.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: false, vehicle_autoparts: true })
		assert.equal(store.getters['vehicle_compatibility/autoparts_enabled'], false)
		store.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true, vehicle_autoparts: 'true' })
		assert.equal(store.getters['vehicle_compatibility/autoparts_enabled'], false, 'sólo el booleano true la enciende')

		store.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true, vehicle_autoparts: true })
		assert.equal(store.getters['vehicle_compatibility/autoparts_enabled'], true)
		assert.equal(store.getters['vehicle_compatibility/enabled'], true)
	})
})

test('portada, categoría, marca y búsqueda piden con vehicle_version_id cuando el vehículo la tiene', async () => {
	const calls = []
	const store = categoryStore(url => {
		calls.push(new URL(url, 'https://tienda.test/'))
		return Promise.resolve({ data: { articles: { data: [] } } })
	}, FORD_16)
	await store.dispatch('categories/getIndex')
	store.commit('categories/setSelectedCategory', { id: 7 })
	await store.dispatch('categories/getArticles')
	store.commit('categories/setSelectedBrand', { id: 8 })
	await store.dispatch('categories/getArticles')
	store.commit('categories/setSearchQuery', 'filtro de aceite')
	await store.dispatch('categories/searchArticles')
	assert.equal(calls.length, 4)
	for (const url of calls) {
		assert.equal(url.searchParams.get('vehicle_model_id'), '2')
		assert.equal(url.searchParams.get('vehicle_year'), '2012')
		assert.equal(url.searchParams.get('vehicle_version_id'), '9', url.pathname)
	}
})

test('el autocompletado y la segunda página mantienen la versión; sin versión no la mandan', async () => {
	const urls = []
	const api = { get(url) {
		urls.push(new URL(url, 'https://tienda.test/'))
		return Promise.resolve({ data: { articles: { data: [] } } })
	} }
	const search = load('components/nav/buscador/Index.vue').default
	const list = load('components/home/components/articles-list/Index.vue').default

	for (const [vehicle, expected_version] of [[FORD_16, '9'], [FORD, null]]) {
		urls.length = 0
		const store = categoryStore(() => Promise.resolve({ data: { articles: { data: [] } } }), vehicle)
		store.commit('categories/setSearchQuery', 'filtro')
		const autocomplete = new Vue({ ...search, store, beforeCreate() { this.$api = api } })
		autocomplete.search()
		const pagination = new Vue({ ...list, store, beforeCreate() { this.$api = api },
			methods: { ...list.methods, flag_activo: () => true },
		})
		pagination.infiniteHandler({ complete() {}, loaded() {} })
		assert.equal(urls.length, 2)
		for (const url of urls) {
			assert.equal(url.searchParams.get('vehicle_model_id'), '2')
			assert.equal(url.searchParams.get('vehicle_version_id'), expected_version, url.pathname)
		}
		await Vue.nextTick()
		pagination.$destroy()
		autocomplete.$destroy()
	}
})

test('el selector pide el catálogo completo (versiones) sólo con autoparts_enabled', async () => {
	const selector = load('components/vehicle-compatibility/Index.vue').default

	for (const autoparts_enabled of [false, true]) {
		const urls = []
		const api = {
			get(url, config) {
				urls.push([url, config])
				if (url.endsWith('/catalog')) return Promise.resolve({ data: { versions: [{ id: 9, name: '1.6 8V' }] } })
				const params = (config && config.params) || {}
				if (params.model_id) return Promise.resolve({ data: { years: [2012, 2011] } })
				if (params.brand_id) return Promise.resolve({ data: { models: [{ id: 4, name: '208' }] } })
				return Promise.resolve({ data: { brands: [{ id: 3, name: 'Peugeot' }] } })
			},
			post: () => Promise.reject({ response: { status: 404 } }),
		}
		const store = new Vuex.Store({ modules: {
			vehicle_compatibility: { namespaced: true, state: { commerce_id: 17 }, getters: {
				enabled: () => true, active_vehicle: () => null, plate_enabled: () => false,
				autoparts_enabled: () => autoparts_enabled,
			} },
		} })
		const vm = new Vue({ ...selector, store, beforeCreate() { this.$api = api } })
		await new Promise(done => setTimeout(done, 0))
		vm.brand_id = 3
		await vm.load_models()
		vm.model_id = 4
		await vm.load_years()
		await new Promise(done => setTimeout(done, 0))

		const catalog_calls = urls.filter(([url]) => url.includes('catalog'))
		if (autoparts_enabled) {
			assert.equal(catalog_calls.length >= 1, true, 'al elegir el modelo pide las versiones')
			assert.equal(catalog_calls[0][0], 'vehicle-compatibility/17/catalog')
			assert.deepEqual(catalog_calls[0][1].params, { brand_id: 3, model_id: 4 })
		} else {
			assert.deepEqual(catalog_calls, [], 'sin la capacidad no hay pedidos nuevos')
			/* Los pedidos de 1.6.9: marcas, modelos de la marca y años del modelo. */
			assert.deepEqual(urls.map(([url]) => url), ['vehicle-compatibility/17', 'vehicle-compatibility/17', 'vehicle-compatibility/17'])
			assert.deepEqual(urls.map(([, config]) => config.params), [{}, { brand_id: 3 }, { brand_id: 3, model_id: 4 }])
		}
		vm.$destroy()
	}
})
