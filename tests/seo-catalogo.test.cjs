const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { transformSync } = require('@babel/core')
const { compile, parseComponent } = require('vue-template-compiler')
const Vue = require('vue')
const Vuex = require('vuex')

Vue.use(Vuex)

const list_path = 'src/components/home/components/articles-list/Index.vue'
const home_path = 'src/views/Home.vue'
const product_path = 'src/views/Article.vue'

/* Lee los mismos archivos que consume el compilador de tienda. */
function source(file) {
	return fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
}

/* Ejecuta las opciones de los componentes y las acciones de Vuex con el transporte controlado. */
function load(file, mocks = {}) {
	const input = file.endsWith('.vue') ? parseComponent(source(file)).script.content : source(file)
	const code = transformSync(input, {
		babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
	}).code
	const module = { exports: {} }
	const resolve = name => {
		if (Object.prototype.hasOwnProperty.call(mocks, name)) return mocks[name]
		if (name === '@/runtime_config') return { env: () => '1000' }
		if (name === '@/utils/tracking') return { trackear() {}, TIPOS_EVENTO: {} }
		if (name === '@/store/last_searchs') return { state: { last_searchs: [] } }
		if (name === '@/store/vehicle_compatibility') return { with_vehicle_filter: url => url }
		if (name === 'vue-screen-size') return { VueScreenSizeMixin: {} }
		if (name === '@/utils/seo_servidor') return { seo_servidor: { ld_del_servidor: false } }
		return {}
	}
	new Function('require', 'module', 'exports', code)(resolve, module, module.exports)
	return module.exports.default
}

/* Inspecciona el árbol del compilador de Vue, incluyendo slots y ramas condicionales. */
function template(file) {
	const result = compile(parseComponent(source(file)).template.content)
	assert.deepEqual(result.errors, [])
	return result.ast
}

/* Arma una instancia del listado real para probar las transiciones sin depender del scroll. */
function listing(first_page, more_pages = first_page) {
	const module = load('src/store/categories.js', { axios: { defaults: {}, get: first_page } })
	const store = new Vuex.Store({ modules: { categories: module } })
	const component = load(list_path)
	const vm = new Vue({
		...component,
		store,
		beforeCreate() { this.$api = { get: more_pages } },
		computed: {
			...component.computed,
			online_configuration: () => ({ scroll_infinito_en_home: true }),
			selected_sub_category: () => null,
		},
		methods: { ...component.methods, flag_activo: Boolean },
	})
	return { store, vm }
}

/* Reproduce las señales que usa vue-infinite-loading sin depender de la posición de scroll. */
function page_status() {
	let report
	const promise = new Promise(resolve => { report = resolve })
	return { promise, handlers: {
		complete() { report('complete') },
		loaded() { report('loaded') },
		error() { report('error') },
	} }
}

test('la primera página fallida puede reintentarse y una respuesta vacía exitosa se distingue del error', async () => {
	const urls = []
	const { store, vm } = listing(url => {
		urls.push(url)
		if (urls.length === 1) return Promise.reject(new Error('sin conexión'))
		return Promise.resolve({ data: { articles: { data: [] } } })
	})
	store.commit('categories/setSelectedCategory', { id: 42, name: 'Vinos' })
	await store.dispatch('categories/getArticles')
	assert.equal(vm.listing_error, 'getArticles')
	await vm.retry_listing()
	assert.equal(urls.length, 2)
	assert.equal(urls[0], urls[1])
	assert.equal(vm.listing_error, null)
	assert.deepEqual(vm.articles, [])
})

test('un fallo anterior de la portada no pisa el resultado exitoso de una categoría', async () => {
	let reject_home
	const previous = new Promise((_, reject) => { reject_home = reject })
	const { store, vm } = listing(url => url.includes('featured-last-uploads')
		? previous
		: Promise.resolve({ data: { articles: { data: [{ id: 9 }] } } }))
	const home = store.dispatch('categories/getIndex')
	store.commit('categories/setSelectedCategory', { id: 42 })
	await store.dispatch('categories/getArticles')
	reject_home(new Error('sin conexión'))
	await home
	assert.equal(vm.listing_error, null)
	assert.equal(vm.articles[0].id, 9)
})

test('el scroll reintenta la misma página fallida y se detiene en la última página informada', async () => {
	const urls = []
	const { store, vm } = listing(() => Promise.resolve({ data: { articles: { data: [] } } }), url => {
		urls.push(url)
		if (urls.length === 1) return Promise.reject(new Error('sin conexión'))
		return Promise.resolve({ data: { articles: { data: [{ id: 8 }], last_page: 2 } } })
	})
	store.commit('categories/setArticles', [{ id: 7 }])
	const failed = page_status()
	vm.infiniteHandler(failed.handlers)
	assert.equal(await failed.promise, 'error')
	assert.equal(vm.page, 1)
	const retried = page_status()
	vm.infiniteHandler(retried.handlers)
	assert.equal(await retried.promise, 'complete')
	assert.equal(urls[0], urls[1])
	assert.match(urls[1], /page=2$/)
	assert.deepEqual(Array.from(vm.articles, article => article.id), [7, 8])
})

test('el catálogo muestra su propio reintento en el scroll y omite texto al completar', () => {
	const root = template(list_path)
	const listing = root.children[0]
	const grid = listing.children.find(child => child.attrsMap?.class === 'cont-models')
	const infinite = grid.children.find(child => child.tag === 'infinite-loading')
	for (const name of ['no-more', 'no-results']) {
		const slot = infinite.children.find(child => child.slotTarget === JSON.stringify(name))
		assert.ok(slot)
		assert.equal(slot.children.length, 0)
	}
	const error = infinite.scopedSlots['"error"']
	assert.ok('data-nosnippet' in error.attrsMap)
	assert.equal(error.children.find(child => child.tag === 'button').attrsMap['@click'], 'trigger()')
	const error_page = grid.ifConditions.find(condition => condition.exp === 'listing_error')?.block
		|| listing.children.find(child => child.if === 'listing_error')
	assert.ok(error_page)
	assert.ok('data-nosnippet' in error_page.attrsMap)
})

test('los paneles laterales reservan su contenido para la apertura y las recomendaciones quedan fuera del snippet', () => {
	for (const panel of ['categories', 'bodegas', 'cepas', 'marcas']) {
		const sidebar = template('src/components/nav/' + panel + '/Index.vue')
		assert.equal(sidebar.tag, 'b-sidebar')
		assert.ok('lazy' in sidebar.attrsMap, panel)
		assert.ok(sidebar.attrsMap['v-model'], panel)
	}
	const related = template('src/components/article/components/Relacionados.vue')
	assert.ok('data-nosnippet' in related.attrsMap)
	assert.match(source('public/index.html'), /<noscript>\s*<div data-nosnippet>/)
})

/* Simula los métodos compartidos de SEO sin depender del DOM del navegador. */
function seo_methods() {
	return {
		seo_origen: () => 'https://tienda.test',
		seo_localidad: () => '',
		seo_sufijo_compra: () => 'Comprá online con envío o retiro en el local.',
		seo_texto_plano: value => String(value || '').trim(),
		seo_recortar: value => value,
		seo_slug: value => value.toLowerCase(),
		seo_segmento: value => value,
	}
}

test('la portada respeta título completo y descripción del sistema, sin arrastrarlos a categorías', () => {
	const home = load(home_path)
	const context = {
		...seo_methods(),
		commerce: { company_name: 'Truvari Bebidas', online_configuration: {
			home_seo_title: 'Truvari Bebidas | Vinos en Córdoba',
			meta_description: 'Envíos en Córdoba Capital y La Calera.',
		} },
		$route: { params: {} },
		$store: { state: { categories: { categories: [{ name: 'Vinos', articles_count: 1 }] },
			bodegas: {}, cepas: {} } },
	}
	const meta = () => home.metaInfo.call({ ...context, seo_pagina: home.computed.seo_pagina.call(context) })
	const home_meta = meta()
	assert.equal(home_meta.title, 'Truvari Bebidas | Vinos en Córdoba')
	assert.equal(home_meta.titleTemplate, '%s')
	assert.equal(home_meta.meta.find(tag => tag.vmid === 'og:title').content, home_meta.title)
	assert.equal(home_meta.meta.find(tag => tag.vmid === 'description').content, 'Envíos en Córdoba Capital y La Calera.')
	context.$route.params = { category: 'vinos' }
	const category_meta = meta()
	assert.equal(category_meta.title, 'Vinos')
	assert.equal(category_meta.titleTemplate, undefined)
	assert.equal(category_meta.meta.find(tag => tag.vmid === 'og:title').content, 'Vinos | Truvari Bebidas')
})

test('la ficha usa SEO específico de esta tienda y mantiene el respaldo para datos anteriores', () => {
	const product = load(product_path)
	const context = {
		...seo_methods(),
		commerce: { company_name: 'Truvari Bebidas' },
		article: {
			name: 'Nombre interno',
			seo_title: 'Título de Tienda Nube',
			online_store_seo_title: 'Vino Angélica Malbec - Caja x 4',
			online_store_seo_description: 'Malbec por caja cerrada.',
		},
		title: 'Nombre interno',
		description: 'Descripción del vino.',
		seo_json_ld: { name: 'Nombre interno', description: 'Descripción del vino.' },
	}
	const custom = product.metaInfo.call(context)
	assert.equal(custom.title, 'Vino Angélica Malbec - Caja x 4')
	assert.equal(custom.titleTemplate, '%s')
	assert.equal(custom.meta.find(tag => tag.vmid === 'og:title').content, custom.title)
	assert.equal(custom.meta.find(tag => tag.vmid === 'description').content, 'Malbec por caja cerrada.')
	assert.equal(custom.script[0].json.description, 'Descripción del vino.')
	delete context.article.online_store_seo_title
	delete context.article.online_store_seo_description
	const defaults = product.metaInfo.call(context)
	assert.equal(defaults.titleTemplate, undefined)
	assert.equal(defaults.title, 'Nombre interno')
	assert.equal(defaults.meta.find(tag => tag.vmid === 'description').content, 'Descripción del vino.')
})
