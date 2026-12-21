/*
 * Misión tienda-noindex-ficha (CA1-CA6): la ficha emite `noindex,follow` SÓLO cuando la API dice que
 * el producto no existe (200 con `article: null`), nunca cuando falla la carga (red, 4xx, 5xx, cuerpo
 * deformado). Se cargan los archivos REALES con babel (store de artículos y Article.vue), igual que
 * tests/ficha-sin-slug.test.cjs; el axios se simula con un adaptador.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const Vue = require('vue')
const Vuex = require('vuex')
const axios = require('axios')
// Se carga ANTES de definir global.window: vue-template-compiler lee navigator al importarse
require('vue-template-compiler')

Vue.use(Vuex)
Vue.config.productionTip = false
// Id del comercio que leen todos los armadores de URL (runtime_config cae a process.env)
process.env.VUE_APP_COMMERCE_ID = '44700'
// Compartir.vue lee window.location.origin como base pública
global.window = { location: { origin: 'https://mitienda.test' } }

const raiz = path.resolve(__dirname, '..')
const cache = new Map()
// Componentes que sí se cargan reales (el resto de @/components/* son stubs)
const REALES = ['@/components/article/components/data/Compartir.vue', '@/components/promocion-personalizada/Index.vue']
function cargar(nombre) {
	if (nombre === 'vue-load-image') return {}
	if (nombre === '@/utils/tracking') return { trackear() {}, TIPOS_EVENTO: {}, abrir_vista_de_producto() {}, cerrar_vista() {} }
	if (nombre === '@/utils/seo_servidor') return { seo_servidor() {} }
	if (nombre.startsWith('@/components/') && !REALES.includes(nombre)) return { default: {} }
	if (!nombre.startsWith('@/') && !path.isAbsolute(nombre)) return require(nombre)
	let archivo = nombre.startsWith('@/') ? path.join(raiz, 'src', nombre.slice(2)) : nombre
	if (!path.extname(archivo)) archivo += fs.existsSync(archivo + '.js') ? '.js' : '.vue'
	if (cache.has(archivo)) return cache.get(archivo).exports
	let fuente = fs.readFileSync(archivo, 'utf8')
	if (archivo.endsWith('.vue')) fuente = require('vue-template-compiler').parseComponent(fuente).script.content
	const codigo = babel.transformSync(fuente, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
	const modulo = { exports: {} }
	cache.set(archivo, modulo)
	new Function('require', 'module', 'exports', codigo)(cargar, modulo, modulo.exports)
	return modulo.exports
}

const Articles = cargar('@/store/articles/articles').default
const Article = cargar('@/views/Article.vue').default

/* Store real con una copia fresca del state para que los tests no se contaminen entre sí. */
function nuevo_store() {
	return new Vuex.Store({ modules: { articles: { ...Articles, state: { ...Articles.state } } } })
}

/*
 * Contexto mínimo de Article.vue: `this` de metaInfo() y de getArticleToShowBySlug(). `article`
 * lee del store como el computed real; `setArticleProps` es un stub (sólo importa el head).
 */
function nueva_ficha(store, slug) {
	const ficha = {
		$store: store,
		$route: { params: { slug, commerce_id: '44700' } },
		articulo_no_encontrado: false,
		setArticleProps() {},
	}
	Object.defineProperty(ficha, 'article', { get: () => store.state.articles.article_to_show })
	return ficha
}

/* Cede el turno hasta que se vacían las promesas pendientes (el método de la vista no devuelve la suya). */
function vaciar() {
	return new Promise(resolver => setTimeout(resolver, 20))
}

/* Pide la ficha con la acción real y el método real de la vista; resuelve cuando ya se asentó. */
function pedir(ficha, slug) {
	if (slug) ficha.$route.params.slug = slug
	Article.methods.getArticleToShowBySlug.call(ficha)
	return vaciar()
}

/* Lo que Google leería: el meta robots que emite metaInfo(), o null si no emite ninguno. */
function robots(ficha) {
	// Con artículo cargado metaInfo() arma el head de producto (title, og, JSON-LD) y nunca emite robots
	if (ficha.article) return null
	const info = Article.metaInfo.call(ficha)
	const meta = (info.meta || []).filter(m => m.name === 'robots')
	return meta.length ? meta[0].content : null
}

const respuesta = (config, data) => ({ data, config, status: 200, statusText: 'OK', headers: {} })
const error_http = (config, status) => {
	const err = new Error('Request failed with status code ' + status)
	err.config = config
	err.response = { status, data: {}, config, headers: {} }
	return Promise.reject(err)
}
/* Reemplaza el adaptador de axios por `fn(config)` y lo restaura al terminar el test. */
function simular_axios(t, fn) {
	const viejo = axios.defaults.adapter
	t.after(() => { axios.defaults.adapter = viejo })
	axios.defaults.adapter = fn
	t.mock.method(console, 'log', () => {})
}
const articulo = { id: 5, slug: 'abc', name: 'Taladro', bar_code: '1', images: [{ id: 1 }] }

test('CA1: 200 con article null (no existe) emite noindex,follow y link vacío', async t => {
	simular_axios(t, config => Promise.resolve(respuesta(config, { article: null })))
	const store = nuevo_store()
	const ficha = nueva_ficha(store, 'no-existe')
	await pedir(ficha)
	assert.equal(ficha.articulo_no_encontrado, true)
	assert.equal(robots(ficha), 'noindex,follow')
	assert.deepEqual(Article.metaInfo.call(ficha).link, [])
})

test('CA2: error de red, 500, 503 y 429 no emiten noindex y se muestra la pantalla de reintento', async t => {
	const fallas = [
		() => Promise.reject(new Error('Network Error')),
		config => error_http(config, 500),
		config => error_http(config, 503),
		config => error_http(config, 429),
	]
	for (const falla of fallas) {
		simular_axios(t, falla)
		const store = nuevo_store()
		const ficha = nueva_ficha(store, 'abc')
		await pedir(ficha)
		// La pantalla "No pudimos cargar este producto" con Reintentar sigue igual
		assert.equal(ficha.articulo_no_encontrado, true)
		assert.equal(robots(ficha), null)
		assert.deepEqual(Article.metaInfo.call(ficha), {})
	}
})

test('CA3: 200 sin la clave article (cuerpo deformado) no emite noindex y muestra la pantalla', async t => {
	for (const cuerpo of [{}, '', { message: 'ok' }]) {
		simular_axios(t, config => Promise.resolve(respuesta(config, cuerpo)))
		const store = nuevo_store()
		const ficha = nueva_ficha(store, 'abc')
		await pedir(ficha)
		assert.equal(ficha.articulo_no_encontrado, true)
		assert.equal(robots(ficha), null)
	}
})

test('CA4: falla y después Reintentar con éxito deja la ficha normal, sin noindex', async t => {
	let falla = true
	simular_axios(t, config => falla ? error_http(config, 503) : Promise.resolve(respuesta(config, { article: { ...articulo } })))
	const store = nuevo_store()
	const ficha = nueva_ficha(store, 'abc')
	await pedir(ficha)
	assert.equal(robots(ficha), null)
	falla = false
	await pedir(ficha)
	assert.equal(ficha.articulo_no_encontrado, false)
	assert.equal(store.state.articles.article_to_show.id, 5)
	assert.equal(!store.state.articles.ficha_inexistente, true)
})

test('CA5: ficha inexistente y después otra ficha que falla no arrastra el noindex', async t => {
	let existe = false
	simular_axios(t, config => existe ? error_http(config, 500) : Promise.resolve(respuesta(config, { article: null })))
	const store = nuevo_store()
	const ficha = nueva_ficha(store, 'no-existe')
	await pedir(ficha)
	assert.equal(robots(ficha), 'noindex,follow')
	existe = true
	await pedir(ficha, 'otra-ficha')
	assert.equal(ficha.articulo_no_encontrado, true)
	assert.equal(robots(ficha), null)
})

test('CA6: un pedido viejo que llega tarde con article null no marca la ficha vigente', async t => {
	const pendientes = {}
	simular_axios(t, config => new Promise(resolver => { pendientes[config.url.split('/').slice(-2)[0]] = () => resolver(respuesta(config, config.url.includes('/vieja/') ? { article: null } : { article: { ...articulo } })) }))
	const store = nuevo_store()
	const ficha = nueva_ficha(store, 'vieja')
	await pedir(ficha)
	await pedir(ficha, 'abc')
	// Primero responde el vigente (artículo real); después llega tarde el viejo con null
	pendientes.abc()
	await vaciar()
	pendientes.vieja()
	await vaciar()
	assert.equal(store.state.articles.article_to_show.id, 5)
	assert.equal(!store.state.articles.ficha_inexistente, true)
	assert.equal(robots(ficha), null)
})

test('CA6: el viejo con null que llega tarde tampoco marca una ficha vigente que todavía carga', async t => {
	const pendientes = {}
	simular_axios(t, config => new Promise(resolver => { pendientes[config.url.split('/').slice(-2)[0]] = () => resolver(respuesta(config, { article: config.url.includes('/vieja/') ? null : { ...articulo } })) }))
	const store = nuevo_store()
	const ficha = nueva_ficha(store, 'vieja')
	await pedir(ficha)
	await pedir(ficha, 'abc')
	pendientes.vieja()
	await vaciar()
	assert.equal(!store.state.articles.ficha_inexistente, true)
	assert.equal(robots(ficha), null)
	pendientes.abc()
	await vaciar()
	assert.equal(robots(ficha), null)
})
