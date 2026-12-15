/*
 * Misión soporte-t234-m72 (ticket #234), parte de tienda-spa: criterios CA6 a CA11 del PLAN.
 * Ejecutar con: node --test tests/foto-completa-en-tarjetas.test.cjs
 *
 * Qué fija:
 *  - CA6  Apagada o ausente: el computed `mostrar_foto_completa` de la grilla principal no marca nada
 *         (regresión: pasa también antes de la implementación, porque «no existe» cuenta como apagada).
 *  - CA7  Prendida (1, "1", true): marca la grilla en búsqueda, categoría, subcategoría, marca y vehículo.
 *  - CA8  Prendida pero sin búsqueda ni filtro (portada, «Ultimos ingresos»): no marca (regresión).
 *  - CA9  La clase `cont-models--foto-completa` vive sólo en la grilla principal de `articles-list/Index.vue`
 *         (AST del template compilado + barrido de src/).
 *  - CA10 La regla base de la plantilla ComercioCity compilada con `sass` sigue igual (regresión).
 *  - CA11 La variante de CSS encaja la foto sin tocar el tamaño y sólo cuelga de `.plantilla-comerciocity`.
 *
 * El componente se instancia de verdad con Vue 2 + Vuex y el mixin global REAL `mixins/generals.js`
 * (`flag_activo`, `commerce` y `selected_sub_category` reales). No se reemplaza la lógica por una copia.
 * Antes de la implementación fallan CA7, CA9 y CA11; CA6, CA8 y CA10 son guardas de regresión.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')
const compiler = require('vue-template-compiler')
const Vue = require('vue')
const Vuex = require('vuex')

Vue.use(Vuex)
Vue.config.productionTip = false
Vue.config.warnHandler = () => {}

// Raíz del proyecto y ruta de la grilla principal.
const raiz = path.resolve(__dirname, '..')
const ruta_grilla = 'components/home/components/articles-list/Index.vue'

/**
 * Carga un módulo de src/ con babel (commonjs), sin webpack. Los imports de red, pantalla, tracking
 * y los carruseles hermanos se reemplazan por dobles mínimos (mismo criterio que vehicle-compatibility.test.cjs).
 * @param {string} ruta Ruta relativa a src/.
 * @param {object} mocks Módulos de reemplazo por nombre de import.
 * @returns {object} exports del módulo.
 */
function cargar(ruta, mocks = {}) {
	const archivo = path.join(raiz, 'src', ruta)
	let fuente = fs.readFileSync(archivo, 'utf8')
	if (archivo.endsWith('.vue')) fuente = compiler.parseComponent(fuente).script.content
	const codigo = babel.transformSync(fuente, {
		babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'],
	}).code
	const modulo = { exports: {} }
	const resolver = nombre => {
		if (Object.prototype.hasOwnProperty.call(mocks, nombre)) return mocks[nombre]
		if (nombre === '@/runtime_config') return { env: () => '1717' }
		if (nombre === '@/utils/tracking') return { trackear() {}, enviar_cola() {}, TIPOS_EVENTO: {} }
		if (nombre === '@/store/last_searchs') return { state: { last_searchs: [] } }
		if (nombre === 'vue-screen-size') return { VueScreenSizeMixin: {} }
		if (nombre === '@/store/vehicle_compatibility') return { with_vehicle_filter: x => x }
		if (nombre === '@/mixins/articles') return cargar('mixins/articles.js').default
		return {}
	}
	new Function('require', 'module', 'exports', codigo)(resolver, modulo, modulo.exports)
	return modulo.exports
}

// Mixins globales reales: de ahí salen `flag_activo`, `commerce` y `selected_sub_category`.
Vue.mixin(cargar('mixins/generals.js', {
	'@/mixins/dates': {}, '@/helpers/segmento_ficha': {}, '@/helpers/consultas_de_stock': {},
}).default)

// Componente real de la grilla principal.
const grilla = cargar(ruta_grilla).default

/**
 * Instancia la grilla con un store mínimo y devuelve el valor de `mostrar_foto_completa`.
 * @param {object} opciones configuracion (valor de la clave o AUSENTE), comercio, y el estado del listado.
 * @returns {*} valor del computed (undefined si todavía no existe).
 */
function leer_computed(opciones) {
	const estado_categorias = Object.assign({
		selected_category: null, selected_sub_category: null, selected_brand: null,
		selected_bodega: null, selected_cepa: null, is_from_search: false,
		articles: [], pedido_del_listado: 0, loading_articles: false, loading_categories: false,
	}, opciones.categorias || {})
	let comercio = null
	if (opciones.con_comercio !== false) {
		const online_configuration = {}
		if (Object.prototype.hasOwnProperty.call(opciones, 'valor')) {
			online_configuration.mostrar_foto_completa_en_tarjetas = opciones.valor
		}
		comercio = { id: 500, online_configuration }
	}
	// El mixin global lee `window.innerWidth` y registra un listener de resize (también el Store crea una
	// instancia de Vue): ventana mínima de prueba, restaurada al final.
	const ventana_previa = global.window
	global.window = { innerWidth: 1280, addEventListener() {}, removeEventListener() {} }
	try {
		const store = new Vuex.Store({ modules: {
			categories: { namespaced: true, state: estado_categorias },
			commerce: { namespaced: true, state: { commerce: comercio } },
			articles: { namespaced: true, state: { articles: [] } },
			vehicle_compatibility: { namespaced: true, getters: { active_vehicle: () => opciones.vehiculo || null } },
		} })
		const vm = new Vue({ ...grilla, store })
		const valor = vm.mostrar_foto_completa
		vm.$destroy()
		return valor
	} finally {
		if (ventana_previa === undefined) delete global.window; else global.window = ventana_previa
	}
}

// Valores que NO prenden la opción, tal como pueden llegar de la API.
const VALORES_APAGADOS = [undefined, null, 0, '0', false]
// Valores que SÍ la prenden.
const VALORES_PRENDIDOS = [1, '1', true]

test('CA6 apagada o ausente no marca la grilla (con búsqueda y con categoría)', function () {
	const superficies = [
		{ categorias: { is_from_search: true } },
		{ categorias: { selected_category: { id: 7 } } },
	]
	superficies.forEach(function (superficie) {
		// Clave ausente.
		assert.ok(!leer_computed({ ...superficie }), 'sin la clave no debe marcar')
		// Sin comercio cargado.
		assert.ok(!leer_computed({ ...superficie, con_comercio: false }), 'sin comercio no debe marcar')
		// Clave presente pero apagada.
		VALORES_APAGADOS.forEach(function (valor) {
			assert.ok(!leer_computed({ ...superficie, valor }), 'con ' + JSON.stringify(valor) + ' no debe marcar')
		})
	})
})

test('CA7 prendida marca búsqueda y Productos (categoría, subcategoría, marca y vehículo)', function () {
	const superficies = {
		'búsqueda': { categorias: { is_from_search: true } },
		'categoría': { categorias: { selected_category: { id: 7 } } },
		'subcategoría': { categorias: { selected_sub_category: { id: 9 } } },
		'marca': { categorias: { selected_brand: { id: 8 } } },
		'vehículo activo': { vehiculo: { brand_id: 1, model_id: 2, year: 2012 } },
	}
	Object.keys(superficies).forEach(function (nombre) {
		VALORES_PRENDIDOS.forEach(function (valor) {
			assert.strictEqual(leer_computed({ ...superficies[nombre], valor }), true,
				'prendida con ' + JSON.stringify(valor) + ' debe marcar la grilla de ' + nombre)
		})
	})
})

test('CA8 prendida sin búsqueda ni filtro (portada) no marca la grilla', function () {
	VALORES_PRENDIDOS.forEach(function (valor) {
		assert.ok(!leer_computed({ valor }), 'la portada no debe marcarse con ' + JSON.stringify(valor))
	})
})

test('CA9 la clase vive sólo en la grilla principal', function () {
	const archivo_grilla = path.join(raiz, 'src', ruta_grilla)
	const sfc = compiler.parseComponent(fs.readFileSync(archivo_grilla, 'utf8'))
	const { ast, errors } = compiler.compile(sfc.template.content)
	assert.deepEqual(errors, [])

	// Recorre el AST y junta cada elemento con su ruta de ancestros.
	const elementos = []
	function recorrer(nodo, ancestros) {
		if (!nodo || nodo.type !== 1) return
		elementos.push({ nodo, ancestros })
		const hijos = (nodo.children || []).slice()
		;(nodo.ifConditions || []).forEach(function (condicion) {
			if (condicion.block !== nodo) hijos.push(condicion.block)
		})
		hijos.forEach(function (hijo) { recorrer(hijo, ancestros.concat([nodo])) })
	}
	recorrer(ast, [])

	// El compilador entrega `staticClass` como literal JSON ("\"cont-models m-t-15\""): se decodifica.
	function clases_estaticas(nodo) {
		return nodo.staticClass ? String(JSON.parse(nodo.staticClass)).split(/\s+/) : []
	}
	// Elementos con la clase estática `cont-models`.
	const con_cont_models = elementos.filter(function (e) {
		return clases_estaticas(e.nodo).indexOf('cont-models') >= 0
	})
	// De ellos, los que enlazan la variante.
	const con_variante = con_cont_models.filter(function (e) {
		const dinamica = e.nodo.classBinding || ''
		return dinamica.indexOf('mostrar_foto_completa') >= 0 && dinamica.indexOf('cont-models--foto-completa') >= 0
	})
	assert.equal(con_variante.length, 1, 'debe haber exactamente un .cont-models con la variante enlazada')

	// Ese elemento contiene el article-card con v-for sobre `articles`.
	function contiene_tarjeta(nodo) {
		if (nodo.tag === 'article-card' && /articles\b/.test(nodo.for || '')) return true
		return (nodo.children || []).some(function (h) { return h.type === 1 && contiene_tarjeta(h) })
	}
	assert.ok(contiene_tarjeta(con_variante[0].nodo), 'la variante va en el contenedor de las tarjetas de `articles`')

	// El .cont-models del skeleton (el que contiene article-card-skeleton) no lleva la variante.
	const del_skeleton = con_cont_models.filter(function (e) {
		return (e.nodo.children || []).some(function (h) { return h.tag === 'article-card-skeleton' })
	})
	assert.ok(del_skeleton.length >= 1, 'el skeleton debe seguir existiendo')
	del_skeleton.forEach(function (e) {
		assert.ok(!(e.nodo.classBinding || '').includes('foto-completa'), 'el skeleton no lleva la variante')
	})

	// Barrido de src/: la cadena sólo aparece en la grilla y en la hoja de la plantilla.
	const coincidencias = []
	function barrer(carpeta) {
		fs.readdirSync(carpeta, { withFileTypes: true }).forEach(function (entrada) {
			const ruta = path.join(carpeta, entrada.name)
			if (entrada.isDirectory()) return barrer(ruta)
			if (fs.readFileSync(ruta, 'utf8').includes('cont-models--foto-completa')) {
				coincidencias.push(path.relative(path.join(raiz, 'src'), ruta))
			}
		})
	}
	barrer(path.join(raiz, 'src'))
	assert.deepEqual(coincidencias.sort(), [ruta_grilla, 'sass/_plantilla_comerciocity.sass'].sort())

	// La tarjeta y su imagen no saben de la variante (por eso no hace falta tocarlas).
	;[
		'components/common/article-card/Index.vue', 'components/common/article-card/ArticleImage.vue',
		'components/common/ArticleCard.vue', 'components/article/components/ArticleImage.vue',
	].forEach(function (archivo) {
		const ruta = path.join(raiz, 'src', archivo)
		if (!fs.existsSync(ruta)) return
		assert.ok(!/foto[_-]completa/.test(fs.readFileSync(ruta, 'utf8')), archivo + ' no debe mencionar foto completa')
	})
})

/**
 * Compila la hoja de la plantilla ComercioCity con el `sass` del proyecto y la baja a una lista de reglas
 * { selector, declaraciones: {propiedad: valor} } (incluye las que están dentro de @media).
 * @returns {Array} reglas en orden de aparición.
 */
function reglas_de_la_plantilla() {
	const sass = require('sass')
	const postcss = require('postcss')
	const css = sass.renderSync({ file: path.join(raiz, 'src/sass/_plantilla_comerciocity.sass') }).css.toString()
	const reglas = []
	postcss.parse(css).walkRules(function (regla) {
		const declaraciones = {}
		regla.each(function (nodo) { if (nodo.type === 'decl') declaraciones[nodo.prop] = nodo.value })
		regla.selectors.forEach(function (selector) {
			reglas.push({ selector: selector.replace(/\s+/g, ' ').trim(), declaraciones })
		})
	})
	return reglas
}

/** Declaraciones de la primera regla con ese selector exacto (o null). */
function declaraciones_de(reglas, selector) {
	const regla = reglas.find(function (r) { return r.selector === selector })
	return regla ? regla.declaraciones : null
}

test('CA10 la regla base de ComercioCity sigue igual', function () {
	const reglas = reglas_de_la_plantilla()
	const imagen = declaraciones_de(reglas, '.plantilla-comerciocity .article-card .cont-images .vue-load-image img')
	assert.ok(imagen, 'debe existir la regla base de la imagen')
	assert.equal(imagen['object-fit'], 'cover')
	assert.equal(imagen.width, '100%')
	assert.equal(imagen.height, '100%')

	const recuadro = declaraciones_de(reglas, '.plantilla-comerciocity .article-card .cont-images')
	assert.ok(recuadro, 'debe existir la regla base del recuadro')
	assert.equal(recuadro['aspect-ratio'], '1/1')
	assert.equal(recuadro.background, 'var(--cc-surface-muted)')

	const hover = declaraciones_de(reglas, '.plantilla-comerciocity .article-card:hover .cont-images img')
	assert.ok(hover, 'debe seguir el hover de la imagen')
	assert.equal(hover.transform, 'scale(1.05)')
})

test('CA11 la variante encaja la foto sin tocar el tamaño y sólo en ComercioCity', function () {
	const reglas = reglas_de_la_plantilla()
	const prefijo = '.plantilla-comerciocity .cont-models--foto-completa .article-card'

	const imagen = declaraciones_de(reglas, prefijo + ' .cont-images .vue-load-image img')
	assert.ok(imagen, 'falta la regla de la variante para la imagen (clase/regla inexistente)')
	assert.equal(imagen['object-fit'], 'contain')
	assert.equal(imagen['object-position'], 'center')

	const recuadro = declaraciones_de(reglas, prefijo + ' .cont-images')
	assert.ok(recuadro, 'falta la regla de la variante para el recuadro')
	assert.equal(recuadro.background, 'var(--cc-surface)')

	const hover = declaraciones_de(reglas, prefijo + ':hover .cont-images img')
	assert.ok(hover, 'falta la regla de hover de la variante')
	assert.equal(hover.transform, 'none')

	// Todo selector de la variante cuelga de la plantilla ComercioCity (no alcanza a Moderno ni Clásico).
	const de_variante = reglas.filter(function (r) { return r.selector.includes('cont-models--foto-completa') })
	assert.ok(de_variante.length >= 3, 'debe haber reglas de la variante')
	de_variante.forEach(function (r) {
		assert.ok(r.selector.startsWith('.plantilla-comerciocity '), 'selector sin aislar: ' + r.selector)
		// Mismo marco y mismo tamaño de tarjeta: la variante no toca medidas.
		;['width', 'height', 'aspect-ratio', 'padding', 'margin', 'border', 'max-height'].forEach(function (propiedad) {
			assert.ok(!(propiedad in r.declaraciones), r.selector + ' no debe declarar ' + propiedad)
		})
	})
})
