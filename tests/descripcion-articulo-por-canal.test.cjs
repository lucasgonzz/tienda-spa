/*
 * Misión descripcion-articulo-por-canal (CA4): la ficha pública conserva detalle, resumen y SEO.
 *
 * El artículo puede llegar de tres formas a la tienda:
 *   - tienda-api nueva: trae `description_html` (opcional), la descripción de la tienda ya resuelta.
 *   - tienda-api vieja con la base nueva: trae las columnas crudas `general_description` (HTML de
 *     Categoría), `online_store_description` (HTML de Tienda online) y `general_description_source`
 *     (null = legado, 'rows' = proyección de las filas, 'manual' = editada a mano). La tienda
 *     resuelve sola: Tienda online gana sobre Categoría.
 *   - respuesta legada: sólo `descriptions` (filas), `descripcion` o, en una promoción, `description`.
 *
 * Reglas fijadas acá:
 *   - Legado y 'rows' sin canal propio: las filas se dibujan exactamente como hoy (detalle, resumen y SEO).
 *   - 'manual': Tienda online vacía recurre a Categoría; un campo vacío nunca resucita las filas viejas.
 *   - Un HTML "vacío" del editor (<p><br></p>) no cuenta; una imagen sola sí.
 *   - El HTML nuevo se dibuja con el tamaño de fuente configurado dentro de `.body.description`.
 *   - Promociones: igual que hoy, por `description`.
 *
 * Corre los archivos reales (helper, Description.vue, SaberDelProducto.vue y la computada
 * `description` de views/Article.vue) sin navegador: Vue renderiza el VNode y se inspecciona el árbol.
 * Con CC_TEST_BASE_REF=<ref> lee los fuentes de ese ref (para probar la falta del cambio).
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { execFileSync } = require('node:child_process')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')
Vue.config.productionTip = false
Vue.config.devtools = false

const root = path.resolve(__dirname, '..')
const cache = new Map()

/**
 * Lee un fuente del worktree (o del ref de CC_TEST_BASE_REF).
 *
 * @param {string} file Ruta relativa a la raíz del repo.
 * @returns {string|null} Contenido, o null si el archivo no existe.
 */
function read_source(file) {
	try {
		return process.env.CC_TEST_BASE_REF
			? execFileSync('git', ['show', process.env.CC_TEST_BASE_REF + ':' + file], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
			: fs.readFileSync(path.join(root, file), 'utf8')
	} catch (e) {
		return null
	}
}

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
 * Carga un .js o .vue real con babel. Los helpers (`@/helpers/*`) se cargan reales, así una
 * implementación que mueva la regla a un helper nuevo sigue siendo probada; el resto son dobles.
 *
 * @param {string} file Ruta relativa a la raíz del repo.
 * @returns {Object} module.exports
 */
function load(file) {
	if (cache.has(file)) return cache.get(file)
	let source = read_source(file)
	assert.ok(source !== null, 'no existe ' + file)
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
			let candidates = [base, base + '.js', base + '/index.js']
			for (let i = 0; i < candidates.length; i++) {
				if (read_source(candidates[i]) !== null && /\.js$/.test(candidates[i])) return load(candidates[i])
			}
		}
		return stub_module()
	}
	new Function('require', 'module', 'exports', code)(local, module, module.exports)
	if (sfc) {
		let component = module.exports.default
		Object.keys(component.components || {}).forEach(name => {
			component.components[name] = { name, render: h => h('div') }
		})
		let result = compiler.compile(sfc.template.content)
		assert.deepEqual(result.errors, [], file)
		Object.assign(component, compiler.compileToFunctions(sfc.template.content))
	}
	cache.set(file, module.exports)
	return module.exports
}

const Description = load('src/components/article/components/Description.vue').default
const Saber = load('src/components/article/components/data/SaberDelProducto.vue').default
const ArticleView = load('src/views/Article.vue').default
const seo_mixin = load('src/mixins/seo.js').default

/* Tamaño de fuente configurado en la tienda para la descripción. */
const FONT_SIZE = 22

/**
 * Store mínimo con el artículo de la ficha y la configuración online.
 *
 * @param {Object} article
 * @returns {Object}
 */
function fake_store(article) {
	return {
		state: {
			articles: { article_to_show: article },
			commerce: { commerce: { company_name: 'Ferretería Test', online_configuration: { article_description_font_size: FONT_SIZE } } },
		},
		commit() {},
	}
}

/**
 * Monta un componente real con el artículo dado.
 *
 * @param {Object} component
 * @param {Object} article
 * @returns {Vue}
 */
function mount(component, article) {
	return new Vue({ ...component,
		beforeCreate() { this.$store = fake_store(article) },
	})
}

/**
 * Árbol de VNodes en una lista, cada uno con `parent` para buscar ancestros.
 *
 * @param {Object} node
 * @param {Object|null} parent
 * @returns {Array<Object>}
 */
function nodes(node, parent) {
	if (!node) return []
	node.__parent = parent || null
	let list = [node]
	;(node.children || []).forEach(child => { list = list.concat(nodes(child, node)) })
	return list
}

/**
 * Clases estáticas y dinámicas de un VNode, como texto.
 *
 * @param {Object} node
 * @returns {string}
 */
function classes(node) {
	if (!node || !node.data) return ''
	let dynamic = node.data.class
	if (dynamic && typeof dynamic === 'object' && !Array.isArray(dynamic)) {
		dynamic = Object.keys(dynamic).filter(key => dynamic[key]).join(' ')
	} else if (Array.isArray(dynamic)) {
		dynamic = dynamic.join(' ')
	}
	return [node.data.staticClass || '', dynamic || ''].join(' ')
}

/**
 * El nodo o algún ancestro cumple la condición.
 *
 * @param {Object} node
 * @param {Function} predicate
 * @returns {boolean}
 */
function self_or_ancestor(node, predicate) {
	while (node) {
		if (predicate(node)) return true
		node = node.__parent
	}
	return false
}

/**
 * Tamaño de fuente aplicado a un VNode (style inline), o null.
 *
 * @param {Object} node
 * @returns {string|null}
 */
function font_size_of(node) {
	let style = node.data && node.data.style
	if (!style) return null
	if (Array.isArray(style)) style = Object.assign({}, ...style)
	if (typeof style === 'string') {
		let match = style.match(/font-size:\s*([^;]+)/)
		return match ? match[1].trim() : null
	}
	return style.fontSize || style['font-size'] || null
}

/**
 * Texto de un árbol (texto de nodos + innerHTML/textContent de v-html/v-text).
 *
 * @param {Array<Object>} list
 * @returns {string}
 */
function tree_text(list) {
	let parts = []
	list.forEach(node => {
		if (node.text) parts.push(node.text)
		if (node.data && node.data.domProps) {
			if (node.data.domProps.innerHTML) parts.push(node.data.domProps.innerHTML)
			if (node.data.domProps.textContent) parts.push(node.data.domProps.textContent)
		}
	})
	return parts.join(' ')
}

/**
 * Renderiza Description.vue y devuelve lo que importa para comparar con lo de hoy.
 *
 * @param {Object} article
 * @returns {{vm: Vue, list: Array, titles: Array<string>, contents: Array<Object>, html_nodes: Array<Object>}}
 */
function render_description(article) {
	let vm = mount(Description, article)
	let list = nodes(vm._render(), null)
	let titles = list.filter(n => n.tag === 'p' && /\btitle\b/.test(classes(n)))
		.map(n => tree_text(nodes(n, null)).trim())
	let html_nodes = list.filter(n => n.data && n.data.domProps && n.data.domProps.innerHTML !== undefined)
	let contents = html_nodes.map(n => ({ html: n.data.domProps.innerHTML, font_size: font_size_of(n), in_body: self_or_ancestor(n, p => /\bbody\b/.test(classes(p)) && /\bdescription\b/.test(classes(p))) }))
	return { vm, list, titles, contents, html_nodes }
}

/**
 * Valor de la computada `description` (SEO) de views/Article.vue para un artículo, con los
 * métodos reales del mixin seo y los de la vista. El precio no es público (va la genérica sin precio).
 *
 * @param {Object} article
 * @returns {string}
 */
function seo_description(article) {
	let context = {}
	let methods = Object.assign({}, seo_mixin.methods || {}, ArticleView.methods || {})
	Object.keys(methods).forEach(name => { context[name] = methods[name].bind(context) })
	Object.keys(ArticleView.computed || {}).forEach(name => {
		if (name === 'article') return
		let getter = ArticleView.computed[name]
		getter = typeof getter === 'function' ? getter : getter.get
		Object.defineProperty(context, name, { get: () => getter.call(context), configurable: true })
	})
	Object.defineProperty(context, 'seo_precio_numerico', { get: () => null, configurable: true })
	context.article = article
	context.commerce = { company_name: 'Ferretería Test', online_configuration: {} }
	context.$store = fake_store(article)
	context.price = value => '$' + value
	return context.description
}

/**
 * Resumen ("Lo que tenés que saber") de SaberDelProducto.vue.
 *
 * @param {Object} article
 * @returns {{completo: string, visible: string, rendered: boolean}}
 */
function render_saber(article) {
	let vm = mount(Saber, article)
	let list = nodes(vm._render(), null)
	let result = {
		completo: vm.texto_completo,
		visible: vm.texto_recortado_con_saltos,
		rendered: list.some(n => n.tag === 'div' && /saber-del-producto/.test(classes(n))),
	}
	vm.$destroy()
	return result
}

/* Filas legadas de muestra: título con caracteres especiales, saltos, contenido HTML de la IA. */
const ROWS = [
	{ id: 11, title: 'Medidas & <peso>', content: 'Alto 10 cm\nAncho 5 cm' },
	{ id: 12, title: 'Material', content: '<p>Acero<br />inoxidable</p>' },
	{ id: 13, title: '', content: 'Garantía de 6 meses' },
]

/* HTML que guardó el editor nuevo para Categoría (proyección de las filas en modo 'rows'). */
const ROWS_PROJECTION = '<h3 class="cc-description-section">Medidas &amp; &lt;peso&gt;</h3><p>Alto 10 cm<br>Ancho 5 cm</p>'
	+ '<h3 class="cc-description-section">Material</h3><p>Acero<br>inoxidable</p><p>Garantía de 6 meses</p>'

const GENERAL_HTML = '<h2>Ficha de Categoría</h2><p>Hecho en <strong>acero</strong> templado</p>'
const ONLINE_HTML = '<p>Sólo para la <em>tienda online</em>: envío gratis</p><ul><li>Uno</li><li>Dos</li></ul>'

/**
 * Lo que hoy dibuja el detalle con ROWS: un bloque por fila, título en p.title y contenido con
 * saltos convertidos en <br>, con el tamaño configurado.
 */
function assert_rows_detail_as_today(rendered, label) {
	assert.deepEqual(rendered.titles, ['Medidas & <peso>', 'Material', ''], label + ': títulos literales y en orden')
	assert.deepEqual(rendered.contents.map(c => c.html), ['Alto 10 cm<br>Ancho 5 cm', '<p>Acero<br />inoxidable</p>', 'Garantía de 6 meses'], label + ': contenidos como hoy')
	rendered.contents.forEach(c => {
		assert.equal(c.font_size, FONT_SIZE + 'px', label + ': tamaño configurado')
		assert.equal(c.in_body, true, label + ': dentro de .body.description')
	})
}

/* Resumen de hoy con ROWS: contenidos unidos por doble salto. */
const ROWS_SUMMARY = 'Alto 10 cm\nAncho 5 cm\n\n<p>Acero<br />inoxidable</p>\n\nGarantía de 6 meses'
/* SEO de hoy con ROWS: títulos y contenidos en texto plano, recortado a 160. */
const ROWS_SEO = seo_mixin.methods.seo_recortar(['Medidas & <peso>', 'Alto 10 cm\nAncho 5 cm', 'Material', '<p>Acero<br />inoxidable</p>', '', 'Garantía de 6 meses']
	.map(part => seo_mixin.methods.seo_texto_plano(part)).filter(part => part).join(' '))

/**
 * El detalle dibuja un único bloque HTML nuevo (no filas) con el tamaño configurado.
 */
function assert_html_detail(rendered, expected_fragments, label) {
	assert.deepEqual(rendered.titles.filter(t => t), [], label + ': no dibuja títulos de filas')
	let matching = rendered.contents.filter(c => expected_fragments.every(f => c.html.indexOf(f) !== -1))
	assert.equal(matching.length, 1, label + ': el HTML nuevo se dibuja una vez. Dibujado: ' + JSON.stringify(rendered.contents.map(c => c.html)))
	assert.equal(matching[0].in_body, true, label + ': dentro de .body.description')
	let node = rendered.html_nodes[rendered.contents.indexOf(matching[0])]
	assert.ok(self_or_ancestor(node, n => font_size_of(n) === FONT_SIZE + 'px'), label + ': respeta el tamaño configurado')
	let all = rendered.contents.map(c => c.html).join(' ')
	assert.doesNotMatch(all, /Alto 10 cm|Garantía de 6 meses/, label + ': no resucita filas legadas')
}

test('CA4-01 respuesta legada (sólo filas): detalle, resumen y SEO quedan exactamente como hoy', () => {
	let article = { id: 1, name: 'Taladro', descriptions: ROWS }
	let rendered = render_description(article)
	assert_rows_detail_as_today(rendered, 'legado')
	rendered.vm.$destroy()
	assert.equal(render_saber(article).completo, ROWS_SUMMARY)
	assert.equal(seo_description(article), ROWS_SEO)
})

test('CA4-02 legado (source null) y source rows sin canal propio usan sus filas aunque Categoría traiga la proyección', () => {
	let variants = [
		{ label: 'source null', extra: { general_description_source: null, general_description: null, online_store_description: null } },
		{ label: 'source rows', extra: { general_description_source: 'rows', general_description: ROWS_PROJECTION, online_store_description: null } },
		{ label: 'source rows, tienda vacía del editor', extra: { general_description_source: 'rows', general_description: ROWS_PROJECTION, online_store_description: '<p><br></p>' } },
		{ label: 'source rows, description_html nulo', extra: { general_description_source: 'rows', general_description: ROWS_PROJECTION, online_store_description: '', description_html: null } },
	]
	variants.forEach(variant => {
		let article = Object.assign({ id: 2, name: 'Taladro', descriptions: ROWS, descripcion: 'Medidas Alto 10 cm' }, variant.extra)
		let rendered = render_description(article)
		assert_rows_detail_as_today(rendered, variant.label)
		rendered.vm.$destroy()
		assert.equal(render_saber(article).completo, ROWS_SUMMARY, variant.label + ': resumen como hoy')
		assert.equal(seo_description(article), ROWS_SEO, variant.label + ': SEO como hoy')
	})
})

test('CA4-03 sin API nueva: Tienda online gana sobre Categoría y sobre las filas, en cualquier source', () => {
	;[null, 'rows', 'manual'].forEach(source => {
		let label = 'source ' + source
		let article = { id: 3, name: 'Taladro', descriptions: ROWS, general_description_source: source,
			general_description: source === 'manual' ? GENERAL_HTML : (source === 'rows' ? ROWS_PROJECTION : null),
			online_store_description: ONLINE_HTML }
		let rendered = render_description(article)
		assert_html_detail(rendered, ['<em>tienda online</em>', '<li>Uno</li>'], label)
		assert.doesNotMatch(rendered.contents.map(c => c.html).join(' '), /Ficha de Categoría/, label + ': no mezcla Categoría')
		rendered.vm.$destroy()

		let saber = render_saber(article)
		assert.match(saber.completo, /tienda online/, label + ': resumen del canal tienda')
		assert.doesNotMatch(saber.completo, /Alto 10 cm|Ficha de Categoría/, label + ': resumen sin filas ni Categoría')
		assert.equal(seo_description(article), seo_mixin.methods.seo_recortar(seo_mixin.methods.seo_texto_plano(ONLINE_HTML)), label + ': SEO en texto plano del canal tienda')
	})
})

test('CA4-04 source manual: Tienda online vacía (null, "", <p><br></p>) recurre a Categoría', () => {
	;[null, '', '<p><br></p>', '<p> </p><p><br></p>'].forEach(online => {
		let label = 'tienda ' + JSON.stringify(online)
		let article = { id: 4, name: 'Taladro', descriptions: ROWS, general_description_source: 'manual',
			general_description: GENERAL_HTML, online_store_description: online, descripcion: 'Ficha de Categoría Hecho en acero templado' }
		let rendered = render_description(article)
		assert_html_detail(rendered, ['<h2>Ficha de Categoría</h2>', '<strong>acero</strong>'], label)
		rendered.vm.$destroy()

		let saber = render_saber(article)
		assert.ok(saber.rendered, label + ': muestra el resumen')
		assert.match(saber.completo, /Ficha de Categoría\s+Hecho en\s+acero\s+templado/, label + ': resumen en texto, con corte entre bloques')
		assert.doesNotMatch(saber.completo, /<|Alto 10 cm/, label + ': resumen sin etiquetas ni filas')
		assert.equal(seo_description(article), 'Ficha de Categoría Hecho en acero templado', label + ': SEO de Categoría')
	})
})

test('CA4-05 una imagen sola en Tienda online cuenta como descripción (no recurre a Categoría)', () => {
	let online = '<p><img src="https://cdn.test/foto.jpg" alt="Foto"></p>'
	let article = { id: 5, name: 'Taladro', descriptions: ROWS, general_description_source: 'manual',
		general_description: GENERAL_HTML, online_store_description: online }
	let rendered = render_description(article)
	assert_html_detail(rendered, ['<img src="https://cdn.test/foto.jpg"'], 'imagen sola')
	assert.doesNotMatch(rendered.contents.map(c => c.html).join(' '), /Ficha de Categoría/)
	rendered.vm.$destroy()
})

test('CA4-06 un campo nuevo explícitamente vacío no resucita las filas legadas', () => {
	let variants = [
		{ label: 'sin description_html', extra: {} },
		{ label: 'description_html vacío', extra: { description_html: '' } },
		{ label: 'description_html nulo', extra: { description_html: null } },
	]
	variants.forEach(variant => {
		;[null, '', '<p><br></p>'].forEach(general => {
			let label = variant.label + ', Categoría ' + JSON.stringify(general)
			let article = Object.assign({ id: 6, name: 'Taladro', descriptions: ROWS, general_description_source: 'manual',
				general_description: general, online_store_description: '<p><br></p>', descripcion: '' }, variant.extra)
			let rendered = render_description(article)
			assert.deepEqual(rendered.titles, [], label + ': sin títulos de filas')
			assert.doesNotMatch(tree_text(rendered.list), /Alto 10 cm|Material|Garantía/, label + ': sin contenido de filas')
			rendered.vm.$destroy()

			let saber = render_saber(article)
			assert.equal(saber.completo, '', label + ': resumen vacío')
			assert.equal(saber.rendered, false, label + ': sin bloque de resumen')
			let seo = seo_description(article)
			assert.doesNotMatch(seo, /Alto 10 cm|Material|Garantía|Medidas/, label + ': SEO sin filas')
			assert.equal(seo, 'Taladro en Ferretería Test. ' + seo_mixin.methods.seo_sufijo_compra(), label + ': SEO genérico')
		})
	})
})

test('CA4-07 tienda-api nueva: description_html se dibuja con estilos y tamaño, y manda en resumen y SEO', () => {
	let html = '<h2>Resuelta por tienda-api</h2><p class="ql-align-center">Con <u>formato</u></p>'
	let variants = [
		{ label: 'con columnas manual', extra: { general_description_source: 'manual', general_description: GENERAL_HTML, online_store_description: null } },
		{ label: 'sin columnas crudas, filas presentes', extra: { general_description_source: 'manual' } },
	]
	variants.forEach(variant => {
		let article = Object.assign({ id: 7, name: 'Taladro', descriptions: ROWS, description_html: html }, variant.extra)
		let rendered = render_description(article)
		assert_html_detail(rendered, ['<h2>Resuelta por tienda-api</h2>', '<u>formato</u>'], variant.label)
		assert.doesNotMatch(rendered.contents.map(c => c.html).join(' '), /Ficha de Categoría/, variant.label + ': manda description_html')
		rendered.vm.$destroy()

		let saber = render_saber(article)
		assert.match(saber.completo, /Resuelta por tienda-api\s+Con\s+formato/, variant.label + ': resumen')
		assert.equal(seo_description(article), 'Resuelta por tienda-api Con formato', variant.label + ': SEO')
	})
})

test('CA4-08 resumen del HTML nuevo: texto plano, recorte a 600 y sin inyectar etiquetas escapadas', () => {
	let long_html = '<p>' + 'palabra '.repeat(120).trim() + '</p><p>final</p>'
	let article = { id: 8, name: 'Taladro', general_description_source: 'manual', general_description: long_html, online_store_description: '' }
	let saber = render_saber(article)
	assert.doesNotMatch(saber.completo, /<\/?p>/, 'el resumen no lleva etiquetas')
	assert.ok(saber.visible.endsWith('...'), 'recorta como hoy')
	assert.ok(saber.visible.length <= 603, 'tope de 600 caracteres')

	let escaped = { id: 9, name: 'Taladro', general_description_source: 'manual',
		general_description: '<p>Uno &amp; dos</p><p>&lt;img src=x onerror=alert(1)&gt;</p>', online_store_description: '' }
	let saber_escaped = render_saber(escaped)
	assert.match(saber_escaped.completo, /Uno/)
	assert.doesNotMatch(saber_escaped.visible, /<img/i, 'un texto escapado no se vuelve etiqueta en el v-html del resumen')
	assert.doesNotMatch(seo_description(escaped), /<img/i, 'ni en el SEO')
})

test('CA4-09 promociones: su description se muestra igual que hoy en detalle, resumen y SEO', () => {
	let promo = { id: 10, name: 'Combo Malbec x2', is_promocion_vinoteca: true, description: 'Dos Malbec\ncon descuento' }
	let rendered = render_description(promo)
	assert.deepEqual(rendered.titles, [])
	assert.deepEqual(rendered.contents.map(c => c.html), ['Dos Malbec<br>con descuento'])
	assert.equal(rendered.contents[0].font_size, FONT_SIZE + 'px')
	rendered.vm.$destroy()
	assert.equal(render_saber(promo).completo, 'Dos Malbec\ncon descuento')
	assert.equal(seo_description(promo), 'Dos Malbec con descuento')
})

test('CA4-10 legado sin filas: el texto suelto descripcion sigue siendo el respaldo', () => {
	let article = { id: 11, name: 'Taladro', descriptions: [], descripcion: 'Texto\nsuelto', general_description_source: null }
	let rendered = render_description(article)
	assert.deepEqual(rendered.contents.map(c => c.html), ['Texto<br>suelto'])
	rendered.vm.$destroy()
	assert.equal(render_saber(article).completo, 'Texto\nsuelto')
	assert.equal(seo_description(article), 'Texto suelto')
})
