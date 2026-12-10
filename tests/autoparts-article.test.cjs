/*
 * Misión tienda-mis-vehiculos-y-equivalencias (10/12/2026) — CA5 y CA6, lado SPA: el bloque de la ficha
 * («Equivalencias», «Sirve para» y la marca de compatibilidad).
 *
 * Contrato que fijan estos tests (el plan lo deja a elección del Programador en dos puntos):
 *   - `store/article_autoparts.js` exporta por defecto un módulo Vuex namespaced con
 *     `state {fitments, equivalents, vehicle_match, ...}`, el getter `has_equivalents` y la acción `fetch`
 *     SIN argumentos: el artículo sale de `rootState.articles.article_to_show` (igual que
 *     `articles/getSimilars`), el comercio de `env('VUE_APP_COMMERCE_ID')` y el filtro de
 *     `vehicle_compatibility/active_vehicle` con `with_vehicle_filter`.
 *   - La capacidad es el getter `vehicle_compatibility/autoparts_enabled`.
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


const GOL_2010 = { brand_id: 1, brand: 'Volkswagen', model_id: 2, model: 'Gol', year: 2010 }
const GOL_16 = { ...GOL_2010, version_id: 9, version: '1.6 8V' }

/* Respuesta de E4 para el artículo 5 (Monroe) y para el 6 (otro artículo). */
function answer_for(article_id) {
	return {
		vehicle_match: article_id === 5,
		fitments: [{ brand: 'Volkswagen', model: 'Gol', version: null, year_from: 2008, year_to: 2012, observation: null, inherited: false }],
		equivalents: [{ id: article_id * 10, name: 'Corven ' + article_id, vehicle_match: true }],
	}
}

/*
 * Una tienda con el módulo real `article_autoparts`, el artículo de la ficha en `articles.article_to_show`
 * (como lo lee `articles/getSimilars`), el vehículo activo y la capacidad como getters de prueba.
 * `article_to_show.bar_code` marca un artículo real y no una promoción de vinoteca.
 */
function autoparts_store(transport, { vehicle = null, autoparts_enabled = true } = {}) {
	const module = load('store/article_autoparts.js', { axios: { defaults: {}, get: transport } })
	const store = new Vuex.Store({ modules: {
		articles: { namespaced: true, state: { article_to_show: { id: 5, bar_code: 'x5' } }, mutations: {
			set_article(state, article) { state.article_to_show = article },
		} },
		vehicle_compatibility: { namespaced: true, getters: {
			active_vehicle: () => vehicle,
			autoparts_enabled: () => autoparts_enabled,
		} },
		article_autoparts: module.default,
	} })
	return store
}

/* El pedido sin el prefijo `/api/` ni el origen, para comparar rutas sin importar cómo se arma la base. */
function route_of(url) {
	const parsed = new URL(url, 'https://tienda.test/')
	return { path: parsed.pathname.replace(/^\/(api\/)?/, ''), query: parsed.searchParams }
}

test('el store guarda la respuesta y descarta la de otro artículo', async () => {
	const pending = { 5: deferred(), 6: deferred() }
	const store = autoparts_store(url => {
		const id = Number(route_of(url).path.split('/')[2])
		return pending[id].promise
	})

	/* Se abre el artículo 5 y, antes de que responda, el comprador pasa al 6. */
	const first = store.dispatch('article_autoparts/fetch')
	store.commit('articles/set_article', { id: 6, bar_code: 'x6' })
	const second = store.dispatch('article_autoparts/fetch')
	pending[6].resolve({ data: answer_for(6) })
	await second
	pending[5].resolve({ data: answer_for(5) })
	await first

	const state = store.state.article_autoparts
	assert.deepEqual(state.equivalents, answer_for(6).equivalents)
	assert.deepEqual(state.fitments, answer_for(6).fitments)
	assert.equal(state.vehicle_match, false)
	assert.equal(store.getters['article_autoparts/has_equivalents'], true)
})

test('has_equivalents es false con equivalents vacío y el estado se vacía ante un error', async () => {
	/* Una respuesta sin equivalentes: el getter es false y el bloque no se dibuja. */
	const vacio = autoparts_store(() => Promise.resolve({ data: { vehicle_match: null, fitments: [], equivalents: [] } }))
	await vacio.dispatch('article_autoparts/fetch')
	assert.equal(vacio.getters['article_autoparts/has_equivalents'], false)
	assert.deepEqual(vacio.state.article_autoparts.equivalents, [])
	assert.equal(vacio.state.article_autoparts.vehicle_match, null)

	/* Con datos el getter es true. */
	const con_datos = autoparts_store(() => Promise.resolve({ data: answer_for(5) }))
	await con_datos.dispatch('article_autoparts/fetch')
	assert.equal(con_datos.getters['article_autoparts/has_equivalents'], true)

	/* Un error (artículo de otro comercio, 404; o una API vieja): el estado vuelve a vacío, sin romper. */
	let fail = false
	const roto = autoparts_store(() => fail
		? Promise.reject({ response: { status: 404 } })
		: Promise.resolve({ data: answer_for(5) }))
	await roto.dispatch('article_autoparts/fetch')
	assert.equal(roto.getters['article_autoparts/has_equivalents'], true)
	fail = true
	await roto.dispatch('article_autoparts/fetch')
	assert.equal(roto.getters['article_autoparts/has_equivalents'], false)
	assert.deepEqual(roto.state.article_autoparts.fitments, [])
	assert.equal(roto.state.article_autoparts.vehicle_match, null)
})

test('sin autoparts_enabled no pide nada y deja el estado vacío', async () => {
	const calls = []
	const store = autoparts_store(url => {
		calls.push(url)
		return Promise.resolve({ data: answer_for(5) })
	}, { autoparts_enabled: false })
	await store.dispatch('article_autoparts/fetch')
	assert.deepEqual(calls, [])
	assert.deepEqual(store.state.article_autoparts.equivalents, [])
	assert.deepEqual(store.state.article_autoparts.fitments, [])
	assert.equal(store.state.article_autoparts.vehicle_match, null)
})

test('pide con el filtro del vehículo activo, con versión si la tiene', async () => {
	const calls = []
	const transport = url => {
		calls.push(route_of(url))
		return Promise.resolve({ data: answer_for(5) })
	}

	/* Sin vehículo: la ruta pelada. */
	await autoparts_store(transport).dispatch('article_autoparts/fetch')
	assert.equal(calls[0].path, 'articles/autoparts/5/1717')
	assert.equal([...calls[0].query.keys()].length, 0)

	/* Con vehículo sin versión. */
	await autoparts_store(transport, { vehicle: GOL_2010 }).dispatch('article_autoparts/fetch')
	assert.equal(calls[1].path, 'articles/autoparts/5/1717')
	assert.equal(calls[1].query.get('vehicle_model_id'), '2')
	assert.equal(calls[1].query.get('vehicle_year'), '2010')
	assert.equal(calls[1].query.has('vehicle_version_id'), false)

	/* Con versión. */
	await autoparts_store(transport, { vehicle: GOL_16 }).dispatch('article_autoparts/fetch')
	assert.equal(calls[2].query.get('vehicle_version_id'), '9')
})

test('compatibility_text arma el texto de la marca de compatibilidad', () => {
	const { compatibility_text } = load('helpers/buyer_vehicles.js')
	assert.equal(compatibility_text(true, 'Mi Gol'), 'Compatible con tu Mi Gol')
	assert.equal(compatibility_text(false, 'Volkswagen Gol 2010'), 'No figura como compatible con tu Volkswagen Gol 2010')
	assert.equal(compatibility_text(null, 'Mi Gol'), '')
	assert.equal(compatibility_text(undefined, 'Mi Gol'), '')
})
