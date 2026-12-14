import { marcar_intento_incierto, olvidar_intento } from '@/utils/brick_de_tarjeta'
import { consumir_token_captcha } from '@/store/cart'
import { capturar_checkout, captura_reset_checkout, checkout_vigente, cerrar_invitado_checkout } from '@/store/checkout_session'
import { trackear, TIPOS_EVENTO, enviar_cola } from '@/utils/tracking'
import { compra, datos_de_atribucion } from '@/utils/meta_pixel'
import { firma_de_lineas, lineas_del_carrito, articulos_no_disponibles, avisar_articulos_no_disponibles, carrito_sin_lineas, escapar_html, cuotas_ofrecidas, metodo_de_la_lista, cuota_elegida_efectiva } from '@/store/cart'
import { env } from '@/runtime_config'
import { direcciones_activas, zona_a_convenir, linea_de_direccion, codigo_postal_para_cotizar, mismo_codigo_postal } from '@/helpers/direcciones'
import { resolver_zona, carrito_tiene_combo } from '@/helpers/envio_zona_propia'
import { carrito_a_consultar, tiene_marca_consulta_stock } from '@/helpers/consultas_de_stock'
const pedidos_en_curso = new WeakSet()
export default {
	computed: {
		pedido_a_consultar() {
			return carrito_a_consultar(this.cart, this.$store.state.commerce.commerce)
		},
		/**
		 * Si la tienda tiene las direcciones de envío nuevas (misión formas-envio-direcciones-maps,
		 * 19/10/2026): el bloque "¿A dónde te lo enviamos?" con el buscador de Google y la lista de
		 * direcciones del comprador. Sin esto el checkout es exactamente el de antes. Ver
		 * `direcciones_activas` en helpers/direcciones.js.
		 *
		 * @returns {boolean}
		 */
		direcciones_de_envio_activas() {
			return direcciones_activas(this.$store.state.commerce.commerce)
		},
		/**
		 * La dirección de entrega elegida en el checkout (forma del contrato), o null.
		 *
		 * @returns {object|null}
		 */
		cart_direccion_envio() {
			return this.$store.state.cart.direccion_envio
		},
		/**
		 * Si la forma de envío propia elegida es "a convenir": no se cobra en la tienda, el costo lo
		 * coordina el vendedor después.
		 *
		 * @returns {boolean}
		 */
		zona_elegida_a_convenir() {
			return zona_a_convenir(this.cart_delivery_zone)
		},
		/**
		 * Unidades totales del carrito: la suma de las cantidades, no la cantidad de lineas.
		 *
		 * 🔴 Los `Number()` NO son decorativos. `amount` llega como STRING desde la API, asi que
		 * `0 + "1"` da `"01"` y de ahi en adelante cada vuelta CONCATENA en vez de sumar. Con 20
		 * productos en el carrito eso mostraba `013445254443565164166 unidades` en la barra de
		 * navegacion (medido el 29/8/2026 en tienda.comerciocity.store con el comprador
		 * renata.cabrera@gmail.com). El contador de productos distintos de abajo nunca se rompio
		 * porque usa `.length`.
		 *
		 * El patron correcto ya estaba en este mismo archivo, en `total()`:
		 * `Number(article.pivot.price) * Number(article.pivot.amount)`. Habia quedado sin aplicar
		 * justo aca.
		 *
		 * ⚠️ El `|| 0` tampoco sobra: `Number(undefined)` da NaN, y un solo renglon sin `amount`
		 * contagiaria el total entero a `NaN unidades`. Con la concatenacion vieja ese caso salia
		 * como `...undefined...`, o sea que ya estaba roto — pero NaN es una forma de fallar NUEVA
		 * que introduce este arreglo, y esta pantalla se filma para la demo comercial.
		 *
		 * @returns {number}
		 */
		cant_cart_items() {
			let cant_items = 0
			let cart = this.$store.state.cart.cart
			if (cart) {
				cart.articles.forEach(article => {
					cant_items += Number(article.amount) || 0
				})

				cart.promociones_vinoteca.forEach(promo => {
					cant_items += Number(promo.amount) || 0
				})

				/* Tercera coleccion del carrito. El `|| []` cubre el carrito que vino de una API
				   sin combos, donde la clave directamente no existe. */
				;(cart.combos || []).forEach(combo => {
					cant_items += Number(combo.amount) || 0
				})
			}
			return cant_items
		},
		/**
		 * Cantidad de líneas distintas en el carrito (artículos + promos vinoteca + combos).
		 * @returns {number}
		 */
		cart_unique_products_count() {
			let cart = this.$store.state.cart.cart
			if (!cart) {
				return 0
			}
			let count = 0
			if (cart.articles) {
				count += cart.articles.length
			}
			if (cart.promociones_vinoteca) {
				count += cart.promociones_vinoteca.length
			}
			if (cart.combos) {
				count += cart.combos.length
			}
			return count
		},
		/**
		 * Etiqueta singular/plural para productos distintos del resumen.
		 * @returns {string}
		 */
		cart_products_label() {
			return this.cart_unique_products_count === 1 ? 'producto' : 'productos'
		},
		/**
		 * Etiqueta singular/plural para unidades totales del resumen.
		 * @returns {string}
		 */
		cart_units_label() {
			return this.cant_cart_items === 1 ? 'unidad' : 'unidades'
		},
		loading_last_cart() {
			return this.$store.state.cart.loading_last_cart
		},
		articles() {
			let cart = this.$store.state.cart.cart
			if (cart) {
				return cart.articles
			}
			return []
		},
		promociones_vinoteca() {
			let cart = this.$store.state.cart.cart
			if (cart) {
				return cart.promociones_vinoteca
			}
			return []
		},
		/**
		 * Los combos del carrito. Devuelve [] cuando el carrito vino de una API que todavía no
		 * los conoce, así que quien lo consume puede hacer `v-for` sin preguntar.
		 *
		 * @returns {Array}
		 */
		cart_combos() {
			let cart = this.$store.state.cart.cart
			if (cart && cart.combos) {
				return cart.combos
			}
			return []
		},
		cart() {
			return this.$store.state.cart.cart
		},
		// cart_buyer() {
		// 	return this.$store.state.cart.buyer
		// },
		delivery_zones() {
			return this.$store.state.delivery_zones.models
		},
		deliver() {
			return this.$store.state.cart.cart.deliver
		},
		cart_payment_method: {
			get() {
				return this.$store.state.cart.payment_method
			},
			set(value) {
				this.$store.commit('cart/setPaymentMethod', value)
			}
		},
		/**
		 * La forma de pago elegida, con los datos de la LISTA de formas de pago de la tienda (la
		 * que trae `cuotas_disponibles`) y no los del carrito guardado. Ver metodo_de_la_lista().
		 *
		 * Los `cuotas_mp_*` llevan prefijo porque este mixin se mezcla en muchos componentes y un
		 * nombre repetido pisa a otro sin avisar.
		 *
		 * @returns {object|null}
		 */
		cuotas_mp_metodo() {
			return metodo_de_la_lista(this.cart_payment_method, this.$store.state.payment_methods.models)
		},
		/**
		 * Las cuotas que ofrece la forma de pago elegida: [{cantidad_cuotas, recargo}], o [] si no es
		 * de Mercado Pago, no tiene vinculo / cuotas cargadas en el ERP, o la API es vieja y no manda
		 * el campo. Con [] no hay selector y el checkout es el de siempre.
		 *
		 * @returns {Array}
		 */
		cuotas_mp_ofrecidas() {
			return cuotas_ofrecidas(this.cuotas_mp_metodo)
		},
		/**
		 * Lo elegido en el selector: null (no hay selector), 'contado' o la cantidad de cuotas.
		 *
		 * @returns {string|number|null}
		 */
		cuotas_mp_elegida() {
			return cuota_elegida_efectiva(this.$store.state.cart.cuotas_elegidas, this.cuotas_mp_ofrecidas)
		},
		cart_delivery_zone: {
			get() {
				return this.$store.state.cart.delivery_zone
			},
			set(value) {
				this.$store.commit('cart/setDeliveryZone', value)
			}
		},
		order() {
			return this.$store.state.orders.order
		},
		/**
		 * Total del carrito: valor del servidor si existe; si no, suma local por pivot (guest checkout).
		 */
		total() {
			let cart_total = this.$store.state.cart.cart.total
			if (cart_total != null && cart_total !== undefined) {
				/*
				 * 🔴 El Number() NO es decorativo, es el mismo bug que ya se pago en cant_cart_items.
				 * `carts.total` es decimal(20,2) y PDO lo devuelve como STRING ("10000.00"), asi que
				 * todo lo que sume sobre este valor CONCATENA en vez de sumar:
				 *
				 *   "10000.00" + 2000  ->  "10000.002000"   (el envio desaparece del total)
				 *   "10000.00" + 1000  ->  "10000.001000"   (el recargo desaparece, y su linea da $0)
				 *
				 * price() formatea eso como $10.000,00, o sea que la pantalla muestra un total menor
				 * que el que efectivamente cobra la API (OnlinePaymentHelper si suma bien). Se nota
				 * recien con el carrito YA GUARDADO: con el carrito local el total se calcula abajo
				 * con Number() y da bien, que es por lo que esto sobrevivio tanto.
				 *
				 * Las restas y multiplicaciones (descuentos, cupon) nunca se rompieron: `-` y `*`
				 * fuerzan el numero. Solo el `+` concatena.
				 */
				let numero = Number(cart_total)
				return isFinite(numero) ? numero : 0
			}
			// Calcular localmente para guest (cart no persistido aun)
			let total = 0
			let articles = this.$store.state.cart.cart.articles || []
			articles.forEach(function(article) {
				if (article.pivot && article.pivot.price != null && article.pivot.price !== undefined) {
					total += Number(article.pivot.price) * Number(article.pivot.amount)
				}
			})
			/*
			 * 🔴 Sin este forEach el total de un combo/promo vinoteca queda afuera de la cuenta:
			 * medido en produccion (truvaribebidas.com.ar, 14/9/2026) con un combo solo en el
			 * carrito el TOTAL daba "-" (price() de 0), y con un combo + un articulo normal daba
			 * solo el precio del articulo. Esta rama de `total()` nunca contemplo
			 * `promociones_vinoteca` desde que existe, mientras que sus hermanas de mas arriba
			 * en este mismo archivo -- `cant_cart_items()` y `cart_unique_products_count()` --
			 * ya suman/cuentan articles Y promociones_vinoteca por separado. Mismo patron que
			 * ellas, no una novedad.
			 */
			let promociones_vinoteca = this.$store.state.cart.cart.promociones_vinoteca || []
			promociones_vinoteca.forEach(function(promo) {
				if (promo.pivot && promo.pivot.price != null && promo.pivot.price !== undefined) {
					total += Number(promo.pivot.price) * Number(promo.pivot.amount)
				}
			})
			/*
			 * 🔴 Los combos son la TERCERA coleccion y van en la misma cuenta, con el mismo
			 * patron y el mismo guard de null. Sin este forEach se reproduce exactamente el bug
			 * del 14/9/2026 que arreglo el de arriba: el invitado con un combo solo en el
			 * carrito veria el total en "-", y con un combo mas un articulo veria solo el
			 * precio del articulo. El numero corto se propaga hasta la pantalla de confirmar
			 * compra, que es donde mas caro sale.
			 */
			let combos = this.$store.state.cart.cart.combos || []
			combos.forEach(function(combo) {
				if (combo.pivot && combo.pivot.price != null && combo.pivot.price !== undefined) {
					total += Number(combo.pivot.price) * Number(combo.pivot.amount)
				}
			})
			return total
		},
		/**
		 * Total del carrito con el recargo de precios de la tienda (`online_price_surchage`), o sea el «precio web»
		 * que el comprador vio en la ficha y que cobra el servidor (OnlinePaymentHelper::getArticlePrice).
		 * En un carrito local los artículos ya traen el recargo en el pivote y no se vuelve a sumar.
		 *
		 * `carts.total` NO lleva ese recargo (se suma recién al cobrar), y por eso el checkout mostraba 100.000 cuando
		 * se cobraban 105.000. Va sin redondear, igual que el servidor. Sin recargo configurado es igual a `total`.
		 * El carrito (/carrito) no usa este valor: se queda como estaba.
		 *
		 * @returns {number}
		 */
		total_web() {
			const cart = this.$store.state.cart.cart
			if (cart.precio_web_ajustado?.subtotal != null) {
				return Number(cart.precio_web_ajustado.subtotal)
			}
			let comercio = this.$store.state.commerce.commerce
			let configuracion = comercio && comercio.online_configuration
			let recargo = Number(configuracion && configuracion.online_price_surchage)
			if (!isFinite(recargo) || !recargo) {
				return this.total
			}
			let factor = 1 + recargo / 100
			/*
			 * Carrito con total del servidor (persistido, aunque pierda el id en un reintento): ni artículos,
			 * promos ni combos traen el recargo, y el servidor lo aplica a todos al cobrar.
			 */
			if (cart.total != null && cart.total !== undefined) {
				return this.total * factor
			}
			/*
			 * Carrito local: el pivote de cada artículo ya trae el recargo (articlePriceEfectivo al agregarlo), así
			 * que se suma tal cual. Combos y promos se guardan con precio crudo (final_price) y sí lo llevan acá.
			 */
			let suma_cruda = 0
			let sumar_crudo = function(linea) {
				if (linea.pivot && linea.pivot.price != null && linea.pivot.price !== undefined) {
					suma_cruda += Number(linea.pivot.price) * Number(linea.pivot.amount)
				}
			}
			;(cart.promociones_vinoteca || []).forEach(sumar_crudo)
			;(cart.combos || []).forEach(sumar_crudo)
			return (this.total - suma_cruda) + suma_cruda * factor
		},
		total_with_payment_method_discount() {
			if (this.cart_payment_method && this.cart_payment_method.discount) {
				return this.total_web - (this.total_web * this.cart_payment_method.discount / 100)
			}
			return this.total_web
		},
		total_with_payment_method_surchage() {
			if (this.cart_payment_method && this.cart_payment_method.surchage) {
				return this.total_web + (this.total_web * this.cart_payment_method.surchage / 100)
			}
			return this.total_web
		},
		total_with_payment_method() {
			if (this.cart_payment_method && this.cart_payment_method.discount) {
				return this.total_with_payment_method_discount
			}
			if (this.cart_payment_method && this.cart_payment_method.surchage) {
				return this.total_with_payment_method_surchage
			}
			return this.total_web
		},
		/**
		 * Estado del envío por correo (Zipnova) en el store: código postal, opciones cotizadas,
		 * opción elegida, sucursal y destino.
		 *
		 * @returns {object}
		 */
		envio() {
			return this.$store.state.cart.envio
		},
		/**
		 * La opción de Zipnova que el comprador eligió, buscada por su `key` entre las opciones
		 * cotizadas. Es null si no eligió o si la opción ya no está en la lista (se re-cotizó y
		 * desapareció): con eso la pantalla nunca muestra un precio que no esté en la cotización.
		 *
		 * @returns {object|null}
		 */
		cart_envio_opcion() {
			let envio = this.$store.state.cart.envio
			if (!envio || !envio.opcion_key) {
				return null
			}
			let opcion = envio.opciones.find(opcion => {
				return opcion.key == envio.opcion_key
			})
			return opcion ? opcion : null
		},
		/**
		 * Si el pedido va por correo (Zipnova): envío a domicilio y una opción de Zipnova elegida.
		 * Es lo que esconde el input de "Dirección" de una sola línea (la reemplaza el formulario
		 * completo de DireccionEnvio) y lo que decide qué se valida al confirmar.
		 *
		 * @returns {boolean}
		 */
		envio_zipnova_elegido() {
			return Number(this.cart.deliver) === 1 && !!this.cart_envio_opcion
		},
		/**
		 * Lo que cobra la forma de envío propia elegida, con la regla de envío gratis aplicada (misión
		 * truvari-carrito-entrega-pago, 26/11/2026): `{precio, gratis, motivo, a_convenir}`.
		 *
		 * Es el espejo JS de `EnvioZonaPropiaHelper::resolver()` de tienda-api. El subtotal que se compara con el
		 * mínimo es `total` (lo que valen las líneas, como `carts.total` en el servidor) y NO `total_web` ni el
		 * total con el medio de pago: pagar en efectivo con descuento no le saca el envío gratis a quien ya llegó.
		 * Contra una API vieja la zona no trae las claves nuevas y la regla da su `price`.
		 *
		 * @returns {object|null} null si no hay forma propia elegida
		 */
		envio_zona_resuelta() {
			if (!this.cart_delivery_zone) {
				return null
			}
			return resolver_zona(this.cart_delivery_zone, this.total, carrito_tiene_combo(this.cart))
		},
		/**
		 * Lo que suma el envío al total en PANTALLA: la zona propia del negocio o la opción de
		 * Zipnova (`precio`, que ya viene con la regla de envío gratis aplicada). Sin envío a
		 * domicilio, cero. Es un cálculo de pantalla: lo que se cobra lo resuelve la API con
		 * `carts.envio_precio` / la zona guardada, y sale del mismo dato.
		 *
		 * @returns {number}
		 */
		envio_precio_elegido() {
			if (Number(this.cart.deliver) !== 1) {
				return 0
			}
			if (this.cart_delivery_zone) {
				// El precio sale de la regla: "a convenir" no suma nada (19/10/2026; lo mismo hace la API en
				// OrderTotalsHelper y en la preferencia de Mercado Pago) y el envío gratis suma 0 (26/11/2026).
				let precio = Number(this.envio_zona_resuelta.precio)
				return isFinite(precio) ? precio : 0
			}
			if (this.cart_envio_opcion) {
				let precio = Number(this.cart_envio_opcion.precio)
				return isFinite(precio) ? precio : 0
			}
			return 0
		},
		/**
		 * Total con el envío. Hasta el 14/9/2026 hacía `Number(this.cart_delivery_zone.price)` sin
		 * guarda y reventaba con la zona en null (retiro por el local, o zona todavía sin elegir);
		 * Total.vue lo esquivaba con un cálculo propio. Ahora suma `envio_precio_elegido`, que ya
		 * contempla la zona, la opción de Zipnova y el caso sin envío.
		 *
		 * Hasta el 14/10/2026 sumaba sobre `total_with_cupon` (el total con medio de pago menos el
		 * cupón). La tienda ya no tiene cupones y sin cupón ese computed devolvía exactamente
		 * `total_with_payment_method`, así que la cuenta es la misma de siempre.
		 *
		 * @returns {number}
		 */
		total_with_deliver() {
			return this.total_with_payment_method + this.envio_precio_elegido
		},
		total_final() {
			return this.total_with_deliver
		},
		buyer_id() {
			return this.$store.state.cart.buyer_id
		},
		selected_buyer() {
			return this.$store.state.cart.selected_buyer
		},
		fecha_entrega() {
			return this.$store.state.cart.fecha_entrega
		},
		/**
		 * Direccion que el comprador tiene a la vista en el checkout y que acepta al
		 * confirmar. Es la unica fuente de verdad de la direccion del pedido: se manda
		 * explicita al backend (OrderController@get_address le da prioridad sobre
		 * cualquier direccion guardada del Buyer o del Client del ERP).
		 *
		 * Orden de resolucion, siguiendo lo que cada flujo muestra en pantalla:
		 *   0. Envio por correo (Zipnova) -> el destino del formulario de DireccionEnvio, en una
		 *      linea (mismo texto que arma EnvioDestinoHelper::como_texto en la API). Con las
		 *      direcciones nuevas el destino sale de la direccion elegida.
		 *   0b. Direcciones nuevas (`direcciones_de_envio_activas`) con envio a domicilio -> la
		 *      direccion elegida en "¿A dónde te lo enviamos?", en la misma linea que arma la API
		 *      con `envio_direccion` (ver `linea_de_direccion`). Los inputs de texto libre de abajo
		 *      no se muestran en ese caso.
		 *   1. Vendedor con cliente seleccionado -> el input de Addresses.vue, que edita
		 *      selected_buyer.comercio_city_client.address.
		 *   2. Comprador invitado -> el input "Direccion" de Buyer.vue (store cart.buyer.address).
		 *   3. Comprador logueado -> el input de Addresses.vue (user.address o
		 *      user.comercio_city_client.address).
		 *
		 * @returns {string|null}
		 */
		order_address() {
			// 0) Envio por correo: la direccion es el destino completo que el comprador cargo. Los
			// inputs de una sola linea de abajo estan ocultos en este caso, asi que no hay otra.
			if (this.envio_zipnova_elegido) {
				let texto = this.envio_destino_texto()
				if (texto) {
					return texto
				}
			}

			// 0b) Direcciones nuevas: la direccion elegida en el bloque del checkout.
			if (this.direcciones_de_envio_activas && Number(this.cart.deliver) === 1 && this.cart_direccion_envio) {
				let linea = linea_de_direccion(this.cart_direccion_envio)
				if (linea) {
					return linea
				}
			}

			// 1) Vendedor con un cliente seleccionado: gana siempre, porque cart.buyer
			// puede tener datos de una sesion anterior del mismo browser.
			if (this.selected_buyer && this.selected_buyer.comercio_city_client && this.selected_buyer.comercio_city_client.address) {
				let direccion = String(this.selected_buyer.comercio_city_client.address).trim()
				if (direccion) {
					return direccion
				}
			}

			// 2) Comprador invitado: lo que escribio en el input de Buyer.vue
			if (this.$store.state.cart.buyer && this.$store.state.cart.buyer.address) {
				let direccion = String(this.$store.state.cart.buyer.address).trim()
				if (direccion) {
					return direccion
				}
			}

			// 3) Comprador logueado: direccion propia o la del cliente del ERP asociado
			if (this.user) {
				if (this.user.address) {
					let direccion = String(this.user.address).trim()
					if (direccion) {
						return direccion
					}
				}
				if (this.user.comercio_city_client && this.user.comercio_city_client.address) {
					let direccion = String(this.user.comercio_city_client.address).trim()
					if (direccion) {
						return direccion
					}
				}
			}

			// Sin direccion (ej. retiro por local): valor valido, el pedido no lleva
			// direccion de envio.
			return null
		},
	},
	methods: {
		/**
		 * Un valor del destino de envío como texto recortado, o cadena vacía.
		 *
		 * @param {string} clave
		 * @returns {string}
		 */
		envio_destino_valor(clave) {
			let destino = this.$store.state.cart.envio.destino
			if (!destino || destino[clave] === undefined || destino[clave] === null) {
				return ''
			}
			return String(destino[clave]).trim()
		},
		/**
		 * El destino de Zipnova en una sola línea, para `orders.address` (el ERP viejo la muestra
		 * tal cual, y también va en los mails y el WhatsApp del pedido).
		 *
		 * 🔴 Es la réplica en JS de `EnvioDestinoHelper::como_texto()` de la API, y tiene que dar
		 * EXACTAMENTE el mismo texto: el servidor lo vuelve a armar desde `envio_destino` al crear
		 * el pedido, y si difieren el comprador vería una dirección en pantalla y otra en el mail.
		 * Formato: "{calle} {numero} {piso_depto}, {localidad}, {provincia} (CP {cp}) — {nombre}
		 * {apellido}, DNI {documento}, tel {telefono} ({referencia})".
		 *
		 * @returns {string}
		 */
		envio_destino_texto() {
			let direccion = (this.envio_destino_valor('calle') + ' ' + this.envio_destino_valor('numero') + ' ' + this.envio_destino_valor('piso_depto'))
				.trim()
				.replace(/\s+/g, ' ')

			let partes = []
			if (direccion !== '') {
				partes.push(direccion)
			}
			if (this.envio_destino_valor('localidad') !== '') {
				partes.push(this.envio_destino_valor('localidad'))
			}
			let provincia = this.envio_destino_valor('provincia')
			let cp = this.envio_destino_valor('codigo_postal')
			if (provincia !== '' || cp !== '') {
				partes.push((provincia + (cp !== '' ? ' (CP ' + cp + ')' : '')).trim())
			}

			let persona = (this.envio_destino_valor('nombre') + ' ' + this.envio_destino_valor('apellido')).trim()
			let datos = []
			if (persona !== '') {
				datos.push(persona)
			}
			if (this.envio_destino_valor('documento') !== '') {
				datos.push('DNI ' + this.envio_destino_valor('documento'))
			}
			if (this.envio_destino_valor('telefono') !== '') {
				datos.push('tel ' + this.envio_destino_valor('telefono'))
			}

			let texto = partes.join(', ')
			if (datos.length) {
				texto += (texto !== '' ? ' — ' : '') + datos.join(', ')
			}
			if (this.envio_destino_valor('referencia') !== '') {
				texto += ' (' + this.envio_destino_valor('referencia') + ')'
			}
			return texto
		},
		/**
		 * Etiquetas visibles de los campos del destino, por clave. Son las mismas que muestra
		 * DireccionEnvio.vue: el aviso de "te falta completar" tiene que decir lo que el
		 * comprador ve en la pantalla, no el nombre del campo en la base.
		 *
		 * @param {string} clave
		 * @returns {string}
		 */
		envio_destino_etiqueta(clave) {
			let etiquetas = {
				nombre: 'Nombre',
				apellido: 'Apellido',
				documento: 'DNI',
				email: 'Email',
				telefono: 'Teléfono',
				calle: 'Calle',
				numero: 'Número',
				piso_depto: 'Piso / Depto',
				localidad: 'Localidad',
				provincia: 'Provincia',
				codigo_postal: 'Código postal',
				referencia: 'Referencias',
				point_id: 'Sucursal de retiro',
			}
			return etiquetas[clave] ? etiquetas[clave] : clave
		},
		/**
		 * Claves del destino que faltan o son inválidas, con las mismas reglas que
		 * `EnvioDestinoHelper::faltantes()` de la API: nombre, DNI (7 a 11 dígitos), email válido,
		 * teléfono (8 dígitos o más), localidad, provincia y código postal siempre; calle y número
		 * solo a domicilio; sucursal elegida solo en retiro en sucursal.
		 *
		 * Se valida acá para no mandar un carrito que el servidor va a rechazar con 422, pero el
		 * servidor valida igual: esto es la primera línea, no la única.
		 *
		 * @returns {string[]} claves (ver envio_destino_etiqueta para el nombre visible)
		 */
		envio_destino_faltantes() {
			let faltan = []
			let opcion = this.cart_envio_opcion
			let es_punto_de_retiro = !!(opcion && opcion.es_punto_de_retiro)

			let obligatorios = ['nombre', 'documento', 'email', 'telefono', 'localidad', 'provincia', 'codigo_postal']
			if (!es_punto_de_retiro) {
				obligatorios.push('calle', 'numero')
			}
			obligatorios.forEach(clave => {
				if (this.envio_destino_valor(clave) === '') {
					faltan.push(clave)
				}
			})

			// Mismo recorte que hace el servidor al normalizar: espacios, puntos y guiones afuera,
			// así "30.111.222" vale acá igual que allá.
			let documento = this.envio_destino_valor('documento').replace(/[\s.\-]/g, '')
			if (documento !== '' && !/^\d{7,11}$/.test(documento)) {
				faltan.push('documento')
			}
			let email = this.envio_destino_valor('email')
			if (email !== '' && !this.isEmail(email)) {
				faltan.push('email')
			}
			let telefono = this.envio_destino_valor('telefono')
			if (telefono !== '' && telefono.replace(/\D/g, '').length < 8) {
				faltan.push('telefono')
			}
			if (es_punto_de_retiro && !this.$store.state.cart.envio.point_id) {
				faltan.push('point_id')
			}

			return faltan.filter((clave, index) => {
				return faltan.indexOf(clave) === index
			})
		},
		/**
		 * Lleva la pantalla a una sección del checkout, solo si existe. `makeOrder` corre también
		 * desde Payway y el modal del carrito, donde no hay ninguna sección de envío, y el
		 * `_scrollTo` del mixin general reintenta cada 500 ms para siempre si el id no está.
		 *
		 * @param {string} id
		 */
		scroll_a_seccion(id) {
			if (document.getElementById(id)) {
				this.scrollTo(id)
			}
		},
		/**
		 * Atiende los errores del envío por correo que devuelven el `PUT /api/carts` y el
		 * `POST /api/orders`, y le dice al comprador qué hacer:
		 *
		 *   - 422 `opcion_envio`: la opción elegida ya no está (cambió el carrito, venció la
		 *     cotización). Se suelta la elección; si el servidor mandó `opciones` frescas se
		 *     muestran esas (ya re-cotizó él), si no se vuelve a cotizar.
		 *   - 422 `destino`: faltan datos del destinatario. Se marcan los campos que el servidor
		 *     rechazó (`errors`) y se lleva al comprador al formulario.
		 *   - 422 `sin_zipnova` / `sin_articulos`: el negocio ya no cotiza por correo o no hay
		 *     nada que enviar. Se suelta la opción para que elija otra forma de envío.
		 *   - 422 `ubicacion`: Zipnova no reconoció el destino. Se suelta la opción y el cotizador
		 *     pide localidad y provincia.
		 *   - 502 `zipnova`: Zipnova no respondió. Se avisa y la opción queda: es reintentable.
		 *
		 * @param {object} err Error de axios.
		 * @returns {boolean} true si el error era del envío y ya se le avisó al comprador.
		 */
		manejar_error_de_envio(err) {
			if (!err || !err.response || !err.response.data) {
				return false
			}
			let status = err.response.status
			let data = err.response.data
			if ((status != 422 && status != 502) || !data.codigo) {
				return false
			}
			let self = this

			if (data.codigo == 'opcion_envio') {
				this.$toast.error(data.message ? escapar_html(data.message) : 'Esa forma de envío ya no está disponible, volvé a cotizar')
				this.$store.commit('cart/set_envio_opcion_key', null)
				/*
				 * Direcciones nuevas (19/10/2026): tienda-api también responde `opcion_envio` cuando el
				 * código postal de la dirección elegida no es el cotizado ("La dirección elegida es de
				 * otro código postal..."). Ahí no sirve volver a cotizar al CP del store, que es el
				 * viejo: se pone el de la dirección y se cotiza a ese.
				 */
				let cp_de_la_direccion = this.direcciones_de_envio_activas && this.cart_direccion_envio
					? codigo_postal_para_cotizar(this.cart_direccion_envio.zip_code)
					: ''
				if (cp_de_la_direccion && !mismo_codigo_postal(cp_de_la_direccion, this.$store.state.cart.envio.zipcode)) {
					this.$store.commit('cart/set_envio_zipcode', cp_de_la_direccion)
					this.$store.dispatch('cart/cotizar_envio', {
						articles: lineas_del_carrito(this.$store.state.cart.cart),
						cart_id: this.cart && this.cart.id ? this.cart.id : null,
					})
					.catch(() => {
						// El mensaje ya quedó en envio.error y el cotizador lo muestra.
					})
				} else if (Array.isArray(data.opciones)) {
					// El servidor ya re-cotizó: son las opciones vigentes para este carrito y este
					// CP, no hace falta pedirlas de nuevo (y sería otra consulta a Zipnova).
					this.$store.commit('cart/set_envio_opciones', {
						opciones: data.opciones,
						zipcode: this.$store.state.cart.envio.zipcode,
						city: data.city,
						state: data.state,
						envio_gratis: data.opciones.length ? !!data.opciones[0].envio_gratis : false,
						items_firma: firma_de_lineas(lineas_del_carrito(this.$store.state.cart.cart)),
					})
				} else if (this.$store.state.cart.envio.zipcode) {
					this.$store.dispatch('cart/cotizar_envio', {
						articles: lineas_del_carrito(this.$store.state.cart.cart),
						cart_id: this.cart && this.cart.id ? this.cart.id : null,
					})
					.catch(() => {
						// El mensaje ya quedó en envio.error y el cotizador lo muestra.
					})
				}
				this.scroll_a_seccion('formas-de-envio')
				return true
			}

			if (data.codigo == 'destino') {
				let claves = []
				if (data.errors && typeof data.errors === 'object') {
					Object.keys(data.errors).forEach(clave => {
						claves.push(clave)
					})
				}
				this.$store.commit('cart/set_envio_errores_destino', claves)
				let etiquetas = []
				claves.forEach(clave => {
					etiquetas.push(self.envio_destino_etiqueta(clave))
				})
				if (etiquetas.length) {
					this.$toast.error('Revisá los datos del envío: ' + etiquetas.join(', '))
				} else {
					this.$toast.error(data.message || 'Revisá los datos del envío')
				}
				// Con las direcciones nuevas, la calle, la localidad y el código postal se corrigen en
				// "¿A dónde te lo enviamos?" (DireccionEnvio solo tiene los datos de contacto).
				let es_de_la_direccion = claves.some(clave => {
					return ['calle', 'numero', 'piso_depto', 'localidad', 'provincia', 'codigo_postal'].indexOf(clave) !== -1
				})
				if (this.direcciones_de_envio_activas && es_de_la_direccion) {
					this.scroll_a_seccion('direccion-de-entrega')
				} else {
					this.scroll_a_seccion('direccion-envio')
				}
				return true
			}

			if (data.codigo == 'sin_zipnova' || data.codigo == 'sin_articulos' || data.codigo == 'ubicacion') {
				this.$toast.error(data.message || 'No pudimos cotizar el envío. Elegí otra forma de envío.')
				this.$store.commit('cart/set_envio_opcion_key', null)
				if (data.codigo == 'ubicacion') {
					this.$store.commit('cart/set_envio_needs_location', true)
				}
				this.scroll_a_seccion('formas-de-envio')
				return true
			}

			if (data.codigo == 'zipnova') {
				this.$toast.error(data.message || 'No pudimos cotizar el envío en este momento. Probá de nuevo en un rato.')
				return true
			}

			return false
		},
		/**
		 * Atiende los 422 de la dirección de entrega que pueden devolver el `PUT/POST /api/carts` y
		 * el `POST /api/orders` con las direcciones nuevas (misión formas-envio-direcciones-maps,
		 * 19/10/2026):
		 *
		 *   - `direccion`: la dirección guardada que se mandó (`buyer_address_id`) no es de este
		 *     comprador o ya no existe (la borró desde otra pestaña) —se suelta la elección y el
		 *     bloque vuelve a elegir la principal, o abre el buscador—, o a la cargada a mano le
		 *     faltan datos (viene con `errors`: queda a la vista para que la cambie). En los dos
		 *     casos se muestra el `message` del servidor y se lleva al comprador al bloque.
		 *   - `sin_direcciones`: la base del cliente no tiene la tabla de direcciones. No debería
		 *     llegar (sin la tabla `direcciones_de_envio` es false y el SPA no manda nada), pero si
		 *     llega se le dice qué hacer en vez del genérico.
		 *
		 * Vive aparte de `manejar_error_de_envio` por el mismo motivo que
		 * `manejar_articulos_no_disponibles`: aquél es del correo (Zipnova) y no tiene por qué
		 * conocer esto. Contra una tienda-api vieja nunca llega ninguno de los dos códigos.
		 *
		 * @param {object} err Error de axios.
		 * @returns {boolean} true si el error era éste y ya se le avisó al comprador.
		 */
		manejar_error_de_direccion(err) {
			if (!err || !err.response || !err.response.data) {
				return false
			}
			let data = err.response.data
			if (err.response.status != 422 || (data.codigo != 'direccion' && data.codigo != 'sin_direcciones')) {
				return false
			}
			if (data.codigo == 'direccion') {
				/*
				 * El `message` lo escribe tienda-api ("Esa dirección ya no está en tu cuenta...",
				 * "Faltan datos de la dirección de entrega."). Se escapa igual: el toast lo dibuja con
				 * `v-html`.
				 */
				this.$toast.error(data.message ? escapar_html(data.message) : 'Revisá la dirección de entrega. Elegí otra o cargala de nuevo.')
				// Sin `errors` por campo es la guardada que ya no es de este comprador (la borró en otra
				// pestaña): se suelta, y el bloque vuelve a elegir la principal con la lista nueva. Con
				// `errors`, a la cargada le faltan datos: queda a la vista para que la cambie.
				if (!data.errors) {
					this.$store.commit('cart/set_direccion_envio', null)
					if (this.authenticated && this.user && !this.user.seller_id) {
						this.$store.dispatch('buyer_addresses/fetch').catch(() => {})
					}
				}
			} else {
				this.$toast.error('Por ahora no podemos guardar direcciones. Probá de nuevo en un rato o elegí retiro por el local.')
			}
			this.scroll_a_seccion('direccion-de-entrega')
			return true
		},
		/**
		 * Atiende el 422 `articulos_no_disponibles` de `POST /api/orders` (contrato C3 de la
		 * misión catalogo-por-lista-tienda, 5/10/2026): el carrito guardado tiene artículos que
		 * este comprador no puede comprar con su lista de precios (`articulos: [{id, name}]`).
		 *
		 * Vive APARTE de `manejar_error_de_envio` a propósito: aquél es solo del envío por correo
		 * y su docblock lo dice; mezclarlos haría que el próximo que toque el envío tenga que
		 * entender también el catálogo por lista.
		 *
		 * Hace tres cosas, y las tres hacen falta:
		 *   1. Saca esas líneas del carrito LOCAL. Sin esto el reintento vuelve a guardar el
		 *      carrito con ellas adentro y pega el mismo 422.
		 *   2. Le avisa al comprador con los nombres, aclarando que el pedido NO se envió. Si el
		 *      servidor no mandó artículos reconocibles, con su `message`. Si con eso el carrito
		 *      quedó vacío, lo lleva al carrito (`llevar_al_carrito_vacio`).
		 *   3. Devuelve true, para que `makeOrder` resuelva `false` (= "ya le dije qué hacer") y
		 *      el botón no pise este aviso con el genérico de "No pudimos guardar tu pedido".
		 *
		 * Contra una tienda-api vieja nunca llega este 422, así que nunca corre.
		 *
		 * @param {object} err Error de axios.
		 * @returns {boolean} true si el error era éste y ya se le avisó al comprador.
		 */
		manejar_articulos_no_disponibles(err) {
			if (!err || !err.response || !err.response.data) {
				return false
			}
			let data = err.response.data
			if (err.response.status != 422 || data.codigo != 'articulos_no_disponibles') {
				return false
			}
			let articulos = articulos_no_disponibles(data.articulos)
			this.$store.commit('cart/quitar_articulos_no_disponibles', articulos)
			// Se mira DESPUÉS de sacar las líneas: si el carrito local quedó sin ninguna, el aviso lo dice.
			let carrito_vacio = carrito_sin_lineas(this.$store.state.cart.cart)
			if (!avisar_articulos_no_disponibles(articulos, true, carrito_vacio)) {
				/*
				 * 🔴 El `message` viene del servidor y puede traer nombres de artículos, que los
				 * escribe el comerciante en el ERP, y el toast lo dibuja con `v-html`: se escapa igual
				 * que los nombres de `mensaje_de_articulos_no_disponibles`. El texto de respaldo es
				 * nuestro y no lleva nada que escapar.
				 */
				this.$toast.error(data.message ? escapar_html(data.message) : 'Algunos productos de tu carrito ya no están disponibles. Revisá tu carrito y confirmá el pedido de nuevo.')
			} else if (carrito_vacio) {
				// El aviso fue el de "tu carrito quedó vacío": no hay nada que volver a confirmar acá.
				this.llevar_al_carrito_vacio()
			}
			return true
		},
		/**
		 * Corta la confirmación del pedido si el guardado del carrito que la precede DESCARTÓ
		 * artículos no disponibles para este comprador (catalogo-por-lista-tienda).
		 *
		 * 🔴 Por qué cortar y no seguir con el carrito ya corregido: el comprador confirmó un
		 * carrito y un total que acaba de cambiar. Seguir crearía un pedido distinto del que
		 * vio —y en Mercado Pago le cobraría otro monto— con un aviso que dura unos segundos
		 * mientras la pantalla ya se fue a "Gracias". Cortando, se queda en el checkout con el
		 * carrito corregido, el aviso explica qué pasó, y vuelve a confirmar. Si el carrito quedó
		 * VACÍO no hay nada que confirmar: se lo lleva al carrito (`llevar_al_carrito_vacio`).
		 *
		 * Pasa con un carrito viejo (de antes de que el comerciante restringiera la lista) que
		 * `getLastCart` trae tal cual y nadie volvió a guardar hasta el checkout.
		 *
		 * Avisa acá —con el texto de "tu pedido todavía no se envió"— y tira un error marcado
		 * que el `.catch` del llamador reconoce con `es_corte_por_articulos_no_disponibles()`.
		 * Por eso el llamador guarda con `{avisar_no_disponibles: false}`: si no, salían dos
		 * avisos.
		 *
		 * Sin descartes (siempre, contra una tienda-api vieja) no hace nada.
		 *
		 * @param {Array|undefined} descartados Lo que resolvió `cart/save`.
		 * @throws {Error} con `articulos_no_disponibles_ya_avisados = true`.
		 */
		cortar_si_el_guardado_descarto(descartados) {
			let articulos = articulos_no_disponibles(descartados)
			if (!articulos.length) {
				return
			}
			// El guardado ya dejó en el store el carrito que devolvió el servidor (en blanco si fue
			// `cart: null`, o sin líneas): si descartó todo, el aviso lo dice.
			let carrito_vacio = carrito_sin_lineas(this.$store.state.cart.cart)
			avisar_articulos_no_disponibles(articulos, true, carrito_vacio)
			if (carrito_vacio) {
				// Y en el checkout no queda nada que volver a confirmar: se lo lleva al carrito.
				this.llevar_al_carrito_vacio()
			}
			let corte = new Error('articulos_no_disponibles')
			corte.articulos_no_disponibles_ya_avisados = true
			throw corte
		},
		/**
		 * Si el error es el corte de `cortar_si_el_guardado_descarto()`: el comprador ya fue
		 * avisado y no hay que mostrar ningún otro mensaje.
		 *
		 * @param {*} err
		 * @returns {boolean}
		 */
		es_corte_por_articulos_no_disponibles(err) {
			return !!(err && err.articulos_no_disponibles_ya_avisados)
		},
		/**
		 * Lleva al comprador a la página del carrito cuando el checkout se quedó sin nada que
		 * confirmar: se descartaron todas las líneas (catalogo-por-lista-tienda) o el carrito ya
		 * estaba vacío.
		 *
		 * 🔴 Por qué: "Confirmá tu pedido" (views/Payment.vue) no se redirige solo con el carrito
		 * vacío y su botón sigue activo. Si el comprador volvía a tocar "Finalizar compra", se
		 * guardaba un carrito sin líneas y, como no queda pedido que crear, lo único que veía era el
		 * genérico "No pudimos guardar tu pedido. Probá de nuevo.", que no dice nada del carrito. En
		 * el carrito, en cambio, ve cómo quedó y puede volver a elegir productos.
		 *
		 * `replace` y no `push`: el checkout vacío no es un lugar al que se pueda volver con "atrás".
		 * El `.catch` vacío es por `NavigationDuplicated`: pasa cuando ya está en el carrito (el
		 * modal de forma de pago se abre ahí) y no es un error para nadie.
		 *
		 * El aviso (toast) lo da quien llama o el store, y sigue en pantalla después de navegar.
		 */
		llevar_al_carrito_vacio() {
			this.$router.replace({name: 'Cart'}).catch(() => {})
		},
		/**
		 * Crea el pedido a partir del carrito.
		 *
		 * Devuelve SIEMPRE una promesa, y resuelve con `true` si el pedido quedo creado o con `null`
		 * si algo fallo. Antes no devolvia nada, y por eso el checkout no tenia forma de encadenar
		 * nada despues del pedido: el camino de Mercado Pago pedia la preferencia EN PARALELO, sin
		 * mirar si el pedido se habia creado.
		 *
		 * Desde el 14/9/2026 tambien puede resolver con `false`: el `PUT /carts` o el `POST /orders`
		 * rechazaron el envio por correo (422 `opcion_envio` / `destino` / `sin_zipnova` /
		 * `sin_articulos` / `ubicacion`, o 502 `zipnova`) y `manejar_error_de_envio` YA le dijo al
		 * comprador que hacer. El llamador no tiene que mostrar el aviso generico en ese caso.
		 *
		 * Desde el 5/10/2026 (catalogo-por-lista-tienda) tambien resuelve con `false` cuando:
		 *   - el `POST /orders` respondio 422 `articulos_no_disponibles` (ver
		 *     `manejar_articulos_no_disponibles`),
		 *   - el llamador pidio `frenar_si_hay_descartes` y el `cart/save` del principio descarto
		 *     articulos no disponibles (ver `cortar_si_el_guardado_descarto`), o
		 *   - ese `cart/save` dejo el carrito sin guardar o sin lineas: se descartaron TODAS (el
		 *     servidor borro el carrito, `cart: null`, y no hay `cart_id`) o ya estaba vacio. No se
		 *     le pega a `POST /orders`: sin `cart_id` respondia 403 y resolvia `null`, y un carrito
		 *     vacio no es un pedido. Se lleva al comprador al carrito (`llevar_al_carrito_vacio`).
		 * En los tres casos el pedido NO se creo. El aviso de lo descartado, si lo hubo, ya lo dio
		 * el store (o `cortar_si_el_guardado_descarto`).
		 *
		 * Desde el 19/10/2026 (direcciones de envio) tambien resuelve con `false` ante el 422
		 * `direccion` / `sin_direcciones` de la direccion de entrega (ver `manejar_error_de_direccion`).
		 *
		 * No rechaza nunca: los llamadores viejos (Payway, el modal del carrito, el gateway) la
		 * invocan sin `.catch`, y una promesa rechazada ahi solo ensuciaria la consola.
		 *
		 * @param {boolean} from_mercadopago El pago sigue en Mercado Pago: limpia el borrador,
		 *                                   conserva el resumen y no navega a gracias.
		 * @param {boolean} mostrar_overlay Prender el cartel de carga a pantalla completa. El checkout
		 *                                  pasa `false` porque muestra el estado adentro del boton;
		 *                                  los demas llamadores no tienen boton propio y lo dejan en
		 *                                  `true`.
		 * @param {boolean} frenar_si_hay_descartes Si el `cart/save` del principio descarta
		 *                                  articulos no disponibles, no crear el pedido y
		 *                                  resolver `false`. Lo pide SOLO el checkout
		 *                                  (BtnSave.vue), donde todavia no se cobro nada. Los
		 *                                  llamadores viejos lo dejan en `false` a proposito:
		 *                                  `savePayment()` de mixins/payment_gateway.js llama a
		 *                                  makeOrder() DESPUES de cobrar la tarjeta, y frenar ahi
		 *                                  dejaria un pago sin pedido. Con `false` el pedido sale
		 *                                  con el carrito ya corregido y el aviso lo da el store,
		 *                                  salvo que se hayan descartado TODAS las lineas: sin
		 *                                  carrito guardado no hay pedido que crear y resuelve
		 *                                  `false` (ver arriba).
		 * @returns {Promise<boolean|null>}
		 */
		makeOrder(from_mercadopago = false, mostrar_overlay = true, frenar_si_hay_descartes = false, aceptar_consulta_stock = false, cobro_con_tarjeta = null, subtotal_de_preferencia = null) {
			if (pedidos_en_curso.has(this.$store.state.cart) || !this.canMakeOrder()) {
				return Promise.resolve(null)
			}

			let self = this
			const estado_pedido = this.$store.state.cart
			pedidos_en_curso.add(estado_pedido)
			const sesion = capturar_checkout(this.$store.state)
			let continuacion = null
			let pedido_creado = false
			let resumen_enviado = null
			// Solo el checkout que aún no cobró puede volver a pedir confirmación.
			const puede_reconfirmar = frenar_si_hay_descartes && !cobro_con_tarjeta
			const subtotal_visto = this.total_web
			let subtotal_esperado = puede_reconfirmar
				? (subtotal_de_preferencia ?? this.cart?.precio_web_ajustado?.subtotal)
				: null

			if (mostrar_overlay) {
				this.$store.commit('auth/setLoading', true)
				this.$store.commit('auth/setMessage', 'Enviando pedido')
			}

			let apagar_overlay = function() {
				if (mostrar_overlay && checkout_vigente(self.$store.state, continuacion ? continuacion.sesion : sesion)) {
					self.$store.commit('auth/setLoading', false)
					if (checkout_vigente(self.$store.state, continuacion ? continuacion.sesion : sesion)) self.$store.commit('auth/setMessage', '')
				}
			}

			// Si este llamador frena ante descartes, el aviso lo da cortar_si_el_guardado_descarto
			// (con el texto de "tu pedido todavia no se envio") y el store no tiene que dar otro.
			let opciones_del_guardado = frenar_si_hay_descartes ? { avisar_no_disponibles: false } : undefined

			if (aceptar_consulta_stock) {
				this.$store.commit('cart/limpiar_pago_para_consulta')
			}

			return this.$store.dispatch('cart/save', opciones_del_guardado)
			.then(function(descartados) {
				if (frenar_si_hay_descartes) {
					self.cortar_si_el_guardado_descarto(descartados)
				}
				/*
				 * 🔴 Sin carrito guardado, o sin líneas, no hay pedido que crear. Si el guardado descartó
				 * TODAS las líneas (catalogo-por-lista-tienda), el servidor borra el carrito y responde
				 * `cart: null`: `setCart(null)` lo deja en blanco y `self.cart.id` queda undefined, y el
				 * POST saldría sin `cart_id`, que tienda-api rechaza con 403. Eso resolvía `null` y
				 * quienes no frenan (`savePayment()` corre DESPUÉS de cobrar la tarjeta) seguían como si
				 * nada.
				 *
				 * Un carrito con id pero SIN líneas (el POST de uno vacío lo crea igual) tampoco es un
				 * pedido, y tienda-api no lo valida.
				 *
				 * Corta ANTES de pegarle a /orders y resuelve `false`, igual que los otros cortes, y
				 * lleva al comprador al carrito: con el checkout vacío en pantalla el único aviso posible
				 * era el genérico "No pudimos guardar tu pedido". Con una tienda-api vieja el POST sin
				 * `cart_id` fallaba igual: no cambia nada que anduviera.
				 */
				if (!self.cart || !self.cart.id || carrito_sin_lineas(self.cart)) {
					self.llevar_al_carrito_vacio()
					let corte = new Error('carrito_sin_guardar')
					corte.carrito_sin_guardar = true
					throw corte
				}
				if (!checkout_vigente(self.$store.state, sesion)) throw new Error('checkout_cambio')
				self.verificar_modo_del_pedido(aceptar_consulta_stock)
				if (puede_reconfirmar && subtotal_esperado == null && self.cart.precio_web_ajustado) {
					subtotal_esperado = subtotal_visto
				}
				const datos_consulta = aceptar_consulta_stock ? { aceptar_consulta_stock: true } : {}
				/*
				 * Campo opcional `meta` (fbp, fbc, event_source_url) para que el Purchase del servidor hacia la API de
				 * conversiones de Meta salga con la atribucion del navegador. Vacio con el pixel apagado: el POST es el de
				 * siempre. Una tienda-api vieja ignora el campo.
				 */
				const atribucion_meta = datos_de_atribucion()
				resumen_enviado = {
					cart_id: self.cart.id, total: self.total,
					payment_id: self.cart.payment_id, payment_status: self.cart.payment_status,
				}
				const captcha_token = consumir_token_captcha(self.$store.state)
				// Con tarjeta el POST cobra y crea el pedido en un solo paso (/mercado-pago/tarjeta/pagar): el
				// cuerpo es el mismo de /orders más lo del cobro. Sin `cobro_con_tarjeta` es el de siempre.
				return self.$api.post(cobro_con_tarjeta ? '/mercado-pago/tarjeta/pagar' : '/orders', {
					...(cobro_con_tarjeta || {}),
					...(captcha_token ? { captcha_token } : {}),
					...datos_consulta,
					...(Object.keys(atribucion_meta).length ? { meta: atribucion_meta } : {}),
					...(subtotal_esperado != null ? { subtotal_ajustado_esperado: subtotal_esperado } : {}),
					commerce_id 	: env('VUE_APP_COMMERCE_ID'),
					cart_id         : self.cart.id,
					dolar_blue      : self.dolar_blue,
					buyer_id		: self.buyer_id,
					seller_id		: self.user.seller_id,
					buyer 			: self.user,
					selected_buyer 	: self.selected_buyer,
					fecha_entrega 	: self.fecha_entrega,
					// Direccion explicita: la que el comprador VIO en el formulario y acepto al
					// confirmar. OrderController@get_address le da prioridad sobre cualquier
					// direccion guardada en buyer/selected_buyer (ver prompt 402).
					address         : self.order_address,
				})
			})
			.then(function(res) {
				// Desde el éxito del endpoint, ningún auxiliar puede convertirlo en fallo.
				pedido_creado = true
				const cart_id = resumen_enviado.cart_id
				const total = resumen_enviado.total
				const order_id = res.data && res.data.order_id || null
				const resumen = {
					...resumen_enviado, order_id,
				}
				if (!checkout_vigente(self.$store.state, sesion)) {
					apagar_overlay()
					return true
				}
				// Sólo se admite el resultado exacto del reset propio, calculado antes de sus subscribers.
				continuacion = { sesion: captura_reset_checkout(self.$store.state) }
				self.$store.commit('cart/reset_checkout', { completado: resumen })
				// Si el servidor usó un pago aprobado anterior de este carrito (no cobró de nuevo), se avisa con lo que
				// se cobró de verdad, que puede diferir de lo que había en el selector.
				if (cobro_con_tarjeta && res.data && res.data.pago_previo === true) {
					self.$toast.success(self.texto_de_pago_previo(res.data.order || res.data.model))
				}
				const vigente = () => checkout_vigente(self.$store.state, continuacion.sesion)
				const trackear_pedido = function() {
					if (!vigente()) return
					const pedido = !from_mercadopago && self.$store.state.orders.order
					trackear(TIPOS_EVENTO.CHECKOUT_COMPLETO, { order_id: order_id || (pedido && pedido.id) || null, amount: total })
					enviar_cola()
					/*
					 * Purchase del pixel de Meta (solo fbq, event_id `cc-pedido-<id>`, el mismo que manda el servidor). Con
					 * Checkout Pro (`from_mercadopago`) el pedido nace ANTES de pagar: no hay compra todavia y el Purchase lo
					 * manda el servidor cuando el pago se aprueba. El total es el del pedido del servidor si ya llego.
					 */
					if (!from_mercadopago) {
						const id_de_pedido = order_id || (pedido && pedido.id) || null
						compra(id_de_pedido, pedido && pedido.total != null ? pedido.total : total)
					}
				}
				if (from_mercadopago) {
					trackear_pedido()
					apagar_overlay()
					return true
				}
				// Recuperar el resumen antes del logout: la API anterior necesita el guard.
				return Promise.resolve()
				.then(() => vigente() && self.$store.dispatch('orders/getCurrentOrder', continuacion.sesion))
				.catch(() => {})
				.then(() => { trackear_pedido() })
				.catch(() => {})
				.then(() => vigente() && self.deleteCartAfterOrder(cart_id, continuacion))
				.catch(() => {})
				.then(() => vigente() && self.logoutGuestAfterOrder(continuacion))
				.catch(() => {})
				.then(() => {
					apagar_overlay()
					if (vigente()) self.$router.push({ name: 'Thanks' })
					return true
				})
			})
			.catch(function(err) {
				apagar_overlay()
				if (pedido_creado) return true
				// No registrar errores HTTP: pueden incluir el comprobante en config.data.
				if (checkout_vigente(self.$store.state, sesion)) self.$store.commit('cart/renovar_captcha')
				// Errores propios del cobro con tarjeta: se avisan acá y no se crea ningún pedido.
				if (cobro_con_tarjeta && self.manejar_error_de_cobro_con_tarjeta(err)) {
					return false
				}
				if (checkout_vigente(self.$store.state, sesion) && self.manejar_error_subtotal_personalizado(err)) {
					return false
				}
				// El guardado descarto articulos no disponibles y se freno antes de crear el
				// pedido: el aviso ya salio en cortar_si_el_guardado_descarto.
				if (self.es_corte_por_articulos_no_disponibles(err)) {
					return false
				}
				// El guardado dejo el carrito sin guardar o sin lineas: no se le pego a /orders (y ya se
				// llevo al comprador al carrito). Ver el guard de arriba.
				if (err && err.carrito_sin_guardar) {
					return false
				}
				// 422 `articulos_no_disponibles` del POST /orders (`manejar_error_de_envio` no
				// conoce este codigo y devolveria false). Mismo `false`, mismo motivo.
				if (self.manejar_articulos_no_disponibles(err)) {
					return false
				}
				const consulta_atendida = self.manejar_error_consulta_stock(err, aceptar_consulta_stock)
				if (consulta_atendida) {
					return consulta_atendida.then(() => false)
				}
				// 422 de la direccion de entrega (direcciones nuevas): mismo `false`, mismo motivo.
				if (self.manejar_error_de_direccion(err)) {
					return false
				}
				// Un 422 del envio por correo tiene su propio aviso (y su propia salida: volver a
				// cotizar o corregir el destino). Se distingue con `false` para que el boton no
				// pise ese aviso con el generico de "no pudimos guardar tu pedido".
				if (self.manejar_error_de_envio(err)) {
					return false
				}
				// El carrito que se iba a enviar ya no existe en el servidor (lo reemplazó otro guardado, lo borró
				// otra pestaña): mensaje claro, se recarga el carrito y no se muestra "Gracias". Ticket #179.
				const carrito_atendido = self.manejar_carrito_inexistente(err)
				if (carrito_atendido) {
					return carrito_atendido.then(() => false)
				}
				return null
			})
			.finally(function() { pedidos_en_curso.delete(estado_pedido) })
		},
		/** Actualiza el resumen y permite al comprador confirmar de nuevo el importe. */
		manejar_error_subtotal_personalizado(err) {
			const respuesta = err?.response
			const datos = respuesta?.data
			if (respuesta?.status !== 409 || datos?.codigo !== 'subtotal_ajustado_cambio') {
				return false
			}

			if (datos.cart) {
				this.$store.commit('cart/setCart', datos.cart)
			}
			this.$toast.error('Cambió el importe de tu carrito. Revisalo y volvé a confirmar.')
			return true
		},
		/**
		 * Texto del aviso cuando el pedido se registró con un pago aprobado anterior del carrito. Usa las cuotas y el
		 * monto del PEDIDO (`cuotas_cobradas`, `total_cobrado`), no los del selector. Si el servidor no manda alguno,
		 * esa parte se omite.
		 *
		 * @param {object|undefined} pedido Pedido que devolvió el servidor.
		 * @returns {string}
		 */
		texto_de_pago_previo(pedido) {
			let texto = 'Ya tenías un pago aprobado para este carrito: registramos tu pedido con ese pago.'
			let cuotas = pedido && Number(pedido.cuotas_cobradas)
			let monto = pedido && Number(pedido.total_cobrado)
			let detalle = []
			if (cuotas > 0) {
				detalle.push(cuotas === 1 ? '1 pago' : cuotas + ' cuotas')
			}
			if (monto > 0) {
				detalle.push('total ' + this.price(monto))
			}
			if (detalle.length) {
				texto += ' Se cobró: ' + detalle.join(', ') + '.'
			}
			return texto
		},
		/**
		 * Atiende el error de un carrito que YA NO EXISTE en el servidor (ticket #179, Golonorte): el carrito se
		 * reemplazó por otro guardado o se borró desde otra pestaña. Antes el POST /orders respondía 200 vacío y el
		 * comprador veía "Gracias" sin pedido; ahora tienda-api responde 422 `codigo: 'carrito'`, y el PUT del
		 * guardado de un carrito borrado responde 404.
		 *
		 *   - 422 `carrito` del POST /orders: se muestra el `message` del servidor (es texto NUESTRO, escapado
		 *     porque el toast lo dibuja con v-html) o el de siempre si no vino.
		 *   - 404 del PUT /api/carts: el `message` de un 404 de Laravel es técnico ("No query results…"), así que
		 *     sólo se usa si el servidor lo marcó con `codigo: 'carrito'`; si no, el texto de siempre.
		 *
		 * Después recarga el último carrito abierto del servidor (`cart/getLastCart`). Si el servidor no tiene
		 * ninguno, el carrito en pantalla seguiría apuntando a un id muerto y el próximo envío chocaría de nuevo:
		 * se lo separa (conserva las líneas, suelta el id) para que el siguiente guardado cree uno nuevo y el
		 * comprador pueda revisar y reenviar.
		 *
		 * @param {object} err Error de axios.
		 * @returns {Promise|null} Una promesa que se resuelve cuando terminó de recargar (ya se avisó al comprador),
		 *                         o null si el error no era de un carrito inexistente.
		 */
		manejar_carrito_inexistente(err) {
			const respuesta = err && err.response
			if (!respuesta) {
				return null
			}
			const datos = respuesta.data && typeof respuesta.data === 'object' ? respuesta.data : {}
			const config = err.config || respuesta.config || {}
			const es_pedido_sin_carrito = respuesta.status === 422 && datos.codigo === 'carrito'
			const es_guardado_sin_carrito = respuesta.status === 404
				&& String(config.method || '').toLowerCase() === 'put'
				&& String(config.url || '').indexOf('/api/carts') !== -1
			if (!es_pedido_sin_carrito && !es_guardado_sin_carrito) {
				return null
			}
			const mensaje_de_siempre = 'No encontramos tu carrito. Revisalo y volvé a enviar el pedido.'
			const usar_mensaje_del_servidor = datos.message && (es_pedido_sin_carrito || datos.codigo === 'carrito')
			this.$toast.error(usar_mensaje_del_servidor ? escapar_html(datos.message) : mensaje_de_siempre)
			// Id del carrito que el servidor dice que no existe, para no dejarlo colgado en pantalla.
			const id_inexistente = this.$store.state.cart.cart ? this.$store.state.cart.cart.id : null
			const self = this
			return Promise.resolve(this.$store.dispatch('cart/getLastCart'))
			.catch(() => {})
			.then(function() {
				const actual = self.$store.state.cart.cart
				if (id_inexistente && actual && actual.id === id_inexistente) {
					self.$store.commit('cart/separar_carrito_del_pago')
				}
			})
		},
		/**
		 * Atiende los errores del cobro con tarjeta (POST /mercado-pago/tarjeta/pagar). Ninguno crea pedido.
		 *
		 * - `pago_rechazado`, `pago_no_confirmado`, `cuotas_con_interes`, `pago_sin_respuesta`, `pedido_no_creado`:
		 *   son textos NUESTROS (los arma tienda-api para el comprador), por eso se muestran tal cual. El criterio de
		 *   no mostrar mensajes de la API para el resto de los errores sigue igual.
		 * - `monto_cambio` (409): el total cambió desde que se mostró; se refrescan las opciones y el comprador
		 *   tiene que revisar antes de volver a pagar.
		 * - 404: tienda-api vieja sin el endpoint.
		 *
		 * @param {object} err Error de axios.
		 * @returns {boolean} true si lo atendió (ya avisó al comprador).
		 */
		manejar_error_de_cobro_con_tarjeta(err) {
			const respuesta = err && err.response
			const datos = (respuesta && respuesta.data) || {}
			// Respuestas CIERTAS del servidor: el pago ya se resolvió (el pedido no se pudo crear y el pago se devolvió, o el
			// token ya se usó). El token NO se reusa: el próximo Pagar le pide uno nuevo al Brick.
			const codigos_ciertos = ['pedido_no_creado', 'token_usado', 'pago_previo_no_cubre']
			if (codigos_ciertos.indexOf(datos.codigo) !== -1) {
				olvidar_intento()
			} else if (!respuesta || respuesta.status >= 500) {
				// Sin respuesta (corte de red) o error del servidor sin código conocido: el pago pudo haberse aprobado
				// igual. El reintento reusa el mismo token para que el servidor no cobre dos veces.
				marcar_intento_incierto()
			}
			if (!respuesta) {
				return false
			}
			// Textos NUESTROS (los arma tienda-api para el comprador): se muestran tal cual. `pago_previo_no_cubre` no
			// tiene reintento automático: el comprador lee el mensaje y decide.
			const codigos_con_mensaje = ['pago_rechazado', 'pago_no_confirmado', 'cuotas_con_interes', 'cuotas_con_tarjeta_no_credito', 'pago_sin_respuesta', 'pedido_no_creado', 'token_usado', 'pago_previo_no_cubre']
			if (codigos_con_mensaje.indexOf(datos.codigo) !== -1 && datos.message) {
				// Las cuotas sólo van con crédito: la elección vuelve a 1 pago para que el comprador revise el importe.
				if (datos.codigo === 'cuotas_con_tarjeta_no_credito') {
					this.$store.commit('cart/set_cuotas_permitidas_de_tarjeta', null)
				}
				this.$toast.error(escapar_html(datos.message))
				return true
			}
			// Método «Tarjeta» unificado: un rechazo 422 con texto propio y sin código (ni lista de errores de validación)
			// es del cobro y se le muestra tal cual al comprador. Con el método anterior sigue sin mostrarse.
			if (this.$store.state.cart.tarjeta_mp.unificada && respuesta.status === 422 && !datos.codigo && !datos.errors && typeof datos.message === 'string' && datos.message) {
				this.$toast.error(escapar_html(datos.message))
				return true
			}
			if (respuesta.status === 409 && datos.codigo === 'monto_cambio') {
				if (Array.isArray(datos.opciones)) {
					this.$store.commit('cart/set_opciones_de_tarjeta', datos.opciones)
				} else {
					this.$store.dispatch('cart/cargar_montos_de_tarjeta')
				}
				this.$toast.warning('El total cambió, revisalo antes de pagar.')
				return true
			}
			if (respuesta.status === 404) {
				this.$toast.error('El pago con tarjeta no está disponible en este momento. Elegí otro medio de pago.')
				return true
			}
			return false
		},
		verificar_modo_del_pedido(aceptar_consulta_stock) {
			const confirmada_por_api = this.articles.some(tiene_marca_consulta_stock)
			if (this.pedido_a_consultar !== aceptar_consulta_stock || (aceptar_consulta_stock && !confirmada_por_api)) {
				throw new Error('modo_de_pedido_cambio')
			}
		},
		manejar_error_consulta_stock(err, aceptar_consulta_stock = false) {
			if (!err) {
				return false
			}
			const datos = err.response && err.response.status === 422 && err.response.data
			if (aceptar_consulta_stock && datos && datos.codigo === 'consulta_stock_carrito_con_pago') {
				this.$store.commit('cart/separar_carrito_del_pago')
				return this.$store.dispatch('cart/save')
					.then(() => this.$toast.warning('Revisá el carrito y volvé a enviar el pedido sin pago.'))
					.catch(() => this.$toast.error('No pudimos guardar el carrito para enviar el pedido sin pago. Probá de nuevo.'))
			}
			if (err.message === 'modo_de_pedido_cambio') {
				this.$toast.warning('Cambió la disponibilidad de tu carrito. Revisalo antes de volver a enviar el pedido.')
				return Promise.resolve()
			}
			if (datos && datos.codigo === 'consulta_stock') {
				this.$toast.warning(escapar_html(datos.message || 'Revisá la disponibilidad de tu carrito antes de volver a intentar.'))
				return this.$store.dispatch('commerce/getCommerce')
			}
			return false
		},
		// 🔴 NO convertir esto en un porton que devuelva false sin frenar tambien a los
		// llamadores. Se intento el 31/8/2026 y se revirtio: makeOrder() se alcanza desde
		// CardPaymentMethod.setSelected(), que llama makeOrder(true) e INMEDIATAMENTE
		// despues initMp(), sin mirar el resultado. Hoy, con un invitado sin identificar, la
		// cadena revienta en this.user.seller_id y el overlay de carga queda prendido
		// tapando el boton de MercadoPago que initMp() acaba de dibujar. Es un bug feo, pero
		// tapa el pago. Si canMakeOrder() devuelve false y limpia el overlay sin frenar a
		// initMp(), el boton de MercadoPago queda vivo y el comprador PUEDE PAGAR sin que
		// exista ningun pedido de este lado. Arreglar esto de verdad es cerrar la identidad
		// del comprador en los cuatro caminos de pago, no poner un guard aca.
		canMakeOrder() {
			return true
		},
		/**
		 * Borra el carrito del pedido ya confirmado. Necesita la sesion viva, asi que corre
		 * ANTES del logout del invitado. Nunca rechaza: un fallo aca no debe impedir que el
		 * comprador llegue a la pagina de gracias.
		 *
		 * @param {number|null} cart_id id del carrito que origino el pedido
		 * @returns {Promise}
		 */
		deleteCartAfterOrder(cart_id, continuacion = { sesion: capturar_checkout(this.$store.state) }) {
			if (!checkout_vigente(this.$store.state, continuacion.sesion) || !cart_id) {
				return Promise.resolve()
			}
			return this.$api.delete('carts/' + cart_id)
			.catch(() => {})
		},
		/**
		 * Destruye la sesion del comprador invitado, para que la proxima visita al sitio sea
		 * anonima. Solo aplica si el comercio permite comprar sin registrarse. Nunca rechaza.
		 *
		 * Los commits al store van DESPUES de que el logout resolvio: si se limpia
		 * `authenticated` antes, cualquier interceptor de $api que dependa de ese flag puede
		 * comportarse distinto durante el request.
		 *
		 * @returns {Promise}
		 */
		logoutGuestAfterOrder(continuacion = { sesion: capturar_checkout(this.$store.state) }) {
			if (!checkout_vigente(this.$store.state, continuacion.sesion) || !this.puede_comprar_sin_login) {
				return Promise.resolve()
			}
			return this.$api.post('buyer/logout')
			.catch(() => {})
			.then(() => {
				cerrar_invitado_checkout(this.$store, continuacion)
			})
		},
	}
}
