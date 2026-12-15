// Misión pwa-colores-tienda (CA7 y CA8): la PWA instalada tiene que respetar los colores de la tienda.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')

// Carga un módulo de src/ transformado a commonjs, con un document falso inyectado.
function load(name, document) {
	const source = fs.readFileSync(path.resolve(__dirname, '../src', name + '.js'), 'utf8')
	const code = babel.transformSync(source, { babelrc: false, configFile: false, plugins: ['@babel/plugin-transform-modules-commonjs'] }).code
	const module = { exports: {} }
	new Function('require', 'module', 'exports', 'document', code)(
		name => load(name.replace('@/', ''), document), module, module.exports, document)
	return module.exports
}

// document falso con variables CSS y, opcionalmente, el meta theme-color.
function fake_document(meta) {
	const properties = {}
	const calls = []
	const document = {
		documentElement: { style: { setProperty(k, v) { properties[k] = v } } },
	}
	if (meta !== undefined) {
		document.querySelector = function(selector) { calls.push(selector); return meta }
	}
	return { document, properties, calls }
}

// Lee vue.config.js como lo hace el build de release.
function load_vue_config() {
	const file = path.resolve(__dirname, '../vue.config.js')
	process.env.TIENDA_RELEASE_BUILD = '1'
	delete require.cache[file]
	return { config: require(file), text: fs.readFileSync(file, 'utf8') }
}

test('CA7 vue.config.js (release): fondo y id del manifest, sin la clave inútil backgroundColor', () => {
	const { config, text } = load_vue_config()
	assert.equal(config.pwa.manifestOptions.background_color, '#FFFFFF')
	assert.equal(config.pwa.manifestOptions.id, '/')
	assert.equal('backgroundColor' in config.pwa, false)
	assert.equal(config.pwa.themeColor, '__CC_THEME_COLOR__')
})

test('CA7 vue.config.js: una sola línea por patrón que reescribe el sed del admin', () => {
	const { text } = load_vue_config()
	const count = re => text.split('\n').filter(line => re.test(line)).length
	assert.equal(count(/^\s*name:/), 1)
	assert.equal(count(/^\s*themeColor:/), 1)
	assert.equal(count(/^\s*background_color:/), 1)
})

test('CA8 barra en runtime: primary_color válido actualiza meta theme-color', () => {
	const meta = { content: '__CC_THEME_COLOR__' }
	const { document, calls } = fake_document(meta)
	load('helpers/online_configuration_theme', document).apply_online_configuration_theme({ primary_color: '#123456' })
	assert.equal(meta.content, '#123456')
	assert.deepEqual(calls, ['meta[name="theme-color"]'])
})

test('CA8 barra en runtime: color inválido cae al primario de fábrica', () => {
	const meta = { content: 'x' }
	const { document } = fake_document(meta)
	load('helpers/online_configuration_theme', document).apply_online_configuration_theme({ primary_color: 'rojo' })
	assert.equal(meta.content, '#c5111d')
})

test('CA8 barra en runtime: sin configuración no se toca el meta', () => {
	const meta = { content: 'intacto' }
	const { document } = fake_document(meta)
	load('helpers/online_configuration_theme', document).apply_online_configuration_theme(null)
	assert.equal(meta.content, 'intacto')
})

test('CA8 barra en runtime: tolera document sin querySelector o sin el meta y publica igual las variables', () => {
	const sin_query = fake_document()
	load('helpers/online_configuration_theme', sin_query.document).apply_online_configuration_theme({ primary_color: '#123456' })
	assert.equal(sin_query.properties['--primary-color'], '#123456')
	const sin_meta = fake_document(null)
	load('helpers/online_configuration_theme', sin_meta.document).apply_online_configuration_theme({ primary_color: '#123456' })
	assert.equal(sin_meta.properties['--primary-color'], '#123456')
})
