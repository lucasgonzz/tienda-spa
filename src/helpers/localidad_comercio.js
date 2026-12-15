/**
 * Localidad del comercio para las descripciones SEO (misión tienda-seo-ia, D10).
 *
 * Es la MISMA regla que usa tienda-api en el HTML del servidor (SeoContexto::localidad()), para que
 * lo que lee Google en el HTML inicial y lo que pisa vue-meta en el DOM renderizado digan lo mismo:
 *   - la localidad es la ciudad de la sucursal principal (`default_address` = 1, o la primera si
 *     ninguna lo es);
 *   - si la provincia no está vacía y es distinta de la ciudad (sin distinguir mayúsculas), queda
 *     "Ciudad, Provincia";
 *   - sin ciudad no hay localidad (la provincia sola no ubica al comercio).
 *
 * @param {object|null|undefined} commerce Comercio con `addresses` (lo trae GET /api/commerce/{id}).
 * @returns {string} La localidad, o '' si no se puede determinar. Nunca lanza.
 */
export function localidad_del_comercio(commerce) {
	// Sin comercio o sin sucursales no hay de dónde sacar la localidad.
	if (!commerce || !Array.isArray(commerce.addresses) || commerce.addresses.length === 0) {
		return ''
	}
	// Sucursal principal: la marcada como predeterminada (1, '1' o true) o, si no hay, la primera.
	let principal = commerce.addresses.find(function (address) {
		return address && (address.default_address === 1 || address.default_address === '1' || address.default_address === true)
	})
	if (!principal) {
		principal = commerce.addresses[0]
	}
	if (!principal) {
		return ''
	}
	// Ciudad y provincia sin espacios sobrantes (pueden venir null o vacías).
	let ciudad = typeof principal.city === 'string' ? principal.city.trim() : ''
	let provincia = typeof principal.province === 'string' ? principal.province.trim() : ''
	// La provincia sola no ubica: sin ciudad no hay localidad.
	if (ciudad === '') {
		return ''
	}
	// Provincia distinta de la ciudad (sin distinguir mayúsculas): "Ciudad, Provincia".
	if (provincia !== '' && provincia.toLowerCase() !== ciudad.toLowerCase()) {
		return ciudad + ', ' + provincia
	}
	return ciudad
}
