/*
 * Funciones puras de «Mis vehículos» (misión tienda-mis-vehiculos-y-equivalencias, 10/12/2026).
 *
 * Trabajan sobre la forma de vehículo que devuelve la API (E3 de tienda-api):
 *   {id, alias, brand_id, brand, model_id, model, version_id, version, year, plate, is_default, in_catalog, has_parts}
 * y sobre el «vehículo del filtro» del store `vehicle_compatibility` (marca, modelo, año y, si la hay, versión).
 * No tocan el store ni la red: así se pueden probar solas.
 */

/**
 * Texto con el que se nombra un vehículo al comprador: el alias si lo tiene; si no,
 * «Marca Modelo [Versión] [Año]».
 *
 * @param {object} vehicle Vehículo guardado.
 * @returns {string}
 */
export function vehicle_label(vehicle) {
	if (!vehicle) {
		return ''
	}
	/* El alias sólo cuenta si tiene letras: un alias de espacios se trata como vacío. */
	const alias = typeof vehicle.alias === 'string' ? vehicle.alias.trim() : ''
	if (alias) {
		return alias
	}
	return [vehicle.brand, vehicle.model, vehicle.version, vehicle.year]
		.filter(part => part !== null && part !== undefined && part !== '')
		.join(' ')
}

/**
 * Convierte un vehículo guardado en el objeto del filtro del catálogo, o null si no se puede
 * filtrar con él (sin modelo del catálogo o sin año: «No encuentro mi vehículo»).
 * Las claves son las de `normalize_vehicle`: 5, y 7 si tiene versión.
 *
 * @param {object|null} vehicle Vehículo guardado.
 * @returns {object|null}
 */
export function to_filter_vehicle(vehicle) {
	if (!vehicle || !vehicle.brand_id || !vehicle.model_id || !vehicle.year) {
		return null
	}
	const filter = {
		brand_id: vehicle.brand_id,
		brand: vehicle.brand,
		model_id: vehicle.model_id,
		model: vehicle.model,
		year: vehicle.year,
	}
	/* La versión viaja completa o no viaja. */
	if (vehicle.version_id && vehicle.version) {
		filter.version_id = vehicle.version_id
		filter.version = vehicle.version
	}
	return filter
}

/**
 * Dos vehículos son el mismo si coinciden en modelo, año y versión (null, 0 y ausente cuentan
 * como «sin versión»).
 *
 * @param {object|null} first Vehículo del filtro o guardado.
 * @param {object|null} second Vehículo del filtro o guardado.
 * @returns {boolean}
 */
export function same_vehicle(first, second) {
	if (!first || !second) {
		return false
	}
	return first.model_id === second.model_id
		&& first.year === second.year
		&& (first.version_id || null) === (second.version_id || null)
}

/**
 * Aviso para un vehículo que todavía no tiene repuestos cargados en la tienda.
 *
 * @param {object} vehicle Vehículo guardado.
 * @returns {string} El aviso, o '' si hay repuestos.
 */
export function parts_notice(vehicle) {
	return vehicle && vehicle.has_parts ? '' : 'Todavía no hay repuestos cargados para este vehículo'
}

/**
 * Texto de la marca de compatibilidad de un artículo con el vehículo activo.
 *
 * @param {boolean|null|undefined} match true compatible, false no figura, null sin dato.
 * @param {string} label Nombre del vehículo (ver `vehicle_label`).
 * @returns {string} El texto, o '' cuando no hay selección válida (match null).
 */
export function compatibility_text(match, label) {
	if (match === true) {
		return 'Compatible con tu ' + label
	}
	if (match === false) {
		return 'No figura como compatible con tu ' + label
	}
	return ''
}

/**
 * Texto de stock de un artículo equivalente en la ficha. Mismo criterio que la caja de compra
 * (`buy-box/Index.vue`): el comercio puede apagar el texto con
 * `online_configuration.mostrar_stock_disponible === false` (sin la clave se muestra), y un
 * artículo agotado no lleva texto (la tarjeta ya dice «Agotado»).
 *
 * @param {object} article Equivalente (`stock`, `article_variants`).
 * @param {object|null} commerce Comercio con su `online_configuration`.
 * @returns {string} «Stock disponible» o '' si no corresponde mostrarlo.
 */
export function equivalent_stock_text(article, commerce) {
	const config = commerce && commerce.online_configuration ? commerce.online_configuration : {}
	if (!article || config.mostrar_stock_disponible === false) {
		return ''
	}
	/* «Ignorar stock»: todo artículo se trata como siempre disponible. */
	if (config.ignorar_stock) {
		return 'Stock disponible'
	}
	const variants = article.article_variants || []
	if (variants.length) {
		return variants.some(variant => variant.stock === null || variant.stock > 0) ? 'Stock disponible' : ''
	}
	/* Con «stock null = 0», un stock sin cargar cuenta como agotado. */
	const null_is_zero = [true, 1, '1'].indexOf(config.stock_null_equal_0) !== -1
	if (article.stock === null || article.stock === undefined) {
		return null_is_zero ? '' : 'Stock disponible'
	}
	return article.stock > 0 ? 'Stock disponible' : ''
}
