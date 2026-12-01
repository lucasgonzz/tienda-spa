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
const PEUGEOT = { brand_id: 3, brand: 'Peugeot', model_id: 4, model: '208', year: 2023 }

/* Ejecuta el mismo código de los módulos productivos con transporte y navegador de prueba. */
function load(relative_path, mocks = {}) {
	const filename = path.join(__dirname, '../src', relative_path)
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
		if (name === '@/store/vehicle_compatibility') return load('store/vehicle_compatibility.js')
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

function categoryStore(transport, vehicle = FORD) {
	const categories = load('store/categories.js', { axios: { defaults: {}, get: transport } }).default
	return new Vuex.Store({ modules: {
		categories: { ...categories, state: { ...categories.state } },
		vehicle_compatibility: { namespaced: true, getters: { active_vehicle: () => vehicle } },
	} })
}

test('el vehículo se restaura por comercio y quitarlo borra sólo esa selección', async () => {
	const previous_window = global.window
	const stored = new Map()
	global.window = { localStorage: {
		getItem: key => stored.get(key) || null,
		setItem: (key, value) => stored.set(key, value),
		removeItem: key => stored.delete(key),
	} }
	try {
		const vehicle_module = load('store/vehicle_compatibility.js')
		const make_store = () => new Vuex.Store({
			modules: {
				vehicle_compatibility: vehicle_module.default,
				commerce: { namespaced: true, state: { commerce: null }, mutations: {
					setCommerce(state, commerce) { state.commerce = commerce },
				} },
				categories: { namespaced: true, actions: { refresh_for_vehicle() {} } },
			},
			plugins: [vehicle_module.observe_vehicle_commerce],
		})
		const first = make_store()
		first.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true, vehicle_plate_lookup: true })
		await first.dispatch('vehicle_compatibility/select_vehicle', { vehicle: FORD })
		const reloaded = make_store()
		reloaded.commit('commerce/setCommerce', { id: 17 })
		assert.equal(reloaded.getters['vehicle_compatibility/active_vehicle'], null)
		reloaded.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true })
		assert.deepEqual({ ...reloaded.getters['vehicle_compatibility/active_vehicle'] }, FORD)
		assert.equal(reloaded.getters['vehicle_compatibility/plate_enabled'], false)
		reloaded.commit('commerce/setCommerce', { id: 19, vehicle_compatibility: true })
		assert.equal(reloaded.getters['vehicle_compatibility/active_vehicle'], null)
		await reloaded.dispatch('vehicle_compatibility/select_vehicle', { vehicle: PEUGEOT })
		reloaded.commit('commerce/setCommerce', { id: 17, vehicle_compatibility: true })
		await reloaded.dispatch('vehicle_compatibility/select_vehicle', { vehicle: null })
		assert.equal(reloaded.getters['vehicle_compatibility/active_vehicle'], null)
		reloaded.commit('commerce/setCommerce', { id: 19, vehicle_compatibility: true })
		assert.deepEqual({ ...reloaded.getters['vehicle_compatibility/active_vehicle'] }, PEUGEOT)
	} finally {
		global.window = previous_window
	}
})

test('portada, marca, categoría y búsqueda completa envían el mismo par de filtros', async () => {
	const calls = []
	const store = categoryStore(url => {
		calls.push(new URL(url, 'https://tienda.test/'))
		return Promise.resolve({ data: { articles: { data: [] } } })
	})
	await store.dispatch('categories/getIndex')
	store.commit('categories/setSelectedCategory', { id: 7 })
	await store.dispatch('categories/getArticles')
	store.commit('categories/setSelectedBrand', { id: 8 })
	await store.dispatch('categories/getArticles')
	store.commit('categories/setSearchQuery', 'filtro de aceite')
	await store.dispatch('categories/searchArticles')
	assert.deepEqual(calls.map(url => url.pathname), [
		'/api/articles/featured-last-uploads/1717',
		'/api/articles/from-category/7/0/0/0/fecha-mayor-menor/1717',
		'/api/articles/from-brand/8/fecha-mayor-menor/1717',
		'/api/articles/search/filtro%20de%20aceite/1717',
	])
	for (const url of calls) {
		assert.equal(url.searchParams.get('vehicle_model_id'), '2')
		assert.equal(url.searchParams.get('vehicle_year'), '2012')
	}
})

test('sin vehículo, el listado conserva la URL original', async () => {
	const calls = []
	const store = categoryStore(url => {
		calls.push(url)
		return Promise.resolve({ data: { articles: { data: [] } } })
	}, null)
	await store.dispatch('categories/getIndex')
	assert.deepEqual(calls, ['api/articles/featured-last-uploads/1717?page=1'])
})

test('refrescar el vehículo reinicia la página y descarta los artículos de la consulta anterior', async () => {
	const old_request = deferred()
	const new_request = deferred()
	const calls = []
	const store = categoryStore(url => {
		calls.push(url)
		return calls.length === 1 ? old_request.promise : new_request.promise
	})
	const first = store.dispatch('categories/getIndex')
	store.commit('categories/setPage', 5)
	store.commit('categories/setArticles', [{ id: 5 }])
	const refresh = store.dispatch('categories/refresh_for_vehicle')
	assert.equal(store.state.categories.page, 1)
	assert.equal(store.state.categories.articles.length, 0)
	new_request.resolve({ data: { articles: { data: [{ id: 10 }] } } })
	await refresh
	old_request.resolve({ data: { articles: { data: [{ id: 11 }] } } })
	await first
	assert.equal(store.state.categories.articles[0].id, 10)
})

test('el autocompletado y la segunda página mantienen el filtro', async () => {
	const store = categoryStore(() => Promise.resolve({ data: { articles: { data: [] } } }))
	const urls = []
	const api = { get(url) {
		urls.push(new URL(url, 'https://tienda.test/'))
		return Promise.resolve({ data: { articles: { data: [] } } })
	} }
	const search = load('components/nav/buscador/Index.vue').default
	store.commit('categories/setSearchQuery', 'filtro')
	const autocomplete = new Vue({ ...search, store, beforeCreate() { this.$api = api } })
	autocomplete.search()
	const list = load('components/home/components/articles-list/Index.vue').default
	const pagination = new Vue({ ...list, store, beforeCreate() { this.$api = api },
		methods: { ...list.methods, flag_activo: () => true },
	})
	pagination.infiniteHandler({ complete() {}, loaded() {} })
	assert.deepEqual(urls.map(url => url.pathname), [
		'/articles/search/filtro/1717', '/articles/featured-last-uploads/1717',
	])
	assert.equal(urls[1].searchParams.get('page'), '2')
	for (const url of urls) {
		assert.equal(url.searchParams.get('vehicle_model_id'), '2')
		assert.equal(url.searchParams.get('vehicle_year'), '2012')
	}
	await Vue.nextTick()
	pagination.$destroy()
	autocomplete.$destroy()
})

test('las opciones tardías de otra marca se descartan y la patente sin coincidencia ofrece elegir manualmente', async () => {
	const selector = load('components/vehicle-compatibility/Index.vue').default
	const old_models = deferred()
	const urls = []
	const api = {
		get(url, config) {
			urls.push([url, config])
			const brand_id = config && config.params.brand_id
			if (brand_id === 1) return old_models.promise
			return Promise.resolve({ data: brand_id === 3 ? { models: [{ id: 4, name: '208' }] } : { brands: [] } })
		},
		post: () => Promise.reject({ response: { status: 404 } }),
	}
	const store = new Vuex.Store({ modules: {
		vehicle_compatibility: { namespaced: true, state: { commerce_id: 17 }, getters: {
			enabled: () => true, active_vehicle: () => null, plate_enabled: () => true,
		} },
	} })
	const vm = new Vue({ ...selector, store, beforeCreate() { this.$api = api } })
	vm.brand_id = 1
	const first = vm.load_models()
	vm.brand_id = 3
	await vm.load_models()
	old_models.resolve({ data: { models: [{ id: 2, name: 'Focus' }] } })
	await first
	assert.equal(vm.models[0].id, 4)
	assert.equal(urls.at(-1)[0], 'vehicle-compatibility/17')
	vm.plate = 'AB123CD'
	await vm.lookup_plate()
	assert.match(vm.plate_error, /marca, modelo y año/i)
	vm.$destroy()
})

test('volver desde Catálogo recupera la categoría de la URL sólo en tiendas habilitadas', () => {
	const app = load('App.vue').default
	const calls = []
	let enabled = false
	const route = { name: 'Home', params: { category: 'filtros' }, query: {} }
	const vm = {
		...app.methods,
		$route: route,
		data_loaded: true,
		$store: {
			state: { categories: {} },
			getters: { get 'vehicle_compatibility/enabled'() { return enabled } },
			commit: (...args) => calls.push(args),
		},
		getCategory: () => calls.push('loads category'),
	}
	app.watch.$route.call(vm, route)
	assert.deepEqual(calls, [])
	enabled = true
	app.watch.$route.call(vm, route)
	assert.deepEqual(calls, [
		['categories/soltar_seleccion_por_cambio_de_identidad'],
		['categories/setIsFromSearch', false],
		'loads category',
	])
})
