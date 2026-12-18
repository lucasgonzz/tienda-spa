/**
 * Textos legales de la tienda (términos, privacidad, devoluciones).
 *
 * El texto lo arma tienda-api (`GET /api/legal-documents/{commerce_id}`) con los datos reales del
 * comercio; este helper lo pide, valida su forma y, si la API es vieja o falla, arma un documento
 * mínimo para que la página nunca quede en blanco ni muestre datos de terceros.
 */

/**
 * Slugs de los documentos legales, en el orden en que se enlazan entre sí.
 * @type {string[]}
 */
export const LEGAL_SLUGS = ['terminos-y-condiciones', 'politica-de-privacidad', 'politica-de-devoluciones']

/**
 * Título de cada documento (iguales a los que manda la API).
 * @type {Object<string, string>}
 */
export const LEGAL_TITLES = {
	'terminos-y-condiciones': 'Términos y condiciones',
	'politica-de-privacidad': 'Política de privacidad',
	'politica-de-devoluciones': 'Política de devoluciones y cambios',
}

/**
 * Indica si un valor es un string con texto (no vacío ni sólo espacios).
 * @param {*} value Valor a revisar.
 * @returns {boolean}
 */
function is_text(value) {
	return typeof value == 'string' && value.trim() !== ''
}

/**
 * Se queda sólo con los elementos string de una lista.
 * @param {Array} list Lista recibida de la API.
 * @returns {string[]}
 */
function only_strings(list) {
	return list.filter(function (element) {
		return typeof element == 'string'
	})
}

/**
 * Valida una sección: necesita título y `paragraphs`/`items` como listas.
 * @param {*} section Sección recibida de la API.
 * @returns {Object|null} Sección limpia, o null si es inválida.
 */
function normalize_section(section) {
	if (!section || typeof section != 'object') return null
	if (!is_text(section.title)) return null
	if (!Array.isArray(section.paragraphs) || !Array.isArray(section.items)) return null
	return {
		id: typeof section.id == 'string' ? section.id : '',
		title: section.title,
		paragraphs: only_strings(section.paragraphs),
		items: only_strings(section.items),
	}
}

/**
 * Valida un documento del contrato: título obligatorio y secciones válidas (descarta las inválidas).
 * @param {*} doc Documento recibido de la API.
 * @returns {Object|null} Documento limpio, o null si no tiene título.
 */
export function normalize_document(doc) {
	if (!doc || typeof doc != 'object') return null
	if (!is_text(doc.title)) return null
	let sections = []
	if (Array.isArray(doc.sections)) {
		doc.sections.forEach(function (raw_section) {
			let section = normalize_section(raw_section)
			if (section) sections.push(section)
		})
	}
	return {
		slug: typeof doc.slug == 'string' ? doc.slug : '',
		title: doc.title,
		summary: typeof doc.summary == 'string' ? doc.summary : '',
		updated_at: typeof doc.updated_at == 'string' ? doc.updated_at : '',
		updated_label: typeof doc.updated_label == 'string' ? doc.updated_label : '',
		sections: sections,
	}
}

/**
 * Valida la respuesta completa de la API. Tolera claves extra y otra `version`.
 * @param {*} data Cuerpo de la respuesta.
 * @returns {{commerce: Object, documents: Object}|null} Payload limpio, o null si no sirve.
 */
export function normalize_payload(data) {
	if (!data || typeof data != 'object') return null
	if (!data.documents || typeof data.documents != 'object') return null
	let documents = {}
	Object.keys(data.documents).forEach(function (slug) {
		let doc = normalize_document(data.documents[slug])
		if (doc) documents[slug] = doc
	})
	return {
		commerce: data.commerce && typeof data.commerce == 'object' ? data.commerce : {},
		documents: documents,
	}
}

/**
 * Pide los documentos legales a la API. Nunca rechaza: ante cualquier falla (API vieja, red, 429) devuelve null.
 * @param {{get: Function}} http Transporte HTTP (axios).
 * @param {string|number} commerce_id Id del comercio.
 * @returns {Promise<{commerce: Object, documents: Object}|null>}
 */
export function fetch_legal_documents(http, commerce_id) {
	return http.get('/api/legal-documents/' + commerce_id).then(function (response) {
		return normalize_payload(response.data)
	}).catch(function () {
		return null
	})
}

/**
 * Mail de contacto para el fallback: el del pie de la tienda si es válido, si no el del comercio.
 * @param {Object} commerce Comercio (con `online_configuration` opcional).
 * @returns {string} Mail válido o ''.
 */
function contact_email(commerce) {
	let safe_commerce = commerce || {}
	let configuration = safe_commerce.online_configuration || {}
	let is_valid = function (value) {
		return typeof value == 'string' && /^[a-z0-9.!$'*+_=-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value.trim())
	}
	if (is_valid(configuration.footer_contacto_email)) return configuration.footer_contacto_email.trim()
	return is_valid(safe_commerce.email) ? safe_commerce.email.trim() : ''
}

/**
 * Documento mínimo para cuando la API no está o no trae el documento pedido. No lleva ningún dato fiscal.
 * @param {string} slug Slug del documento.
 * @param {Object} commerce Comercio (para sacar el mail de contacto).
 * @returns {{slug: string, title: string, sections: Array}}
 */
export function fallback_document(slug, commerce) {
	let email = contact_email(commerce)
	let contact = email ? 'Escribinos a ' + email + ' y te lo enviamos.' : 'Escribinos desde la sección Contacto y te lo enviamos.'
	let sections = []
	if (slug == 'politica-de-devoluciones') {
		sections.push({
			id: 'arrepentimiento',
			title: 'Derecho de arrepentimiento',
			paragraphs: ['Podés arrepentirte de tu compra dentro de los 10 días corridos desde que recibiste el producto, sin costo y sin dar motivos (Ley 24.240, artículo 34). ' + contact],
			items: [],
		})
	}
	sections.push({
		id: 'texto-completo',
		title: 'Texto completo',
		paragraphs: ['No pudimos cargar el texto completo de esta página. ' + contact],
		items: [],
	})
	return {
		slug: slug,
		title: LEGAL_TITLES[slug] || '',
		sections: sections,
	}
}
