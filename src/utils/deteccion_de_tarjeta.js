/**
 * Detección del tipo de tarjeta (crédito, débito, prepaga) y de las cuotas que el proveedor ofrece, para el método
 * «Tarjeta» unificado.
 *
 * Todo se consulta con el SDK de Mercado Pago a partir del BIN (primeros 8 dígitos) que avisa el Brick. El BIN vive
 * sólo en la memoria del componente que lo recibe: acá se usa como argumento y no se guarda en ningún lado, ni se
 * manda al servidor de la tienda.
 */

// Tipo que habilita pagar en cuotas.
export const TIPO_CREDITO = 'credit_card'

/**
 * Si el BIN está completo (exactamente 8 dígitos). Con menos no hay detección posible.
 *
 * @param {*} bin Lo que avisó el Brick.
 * @returns {boolean}
 */
export function es_bin_completo(bin) {
	return /^\d{8}$/.test(String(bin === null || bin === undefined ? '' : bin))
}

/**
 * Pregunta al proveedor de qué tipo es la tarjeta del BIN.
 *
 * @param {object} mp Instancia del SDK de Mercado Pago.
 * @param {string} bin BIN de 8 dígitos.
 * @returns {Promise<string|null>} El tipo (`credit_card`, `debit_card`, `prepaid_card`...) o null si no se reconoce, si
 *   los resultados se contradicen o si el proveedor falla.
 */
export function tipo_de_tarjeta(mp, bin) {
	return Promise.resolve()
	.then(function() {
		return mp.getPaymentMethods({ bin: bin })
	})
	.then(function(respuesta) {
		let resultados = respuesta && Array.isArray(respuesta.results) ? respuesta.results : []
		let tipos = resultados.map(r => r && r.payment_type_id).filter(Boolean)
		// Un BIN que el proveedor asocia a más de un tipo es ambiguo: se trata como no detectado.
		if (!tipos.length || tipos.some(t => t !== tipos[0])) {
			return null
		}
		return tipos[0]
	})
	.catch(function() {
		return null
	})
}

/**
 * Si la tasa del proveedor es un 0 explícito: null, vacío, booleano o ausente no es «sin interés».
 *
 * @param {*} tasa
 * @returns {boolean}
 */
function es_tasa_cero(tasa) {
	return typeof tasa === 'number' ? tasa === 0 : typeof tasa === 'string' && tasa.trim() !== '' && Number(tasa) === 0
}

/**
 * Si el proveedor ofrece esa cantidad de cuotas, sin interés para el comprador, para el monto y el BIN.
 *
 * @param {object} mp Instancia del SDK de Mercado Pago.
 * @param {string} bin BIN de 8 dígitos.
 * @param {object} opcion Opción del servidor: {cuotas, valor_cuota, total}.
 * @returns {Promise<boolean>} false ante cualquier falla (la opción no se ofrece).
 */
function proveedor_ofrece(mp, bin, opcion) {
	return Promise.resolve()
	.then(function() {
		return mp.getInstallments({ amount: String(Number(opcion.total)), bin: bin })
	})
	.then(function(respuesta) {
		let planes = Array.isArray(respuesta) ? respuesta : []
		return planes.some(function(plan) {
			// Un plan de otro tipo (débito, prepaga) nunca habilita cuotas.
			if (!plan || (plan.payment_type_id && plan.payment_type_id !== TIPO_CREDITO)) {
				return false
			}
			return (plan.payer_costs || []).some(function(costo) {
				// El recargo ya lo puso el servidor: una cuota con interés del proveedor se descarta.
				return Number(costo.installments) === opcion.cuotas && es_tasa_cero(costo.installment_rate)
			})
		})
	})
	.catch(function() {
		return false
	})
}

/**
 * Cantidades de cuotas (mayores a 1) que se pueden ofrecer: la intersección entre las opciones del servidor y lo que
 * el proveedor ofrece para el monto de CADA opción. Un pago siempre se puede y no se incluye en el resultado.
 *
 * @param {object} mp Instancia del SDK de Mercado Pago.
 * @param {string} bin BIN de 8 dígitos.
 * @param {Array} opciones Opciones del servidor: [{cuotas, valor_cuota, total}].
 * @returns {Promise<Array<number>>}
 */
export function cuotas_ofrecidas_por_el_proveedor(mp, bin, opciones) {
	return Promise.all(opciones.map(function(opcion) {
		return proveedor_ofrece(mp, bin, opcion)
	}))
	.then(function(ofrece) {
		return opciones.filter((o, i) => o.cuotas > 1 && ofrece[i]).map(o => o.cuotas)
	})
}
