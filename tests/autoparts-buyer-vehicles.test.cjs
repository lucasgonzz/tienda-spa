/*
 * Misión tienda-mis-vehiculos-y-equivalencias (10/12/2026) — CA1, CA3 y CA4, lado SPA: el store de
 * «Mis vehículos» (`store/buyer_vehicles.js`) y sus funciones puras (`helpers/buyer_vehicles.js`).
 *
 * El transporte se simula (axios de prueba que registra cada pedido) y el módulo del vehículo es el REAL,
 * con un localStorage de prueba: lo que se mide es el comportamiento del store con el contrato E3/E2 de
 * tienda-api, no una réplica.
 *
 * Contrato (PLAN §2.4 S3) que fijan estos tests:
 *   - acciones `fetch`, `create(payload)`, `update({id, changes})`, `remove(id)`, `set_default(id)`,
 *     `lookup_plate(plate)`, `after_login`, `accept_offer`, `dismiss_offer`;
 *   - state `{models, loaded_for, no_account_for, offer, loading}`;
 *   - plugin `observe_buyer_vehicles` (export con nombre) que limpia todo cuando `auth/setUser` recibe null;
 *   - el módulo del vehículo suma el getter `autoparts_enabled` (ver autoparts-vehicle-version.test.cjs).
 *
 * Mismo cargador que `tests/vehicle-compatibility.test.cjs` (copiado: ese archivo no se toca), ampliado
 * para cargar los `.js` de `src` que un módulo importa.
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


/* Vehículos guardados por el comprador, como los devuelve E3 de tienda-api. */
const MI_GOL = {
	id: 5, alias: 'Mi Gol', brand_id: 1, brand: 'Volkswagen', model_id: 2, model: 'Gol',
	version_id: 9, version: '1.6 8V', year: 2010, plate: 'AB123CD', is_default: true, in_catalog: true, has_parts: true,
}
const PARTNER = {
	id: 6, alias: 'Partner 2015', brand_id: 3, brand: 'Peugeot', model_id: 4, model: 'Partner',
	version_id: null, version: null, year: 2015, plate: null, is_default: false, in_catalog: true, has_parts: false,
}
const KANGOO = {
	id: 7, alias: null, brand_id: null, brand: 'Renault', model_id: null, model: 'Kangoo',
	version_id: null, version: null, year: 2012, plate: null, is_default: false, in_catalog: false, has_parts: false,
}

/* El vehículo del navegador (localStorage de 1.6.9): 5 claves. */
const PALIO_2003 = { brand_id: 5, brand: 'Fiat', model_id: 6, model: 'Palio', year: 2003 }
/* El filtro que sale de «Mi Gol»: las 5 claves más la versión. */
const GOL_FILTER = { brand_id: 1, brand: 'Volkswagen', model_id: 2, model: 'Gol', year: 2010, version_id: 9, version: '1.6 8V' }

const STORAGE_KEY = 'comerciocity:vehicle:17'

/* La ruta pedida sin el prefijo `/api/`, para no depender de cómo se arma la base de axios. */
function route_of(url) {
	return String(url).replace(/^\/?(api\/)?/, '')
}

/*
 * Un transporte que registra cada pedido (`calls`) y responde con `handler(method, route, body)`.
 * Si el handler devuelve `{ error }`, el pedido se rechaza con ese error de axios.
 */
function transport_with(handler) {
	const calls = []
	const respond = (method, url, body) => {
		const call = { method, route: route_of(url), body }
		calls.push(call)
		const result = handler(call)
		return result && result.error ? Promise.reject(result.error) : Promise.resolve({ data: result })
	}
	const axios = {
		defaults: {},
		get: url => respond('GET', url),
		post: (url, body) => respond('POST', url, body),
		put: (url, body) => respond('PUT', url, body),
		delete: url => respond('DELETE', url),
	}
	return { axios, calls }
}

/*
 * La tienda completa de un comprador logueado: auth, comercio, el módulo real del vehículo y el módulo
 * real `buyer_vehicles` con su plugin. `categories/refresh_for_vehicle` queda registrado en `refreshes`.
 */
function buyer_store(axios, { user = { id: 7 }, commerce = { id: 17, vehicle_compatibility: true, vehicle_autoparts: true } } = {}) {
	const vehicle_module = load('store/vehicle_compatibility.js')
	const vehicles_module = load('store/buyer_vehicles.js', { axios })
	const refreshes = []
	const store = new Vuex.Store({
		modules: {
			auth: { namespaced: true, state: { user, authenticated: !!user }, mutations: {
				setUser(state, value) { state.user = value },
			} },
			commerce: { namespaced: true, state: { commerce: null }, mutations: {
				setCommerce(state, value) { state.commerce = value },
			} },
			vehicle_compatibility: vehicle_module.default,
			categories: { namespaced: true, actions: { refresh_for_vehicle(context, payload) { refreshes.push(payload) } } },
			buyer_vehicles: vehicles_module.default,
		},
		plugins: [vehicle_module.observe_vehicle_commerce, vehicles_module.observe_buyer_vehicles],
	})
	store.commit('commerce/setCommerce', commerce)
	return { store, refreshes }
}

function ids_of(store) {
	return store.state.buyer_vehicles.models.map(model => model.id).sort((a, b) => a - b)
}

test('el store llama a los cuatro endpoints con los cuerpos del contrato', async () => {
	const { axios, calls } = transport_with(({ method, route, body }) => {
		if (method === 'GET' && route === 'buyer/vehicles') return { models: [MI_GOL, PARTNER] }
		if (method === 'POST' && route === 'buyer/vehicles') return { model: { ...PARTNER, id: 8, alias: body.alias } }
		if (method === 'PUT' && route === 'buyer/vehicles/5') return { model: { ...MI_GOL, alias: body.alias } }
		if (method === 'PUT' && route === 'buyer/vehicles/6') return { model: { ...PARTNER, is_default: true } }
		if (method === 'DELETE' && route === 'buyer/vehicles/6') return { models: [MI_GOL] }
		if (method === 'POST' && route === 'vehicle-compatibility/1717/plate') {
			return { vehicle: { brand_id: 1, brand: 'Volkswagen', model_id: 2, model: 'Gol', version_id: null, version: null, year: 2010, plate: 'AB123CD', in_catalog: true } }
		}
		return { error: { response: { status: 500 } } }
	})
	await with_storage({}, async () => {
		const { store } = buyer_store(axios)

		/* GET: la lista, y se recuerda para qué comprador se cargó. */
		await store.dispatch('buyer_vehicles/fetch')
		assert.deepEqual(calls[0], { method: 'GET', route: 'buyer/vehicles', body: undefined })
		assert.deepEqual(ids_of(store), [5, 6])
		assert.equal(store.state.buyer_vehicles.loaded_for, 7)

		/* POST: el cuerpo viaja tal cual y el vehículo nuevo entra a la lista. */
		const payload = { brand_id: 3, model_id: 4, year: 2015, alias: 'Partner 2015' }
		await store.dispatch('buyer_vehicles/create', payload)
		assert.deepEqual(calls[1], { method: 'POST', route: 'buyer/vehicles', body: payload })
		assert.deepEqual(ids_of(store), [5, 6, 8])

		/* PUT del alias: sólo `changes`. */
		await store.dispatch('buyer_vehicles/update', { id: 5, changes: { alias: 'Gol de Ana' } })
		assert.deepEqual(calls[2], { method: 'PUT', route: 'buyer/vehicles/5', body: { alias: 'Gol de Ana' } })
		assert.equal(store.state.buyer_vehicles.models.find(model => model.id === 5).alias, 'Gol de Ana')

		/* PUT del predeterminado: `{is_default: true}` y queda uno solo. */
		await store.dispatch('buyer_vehicles/set_default', 6)
		assert.deepEqual(calls[3], { method: 'PUT', route: 'buyer/vehicles/6', body: { is_default: true } })
		assert.deepEqual(store.state.buyer_vehicles.models.filter(model => model.is_default).map(model => model.id), [6])

		/* DELETE: la respuesta trae la lista que queda. */
		await store.dispatch('buyer_vehicles/remove', 6)
		assert.deepEqual(calls[4], { method: 'DELETE', route: 'buyer/vehicles/6', body: undefined })
		assert.deepEqual(ids_of(store), [5])

		/* Patente para el perfil: la ruta pública con `scope: 'catalog'`; devuelve el vehículo sin guardarlo. */
		const vehicle = await store.dispatch('buyer_vehicles/lookup_plate', 'AB123CD')
		assert.deepEqual(calls[5], { method: 'POST', route: 'vehicle-compatibility/1717/plate', body: { plate: 'AB123CD', scope: 'catalog' } })
		assert.equal(vehicle.model_id, 2)
		assert.equal(vehicle.plate, 'AB123CD')
		assert.deepEqual(ids_of(store), [5], 'la patente no guarda nada')
		assert.equal(calls.length, 6)
	})
})

test('una ficha de invitado (sin_cuenta) se recuerda y al cerrar sesión se vacía la lista', async () => {
	const { axios } = transport_with(({ method }) => method === 'GET'
		? { error: { response: { status: 422, data: { codigo: 'sin_cuenta', message: 'Iniciá sesión con tu cuenta para guardar vehículos.' } } } }
		: { models: [MI_GOL] })
	await with_storage({}, async () => {
		const { store } = buyer_store(axios)
		await store.dispatch('buyer_vehicles/fetch').catch(() => {})
		assert.equal(store.state.buyer_vehicles.no_account_for, 7, 'la opción del menú se esconde para este comprador')
		assert.deepEqual(store.state.buyer_vehicles.models, [])
	})

	const logged = transport_with(() => ({ models: [MI_GOL, PARTNER] }))
	await with_storage({}, async () => {
		const { store } = buyer_store(logged.axios)
		await store.dispatch('buyer_vehicles/fetch')
		assert.equal(store.state.buyer_vehicles.models.length, 2)
		store.commit('auth/setUser', null)
		assert.deepEqual(store.state.buyer_vehicles.models, [])
		assert.equal(store.state.buyer_vehicles.loaded_for, null)
		assert.equal(store.state.buyer_vehicles.offer, null)
	})
})

test('after_login aplica el predeterminado y ofrece el vehículo del navegador', async () => {
	const { axios, calls } = transport_with(({ method, route, body }) => {
		if (method === 'GET') return { models: [MI_GOL, PARTNER, KANGOO] }
		if (method === 'POST') return { model: { ...PARTNER, id: 9, brand_id: body.brand_id, model_id: body.model_id, year: body.year, alias: null } }
		return { error: { response: { status: 500 } } }
	})
	await with_storage({ [STORAGE_KEY]: JSON.stringify(PALIO_2003) }, async stored => {
		const { store, refreshes } = buyer_store(axios)
		assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, PALIO_2003, 'arranca con el del navegador')

		await store.dispatch('buyer_vehicles/after_login')

		/* Entra «Mi Gol» (con su versión) y se refresca el catálogo. */
		assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, GOL_FILTER)
		assert.deepEqual(JSON.parse(stored.get(STORAGE_KEY)), GOL_FILTER)
		assert.equal(refreshes.length >= 1, true)
		/* Y se ofrece guardar el Palio, que no está entre los guardados. */
		assert.deepEqual({ ...store.state.buyer_vehicles.offer }, PALIO_2003)

		/* Aceptar la oferta guarda el Palio con sus ids y la limpia. */
		await store.dispatch('buyer_vehicles/accept_offer')
		const post = calls.find(call => call.method === 'POST')
		assert.equal(post.route, 'buyer/vehicles')
		assert.equal(post.body.brand_id, 5)
		assert.equal(post.body.model_id, 6)
		assert.equal(post.body.year, 2003)
		assert.equal('plate' in post.body, false, 'nunca viaja la patente ni el alias del navegador')
		assert.equal(store.state.buyer_vehicles.offer, null)
		assert.equal(store.state.buyer_vehicles.models.some(model => model.id === 9), true)
	})

	/* «No, gracias»: la oferta se descarta sin pedir nada. */
	await with_storage({ [STORAGE_KEY]: JSON.stringify(PALIO_2003) }, async () => {
		const declined = transport_with(({ method }) => method === 'GET' ? { models: [MI_GOL] } : { error: { response: { status: 500 } } })
		const { store } = buyer_store(declined.axios)
		await store.dispatch('buyer_vehicles/after_login')
		assert.notEqual(store.state.buyer_vehicles.offer, null)
		store.dispatch('buyer_vehicles/dismiss_offer')
		assert.equal(store.state.buyer_vehicles.offer, null)
		assert.equal(declined.calls.filter(call => call.method !== 'GET').length, 0)
	})
})

test('after_login sin diferencias no ofrece, y sin guardados deja el del navegador y lo ofrece', async () => {
	/* El navegador ya tiene el mismo Gol (con la misma versión): nada que ofrecer. */
	const same = transport_with(() => ({ models: [MI_GOL, PARTNER] }))
	await with_storage({ [STORAGE_KEY]: JSON.stringify(GOL_FILTER) }, async () => {
		const { store } = buyer_store(same.axios)
		await store.dispatch('buyer_vehicles/after_login')
		assert.equal(store.state.buyer_vehicles.offer, null)
		assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, GOL_FILTER)
	})

	/* El navegador tiene un vehículo que coincide con OTRO de los guardados: tampoco se ofrece. */
	const partner_filter = { brand_id: 3, brand: 'Peugeot', model_id: 4, model: 'Partner', year: 2015 }
	await with_storage({ [STORAGE_KEY]: JSON.stringify(partner_filter) }, async () => {
		const { store } = buyer_store(same.axios)
		await store.dispatch('buyer_vehicles/after_login')
		assert.equal(store.state.buyer_vehicles.offer, null)
	})

	/* Sin vehículos guardados: el del navegador sigue activo y se ofrece. */
	const none = transport_with(() => ({ models: [] }))
	await with_storage({ [STORAGE_KEY]: JSON.stringify(PALIO_2003) }, async () => {
		const { store } = buyer_store(none.axios)
		await store.dispatch('buyer_vehicles/after_login')
		assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, PALIO_2003)
		assert.deepEqual({ ...store.state.buyer_vehicles.offer }, PALIO_2003)
	})

	/* Sin vehículo en el navegador y con guardados: entra el predeterminado y no hay nada que ofrecer. */
	await with_storage({}, async () => {
		const { store } = buyer_store(same.axios)
		await store.dispatch('buyer_vehicles/after_login')
		assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, GOL_FILTER)
		assert.equal(store.state.buyer_vehicles.offer, null)
	})

	/* El predeterminado no es elegible (Kangoo, sin modelo del catálogo): no se aplica. */
	const kangoo_default = transport_with(() => ({ models: [{ ...KANGOO, is_default: true }, { ...MI_GOL, is_default: false }] }))
	await with_storage({ [STORAGE_KEY]: JSON.stringify(PALIO_2003) }, async () => {
		const { store } = buyer_store(kangoo_default.axios)
		await store.dispatch('buyer_vehicles/after_login')
		assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, PALIO_2003)
	})
})

test('after_login sin autoparts_enabled no hace ningún pedido', async () => {
	const { axios, calls } = transport_with(() => ({ models: [MI_GOL] }))
	for (const commerce of [{ id: 17, vehicle_compatibility: true }, { id: 17, vehicle_compatibility: true, vehicle_autoparts: false }]) {
		await with_storage({ [STORAGE_KEY]: JSON.stringify(PALIO_2003) }, async () => {
			const { store } = buyer_store(axios, { commerce })
			await store.dispatch('buyer_vehicles/after_login')
			assert.deepEqual(calls, [])
			assert.equal(store.state.buyer_vehicles.offer, null)
			assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, PALIO_2003)
		})
	}
})

test('parts_notice y vehicle_label', () => {
	const { parts_notice, vehicle_label } = load('helpers/buyer_vehicles.js')
	assert.equal(parts_notice({ has_parts: false }), 'Todavía no hay repuestos cargados para este vehículo')
	assert.equal(parts_notice({ has_parts: true }), '')
	assert.equal(parts_notice(KANGOO), 'Todavía no hay repuestos cargados para este vehículo')
	assert.equal(parts_notice(MI_GOL), '')

	/* El alias gana; sin alias, «Marca Modelo [Versión] [Año]». */
	assert.equal(vehicle_label(MI_GOL), 'Mi Gol')
	assert.equal(vehicle_label({ ...MI_GOL, alias: null }), 'Volkswagen Gol 1.6 8V 2010')
	assert.equal(vehicle_label({ ...MI_GOL, alias: '  ' }), 'Volkswagen Gol 1.6 8V 2010')
	assert.equal(vehicle_label(PARTNER), 'Partner 2015')
	assert.equal(vehicle_label({ ...PARTNER, alias: null }), 'Peugeot Partner 2015')
	assert.equal(vehicle_label(KANGOO), 'Renault Kangoo 2012')
	assert.equal(vehicle_label({ ...KANGOO, year: null }), 'Renault Kangoo')
})

test('to_filter_vehicle y same_vehicle deciden qué se puede elegir y qué es el mismo vehículo', () => {
	const { to_filter_vehicle, same_vehicle } = load('helpers/buyer_vehicles.js')

	/* El filtro sale con las claves de normalize_vehicle: 5, y 7 si hay versión. */
	assert.deepEqual(to_filter_vehicle(MI_GOL), GOL_FILTER)
	assert.deepEqual(to_filter_vehicle(PARTNER), { brand_id: 3, brand: 'Peugeot', model_id: 4, model: 'Partner', year: 2015 })
	assert.equal(to_filter_vehicle(KANGOO), null, 'sin modelo del catálogo no se puede filtrar')
	assert.equal(to_filter_vehicle({ ...MI_GOL, year: null }), null, 'sin año no se puede filtrar')
	assert.equal(to_filter_vehicle(null), null)

	/* Mismo vehículo: modelo, año y versión (null y 0 cuentan como «sin versión»). */
	assert.equal(same_vehicle(GOL_FILTER, MI_GOL), true)
	assert.equal(same_vehicle({ model_id: 2, year: 2010 }, { model_id: 2, year: 2010, version_id: null }), true)
	assert.equal(same_vehicle({ model_id: 2, year: 2010 }, { model_id: 2, year: 2010, version_id: 9 }), false)
	assert.equal(same_vehicle({ model_id: 2, year: 2010, version_id: 9 }, { model_id: 2, year: 2010, version_id: 10 }), false)
	assert.equal(same_vehicle({ model_id: 2, year: 2010 }, { model_id: 2, year: 2011 }), false)
	assert.equal(same_vehicle({ model_id: 2, year: 2010 }, { model_id: 4, year: 2010 }), false)
	assert.equal(same_vehicle(null, MI_GOL), false)
	assert.equal(same_vehicle(MI_GOL, null), false)
})

test('elegir un vehículo guardado manda la versión al filtro del catálogo', async () => {
	const { axios } = transport_with(() => ({ models: [MI_GOL] }))
	const { to_filter_vehicle } = load('helpers/buyer_vehicles.js')
	await with_storage({}, async stored => {
		const { store, refreshes } = buyer_store(axios)
		await store.dispatch('vehicle_compatibility/select_vehicle', { vehicle: to_filter_vehicle(MI_GOL) })
		assert.deepEqual({ ...store.getters['vehicle_compatibility/active_vehicle'] }, GOL_FILTER)
		assert.equal(refreshes.length, 1)
		/* Se guarda sólo el filtro: nunca el alias, la patente ni el id del vehículo del comprador. */
		assert.deepEqual(Object.keys(JSON.parse(stored.get(STORAGE_KEY))).sort(),
			['brand', 'brand_id', 'model', 'model_id', 'version', 'version_id', 'year'])
	})
})
