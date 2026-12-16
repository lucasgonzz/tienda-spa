/*
 * Misión tienda-seo-ia (CA18-CA22): public/seo.php sirve /llms.txt, /llms-full.txt y /feed/google.xml
 * con el contenido que arma tienda-api, y su robots.txt invita a los bots de IA.
 *
 * Es de punta a punta: levanta DOS servidores `php -S` en puertos libres,
 *   - la API falsa (tests/seo-php/api-falsa.php), que hace de tienda-api y anota cada pedido, y
 *   - la tienda: un directorio temporal con copia de public/seo.php, public/index.html y un config.js
 *     que apunta a la API falsa (commerce_id 7); el router es el propio seo.php.
 * Cada servidor corre con TMPDIR propio (seo.php cachea en sys_get_temp_dir(); sin esto las corridas
 * se pisarían entre sí). Los dos procesos se matan en after().
 *
 * PHP: process.env.PHP_BIN o `php` (un único ejecutable; para PHP 7.4 apuntar PHP_BIN a un envoltorio
 * de `cc-php 7.4`).
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const http = require('node:http')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { test, before, after } = require('node:test')

const raiz = path.resolve(__dirname, '..')
const php = process.env.PHP_BIN || 'php'

/* Carpeta temporal de toda la corrida (se borra en after). */
let base_dir = ''
/* Carpeta de estado de la API falsa (modo.txt y pedidos.log). */
let api_dir = ''
/* Carpeta que hace de docroot de la tienda y TMPDIR de su proceso (donde seo.php cachea). */
let tienda_dir = ''
let tienda_tmp = ''
/* Puertos de los dos servidores. */
let puerto_api = 0
let puerto_tienda = 0
/* Procesos hijos, para matarlos en after(). */
let procesos = []

/**
 * Pide al sistema un puerto TCP libre en 127.0.0.1.
 *
 * @returns {Promise<number>} El puerto.
 */
function puerto_libre() {
	return new Promise(function (resolve, reject) {
		const servidor = net.createServer()
		servidor.on('error', reject)
		servidor.listen(0, '127.0.0.1', function () {
			const puerto = servidor.address().port
			servidor.close(function () { resolve(puerto) })
		})
	})
}

/**
 * Hace un pedido HTTP a 127.0.0.1:<puerto> y devuelve estado, cabeceras y cuerpo.
 *
 * @param {number} puerto Puerto del servidor.
 * @param {string} ruta Ruta y query.
 * @param {string} [metodo] GET (por defecto) o HEAD.
 * @returns {Promise<{status: number, headers: Object, body: string}>}
 */
function pedir(puerto, ruta, metodo) {
	return new Promise(function (resolve, reject) {
		const req = http.request({ host: '127.0.0.1', port: puerto, path: ruta, method: metodo || 'GET', agent: false }, function (res) {
			const trozos = []
			res.on('data', function (t) { trozos.push(t) })
			res.on('end', function () {
				resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(trozos).toString('utf8') })
			})
		})
		req.on('error', reject)
		req.end()
	})
}

/**
 * Espera a que un servidor responda algo (cualquier estado) o falla a los 10 s.
 *
 * @param {number} puerto Puerto del servidor.
 * @param {string} ruta Ruta de sondeo.
 * @returns {Promise<void>}
 */
function esperar_servidor(puerto, ruta) {
	const limite = Date.now() + 10000
	return new Promise(function (resolve, reject) {
		function intentar() {
			pedir(puerto, ruta).then(function () { resolve() }).catch(function () {
				if (Date.now() > limite) {
					reject(new Error('el servidor php -S del puerto ' + puerto + ' no respondió'))
					return
				}
				setTimeout(intentar, 100)
			})
		}
		intentar()
	})
}

/**
 * Levanta un `php -S` con el entorno dado y lo registra para matarlo luego.
 *
 * @param {number} puerto Puerto de escucha.
 * @param {string} docroot Carpeta raíz.
 * @param {string} router Script router.
 * @param {Object} entorno Variables de entorno extra.
 * @returns {void}
 */
function levantar(puerto, docroot, router, entorno) {
	const hijo = spawn(php, ['-S', '127.0.0.1:' + puerto, '-t', docroot, router], {
		env: Object.assign({}, process.env, entorno),
		stdio: 'ignore',
	})
	procesos.push(hijo)
}

/**
 * Fija el modo de respuesta de las rutas de texto de la API falsa.
 *
 * @param {string} modo ok | 500 | 404 | html | sin-rss
 * @returns {void}
 */
function fijar_modo(modo) {
	fs.writeFileSync(path.join(api_dir, 'modo.txt'), modo)
}

/**
 * Líneas pedidas a la API falsa hasta ahora.
 *
 * @returns {string[]}
 */
function pedidos_a_la_api() {
	const archivo = path.join(api_dir, 'pedidos.log')
	return fs.existsSync(archivo) ? fs.readFileSync(archivo, 'utf8').split('\n').filter(function (l) { return l !== '' }) : []
}

/**
 * Ruta del archivo de caché que seo.php usa para una ruta de texto (plan §2.1: carpeta del host,
 * md5 de la ruta, extensión .txt).
 *
 * @param {string} ruta Ruta pública, p. ej. /llms.txt.
 * @returns {string}
 */
function archivo_de_cache(ruta) {
	const host = '127.0.0.1:' + puerto_tienda
	const carpeta = path.join(tienda_tmp, 'tienda-seo-' + crypto.createHash('md5').update(host).digest('hex'))
	return path.join(carpeta, crypto.createHash('md5').update(ruta).digest('hex') + '.txt')
}

/**
 * Vacía la caché de la tienda (y el registro de pedidos) para aislar un test de otro.
 *
 * @returns {void}
 */
function limpiar_estado() {
	fs.readdirSync(tienda_tmp).forEach(function (nombre) {
		if (nombre.indexOf('tienda-seo-') === 0) {
			fs.rmSync(path.join(tienda_tmp, nombre), { recursive: true, force: true })
		}
	})
	fs.rmSync(path.join(api_dir, 'pedidos.log'), { force: true })
	fijar_modo('ok')
}

before(function () {
	base_dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seo-rutas-ia-'))
	api_dir = path.join(base_dir, 'api')
	tienda_dir = path.join(base_dir, 'tienda')
	tienda_tmp = path.join(base_dir, 'tienda-tmp')
	const api_tmp = path.join(base_dir, 'api-tmp')
	;[api_dir, tienda_dir, tienda_tmp, api_tmp].forEach(function (d) { fs.mkdirSync(d, { recursive: true }) })
	fijar_modo('ok')
	return Promise.all([puerto_libre(), puerto_libre()]).then(function (puertos) {
		puerto_api = puertos[0]
		puerto_tienda = puertos[1]
		// La tienda: seo.php + index.html reales y un config.js que apunta a la API falsa.
		fs.copyFileSync(path.join(raiz, 'public', 'seo.php'), path.join(tienda_dir, 'seo.php'))
		fs.copyFileSync(path.join(raiz, 'public', 'index.html'), path.join(tienda_dir, 'index.html'))
		fs.writeFileSync(path.join(tienda_dir, 'config.js'),
			'window.__CC_CONFIG__ = {"VUE_APP_API_URL":"http://127.0.0.1:' + puerto_api + '","VUE_APP_COMMERCE_ID":"7"};\n')
		levantar(puerto_api, path.join(raiz, 'tests', 'seo-php'), path.join(raiz, 'tests', 'seo-php', 'api-falsa.php'),
			{ TMPDIR: api_tmp, FAKE_API_DIR: api_dir })
		levantar(puerto_tienda, tienda_dir, path.join(tienda_dir, 'seo.php'), { TMPDIR: tienda_tmp })
		return Promise.all([esperar_servidor(puerto_api, '/api/seo/pagina/7'), esperar_servidor(puerto_tienda, '/robots.txt')])
	})
})

after(function () {
	// Mata los dos php -S y espera a que terminen de verdad (que no quede ninguno vivo).
	return Promise.all(procesos.map(function (hijo) {
		return new Promise(function (resolve) {
			if (hijo.exitCode !== null || hijo.signalCode !== null) { resolve(); return }
			hijo.on('exit', function () { resolve() })
			hijo.kill('SIGKILL')
		})
	})).then(function () {
		fs.rmSync(base_dir, { recursive: true, force: true })
	})
})

test('el sitemap sin caché señala una caída temporal y se recupera al volver la API', function () {
	limpiar_estado()
	fijar_modo('500')
	return pedir(puerto_tienda, '/sitemap.xml').then(function (respuesta) {
		assert.equal(respuesta.status, 503)
		assert.equal(respuesta.headers['cache-control'], 'no-store')
		assert.equal(respuesta.headers['retry-after'], '300')
		assert.doesNotMatch(respuesta.body, /<urlset/)
		return pedir(puerto_tienda, '/sitemap.xml', 'HEAD')
	}).then(function (respuesta) {
		assert.equal(respuesta.status, 503)
		assert.equal(respuesta.body, '')
		fijar_modo('ok')
		return pedir(puerto_tienda, '/sitemap.xml')
	}).then(function (respuesta) {
		assert.equal(respuesta.status, 200)
		assert.match(respuesta.headers['content-type'], /^application\/xml/)
		assert.match(respuesta.body, /<loc>https:\/\/x\/articulos\/malbec\/7<\/loc>/)
	})
})

test('el sitemap conserva el catálogo válido cacheado aunque caduque durante una caída', function () {
	limpiar_estado()
	return pedir(puerto_tienda, '/sitemap.xml').then(function (original) {
		assert.equal(original.status, 200)
		const archivo = path.join(path.dirname(archivo_de_cache('/sitemap.xml')), 'sitemap.xml')
		const vencido = new Date(Date.now() - 7 * 60 * 60 * 1000)
		fs.utimesSync(archivo, vencido, vencido)
		fijar_modo('500')
		return pedir(puerto_tienda, '/sitemap.xml').then(function (respuesta) {
			assert.equal(respuesta.status, 200)
			assert.equal(respuesta.body, original.body)
			assert.equal(respuesta.headers['cache-control'], 'public, max-age=3600')
			assert.equal(pedidos_a_la_api().filter(function (ruta) { return ruta.startsWith('/api/seo/sitemap/') }).length, 2)
		})
	})
})

test('CA18: /llms.txt, /llms-full.txt y /feed/google.xml salen de la API con sus cabeceras', function () {
	limpiar_estado()
	const esperado_llms = '# Tienda Falsa\n\n> Tienda online de Tienda Falsa en Córdoba. Vinos, Quesos.\n\n## Catálogo\n- [Mapa del sitio](https://x/sitemap.xml)\n'
	return pedir(puerto_tienda, '/llms.txt').then(function (r) {
		assert.equal(r.status, 200, '/llms.txt debe dar 200')
		assert.equal(r.headers['content-type'], 'text/plain; charset=utf-8')
		assert.equal(r.headers['x-robots-tag'], 'noindex')
		assert.equal(r.headers['cache-control'], 'public, max-age=3600')
		assert.equal(r.body, esperado_llms, 'el cuerpo es el de la API, sin tocar')
		return pedir(puerto_tienda, '/llms-full.txt')
	}).then(function (r) {
		assert.equal(r.status, 200, '/llms-full.txt debe dar 200')
		assert.equal(r.headers['content-type'], 'text/plain; charset=utf-8')
		assert.equal(r.headers['x-robots-tag'], 'noindex')
		assert.ok(r.body.indexOf('# Tienda Falsa — catálogo completo') === 0, r.body.slice(0, 80))
		return pedir(puerto_tienda, '/feed/google.xml')
	}).then(function (r) {
		assert.equal(r.status, 200, '/feed/google.xml debe dar 200')
		assert.ok(/^application\/xml/.test(r.headers['content-type'] || ''), 'content-type: ' + r.headers['content-type'])
		assert.equal(r.headers['x-robots-tag'], 'noindex')
		assert.ok(r.body.indexOf('<rss') !== -1 && r.body.indexOf('xmlns:g="http://base.google.com/ns/1.0"') !== -1)
		// La URL exacta que recibió la API: endpoint, commerce_id y sitio = https:// + Host.
		const sitio = encodeURIComponent('https://127.0.0.1:' + puerto_tienda)
		const pedidos = pedidos_a_la_api()
		assert.ok(pedidos.indexOf('/api/seo/llms/7?sitio=' + sitio) !== -1, 'pedidos a la API: ' + JSON.stringify(pedidos))
		assert.ok(pedidos.indexOf('/api/seo/llms-full/7?sitio=' + sitio) !== -1, 'pedidos a la API: ' + JSON.stringify(pedidos))
		assert.ok(pedidos.indexOf('/api/seo/feed-google/7?sitio=' + sitio) !== -1, 'pedidos a la API: ' + JSON.stringify(pedidos))
	})
})

test('CA19: tras un 200, con la API caída sigue sirviendo la caché; vencida y caída, sirve la vencida', function () {
	limpiar_estado()
	let cuerpo_original = ''
	return pedir(puerto_tienda, '/llms.txt').then(function (r) {
		assert.equal(r.status, 200, 'primer pedido con la API sana')
		cuerpo_original = r.body
		fijar_modo('500')
		return pedir(puerto_tienda, '/llms.txt')
	}).then(function (r) {
		assert.equal(r.status, 200, 'con la API en 500 y la caché fresca sigue 200')
		assert.equal(r.body, cuerpo_original)
		// Retrasa el mtime de la caché 2 h: está vencida (TTL 1 h) y la API sigue caída.
		const archivo = archivo_de_cache('/llms.txt')
		assert.ok(fs.existsSync(archivo), 'seo.php debe cachear en ' + archivo)
		const hace_dos_horas = new Date(Date.now() - 2 * 60 * 60 * 1000)
		fs.utimesSync(archivo, hace_dos_horas, hace_dos_horas)
		return pedir(puerto_tienda, '/llms.txt')
	}).then(function (r) {
		assert.equal(r.status, 200, 'caché vencida y API en 500: sirve la vencida')
		assert.equal(r.body, cuerpo_original)
	})
})

test('CA20: API vieja (404) o respuesta inválida dan 404 text/plain; la tienda sigue andando; HEAD sin cuerpo', function () {
	limpiar_estado()
	fijar_modo('404')
	return pedir(puerto_tienda, '/llms.txt').then(function (r) {
		assert.equal(r.status, 404, 'API vieja y sin caché: 404')
		assert.ok(/^text\/plain/.test(r.headers['content-type'] || ''), 'content-type: ' + r.headers['content-type'])
		assert.ok(!/<html/i.test(r.body), 'el 404 no puede ser el index: ' + r.body.slice(0, 80))
		// La API responde 200 con un HTML: tampoco se sirve.
		limpiar_estado()
		fijar_modo('html')
		return pedir(puerto_tienda, '/llms.txt')
	}).then(function (r) {
		assert.equal(r.status, 404, 'HTML de la API en /llms.txt: 404')
		assert.ok(!/<html/i.test(r.body))
		return pedir(puerto_tienda, '/llms-full.txt')
	}).then(function (r) {
		assert.equal(r.status, 404, 'HTML de la API en /llms-full.txt: 404')
		// Feed sin <rss.
		limpiar_estado()
		fijar_modo('sin-rss')
		return pedir(puerto_tienda, '/feed/google.xml')
	}).then(function (r) {
		assert.equal(r.status, 404, 'feed sin <rss: 404')
		// La tienda no se rompe: una página normal sigue con el título que manda `pagina`.
		return pedir(puerto_tienda, '/inicio')
	}).then(function (r) {
		assert.equal(r.status, 200)
		assert.ok(r.body.indexOf('Inicio falso | Tienda Falsa') !== -1, 'falta el <title> de pagina')
		// HEAD /llms.txt con la API sana: 200 y sin cuerpo.
		limpiar_estado()
		return pedir(puerto_tienda, '/llms.txt', 'HEAD')
	}).then(function (r) {
		assert.equal(r.status, 200, 'HEAD /llms.txt: 200')
		assert.equal(r.body, '', 'HEAD sin cuerpo')
	})
})

// Lista de bots de IA que el robots tiene que nombrar, en este orden (plan §2.1).
const BOTS_DE_IA = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User',
	'PerplexityBot', 'Perplexity-User', 'Google-Extended', 'Applebot-Extended', 'Bingbot', 'CCBot']

// Rutas privadas que robots.txt prohíbe hoy (public/robots.txt de master).
const DISALLOW_DE_HOY = ['/buscar', '/carrito', '/compras', '/favoritos', '/login', '/registro', '/recuperar-clave',
	'/confirmar-compra', '/pagar', '/pago-', '/configuracion', '/mensajes', '/notificaciones', '/cuenta-corriente',
	'/tarjetas', '/ubicacion', '/mapas', '/auth/', '/gracias-por-tu-compra', '/preguntas', '/seleccion-especial/']

/**
 * Verifica que un texto de robots tenga un único grupo: `User-agent: *` y luego los bots de IA, todos
 * antes de `Allow: /`.
 *
 * @param {string} texto Contenido del robots.
 * @param {string} que Descripción para los mensajes de error.
 * @returns {void}
 */
function assert_grupo_de_bots(texto, que) {
	const i_todos = texto.indexOf('User-agent: *')
	const i_allow = texto.indexOf('Allow: /')
	assert.ok(i_todos !== -1, que + ': falta User-agent: *')
	assert.ok(i_allow !== -1, que + ': falta Allow: /')
	let anterior = i_todos
	BOTS_DE_IA.forEach(function (bot) {
		const i = texto.indexOf('User-agent: ' + bot + '\n')
		assert.ok(i > anterior, que + ': falta o está desordenado User-agent: ' + bot)
		anterior = i
	})
	assert.ok(anterior < i_allow, que + ': los bots tienen que ir antes de Allow: / (un solo grupo)')
	// Un solo grupo: sin renglones vacíos entre el primer User-agent y Allow.
	assert.ok(!/\n\s*\n/.test(texto.slice(i_todos, i_allow)), que + ': hay una línea vacía que parte el grupo')
}

test('CA21: robots.txt de seo.php nombra a los bots de IA en un solo grupo y enlaza llms.txt', function () {
	return pedir(puerto_tienda, '/robots.txt').then(function (r) {
		assert.equal(r.status, 200)
		assert_grupo_de_bots(r.body, 'robots de seo.php')
		DISALLOW_DE_HOY.forEach(function (ruta) {
			assert.ok(r.body.indexOf('Disallow: ' + ruta + '\n') !== -1, 'falta Disallow: ' + ruta)
		})
		const host = '127.0.0.1:' + puerto_tienda
		assert.ok(r.body.indexOf('Sitemap: https://' + host + '/sitemap.xml') !== -1, 'falta Sitemap')
		assert.ok(r.body.indexOf('# Guía para asistentes de IA: https://' + host + '/llms.txt') !== -1, 'falta el comentario hacia llms.txt')
	})
})

test('CA21: public/robots.txt (respaldo estático) tiene el mismo grupo de User-agent', function () {
	const texto = fs.readFileSync(path.join(raiz, 'public', 'robots.txt'), 'utf8')
	assert_grupo_de_bots(texto, 'public/robots.txt')
	DISALLOW_DE_HOY.forEach(function (ruta) {
		assert.ok(texto.indexOf('Disallow: ' + ruta + '\n') !== -1, 'falta Disallow: ' + ruta)
	})
})

test('CA22: .htaccess manda las rutas de IA a seo.php de forma explícita', function () {
	const texto = fs.readFileSync(path.join(raiz, 'public', '.htaccess'), 'utf8')
	assert.ok(texto.indexOf('RewriteRule ^(robots\\.txt|sitemap\\.xml|llms\\.txt|llms-full\\.txt|feed/google\\.xml)$ /seo.php [L]') !== -1,
		'falta la regla explícita con llms.txt, llms-full.txt y feed/google.xml')
})
