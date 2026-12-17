/*
 * Misión tienda-stock-primero: el listado queda en el orden que manda el servidor (que es quien
 * pone primero los artículos con stock). El navegador no vuelve a reordenar.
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

/* El orden del servidor: primero el que tiene stock, aunque sea más caro y vaya último por nombre. */
function server_articles() {
	return [
		{ id: 1, price: 500, final_price: 500, name: 'Z', stock: 3 },
		{ id: 2, price: 10, final_price: 10, name: 'A', stock: 0 },
	]
}

/* Store real de categorías con un transporte que siempre devuelve la misma página. */
function category_store(selection, order_by) {
	const transport = () => Promise.resolve({ data: { articles: { data: server_articles() } } })
	const categories = load('store/categories.js', { axios: { defaults: {}, get: transport } }).default
	return new Vuex.Store({ modules: {
		categories: { ...categories, state: { ...categories.state, order_by, ...selection } },
		vehicle_compatibility: { namespaced: true, getters: { active_vehicle: () => null } },
	} })
}

/*
 * precio-menor-mayor es el caso del criterio; precio-mayor-menor y a-z son los que el reordenamiento
 * del navegador daba vuelta con estos datos (usaba `price` y al revés de la etiqueta).
 */
for (const [section, selection] of [
	['categoría', { selected_category: { id: 5 } }],
	['marca', { selected_brand: { id: 7 } }],
]) {
	for (const order_by of ['precio-menor-mayor', 'precio-mayor-menor', 'a-z']) {
		test(`el listado de ${section} por ${order_by} queda en el orden del servidor`, async () => {
			const store = category_store(selection, order_by)
			const previous_log = console.log
			console.log = () => {}
			try {
				await store.dispatch('categories/getArticles')
			} finally {
				console.log = previous_log
			}
			assert.deepEqual(store.state.categories.articles.map(article => article.id), [1, 2])
		})
	}
}

test('el selector de orden guarda el criterio y vuelve a pedir, sin reordenar en el navegador', () => {
	const component = load('components/home/components/OrderBy.vue').default
	const calls = []
	component.computed.order_by.set.call({ $store: {
		commit: name => calls.push(name),
		dispatch: name => calls.push(name),
	} }, 'a-z')

	assert.deepEqual(calls, ['categories/setOrderBy', 'categories/getArticles'])
	const categories = load('store/categories.js', { axios: { defaults: {} } }).default
	assert.equal(categories.mutations.setOrder, undefined)
})
