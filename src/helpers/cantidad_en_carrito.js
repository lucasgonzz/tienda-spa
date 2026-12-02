/**
 * Helpers puros del control de cantidad (+ y −) de cada línea del carrito
 * (misión truvari-carrito-cantidades-t190, ticket 190).
 *
 * Sin Vue ni store: reciben la línea del carrito, la configuración online y los flags, y devuelven datos.
 * El tope de stock es el espejo JS de `CartStockNoticeHelper::tope_de_linea` de tienda-api, porque fuera del
 * modo "consultas de stock" el servidor NO valida el tope al cambiar la cantidad: lo pone la interfaz, igual
 * que al agregar desde la tarjeta (`helpers/compra_desde_tarjeta.js`).
 */
import { tiene_faltante } from '@/helpers/ajuste_de_carrito'
import { variante_de_linea } from '@/helpers/consultas_de_stock'
import { tope_de_stock_del_combo } from '@/helpers/combo'

/**
 * Normaliza un tope numérico: entero hacia abajo y nunca negativo.
 *
 * @param {*} valor stock tal como llega de la API
 * @returns {number}
 */
function tope_entero(valor) {
	let numero = Number(valor)
	if (!isFinite(numero)) {
		return 0
	}
	return Math.max(0, Math.floor(numero))
}

/**
 * Tipo de la línea del carrito, el mismo criterio con el que el servidor ubica el pivote.
 *
 * @param {object} linea renglón del carrito
 * @returns {string} 'combo' | 'promocion_vinoteca' | 'articulo'
 */
export function tipo_de_linea(linea) {
	if (linea && linea.is_combo) {
		return 'combo'
	}
	if (linea && linea.is_promocion_vinoteca) {
		return 'promocion_vinoteca'
	}
	return 'articulo'
}

/**
 * Máximo de unidades que se pueden tener de la línea, o null si no hay tope.
 *
 * Reglas (las de `tope_de_linea` de tienda-api):
 *  - `ignorar_stock` prendido: sin tope.
 *  - Combo: su `stock_disponible` (helper de combos). Promo de vinoteca: su `stock`.
 *  - Artículo sin variante pero con variantes disponibles: sin tope (no se sabe de cuál).
 *  - Disponible = stock de la variante del renglón o, sin variante, el del artículo.
 *  - Disponible null: 0 sólo para un artículo sin variante con `stock_null_equal_0`; si no, sin tope.
 *  - Con consultas de stock activas y disponible 0: sin tope (el renglón se consulta).
 *
 * @param {object} linea renglón del carrito
 * @param {object} config `online_configuration` del comercio (usa ignorar_stock y stock_null_equal_0)
 * @param {boolean} consultas_activas el comercio tiene las consultas de stock activas
 * @returns {number|null}
 */
export function tope_de_linea(linea, config, consultas_activas) {
	config = config || {}
	if (Number(config.ignorar_stock) === 1 || config.ignorar_stock === true) {
		return null
	}
	let tipo = tipo_de_linea(linea)
	if (tipo === 'combo') {
		return tope_de_stock_del_combo(linea, false)
	}
	if (tipo === 'promocion_vinoteca') {
		if (linea.stock === null || linea.stock === undefined) {
			return null
		}
		return tope_entero(linea.stock)
	}

	let variante = variante_de_linea(linea)
	if (!variante && Array.isArray(linea.article_variants) && linea.article_variants.length) {
		return null
	}
	let disponible = variante ? variante.stock : linea.stock
	if (disponible === null || disponible === undefined || disponible === '') {
		return !variante && Number(config.stock_null_equal_0) === 1 ? 0 : null
	}
	if (consultas_activas && Number(disponible) === 0) {
		return null
	}
	return tope_entero(disponible)
}

/**
 * Estado de los botones de la línea.
 *
 * @param {object} linea renglón del carrito
 * @param {number|null} tope resultado de `tope_de_linea`
 * @param {boolean} pausado el precio de la línea está pausado (no se vende a precio pausado)
 * @returns {{mostrar: boolean, cantidad: number, puede_restar: boolean, puede_sumar: boolean, en_tope: boolean}}
 */
export function estado_del_control(linea, tope, pausado) {
	let cantidad = Number(linea && linea.pivot ? linea.pivot.amount : (linea ? linea.amount : 0))
	if (!isFinite(cantidad)) {
		cantidad = 0
	}
	// Un renglón con 0 y faltante espera stock: lo maneja la casilla "Completar…", no el stepper.
	let esperando_stock = cantidad <= 0 && tiene_faltante(linea)
	return {
		mostrar: !esperando_stock && !pausado,
		cantidad: cantidad,
		puede_restar: cantidad > 1,
		puede_sumar: tope === null || tope === undefined || cantidad < tope,
		en_tope: tope !== null && tope !== undefined && tope > 0 && cantidad >= tope,
	}
}

/**
 * Cantidad que queda después de sumar o restar, o null si no corresponde (baja de 1 o pasa el tope).
 *
 * @param {number} cantidad cantidad actual
 * @param {number} delta +1 o -1
 * @param {number|null} tope máximo o null
 * @returns {number|null}
 */
export function siguiente_cantidad(cantidad, delta, tope) {
	let nueva = Math.floor(Number(cantidad)) + delta
	if (!isFinite(nueva) || nueva < 1) {
		return null
	}
	if (tope !== null && tope !== undefined && nueva > tope) {
		return null
	}
	return nueva
}
