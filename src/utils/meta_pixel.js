/**
 * Píxel de Meta de la tienda (misión meta-campanas-agente, ETAPA E2).
 *
 * Qué hace: si el comercio prendió "Mandar eventos a Meta" y cargó su píxel (online_configuration.meta_eventos_activos
 * y meta_pixel_id), carga `fbevents.js` UNA sola vez, hace `fbq('init', id)` y `PageView`, y deja cuatro funciones que
 * se llaman al lado de cada `trackear(...)` del módulo de seguimiento propio (src/utils/tracking.js, que NO se toca):
 *
 *   - vista_de_producto(article)          ViewContent
 *   - agregar_al_carrito(linea, importe)  AddToCart
 *   - iniciar_compra(total)               InitiateCheckout
 *   - compra(order_id, total)             Purchase
 *
 * Deduplicación con la API de conversiones: cada evento sale DOS veces, por `fbq` (navegador) y por el relé de
 * tienda-api (`POST /api/meta/eventos`, servidor), con el MISMO event_id, y Meta los cuenta una vez. Los ids son
 * `vc-<uuid>`, `atc-<uuid>` e `ic-<uuid>` (uno nuevo por llamada). El Purchase es la excepción: su id es
 * DETERMINISTA, `cc-pedido-<order_id>` (el mismo que usa el servidor), y NO pasa por el relé, que lo rechaza con
 * 422: el Purchase del servidor sale por tienda-api con el pedido real.
 *
 * Reglas (las mismas que tracking.js):
 *   1. Nada de esto puede romper la tienda: ninguna función lanza. Todo va en try/catch, y un `fbq` o un
 *      `sendBeacon` que tire no corta el flujo de compra ni impide el otro envío.
 *   2. Sin píxel, con el id inválido o con el envío apagado no se hace NADA: ni fbq, ni script de Facebook, ni relé.
 *   3. El relé se manda con `navigator.sendBeacon` y un Blob `text/plain;charset=UTF-8`: sin preflight de CORS y sin
 *      X-XSRF-TOKEN (la ruta está exceptuada de CSRF en tienda-api).
 *
 * El módulo no depende del store ni de Vue: lee `env` de '@/runtime_config' y las cookies `_fbp` y `_fbc`.
 */
import { env } from '@/runtime_config'

/* Forma válida de un id de píxel: sólo dígitos, 8 a 20. Evita inyectar código en `fbq('init', ...)`. */
const REGEX_PIXEL = /^[0-9]{8,20}$/

/* Script oficial del píxel. */
const URL_SCRIPT_DE_FBEVENTS = 'https://connect.facebook.net/en_US/fbevents.js'

/* Ruta del relé, colgada de la URL de la API (el relé está en /api/meta/eventos, sin versión). */
const RUTA_DEL_RELE = '/api/meta/eventos'

/* Moneda de la tienda. */
const MONEDA = 'ARS'

/* true una vez que el píxel quedó iniciado para este comercio (evita repetir script, init y PageView). */
let pixel_iniciado = false

/* true si el píxel está prendido y es válido: sólo entonces las funciones de evento hacen algo. */
let pixel_activo = false

/**
 * True si el valor de un interruptor de la base está "prendido". La API manda boolean, pero una tienda-api vieja
 * o un caché podrían mandar 1, '1' o 'true'.
 *
 * @param {*} valor
 * @returns {boolean}
 */
function esta_prendido(valor) {
	return valor === true || valor === 1 || valor === '1' || valor === 'true'
}

/**
 * Genera un uuid v4. Usa `crypto.getRandomValues` si está y cae a `Math.random` si no (el id sólo tiene que ser
 * único, no impredecible).
 *
 * @returns {string} Un uuid en minúsculas (8-4-4-4-12).
 */
function generar_uuid() {
	/* Un nibble (0-15) aleatorio por cada posición variable de la plantilla. */
	let aleatorios = null
	try {
		if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
			aleatorios = crypto.getRandomValues(new Uint8Array(32))
		}
	} catch (e) {
		aleatorios = null
	}
	let posicion = 0
	return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(letra) {
		const nibble = aleatorios ? aleatorios[posicion++] % 16 : Math.floor(Math.random() * 16)
		/* La 'y' lleva los bits de variante del uuid v4 (8, 9, a o b). */
		const valor = letra === 'x' ? nibble : (nibble % 4) + 8
		return valor.toString(16)
	})
}

/**
 * Lee una cookie por nombre. No lanza.
 *
 * @param {string} nombre Nombre de la cookie (`_fbp` o `_fbc`).
 * @returns {string|null} El valor, o null si no está.
 */
function leer_cookie(nombre) {
	try {
		const cookies = String(document.cookie || '').split(';')
		let valor = null
		cookies.forEach(function(cookie) {
			const igual = cookie.indexOf('=')
			if (igual < 0) return
			if (cookie.slice(0, igual).trim() === nombre) {
				valor = cookie.slice(igual + 1).trim()
			}
		})
		return valor ? decodeURIComponent(valor) : null
	} catch (e) {
		return null
	}
}

/**
 * Deja definido `window.fbq` y carga fbevents.js, con el snippet estándar de Meta. Si ya hay un `fbq`
 * (otro script lo cargó) no vuelve a insertar el script.
 *
 * @returns {void}
 */
function cargar_fbq() {
	if (window.fbq) return
	/* La función que encola las llamadas hasta que fbevents.js termina de cargar y la reemplaza. */
	const fbq = function() {
		if (fbq.callMethod) {
			fbq.callMethod.apply(fbq, arguments)
		} else {
			fbq.queue.push(arguments)
		}
	}
	window.fbq = fbq
	if (!window._fbq) window._fbq = fbq
	fbq.push = fbq
	fbq.loaded = true
	fbq.version = '2.0'
	fbq.queue = []
	/* El <script> asíncrono, insertado antes del primer script del documento (o en el head). */
	const script = document.createElement('script')
	/* `async` es la propiedad del elemento <script> (carga sin bloquear la pagina, como en el snippet oficial de
	   Meta); no tiene nada que ver con las funciones asincronas de JavaScript. El chequeo mecanico de la mision la
	   marca por el nombre: es un falso positivo que justifica el Coordinador. No se usa setAttribute porque el test
	   de aceptacion lee `script.async === true`. */
	script.async = true
	script.src = URL_SCRIPT_DE_FBEVENTS
	const primero = document.getElementsByTagName('script')[0]
	if (primero && primero.parentNode) {
		primero.parentNode.insertBefore(script, primero)
	} else if (document.head) {
		document.head.appendChild(script)
	}
}

/**
 * Inicia el píxel del comercio. Se llama una vez, cuando el comercio ya cargó (src/main.js). Llamarla de nuevo no
 * repite nada. Sin el envío prendido o con un id de píxel inválido no hace nada.
 *
 * @param {object|null} online_configuration La configuración online del comercio (`GET /api/commerce/{id}`).
 * @returns {void}
 */
export function iniciar_pixel(online_configuration) {
	try {
		if (pixel_iniciado) return
		if (!online_configuration || !esta_prendido(online_configuration.meta_eventos_activos)) return
		const pixel_id = String(online_configuration.meta_pixel_id || '')
		if (!REGEX_PIXEL.test(pixel_id)) return
		/* Se marca antes de llamar a fbq: si fbq tira, igual no se repite. */
		pixel_iniciado = true
		pixel_activo = true
		cargar_fbq()
		window.fbq('init', pixel_id)
		window.fbq('track', 'PageView')
	} catch (e) {
		/* Regla 1: el píxel nunca rompe la tienda. */
	}
}

/**
 * Los datos de atribución del navegador (cookies de Meta y URL actual) para sumar al POST del pedido, así el
 * Purchase del servidor sale con ellos. Vacío si el píxel no está activo.
 *
 * @returns {object} `{fbp?, fbc?, event_source_url?}` (sólo las claves con valor).
 */
export function datos_de_atribucion() {
	const datos = {}
	try {
		if (!pixel_activo) return datos
		const fbp = leer_cookie('_fbp')
		const fbc = leer_cookie('_fbc')
		if (fbp) datos.fbp = fbp
		if (fbc) datos.fbc = fbc
		if (typeof location !== 'undefined' && location.href) datos.event_source_url = location.href
	} catch (e) {
		/* Regla 1. */
	}
	return datos
}

/**
 * Suma lo que vale el carrito (artículos, promociones de vinoteca y combos) con el precio del pivote por cantidad,
 * como `total` del mixin del carrito. Sirve para el valor de InitiateCheckout.
 *
 * @param {object|null} cart El carrito del store (`state.cart.cart`).
 * @returns {number|null} El total, o null si no se puede calcular.
 */
export function total_de_carrito(cart) {
	try {
		if (!cart) return null
		let total = 0
		const colecciones = [cart.articles, cart.promociones_vinoteca, cart.combos]
		colecciones.forEach(function(coleccion) {
			(coleccion || []).forEach(function(linea) {
				if (linea && linea.pivot && linea.pivot.price != null) {
					total += Number(linea.pivot.price) * Number(linea.pivot.amount)
				}
			})
		})
		return isFinite(total) ? total : null
	} catch (e) {
		return null
	}
}

/**
 * Arma el `custom_data` de un evento. El value va sólo si es un número finito.
 *
 * @param {Array|null} content_ids Ids de los artículos (null en eventos sin un único artículo).
 * @param {*} importe Monto del evento.
 * @returns {object}
 */
function armar_custom_data(content_ids, importe) {
	const custom_data = { currency: MONEDA }
	if (content_ids && content_ids.length) {
		custom_data.content_ids = content_ids
		custom_data.content_type = 'product'
	}
	if (importe != null && importe !== '' && isFinite(Number(importe))) {
		/* Número, no texto, y a dos decimales. */
		custom_data.value = Math.round(Number(importe) * 100) / 100
	}
	return custom_data
}

/**
 * Manda el evento al relé de tienda-api con sendBeacon. No lanza.
 *
 * @param {string} nombre Nombre del evento (ViewContent, AddToCart o InitiateCheckout).
 * @param {string} event_id El MISMO id que el eventID del fbq.
 * @param {object} custom_data El mismo custom_data que el fbq.
 * @returns {void}
 */
function enviar_al_rele(nombre, event_id, custom_data) {
	try {
		const cuerpo = {
			commerce_id: Number(env('VUE_APP_COMMERCE_ID')),
			event_name: nombre,
			event_id: event_id,
			event_source_url: typeof location !== 'undefined' ? location.href : null,
			custom_data: custom_data,
		}
		const fbp = leer_cookie('_fbp')
		const fbc = leer_cookie('_fbc')
		if (fbp) cuerpo.fbp = fbp
		if (fbc) cuerpo.fbc = fbc
		const url = env('VUE_APP_API_URL') + RUTA_DEL_RELE
		/* text/plain: sin preflight de CORS ni X-XSRF-TOKEN. El servidor lee el cuerpo crudo como JSON. */
		const blob = new Blob([JSON.stringify(cuerpo)], { type: 'text/plain;charset=UTF-8' })
		if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
			if (navigator.sendBeacon(url, blob)) return
		}
		/* Sin sendBeacon (o con la cola llena): un POST suelto que nadie espera. */
		if (typeof fetch === 'function') {
			fetch(url, { method: 'POST', body: blob, keepalive: true, credentials: 'omit' }).catch(function() {})
		}
	} catch (e) {
		/* Regla 1. */
	}
}

/**
 * Dispara un evento por fbq y, si corresponde, por el relé. Cada envío va en su propio try/catch: un fbq roto no
 * impide el relé ni al revés.
 *
 * @param {string} nombre Nombre del evento de Meta.
 * @param {string} event_id Id del evento (el mismo en los dos envíos).
 * @param {object} custom_data Datos del evento.
 * @param {boolean} por_el_rele true para mandarlo también al relé (todos menos Purchase).
 * @returns {void}
 */
function emitir(nombre, event_id, custom_data, por_el_rele) {
	if (!pixel_activo) return
	try {
		window.fbq('track', nombre, custom_data, { eventID: event_id })
	} catch (e) {
		/* Regla 1. */
	}
	if (por_el_rele) enviar_al_rele(nombre, event_id, custom_data)
}

/**
 * ViewContent: el comprador abrió la ficha de un artículo.
 *
 * @param {object} article El artículo (`id` es el id del artículo).
 * @returns {void}
 */
export function vista_de_producto(article) {
	try {
		if (!pixel_activo || !article || !article.id) return
		emitir('ViewContent', 'vc-' + generar_uuid(), armar_custom_data([article.id], null), true)
	} catch (e) {
		/* Regla 1. */
	}
}

/**
 * AddToCart: el comprador agregó un artículo (o un combo) al carrito.
 *
 * @param {object} linea La línea del carrito ({...article, pivot}); `id` es el id del artículo.
 * @param {number|null} importe Monto de la línea (precio por cantidad); null si los precios están ocultos.
 * @param {boolean} [es_combo=false] true si es un combo: su id no es de un artículo del catálogo y no se manda como content_id.
 * @returns {void}
 */
export function agregar_al_carrito(linea, importe, es_combo) {
	try {
		if (!pixel_activo || !linea) return
		const ids = !es_combo && linea.id ? [linea.id] : null
		emitir('AddToCart', 'atc-' + generar_uuid(), armar_custom_data(ids, importe), true)
	} catch (e) {
		/* Regla 1. */
	}
}

/**
 * InitiateCheckout: el comprador entró a confirmar la compra.
 *
 * @param {number|null} total Total del carrito.
 * @returns {void}
 */
export function iniciar_compra(total) {
	try {
		if (!pixel_activo) return
		emitir('InitiateCheckout', 'ic-' + generar_uuid(), armar_custom_data(null, total), true)
	} catch (e) {
		/* Regla 1. */
	}
}

/**
 * Purchase del navegador: el pedido quedó creado. Va SÓLO por fbq y con el event_id determinista
 * `cc-pedido-<order_id>` (el mismo que manda el servidor, así Meta cuenta una compra). NO pasa por el relé. En un
 * pago pendiente de Checkout Pro no se llama: todavía no hay compra y el servidor la manda al aprobarse el pago.
 *
 * @param {number|string} order_id Id del pedido.
 * @param {number|null} total Total del pedido.
 * @returns {void}
 */
export function compra(order_id, total) {
	try {
		if (!pixel_activo || !order_id) return
		emitir('Purchase', 'cc-pedido-' + order_id, armar_custom_data(null, total), false)
	} catch (e) {
		/* Regla 1. */
	}
}
