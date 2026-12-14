/*
 * Misión meta-campanas-agente, ETAPA E2, criterio E2-CA7: el píxel de Meta de la tienda
 * (src/utils/meta_pixel.js, módulo NUEVO).
 *
 * Correr con: node --test tests/meta-pixel.test.cjs
 *
 * ── Qué fija ──────────────────────────────────────────────────────────────────────────────────
 *
 * El píxel del navegador (fbq) y la API de conversiones del servidor mandan el MISMO evento con el MISMO
 * event_id, y Meta los deduplica. Este test fija el lado del navegador:
 *
 *  - Con online_configuration.meta_eventos_activos y un meta_pixel_id válido (solo dígitos, 8 a 20),
 *    vista_de_producto / agregar_al_carrito / iniciar_compra llaman fbq('track', <Evento>, custom_data,
 *    {eventID}) y mandan al relé de tienda-api (POST /api/meta/eventos, con navigator.sendBeacon) el
 *    mismo event_id. ViewContent usa vc-<uuid>, AddToCart atc-<uuid>, InitiateCheckout ic-<uuid>: un id
 *    nuevo en cada llamada.
 *  - compra(order_id, total) dispara Purchase con el eventID DETERMINISTA cc-pedido-<order_id> (es el
 *    mismo que usa el servidor) y NO llama al relé: el Purchase del servidor sale por tienda-api, y un
 *    Purchase desde el navegador al relé se rechaza con 422.
 *  - Sin píxel, con el píxel inválido o con meta_eventos_activos apagado: ni fbq (tampoco init ni PageView),
 *    ni script de Facebook, ni relé.
 *  - Un fbq (o un sendBeacon) que tira excepción no corta el flujo de compra: el módulo nunca lanza.
 *  - El script de fbevents.js se inserta UNA sola vez aunque se inicialice dos veces; init y PageView
 *    salen una sola vez.
 *
 * ── Contrato del módulo que fija este test (nombres del plan E2.2) ────────────────────────────
 *
 *   iniciar_pixel(online_configuration)   Lee meta_pixel_id y meta_eventos_activos del comercio (el
 *                                         objeto que la tienda trae de GET /api/commerce/{id}) y, si
 *                                         corresponde, inserta el script de fbq, hace fbq('init', id) y
 *                                         fbq('track', 'PageView'). Se llama una vez cuando el comercio
 *                                         ya cargó (src/main.js). Llamarla de nuevo no repite nada.
 *   vista_de_producto(article)            ViewContent. article.id es el id del artículo.
 *   agregar_al_carrito(linea, importe)    AddToCart. linea.id es el id del artículo (la línea del
 *                                         carrito es {...article, pivot}); importe es el monto de la
 *                                         línea: va como custom_data.value.
 *   iniciar_compra(total)                 InitiateCheckout con value = total.
 *   compra(order_id, total)               Purchase (sólo fbq, sin relé) con eventID cc-pedido-<order_id>.
 *
 *  - custom_data de cada evento: content_ids = [id del artículo] (en compra/iniciar_compra no hay un
 *    único artículo: no se fija), content_type = 'product' cuando hay artículo, currency = 'ARS' y value
 *    (número). El value de ViewContent no se fija: el precio de la ficha depende de listas y recargos.
 *  - El relé recibe (E2.3): {commerce_id, event_name, event_id, event_source_url, fbp?, fbc?, custom_data}
 *    con commerce_id = VUE_APP_COMMERCE_ID, event_source_url = la URL actual y fbp/fbc leídos de las
 *    cookies _fbp / _fbc. El envío es navigator.sendBeacon(VUE_APP_API_URL + '/api/meta/eventos', Blob)
 *    con el Blob 'text/plain;charset=UTF-8': sin preflight de CORS y sin X-XSRF-TOKEN, igual que
 *    src/utils/tracking.js (que no se toca).
 *  - El módulo usa `env` de '@/runtime_config' y no depende del store ni de Vue.
 *
 * El módulo se carga con Babel (módulos ES a CommonJS), como los demás tests .cjs de tienda-spa. fbq,
 * document, location y navigator.sendBeacon se simulan: no hay navegador ni red. Cada test carga el módulo
 * de cero (su estado interno no se arrastra de un caso al siguiente).
 *
 * Hoy fallan todos por una sola razón: src/utils/meta_pixel.js no existe.
 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const babel = require('@babel/core')

/* Id de píxel de prueba: 15 dígitos, pasa la regla ^[0-9]{8,20}$. */
const PIXEL = '123456789012345'

/* Valores de runtime_config que usa el módulo (lo que en producción escribe config.js). */
const VALORES_DE_ENV = {
	VUE_APP_API_URL: 'https://api.tienda.test',
	VUE_APP_COMMERCE_ID: '7',
}

/* Cookies y URL del navegador simulado. */
const COOKIES = '_ga=GA1.2.111; _fbp=fb.1.1765700000000.1234567890; _fbc=fb.1.1765700000000.AbCdEfGhIjKlMnOp'
const URL_ACTUAL = 'https://tienda.test/articulo/zapatilla-roja'

/* Forma de un uuid v4 (lo que va después del prefijo vc-, atc-, ic-). */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'

/**
 * Carga un módulo de src con Babel (ES a CommonJS) resolviendo '@/...' contra src y stubbeando
 * '@/runtime_config' con VALORES_DE_ENV. Cada llamada arma una caché nueva: el estado interno del módulo
 * (píxel iniciado, etc.) no se comparte entre tests.
 *
 * @param {string} nombre Ruta dentro de src, sin extensión (por ejemplo 'utils/meta_pixel').
 * @returns {object} Los exports del módulo.
 */
function cargar_modulo(nombre) {
	const cache = new Map()
	function local(archivo) {
		if (!path.extname(archivo)) archivo += '.js'
		if (cache.has(archivo)) return cache.get(archivo).exports
		const fuente = fs.readFileSync(archivo, 'utf8')
		const codigo = babel.transformSync(fuente, {
			babelrc: false,
			configFile: false,
			plugins: ['@babel/plugin-transform-modules-commonjs'],
		}).code
		const modulo = { exports: {} }
		cache.set(archivo, modulo)
		const resolver = dependencia => {
			if (dependencia === '@/runtime_config') {
				return { env: (clave, respaldo) => (clave in VALORES_DE_ENV ? VALORES_DE_ENV[clave] : respaldo) }
			}
			if (dependencia.startsWith('@/')) return local(path.resolve(__dirname, '../src', dependencia.slice(2)))
			if (dependencia.startsWith('.')) return local(path.resolve(path.dirname(archivo), dependencia))
			return require(dependencia)
		}
		new Function('require', 'module', 'exports', codigo)(resolver, modulo, modulo.exports)
		return modulo.exports
	}
	return local(path.resolve(__dirname, '../src', nombre))
}

/**
 * Arma el navegador simulado (window, fbq, document, location, navigator.sendBeacon), corre `cuerpo` y lo
 * desarma aunque falle.
 *
 * @param {object} opciones
 * @param {boolean} [opciones.con_fbq=true] Instala un fbq espía antes de iniciar el módulo. Con false NO hay
 *        fbq: el módulo tiene que definirlo él (snippet estándar de Meta) e insertar el script.
 * @param {boolean} [opciones.fbq_tira=false] El fbq espía lanza una excepción en cada llamada.
 * @param {boolean} [opciones.beacon_tira=false] sendBeacon lanza una excepción.
 * @param {function} cuerpo Recibe {fbq: llamadas, beacons, scripts}.
 * @returns {Promise<void>}
 */
async function con_navegador(opciones, cuerpo) {
	const config = Object.assign({ con_fbq: true, fbq_tira: false, beacon_tira: false }, opciones)
	/* Cada llamada a fbq, como arreglo de argumentos. */
	const llamadas = []
	/* Cada sendBeacon: { url, blob }. */
	const beacons = []
	/* Cada <script> insertado en el documento. */
	const scripts = []

	const anteriores = {}
	const nombres = ['window', 'fbq', '_fbq', 'document', 'location', 'navigator']
	nombres.forEach(nombre => {
		anteriores[nombre] = Object.getOwnPropertyDescriptor(globalThis, nombre)
	})
	const poner = (nombre, valor) => Object.defineProperty(globalThis, nombre, { value: valor, configurable: true, writable: true })

	poner('window', globalThis)
	poner('location', { href: URL_ACTUAL, hostname: 'tienda.test', protocol: 'https:' })
	poner('document', {
		cookie: COOKIES,
		createElement: etiqueta => ({ tagName: String(etiqueta).toUpperCase() }),
		head: { appendChild: elemento => { scripts.push(elemento); return elemento } },
		getElementsByTagName: () => [{ parentNode: { insertBefore: elemento => { scripts.push(elemento); return elemento } } }],
	})
	poner('navigator', {
		sendBeacon: (url, blob) => {
			if (config.beacon_tira) throw new Error('sendBeacon roto')
			beacons.push({ url, blob })
			return true
		},
	})
	if (config.con_fbq) {
		poner('fbq', function() {
			llamadas.push(Array.from(arguments))
			if (config.fbq_tira) throw new Error('fbq roto')
		})
	}

	try {
		await cuerpo({ llamadas, beacons, scripts })
	} finally {
		nombres.forEach(nombre => {
			if (anteriores[nombre]) Object.defineProperty(globalThis, nombre, anteriores[nombre])
			else delete globalThis[nombre]
		})
	}
}

/**
 * Las llamadas de fbq que son un evento ('track', ...), sin init ni PageView.
 *
 * @param {Array<Array>} llamadas
 * @returns {Array<Array>}
 */
function eventos_de(llamadas) {
	return llamadas.filter(args => args[0] === 'track' && args[1] !== 'PageView')
}

/**
 * Lee el cuerpo JSON de un sendBeacon.
 *
 * @param {{url: string, blob: Blob}} beacon
 * @returns {Promise<object>}
 */
async function cuerpo_del_beacon(beacon) {
	return JSON.parse(await beacon.blob.text())
}

/** La configuración de una tienda con el píxel cargado y el envío prendido. */
const CONFIG_PRENDIDA = { meta_pixel_id: PIXEL, meta_eventos_activos: true }

test('CA7: vista_de_producto llama fbq con eventID y manda al relé el MISMO event_id', async () => {
	await con_navegador({}, async ({ llamadas, beacons }) => {
		const pixel = cargar_modulo('utils/meta_pixel')
		pixel.iniciar_pixel(CONFIG_PRENDIDA)
		llamadas.length = 0

		pixel.vista_de_producto({ id: 4321, name: 'Zapatilla roja', final_price: 2500 })

		const eventos = eventos_de(llamadas)
		assert.equal(eventos.length, 1, 'un solo fbq track por vista de producto')
		const [, nombre, custom_data, opciones] = eventos[0]
		assert.equal(nombre, 'ViewContent')
		assert.match(opciones.eventID, new RegExp('^vc-' + UUID + '$', 'i'))
		assert.deepEqual(custom_data.content_ids.map(String), ['4321'])
		assert.equal(custom_data.content_type, 'product')
		assert.equal(custom_data.currency, 'ARS')

		assert.equal(beacons.length, 1, 'el mismo evento va al relé')
		assert.equal(beacons[0].url, 'https://api.tienda.test/api/meta/eventos')
		assert.match(beacons[0].blob.type, /^text\/plain/, 'text/plain: sin preflight de CORS ni X-XSRF-TOKEN')
		const cuerpo = await cuerpo_del_beacon(beacons[0])
		assert.equal(cuerpo.event_name, 'ViewContent')
		assert.equal(cuerpo.event_id, opciones.eventID, 'MISMO event_id en el navegador y en el servidor: es lo que deduplica Meta')
		assert.equal(Number(cuerpo.commerce_id), 7)
		assert.equal(cuerpo.event_source_url, URL_ACTUAL)
		assert.equal(cuerpo.fbp, 'fb.1.1765700000000.1234567890')
		assert.equal(cuerpo.fbc, 'fb.1.1765700000000.AbCdEfGhIjKlMnOp')
		assert.deepEqual(cuerpo.custom_data.content_ids.map(String), ['4321'])
		assert.equal(cuerpo.custom_data.currency, 'ARS')
	})
})

test('CA7: agregar_al_carrito llama fbq con eventID y value, y manda al relé el MISMO event_id', async () => {
	await con_navegador({}, async ({ llamadas, beacons }) => {
		const pixel = cargar_modulo('utils/meta_pixel')
		pixel.iniciar_pixel(CONFIG_PRENDIDA)
		llamadas.length = 0

		pixel.agregar_al_carrito({ id: 4321, name: 'Zapatilla roja', amount: 2, pivot: { amount: 2, price: 1250 } }, 2500)

		const eventos = eventos_de(llamadas)
		assert.equal(eventos.length, 1)
		const [, nombre, custom_data, opciones] = eventos[0]
		assert.equal(nombre, 'AddToCart')
		assert.match(opciones.eventID, new RegExp('^atc-' + UUID + '$', 'i'))
		assert.deepEqual(custom_data.content_ids.map(String), ['4321'])
		assert.equal(custom_data.content_type, 'product')
		assert.equal(typeof custom_data.value, 'number', 'el value es un número, no un texto')
		assert.equal(custom_data.value, 2500)
		assert.equal(custom_data.currency, 'ARS')

		assert.equal(beacons.length, 1)
		const cuerpo = await cuerpo_del_beacon(beacons[0])
		assert.equal(cuerpo.event_name, 'AddToCart')
		assert.equal(cuerpo.event_id, opciones.eventID)
		assert.equal(cuerpo.custom_data.value, 2500)
		assert.equal(cuerpo.custom_data.currency, 'ARS')
		assert.deepEqual(cuerpo.custom_data.content_ids.map(String), ['4321'])
	})
})

test('CA7: iniciar_compra llama fbq con eventID y el total, y manda al relé el MISMO event_id', async () => {
	await con_navegador({}, async ({ llamadas, beacons }) => {
		const pixel = cargar_modulo('utils/meta_pixel')
		pixel.iniciar_pixel(CONFIG_PRENDIDA)
		llamadas.length = 0

		pixel.iniciar_compra(7800)

		const eventos = eventos_de(llamadas)
		assert.equal(eventos.length, 1)
		const [, nombre, custom_data, opciones] = eventos[0]
		assert.equal(nombre, 'InitiateCheckout')
		assert.match(opciones.eventID, new RegExp('^ic-' + UUID + '$', 'i'))
		assert.equal(custom_data.value, 7800)
		assert.equal(custom_data.currency, 'ARS')

		assert.equal(beacons.length, 1)
		const cuerpo = await cuerpo_del_beacon(beacons[0])
		assert.equal(cuerpo.event_name, 'InitiateCheckout')
		assert.equal(cuerpo.event_id, opciones.eventID)
		assert.equal(cuerpo.custom_data.value, 7800)
	})
})

test('CA7: cada llamada genera un event_id nuevo (dos agregados al carrito no se deduplican entre sí)', async () => {
	await con_navegador({}, async ({ llamadas, beacons }) => {
		const pixel = cargar_modulo('utils/meta_pixel')
		pixel.iniciar_pixel(CONFIG_PRENDIDA)
		llamadas.length = 0

		pixel.agregar_al_carrito({ id: 1, pivot: { amount: 1, price: 100 } }, 100)
		pixel.agregar_al_carrito({ id: 1, pivot: { amount: 1, price: 100 } }, 100)

		const ids = eventos_de(llamadas).map(args => args[3].eventID)
		assert.equal(ids.length, 2)
		assert.notEqual(ids[0], ids[1])
		assert.equal(beacons.length, 2)
		assert.deepEqual(
			(await Promise.all(beacons.map(cuerpo_del_beacon))).map(cuerpo => cuerpo.event_id),
			ids,
			'cada evento del relé lleva el event_id de su fbq, en el mismo orden'
		)
	})
})

test('CA7: compra(123, total) dispara Purchase con eventID cc-pedido-123 y NO llama al relé', async () => {
	await con_navegador({}, async ({ llamadas, beacons }) => {
		const pixel = cargar_modulo('utils/meta_pixel')
		pixel.iniciar_pixel(CONFIG_PRENDIDA)
		llamadas.length = 0

		pixel.compra(123, 9999.9)

		const eventos = eventos_de(llamadas)
		assert.equal(eventos.length, 1)
		const [, nombre, custom_data, opciones] = eventos[0]
		assert.equal(nombre, 'Purchase')
		assert.equal(opciones.eventID, 'cc-pedido-123', 'determinista: es el mismo event_id que manda el servidor')
		assert.equal(custom_data.value, 9999.9)
		assert.equal(custom_data.currency, 'ARS')

		assert.equal(beacons.length, 0, 'el Purchase NO va al relé: lo manda el servidor con el pedido real (el relé lo rechaza con 422)')
	})
})

test('CA7: sin la configuración prendida (apagado, sin píxel, píxel inválido, sin configuración) no hay fbq, ni script, ni relé', async () => {
	const casos = [
		['eventos apagados', { meta_pixel_id: PIXEL, meta_eventos_activos: false }],
		['eventos apagados en 0', { meta_pixel_id: PIXEL, meta_eventos_activos: 0 }],
		['sin píxel (null)', { meta_pixel_id: null, meta_eventos_activos: true }],
		['sin píxel (vacío)', { meta_pixel_id: '', meta_eventos_activos: true }],
		['píxel con letras', { meta_pixel_id: 'abc123', meta_eventos_activos: true }],
		['píxel demasiado corto', { meta_pixel_id: '1234567', meta_eventos_activos: true }],
		['píxel con código inyectado', { meta_pixel_id: "123456789');alert(1);//", meta_eventos_activos: true }],
		['sin configuración', null],
		['configuración vacía', {}],
	]

	for (const [nombre_del_caso, configuracion] of casos) {
		await con_navegador({}, async ({ llamadas, beacons, scripts }) => {
			const pixel = cargar_modulo('utils/meta_pixel')
			pixel.iniciar_pixel(configuracion)
			pixel.vista_de_producto({ id: 4321 })
			pixel.agregar_al_carrito({ id: 4321, pivot: { amount: 1, price: 100 } }, 100)
			pixel.iniciar_compra(100)
			pixel.compra(123, 100)

			assert.deepEqual(llamadas, [], nombre_del_caso + ': ni init, ni PageView, ni eventos')
			assert.equal(beacons.length, 0, nombre_del_caso + ': nada al relé')
			assert.equal(scripts.length, 0, nombre_del_caso + ': no se carga fbevents.js')
		})
	}
})

test('CA7: sin llamar nunca a iniciar_pixel las funciones no hacen nada', async () => {
	await con_navegador({}, async ({ llamadas, beacons }) => {
		const pixel = cargar_modulo('utils/meta_pixel')

		pixel.vista_de_producto({ id: 4321 })
		pixel.agregar_al_carrito({ id: 4321, pivot: { amount: 1, price: 100 } }, 100)
		pixel.iniciar_compra(100)
		pixel.compra(123, 100)

		assert.deepEqual(llamadas, [])
		assert.equal(beacons.length, 0)
	})
})

test('CA7: con el píxel prendido se inserta fbevents.js UNA vez, con fbq init y PageView una sola vez', async () => {
	await con_navegador({ con_fbq: false }, async ({ scripts }) => {
		const pixel = cargar_modulo('utils/meta_pixel')

		pixel.iniciar_pixel(CONFIG_PRENDIDA)
		pixel.iniciar_pixel(CONFIG_PRENDIDA)

		const de_facebook = scripts.filter(elemento => /connect\.facebook\.net\/.+\/fbevents\.js/.test(String(elemento.src)))
		assert.equal(de_facebook.length, 1, 'el script del píxel se inserta una sola vez')
		assert.equal(de_facebook[0].async, true)

		assert.equal(typeof globalThis.fbq, 'function', 'el módulo define fbq (snippet estándar de Meta)')
		const encoladas = (globalThis.fbq.queue || []).map(args => Array.from(args))
		assert.deepEqual(encoladas.filter(args => args[0] === 'init'), [['init', PIXEL]], 'fbq init una sola vez, con el id del comercio')
		assert.deepEqual(encoladas.filter(args => args[0] === 'track' && args[1] === 'PageView').length, 1, 'PageView una sola vez')
	})
})

test('CA7: un fbq que tira excepción no corta el flujo (ninguna función lanza)', async () => {
	await con_navegador({ fbq_tira: true }, async ({ llamadas }) => {
		const pixel = cargar_modulo('utils/meta_pixel')

		assert.doesNotThrow(() => pixel.iniciar_pixel(CONFIG_PRENDIDA))
		assert.doesNotThrow(() => pixel.vista_de_producto({ id: 4321 }))
		assert.doesNotThrow(() => pixel.agregar_al_carrito({ id: 4321, pivot: { amount: 1, price: 100 } }, 100))
		assert.doesNotThrow(() => pixel.iniciar_compra(100))
		assert.doesNotThrow(() => pixel.compra(123, 100))
		assert.ok(llamadas.length > 0, 'fbq sí se llegó a invocar (si no, el test no prueba nada)')
	})
})

test('CA7: un sendBeacon que tira excepción no corta el flujo y fbq igual se llama', async () => {
	await con_navegador({ beacon_tira: true }, async ({ llamadas }) => {
		const pixel = cargar_modulo('utils/meta_pixel')
		pixel.iniciar_pixel(CONFIG_PRENDIDA)
		llamadas.length = 0

		assert.doesNotThrow(() => pixel.agregar_al_carrito({ id: 4321, pivot: { amount: 1, price: 100 } }, 100))
		assert.doesNotThrow(() => pixel.iniciar_compra(100))

		assert.equal(eventos_de(llamadas).length, 2, 'el píxel del navegador no depende del relé')
	})
})
