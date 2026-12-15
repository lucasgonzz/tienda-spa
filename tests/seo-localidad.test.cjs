/*
 * Misión tienda-seo-ia (CA23-CA24): la SPA dice en qué localidad está el comercio.
 *
 * La regla (D10 del plan) es la misma que usa tienda-api en el HTML del servidor:
 *   - localidad = ciudad de la sucursal principal (default_address = 1, o la primera si ninguna lo es);
 *   - si la provincia no está vacía y es distinta de la ciudad (sin distinguir mayúsculas): "Ciudad, Provincia";
 *   - sin ciudad no hay localidad (la provincia sola no ubica).
 *
 * CA23: helper `localidad_del_comercio` (src/helpers/localidad_comercio.js, ES module sin async).
 * CA24: las descripciones por defecto de Article.vue (`description`) y Home.vue (`seo_pagina`) suman la
 * localidad sólo si existe; sin localidad quedan idénticas a las de hoy.
 *
 * Corre los archivos reales (helper, mixin seo, Article.vue y Home.vue) sin navegador, con el mismo
 * cargador babel que descripcion-articulo-por-canal.test.cjs. Cada archivo se carga recién dentro de
 * cada test: si el helper todavía no existe, falla ese test y no el resto.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')
Vue.config.productionTip = false
Vue.config.devtools = false

const root = path.resolve(__dirname, '..')
const cache = new Map()

/**
 * Doble de un módulo que no interesa: cualquier export es una función que no hace nada.
 *
 * @returns {Proxy}
 */
function stub_module() {
	let noop = function () { return '' }
	return new Proxy({}, {
		get(target, key) {
			if (key === '__esModule') return true
			if (key === 'default') return { render: h => h('div') }
			return noop
		},
	})
}

/**
 * Carga un .js o .vue real con babel (sólo el script; el template no se necesita acá). Los helpers
 * (`@/helpers/*`) se cargan reales; el resto de las dependencias son dobles.
 *
 * @param {string} file Ruta relativa a la raíz del repo.
 * @returns {Object} module.exports
 */
function load(file) {
	if (cache.has(file)) return cache.get(file)
	let full = path.join(root, file)
	assert.ok(fs.existsSync(full), 'no existe ' + file)
	let source = fs.readFileSync(full, 'utf8')
	let sfc = file.endsWith('.vue') ? compiler.parseComponent(source) : null
	let code = babel.transformSync(sfc ? sfc.script.content : source, {
		babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
	}).code
	let module = { exports: {} }
	function local(name) {
		if (name === 'vue') return Vue
		if (name === '@/runtime_config') return { env() { return '' } }
		if (name.indexOf('@/helpers/') === 0) {
			let base = 'src/helpers/' + name.slice('@/helpers/'.length)
			let candidates = [base + '.js', base + '/index.js']
			for (let i = 0; i < candidates.length; i++) {
				if (fs.existsSync(path.join(root, candidates[i]))) return load(candidates[i])
			}
		}
		return stub_module()
	}
	new Function('require', 'module', 'exports', code)(local, module, module.exports)
	cache.set(file, module.exports)
	return module.exports
}

/**
 * Comercio con una sola sucursal.
 *
 * @param {string|null} city Ciudad.
 * @param {string|null} province Provincia.
 * @returns {Object} Comercio con `addresses`.
 */
function commerce_with_address(city, province) {
	return { company_name: 'Ferretería Test', online_configuration: {}, addresses: [{ city: city, province: province, default_address: 1 }] }
}

test('CA23: localidad_del_comercio devuelve la ciudad de la sucursal principal', () => {
	const localidad_del_comercio = load('src/helpers/localidad_comercio.js').localidad_del_comercio
	assert.equal(localidad_del_comercio({ addresses: [{ city: 'Córdoba', province: 'Córdoba', default_address: 1 }] }), 'Córdoba')
})

test('CA23: con provincia distinta de la ciudad devuelve "Ciudad, Provincia"', () => {
	const localidad_del_comercio = load('src/helpers/localidad_comercio.js').localidad_del_comercio
	assert.equal(localidad_del_comercio({ addresses: [{ city: 'Villa Carlos Paz', province: 'Córdoba', default_address: 1 }] }), 'Villa Carlos Paz, Córdoba')
	// Igual ciudad y provincia sin distinguir mayúsculas ni espacios: una sola vez.
	assert.equal(localidad_del_comercio({ addresses: [{ city: ' córdoba ', province: 'CÓRDOBA', default_address: 1 }] }), 'córdoba')
})

test('CA23: la principal sin ciudad da vacío aunque otra sucursal tenga ciudad', () => {
	const localidad_del_comercio = load('src/helpers/localidad_comercio.js').localidad_del_comercio
	assert.equal(localidad_del_comercio({ addresses: [
		{ city: null, province: 'Córdoba', default_address: 1 },
		{ city: 'Rosario', province: 'Santa Fe', default_address: 0 },
	] }), '')
})

test('CA23: sin default_address usa la primera sucursal', () => {
	const localidad_del_comercio = load('src/helpers/localidad_comercio.js').localidad_del_comercio
	assert.equal(localidad_del_comercio({ addresses: [
		{ city: 'Rosario', province: 'Santa Fe', default_address: 0 },
		{ city: 'Córdoba', province: 'Córdoba', default_address: 0 },
	] }), 'Rosario, Santa Fe')
})

test('CA23: datos ausentes o vacíos dan cadena vacía sin romper', () => {
	const localidad_del_comercio = load('src/helpers/localidad_comercio.js').localidad_del_comercio
	assert.equal(localidad_del_comercio(undefined), '')
	assert.equal(localidad_del_comercio(null), '')
	assert.equal(localidad_del_comercio({}), '')
	assert.equal(localidad_del_comercio({ addresses: null }), '')
	assert.equal(localidad_del_comercio({ addresses: [] }), '')
	assert.equal(localidad_del_comercio({ addresses: [{ city: '  ', province: 'Córdoba', default_address: 1 }] }), '')
})

test('CA24: el mixin seo expone seo_localidad() con la regla del helper', () => {
	const seo_mixin = load('src/mixins/seo.js').default
	const context = { commerce: commerce_with_address('Villa Carlos Paz', 'Córdoba') }
	assert.equal(typeof seo_mixin.methods.seo_localidad, 'function', 'falta seo_localidad en el mixin')
	assert.equal(seo_mixin.methods.seo_localidad.call(context), 'Villa Carlos Paz, Córdoba')
})

/**
 * Contexto mínimo para evaluar las computadas de una vista sin montarla: métodos del mixin seo y de
 * la vista, computadas como getters, y los datos que las computadas leen.
 *
 * @param {Object} view Componente (export default de la vista).
 * @param {Object} data Propiedades del contexto (commerce, article, $store, $route...).
 * @param {Array<string>} skip Computadas que NO se derivan de la vista porque las pone `data`.
 * @returns {Object}
 */
function build_context(view, data, skip) {
	const seo_mixin = load('src/mixins/seo.js').default
	const context = {}
	const methods = Object.assign({}, seo_mixin.methods || {}, view.methods || {})
	Object.keys(methods).forEach(name => { context[name] = methods[name].bind(context) })
	Object.keys(view.computed || {}).forEach(name => {
		if (skip.indexOf(name) !== -1) return
		const getter = typeof view.computed[name] === 'function' ? view.computed[name] : view.computed[name].get
		Object.defineProperty(context, name, { get: () => getter.call(context), configurable: true })
	})
	Object.keys(data).forEach(name => { context[name] = data[name] })
	return context
}

/**
 * Descripción SEO de la ficha (`description` de views/Article.vue) para un artículo y un comercio.
 *
 * @param {Object} article Artículo.
 * @param {Object} commerce Comercio.
 * @returns {string}
 */
function article_description(article, commerce) {
	const view = load('src/views/Article.vue').default
	const context = build_context(view, {
		article: article,
		commerce: commerce,
		$store: { state: { commerce: { commerce: commerce } } },
		price: value => '$' + value,
	}, ['article', 'seo_precio_numerico'])
	Object.defineProperty(context, 'seo_precio_numerico', { get: () => null, configurable: true })
	return context.description
}

test('CA24: ficha sin descripción con comercio en Córdoba suma la localidad (legado y canal nuevo)', () => {
	const sufijo = load('src/mixins/seo.js').default.methods.seo_sufijo_compra()
	const commerce = commerce_with_address('Córdoba', 'Córdoba')
	// Legado (sin source): sin filas ni texto -> genérica.
	const legado = article_description({ id: 1, name: 'Taladro', descriptions: [] }, commerce)
	assert.equal(legado, 'Taladro en Ferretería Test, Córdoba. ' + sufijo)
	// Canal nuevo vacío a propósito: también genérica con localidad.
	const canal = article_description({ id: 2, name: 'Taladro', descriptions: [], general_description_source: 'manual', general_description: '', online_store_description: '' }, commerce)
	assert.equal(canal, 'Taladro en Ferretería Test, Córdoba. ' + sufijo)
	// Ciudad distinta de la provincia: "Ciudad, Provincia".
	const paz = article_description({ id: 3, name: 'Taladro', descriptions: [] }, commerce_with_address('Villa Carlos Paz', 'Córdoba'))
	assert.equal(paz, 'Taladro en Ferretería Test, Villa Carlos Paz, Córdoba. ' + sufijo)
})

test('CA24: ficha sin addresses queda idéntica a la de hoy', () => {
	const sufijo = load('src/mixins/seo.js').default.methods.seo_sufijo_compra()
	const sin = article_description({ id: 1, name: 'Taladro', descriptions: [] }, { company_name: 'Ferretería Test', online_configuration: {} })
	assert.equal(sin, 'Taladro en Ferretería Test. ' + sufijo)
	const sin_ciudad = article_description({ id: 1, name: 'Taladro', descriptions: [] }, commerce_with_address(null, 'Córdoba'))
	assert.equal(sin_ciudad, 'Taladro en Ferretería Test. ' + sufijo)
})

/**
 * `seo_pagina` de views/Home.vue para una ruta, un comercio y un store mínimos.
 *
 * @param {Object} params Parámetros de la ruta (category, sub_category).
 * @param {Object} commerce Comercio.
 * @returns {{nombre: (string|null), descripcion: string, canonica: string}}
 */
function home_seo_pagina(params, commerce) {
	const view = load('src/views/Home.vue').default
	const context = build_context(view, {
		commerce: commerce,
		$route: { params: params },
		$store: { state: {
			categories: { categories: [{ id: 1, name: 'Herramientas', articles_count: 12, sub_categories: [] }], brands: [], articles: [] },
			bodegas: { models: [] },
			cepas: { models: [] },
		} },
		seo_origen: () => 'https://mitienda.test',
	}, ['seo_pagina'])
	return view.computed.seo_pagina.call(context)
}

test('CA24: la home y los listados suman la localidad en su descripción', () => {
	const sufijo = load('src/mixins/seo.js').default.methods.seo_sufijo_compra()
	const commerce = commerce_with_address('Córdoba', 'Córdoba')
	const home = home_seo_pagina({}, commerce)
	assert.ok(home.descripcion.indexOf('Ferretería Test: tienda online en Córdoba. ') === 0, home.descripcion)
	const listado = home_seo_pagina({ category: 'herramientas' }, commerce)
	assert.ok(listado.descripcion.indexOf('Herramientas en Ferretería Test, Córdoba: 12 productos.') === 0, listado.descripcion)
	// Sin localidad: los strings de hoy.
	const sin = { company_name: 'Ferretería Test', online_configuration: {} }
	assert.equal(home_seo_pagina({}, sin).descripcion, 'Ferretería Test: tienda online. Herramientas. ' + sufijo)
	assert.ok(home_seo_pagina({ category: 'herramientas' }, sin).descripcion.indexOf('Herramientas en Ferretería Test: 12 productos.') === 0)
})
