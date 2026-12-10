/**
 * Qué descripción de un artículo se muestra en la tienda.
 *
 * El artículo puede traer dos fuentes de descripción:
 *   - `descriptions`: descripciones estructuradas (título + contenido), una relación.
 *   - `descripcion`: un texto suelto, columna `text` de la tabla `articles` (en el ERP es el
 *     campo "Descripción", la información complementaria del artículo).
 *
 * 🔴 En un ARTÍCULO el campo se llama `descripcion`, en español, y NO `description`: esa columna
 * no existe en `articles` (la crea `empresa-api`, que gobierna el esquema). Hasta el 23/9/2026 la
 * tienda leía `article.description`, que en un artículo siempre llegaba `undefined`, así que el
 * texto del campo Descripción nunca se mostró aunque el ERP lo tuviera cargado.
 *
 * 🔴 Pero una PROMOCIÓN (`PromocionVinoteca`, los "combos" de las vinotecas) llega por la misma
 * ruta como `article_to_show` (`ArticleController@show`) y su texto SÍ vive en `description`,
 * en inglés. Al cambiar `description` por `descripcion` sin mirar eso, las promociones perdieron
 * su descripción en la ficha (medido el 23/9/2026, antes de que llegara a ninguna tienda). Por
 * eso `description` sigue siendo el último respaldo: un artículo real no tiene esa propiedad, así
 * que no molesta. No sacarlo. (Los `Combo` del ERP no tienen descripción: no se ven afectados.)
 *
 * 🔴 Regla (pedido de Lucas, 23/9/2026): si el artículo tiene descripciones estructuradas se
 * muestran SOLO esas; el texto suelto queda como respaldo únicamente cuando no hay ninguna.
 * Antes se dibujaban las dos juntas y esa regla estaba repetida en tres componentes
 * (`Description.vue`, `SaberDelProducto.vue` y `views/Article.vue`): cualquier cambio tenía que
 * hacerse en los tres. Ahora los tres leen de acá, así no divergen -- por ejemplo, que el
 * resumen recortado muestre el texto suelto y la descripción completa no.
 */

/**
 * Convierte cualquier valor en un texto sin espacios sobrantes; null/undefined dan ''.
 *
 * @param {*} value
 * @returns {string}
 */
function texto_limpio(value) {
	if (value === null || value === undefined) {
		return ''
	}
	return String(value).trim()
}

/**
 * Si un HTML del editor tiene algo para mostrar: texto visible o una imagen segura (http/https
 * o relativa, y formatos de imagen incrustada aceptados por el editor). Un "vacío" del editor (`<p><br></p>`, espacios, `&nbsp;`) no cuenta.
 *
 * @param {*} html
 * @returns {boolean}
 */
export function html_tiene_contenido(html) {
	let texto = texto_limpio(html)
	if (!texto) {
		return false
	}
	if (/<img\b[^>]*\ssrc\s*=\s*["']?\s*(?:https?:|data:image\/(?:png|gif|jpeg);|[^\s"'>:]+(?=[\s"'>]))/i.test(texto)) {
		return true
	}
	texto = texto.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').replace(/<[^>]*>/g, '')
	return texto.replace(/&nbsp;|&#0*160;|&#x0*a0;|[\s ]/gi, '') !== ''
}

/**
 * Texto plano de un HTML del editor, con un salto de línea entre bloques. El resultado es TEXTO
 * (puede contener `<` o `&` literales): si se inserta con v-html hay que escaparlo antes.
 *
 * @param {*} html
 * @returns {string}
 */
export function html_a_texto(html) {
	let texto = texto_limpio(html)
		.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
		.replace(/<\s*br\s*\/?>|<\/?\s*(p|div|li|ul|ol|h[1-6]|tr|table|section|article|blockquote|header|footer|pre)\b[^>]*>/gi, '\n')
		.replace(/<[^>]*>/g, '')
	const entidades = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' }
	texto = texto.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(nbsp|lt|gt|quot|apos|amp));/gi, (match, hex, decimal, nombre) => {
		if (nombre) {
			return entidades[nombre.toLowerCase()]
		}
		const code = hex ? parseInt(hex, 16) : Number(decimal)
		return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
			? String.fromCodePoint(code)
			: '\uFFFD'
	})
	return texto
		.split('\n')
		.map(linea => linea.replace(/[ \t ]+/g, ' ').trim())
		.filter(linea => linea)
		.join('\n')
}

/**
 * Qué canal manda sobre la descripción del artículo.
 *
 *   - `description_html` (tienda-api nueva): string = ya resuelta (vacía = ocultar); null/ausente
 *     = respuesta legada o fila sin override, se resuelve con las columnas crudas.
 *   - Columnas crudas: `online_store_description` (Tienda online) gana sobre `general_description`
 *     (Categoría). Con origen 'manual' el vacío recurre a Categoría y nunca a las filas; en
 *     legado/'rows' un canal propio gana y, sin él, siguen las filas de siempre.
 *
 * @param {Object|null|undefined} article
 * @returns {{modo: string, html: string}} modo: 'html' | 'vacia' (ocultar) | 'filas' (como hoy)
 */
export function descripcion_del_canal(article) {
	if (!article) {
		return { modo: 'filas', html: '' }
	}
	if (typeof article.description_html === 'string') {
		return html_tiene_contenido(article.description_html)
			? { modo: 'html', html: article.description_html }
			: { modo: 'vacia', html: '' }
	}
	if (html_tiene_contenido(article.online_store_description)) {
		return { modo: 'html', html: String(article.online_store_description) }
	}
	if (article.general_description_source === 'manual') {
		return html_tiene_contenido(article.general_description)
			? { modo: 'html', html: String(article.general_description) }
			: { modo: 'vacia', html: '' }
	}
	return { modo: 'filas', html: '' }
}

/**
 * Devuelve lo que hay que mostrar como descripción del artículo.
 *
 * Una descripción estructurada cuenta si tiene título o contenido con texto: una fila vacía
 * (guardada sin completar) no es "tener descripción", y si contara taparía el texto de respaldo
 * y dejaría la ficha sin descripción.
 *
 * @param {Object|null|undefined} article Artículo tal como llega de la API.
 * @returns {{estructuradas: Array<Object>, texto: string, html: string}}
 *   `html`: HTML del canal nuevo (sanitizado por empresa-api); si hay, `estructuradas` y `texto` van vacíos.
 *   `estructuradas`: descripciones con título/contenido, en el orden en que llegaron.
 *   `texto`: el campo `descripcion` del artículo, solo si no hay estructuradas; si no, ''.
 */
export function descripciones_a_mostrar(article) {
	if (!article) {
		return { estructuradas: [], texto: '', html: '' }
	}

	/* HTML nuevo (o vacío explícito): las filas y el texto suelto no se mezclan. */
	let canal = descripcion_del_canal(article)
	if (canal.modo !== 'filas') {
		return { estructuradas: [], texto: '', html: canal.html }
	}

	let estructuradas = []
	if (Array.isArray(article.descriptions)) {
		article.descriptions.forEach(descripcion => {
			if (descripcion && (texto_limpio(descripcion.title) || texto_limpio(descripcion.content))) {
				estructuradas.push(descripcion)
			}
		})
	}

	if (estructuradas.length) {
		return { estructuradas: estructuradas, texto: '', html: '' }
	}

	/* `descripcion` (artículo) y, si no hay, `description` (promoción): ver el encabezado. */
	return { estructuradas: [], texto: texto_limpio(article.descripcion) || texto_limpio(article.description), html: '' }
}

/**
 * Si el artículo tiene algo para mostrar en su descripción (estructurada o de respaldo).
 *
 * @param {Object|null|undefined} article
 * @returns {boolean}
 */
export function tiene_descripcion(article) {
	let descripcion = descripciones_a_mostrar(article)
	return !!(descripcion.estructuradas.length || descripcion.texto || descripcion.html)
}
