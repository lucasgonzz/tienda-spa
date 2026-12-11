<template>
	<div class="checkout-confirm">
		<checkout-captcha @ready="captcha_listo = $event" />
		<fieldset :disabled="!captcha_listo" class="border-0 p-0 m-0">
		<b-button
		block
		size="lg"
		:disabled="procesando"
		:aria-busy="procesando ? 'true' : 'false'"
		:class="{'checkout-confirm__btn--processing': procesando}"
		class="checkout-confirm__btn"
		@click="confirmar">

			<span v-if="procesando" role="status">
				<b-spinner
				small
				class="m-r-10"></b-spinner>
				{{ texto_mientras_procesa }}
			</span>

			<span v-else-if="pedido_a_consultar">
				<i class="bi bi-send"></i>
				Enviar pedido sin pago
			</span>

			<span v-else-if="es_tarjeta_mp">
				<i class="bi bi-credit-card-2-front"></i>
				{{ texto_pagar_con_tarjeta }}
			</span>

			<span v-else-if="is_mp">
				<i class="bi bi-wallet2"></i>
				Pagar con Mercado Pago
			</span>

			<span v-else-if="is_payway">
				<i class="bi bi-credit-card-2-front"></i>
				Pagar con tarjeta
			</span>

			<span v-else>
				<i class="bi bi-lock-fill"></i>
				Finalizar compra
			</span>
		</b-button>
		</fieldset>

		<p
		v-if="reintento_pendiente"
		class="checkout-confirm__hint">
			Tu pago anterior no tuvo respuesta. Reintentalo con el mismo botón: no se cobra dos veces.
		</p>

		<p
		v-if="is_mp"
		class="checkout-confirm__hint">
			Te llevamos a Mercado Pago para completar el pago.
		</p>
	</div>
</template>
<script>
import cart from '@/mixins/cart'
import { obtener_datos, obtener_tipo, recordar_intento, intento_para_reusar, intento_incierto, olvidar_intento, hay_intento_incierto, ambito_de_cobro } from '@/utils/brick_de_tarjeta'
import { capturar_checkout, checkout_vigente, captura_identificacion_checkout, identificar_invitado_checkout } from '@/store/checkout_session'
import CheckoutCaptcha from './CheckoutCaptcha.vue'
import { linea_de_direccion, faltantes_de_direccion, etiqueta_de_campo, codigo_postal_para_cotizar, mismo_codigo_postal } from '@/helpers/direcciones'

/**
 * El único botón que confirma el pedido.
 *
 * 🔴 UN SOLO BOTON PARA TODAS LAS FORMAS DE PAGO, y ese es el cambio del 7/9/2026. Antes había
 * dos: éste, y uno que dibujaba el SDK de Mercado Pago dentro de un `<div class="mp-btn">` y que
 * aparecía recién después de elegir esa forma de pago (con un cartel de carga a pantalla completa
 * en el medio, porque el pedido se creaba ahí). Ahora el botón cambia de texto según la forma de
 * pago elegida y hace todo en un click, mostrando el estado adentro suyo — sin tapar la pantalla.
 *
 * El orden del camino de Mercado Pago importa y no es el que había: primero se pide la
 * preferencia y DESPUES se crea el pedido. Si Mercado Pago rechaza la preferencia (el comercio sin
 * cuenta conectada es el caso real), el comprador se queda en el checkout sin ningún pedido
 * colgado, y puede reintentar o elegir otra forma de pago.
 */
export default {
	mixins: [cart],
	components: { CheckoutCaptcha },
	data() {
		return {
			/** Hay un checkout en curso: el botón queda deshabilitado y muestra el estado. */
			procesando: false,
			captcha_listo: false,
		}
	},
	watch: {
		/**
		 * Congela el selector de cuotas mientras el botón confirma y lo libera cuando termina —también
		 * cuando el flujo falla y el comprador vuelve a la pantalla: todos los caminos de error
		 * devuelven `procesando` a false—. Hace falta porque la elección de cuotas se lee DOS veces
		 * en un mismo checkout (el guardado de antes de la preferencia y el de `makeOrder`), y si
		 * cambiara en el medio Mercado Pago cobraría una cantidad y el pedido nacería con otra.
		 */
		procesando(valor) {
			this.$store.commit('cart/set_cuotas_bloqueadas', valor)
			if (!valor) this.$store.commit('cart/renovar_captcha')
		},
	},
	beforeDestroy() {
		// Si el comprador se va de la pantalla con el flujo en curso, el selector no puede quedar
		// congelado para la próxima vez que entre.
		this.$store.commit('cart/set_cuotas_bloqueadas', false)
	},
	computed: {
		is_payway() {
			return !this.pedido_a_consultar && this.cart_payment_method && this.cart_payment_method.type && this.cart_payment_method.type.name == 'Payway'
		},
		is_mp() {
			return !this.pedido_a_consultar && this.cart_payment_method && this.cart_payment_method.type && this.cart_payment_method.type.name == 'MercadoPago'
		},
		/**
		 * Si la forma de pago elegida cobra con tarjeta DENTRO de la página (tipo «Tarjeta Mercado Pago»).
		 * Con un pedido a consultar no se paga: manda el flujo de «Enviar pedido sin pago».
		 *
		 * @returns {boolean}
		 */
		es_tarjeta_mp() {
			return !this.pedido_a_consultar && !!(this.cart_payment_method && this.cart_payment_method.type && this.cart_payment_method.type.name == 'Tarjeta Mercado Pago')
		},
		/**
		 * La opción de cuotas elegida, tal como la calculó el servidor ({cuotas, valor_cuota, total}), o null
		 * si todavía no hay opciones (cargando, o la API no tiene el pago con tarjeta).
		 *
		 * @returns {object|null}
		 */
		opcion_de_tarjeta() {
			let estado = this.$store.state.cart.tarjeta_mp
			let elegidas = estado.opciones.filter(o => o.cuotas === estado.cuotas)
			return elegidas.length ? elegidas[0] : null
		},
		/**
		 * Rótulo del botón con tarjeta: «Pagar $X» con 1 pago o «Pagar N cuotas de $X».
		 *
		 * @returns {string}
		 */
		texto_pagar_con_tarjeta() {
			if (this.reintento_pendiente) {
				return 'Reintentar pago anterior'
			}
			let opcion = this.opcion_de_tarjeta
			if (!opcion) {
				return 'Pagar con tarjeta'
			}
			if (opcion.cuotas === 1) {
				return 'Pagar ' + this.price(opcion.total)
			}
			return 'Pagar ' + opcion.cuotas + ' cuotas de ' + this.price(opcion.valor_cuota)
		},
		/**
		 * Método unificado con un cobro sin respuesta en este mismo checkout, carrito y método.
		 *
		 * @returns {boolean}
		 */
		reintento_pendiente() {
			let tarjeta = this.$store.state.cart.tarjeta_mp
			return !!(this.es_tarjeta_mp && tarjeta.unificada && tarjeta.incierto && hay_intento_incierto(ambito_de_cobro(this.$store.state)))
		},
		payment_methods() {
			return this.$store.state.payment_methods.models
		},
		buyer_id() {
			return this.$store.state.cart.buyer_id
		},
		/**
		 * Qué dice el botón mientras trabaja. Con Mercado Pago la espera termina en otro sitio,
		 * así que conviene anticiparlo.
		 * @returns {string}
		 */
		texto_mientras_procesa() {
			if (this.is_mp) {
				return 'Te llevamos a Mercado Pago...'
			}
			if (this.es_tarjeta_mp) {
				return 'Procesando el pago...'
			}
			return 'Enviando tu pedido...'
		},
	},
	methods: {
		/**
		 * Punto de entrada del botón. Reparte según la forma de pago elegida.
		 */
		confirmar() {
			if (this.procesando || !this.captcha_listo) {
				return
			}
			if (this.is_payway) {
				this.payway()
				return
			}
			// Con tarjeta no se paga sin las opciones del servidor: sin ellas no hay monto que cobrar.
			if (this.es_tarjeta_mp && !this.opcion_de_tarjeta) {
				this.$toast.error('El pago con tarjeta no está disponible en este momento. Elegí otro medio de pago.')
				return
			}
			this.ready(this.pedido_a_consultar)
		},
		payway() {
			return this.ready(false, true)
		},
		/**
		 * Manda al login al comprador que no tiene sesion en una tienda que exige registro,
		 * que es el tercer caso que el if/else de ready() no cubria.
		 *
		 * SON TRES CASOS, NO DOS: la negacion de (!autenticado && invitado_permitido) NO es
		 * "autenticado" -- tambien entra "sin sesion y con registro obligatorio". Hasta el
		 * 31/8/2026 ese caso caia en el else de ready(), rotulado "Flujo autenticado", que
		 * desreferencia this.user. Con this.user en null eso tira un TypeError DENTRO del
		 * handler del click, y una excepcion ahi no produce ninguna senial: sin pedido, sin
		 * request, sin toast y sin cambio de URL. Medido en la demo el 31/8/2026.
		 *
		 * Vive en un metodo propio, y no adentro de ready(), porque hay DOS caminos que
		 * arrancan el checkout -- el pedido comun y el de Payway (check) -- y los dos tienen
		 * que aplicar la misma politica.
		 *
		 * @returns {boolean} true si redirigio; el que llama tiene que cortar ahi
		 */
		redirect_to_login_if_no_session() {
			if (this.authenticated || this.puede_comprar_sin_login) {
				return false
			}
			// Misma politica que ya aplica CartFooter.next() al entrar al checkout: misma
			// cookie, mismo valor y misma ruta destino.
			this.$cookies.set('redirect_to', 'Payment')
			this.$toast.error('Iniciá sesión para completar tu compra')
			this.$router.push({name: 'Login'})
			return true
		},
		/**
		 * Corta `ready()` cuando la sesión del checkout cambió mientras se identificaba al comprador (otra
		 * pestaña, logout, otro comprador). Antes esos cortes hacían `return` sin bajar `procesando` y el
		 * botón quedaba "Enviando tu pedido..." para siempre (cuelgue del 26/11/2026).
		 *
		 * Sólo baja `procesando` (estado del componente, no del store). NO muestra ningún aviso a propósito:
		 * la respuesta de un checkout viejo no puede tener ningún efecto sobre el contexto nuevo (ni commits,
		 * ni rutas, ni toasts; invariante fijado por los tests QA3 de checkout-session). El comprador ve el
		 * checkout nuevo y el botón libre para confirmar de nuevo.
		 *
		 * @returns {void}
		 */
		cortar_por_sesion_cambiada() {
			this.procesando = false
		},
		ready(aceptar_consulta_stock, ir_a_tarjeta = false) {
			// Todos los pagos validan la misma política antes de identificar o navegar.
			if (this.procesando || !this.check()) return

			let self = this

			// Flujo guest: identificar comprador antes de crear el pedido
			if (!this.authenticated && this.puede_comprar_sin_login) {
				// Datos del comprador invitado a enviar al endpoint de identificación
				const buyer = this.$store.state.cart.buyer

				// Con envio por correo (Zipnova) el input "Direccion" de una linea esta oculto: la
				// direccion que se guarda en la ficha del comprador es el destino completo, en texto.
				let datos_buyer = { ...buyer, commerce_id: this.commerce.id }
				if (this.direcciones_de_envio_activas && this.cart.deliver == 1 && this.cart_direccion_envio) {
					// Direcciones nuevas (19/10/2026): tampoco hay input de una linea; va la direccion
					// elegida en "¿A dónde te lo enviamos?", sin los datos de contacto del correo.
					datos_buyer.address = linea_de_direccion(this.cart_direccion_envio)
					// La ciudad no se le pidio (Buyer.vue, `pide_ciudad`): es la de la direccion.
					datos_buyer.ciudad = this.cart_direccion_envio.city || datos_buyer.ciudad
				} else if (this.envio_zipnova_elegido) {
					datos_buyer.address = this.envio_destino_texto()
					if (!datos_buyer.ciudad) {
						datos_buyer.ciudad = this.envio_destino_valor('localidad')
					}
				}

				// Captura previa al HTTP y al watcher del candado; nunca adoptar otra sesión.
				let sesion = capturar_checkout(this.$store.state)
				const vigente = function() {
					return !self._isDestroyed && !self._isBeingDestroyed && checkout_vigente(self.$store.state, sesion)
				}
				this.procesando = true
				if (!vigente()) return this.cortar_por_sesion_cambiada()

				return this.$api.post('buyer', datos_buyer)
				.then(function(res) {
					if (!vigente()) return self.cortar_por_sesion_cambiada()
					// El modelo que devuelve POST buyer viene con la direccion ya actualizada
					// (el backend la persiste al reconocer el email, prompt 400). Aun asi, la
					// direccion del pedido se manda explicita desde order_address (prompt 402):
					// es lo que el comprador VIO en pantalla, y esa es la unica fuente de verdad.
					// Este bug ya se pago una vez -- un pedido guardado con la direccion vieja de
					// un cliente del ERP mientras el comprador miraba en pantalla la nueva.
					const model = res && res.data && res.data.model
					if (!model || !model.id) throw new Error('comprador_incompleto')
					// Sólo la transición propia prevista puede habilitar pedido o tarjeta.
					sesion = captura_identificacion_checkout(self.$store.state, model)
					// El comprador recortado (sin email) también es el de este checkout: no se reinicia.
					identificar_invitado_checkout(self.$store, model)
					if (!vigente()) return self.cortar_por_sesion_cambiada()
					return self.continuar_checkout(aceptar_consulta_stock, ir_a_tarjeta)
				})
				.catch(function() {
					if (!vigente()) return self.cortar_por_sesion_cambiada()
					// El error HTTP puede contener datos sensibles; no se registra.
					self.procesando = false
					if (vigente()) self.$toast.error('Hubo un error al identificar el comprador')
				})

			} else {
				this.procesando = true

				// Sin `cart/save` acá: los dos caminos de `confirmar_pedido()` lo hacen igual
				// (`pagar_con_mercado_pago()` antes de la preferencia, `makeOrder()` antes del
				// pedido). El que había guardaba el carrito una tercera vez, para nada.
				return this.continuar_checkout(aceptar_consulta_stock, ir_a_tarjeta)
				.catch(function(err) {
					// El error HTTP puede contener datos sensibles; no se registra.
					self.procesando = false
					if (self.manejar_error_de_direccion(err)) {
						return
					}
					if (self.manejar_error_de_envio(err)) {
						return
					}
					self.$toast.error('No pudimos guardar tu pedido. Probá de nuevo.')
				})
			}
		},
		continuar_checkout(aceptar_consulta_stock, ir_a_tarjeta) {
			if (!ir_a_tarjeta) return this.confirmar_pedido(aceptar_consulta_stock)
			let self = this
			// La tarjeta se tokeniza recién en la otra pantalla, con un CAPTCHA nuevo.
			return Promise.resolve(this.$router.push({name: 'PaymentCard'}))
			.finally(function() { self.procesando = false })
		},
		/**
		 * Con los datos ya validados y el comprador identificado: crea el pedido, o arranca el
		 * pago por Mercado Pago (que crea el pedido él mismo, después de la preferencia).
		 *
		 * @returns {Promise}
		 */
		/**
		 * Tokeniza la tarjeta y, con el método «Tarjeta» unificado, verifica el tipo real DESPUÉS de tokenizar:
		 * con más de 1 cuota tiene que ser crédito y la opción elegida tiene que seguir siendo la misma; si no, no se
		 * envía nada. Con 1 pago el tipo es sólo una etiqueta y si no se obtiene se cobra igual sin ella.
		 *
		 * @param {object} opcion Opción elegida al empezar el pago {cuotas, total}.
		 * @returns {Promise<object|null>} Datos del Brick (más `tipo_de_tarjeta` si se conoce), o null si se cortó
		 *   (el comprador ya fue avisado).
		 */
		preparar_cobro_de_tarjeta(opcion, vigente = () => true) {
			let self = this
			let unificada = this.$store.state.cart.tarjeta_mp.unificada
			return obtener_datos()
			.then(function(datos) {
				if (!vigente()) {
					return null
				}
				if (!unificada) {
					return datos
				}
				return obtener_tipo().then(function(tipo) {
					if (!vigente()) {
						return null
					}
					let actual = self.opcion_de_tarjeta
					let sigue = !!actual && actual.cuotas === opcion.cuotas && actual.total === opcion.total
					if (opcion.cuotas > 1 && (tipo !== 'credit_card' || !sigue)) {
						// Vuelve a 1 pago: el comprador revisa el importe y toca Pagar de nuevo.
						self.$store.commit('cart/set_cuotas_permitidas_de_tarjeta', null)
						self.$toast.warning(tipo !== 'credit_card' ? 'Las cuotas sólo están disponibles con tarjeta de crédito. Revisá el importe y volvé a pagar.' : 'Las opciones de pago cambiaron. Revisalas y volvé a pagar.')
						return null
					}
					return tipo ? Object.assign({}, datos, { tipo_de_tarjeta: tipo }) : datos
				})
			}, function() {
				// La tarjeta está incompleta o es inválida: el Brick ya marca los campos. No se cobró nada.
				if (!vigente()) {
					return null
				}
				self.$toast.error('Revisá los datos de la tarjeta y volvé a intentar.')
				return null
			})
		},
		/**
		 * Cobra con la tarjeta cargada en el formulario seguro de Mercado Pago y, SOLO si el pago queda aprobado,
		 * crea el pedido (todo en un único POST /mercado-pago/tarjeta/pagar).
		 *
		 * Del formulario sale únicamente lo que entrega el Brick tokenizado: token, medio de pago, emisor y
		 * pagador. Nunca el número ni el código de seguridad. Las cuotas y el monto son los de la opción que
		 * eligió el comprador y que calculó el servidor; el servidor los vuelve a calcular y rechaza si cambiaron.
		 *
		 * @returns {Promise<void>}
		 */
		pagar_con_tarjeta() {
			let self = this
			let opcion = this.opcion_de_tarjeta
			let metodo = this.cart_payment_method
			let unificada = this.$store.state.cart.tarjeta_mp.unificada

			// Todo lo que identifica ESTE pago se captura antes de pedir nada al Brick: la sesión del checkout, el
			// carrito, el método y este componente. Después de cada espera se vuelve a comparar y, si algo cambió, se
			// corta sin enviar, sin tocar el store y sin avisar.
			let sesion = capturar_checkout(this.$store.state)
			let carrito = this.contexto_de_cobro()
			let ambito = ambito_de_cobro(this.$store.state)
			let vigente = function() {
				return !self._isDestroyed && !self._isBeingDestroyed && checkout_vigente(self.$store.state, sesion) && self.contexto_de_cobro() === carrito
			}

			// Método unificado con un cobro sin respuesta: se reenvía ESE intento (sus cuotas, su monto, su token y su tipo),
			// aunque el selector haya cambiado. Si es de otro carrito no se cruza: se descarta y este pago es nuevo.
			// Un intento de otro ámbito no se toca acá: este pago es nuevo y el registro sólo se reemplaza al enviarlo.
			let previo = unificada ? intento_incierto(ambito) : null
			if (previo) {
				opcion = previo.cobro.opcion
			}

			// Firma del pago: si el anterior quedó sin respuesta del servidor y es igual, se reusa su token (ver
			// recordar_intento en brick_de_tarjeta.js). Si cambió el método o las cuotas, es otro pago.
			let firma = metodo.id + '|' + opcion.cuotas + '|' + opcion.total
			let anteriores = previo ? previo.datos : intento_para_reusar(firma, ambito)
			let cortado = false

			return (anteriores ? Promise.resolve(anteriores) : this.preparar_cobro_de_tarjeta(opcion, vigente))
			.then(function(datos) {
				// Cortado antes de cobrar (tarjeta inválida, tipo que no admite cuotas o elección cambiada): no se cobró nada.
				if (!datos) {
					cortado = !vigente()
					return false
				}
				if (!vigente()) {
					cortado = true
					return false
				}
				// Siempre se vuelve a registrar: así el estado «incierto» se rearma sólo si este envío tampoco tiene respuesta.
				recordar_intento(firma, datos, { contexto: carrito, ambito: ambito, opcion: opcion })
				if (unificada) {
					self.$store.commit('cart/set_tarjeta_incierta', false)
				}
				// Email del pagador: el que trae el Brick o, si no, el del comprador AL MOMENTO de pagar (el
				// invitado lo completa después de elegir el método).
				let pagador = Object.assign({}, datos.payer)
				if (!pagador.email) {
					pagador.email = (self.user && self.user.email) || self.$store.state.cart.buyer.email || ''
				}
				let cobro = {
					payment_method_id: metodo.id,
					cuotas: opcion.cuotas,
					monto_esperado: opcion.total,
					tarjeta: {
						token: datos.token,
						payment_method_id: datos.payment_method_id,
						issuer_id: datos.issuer_id,
						payer: pagador,
					},
				}
				// Tipo real verificado en el Brick (sólo en el método unificado y si se conoce): es sólo una etiqueta.
				if (datos.tipo_de_tarjeta) {
					cobro.tarjeta.payment_type_id = datos.tipo_de_tarjeta
				}
				// Identificador de dispositivo que deja el SDK de Mercado Pago (antifraude), si existe.
				if (typeof window !== 'undefined' && window.MP_DEVICE_SESSION_ID) {
					cobro.device_id = window.MP_DEVICE_SESSION_ID
				}
				return self.makeOrder(false, false, true, false, cobro)
			})
			.then(function(ok) {
				self.procesando = false
				if (cortado) {
					return
				}
				// Resuelto (aprobado, rechazado o cortado antes de cobrar): el próximo intento pide token nuevo.
				if (!hay_intento_incierto()) {
					olvidar_intento()
				}
				// El selector se congela sólo mientras el cobro unificado siga incierto (y en el mismo checkout).
				if (unificada && checkout_vigente(self.$store.state, sesion)) {
					self.$store.commit('cart/set_tarjeta_incierta', hay_intento_incierto(ambito_de_cobro(self.$store.state)))
				}
				if (ok === false) {
					return
				}
				if (!ok && vigente()) {
					self.$toast.error('No pudimos procesar el pago. Probá de nuevo.')
				}
			})
		},
		/**
		 * Identifica el contexto de un cobro con tarjeta: método y carrito (id, entrega y líneas). Cambia si el comprador
		 * toca el carrito o el método mientras el pago espera al Brick.
		 *
		 * @returns {string}
		 */
		contexto_de_cobro() {
			let carrito = this.$store.state.cart.cart || {}
			let lineas = (carrito.articles || []).map(a => [a.id, a.pivot && a.pivot.amount])
			return JSON.stringify([this.cart_payment_method && this.cart_payment_method.id, carrito.id, carrito.deliver, lineas])
		},
		confirmar_pedido(aceptar_consulta_stock) {
			if (!aceptar_consulta_stock && this.is_mp) {
				return this.pagar_con_mercado_pago()
			}
			if (!aceptar_consulta_stock && this.es_tarjeta_mp) {
				return this.pagar_con_tarjeta()
			}

			let self = this

			// mostrar_overlay = false: el estado ya lo muestra este botón, y el cartel a pantalla
			// completa es justamente lo que se sacó del checkout.
			// frenar_si_hay_descartes = true: si al guardar el carrito el servidor saca artículos
			// no disponibles para este comprador, no se crea un pedido distinto del que vio.
			return this.makeOrder(false, false, true, aceptar_consulta_stock)
			.then(function(ok) {
				self.procesando = false
				// `false`: el PUT /carts rechazo el envio por correo y makeOrder ya le dijo al
				// comprador que hacer (volver a cotizar o corregir el destino). Sin aviso generico.
				// Idem si se freno por articulos no disponibles (catalogo-por-lista-tienda).
				if (ok === false) {
					return
				}
				if (!ok) {
					self.$toast.error('No pudimos guardar tu pedido. Probá de nuevo.')
				}
			})
		},
		/**
		 * El camino de Mercado Pago, en un solo click.
		 *
		 * 🔴 EL ORDEN ES PRIMERO LA PREFERENCIA Y DESPUES EL PEDIDO, al revés de como estaba. Con
		 * el orden viejo (pedido primero, preferencia después, y encima en paralelo), un comercio
		 * sin cuenta de Mercado Pago conectada — que responde 422 y es el caso real de hoy — dejaba
		 * un pedido creado que nadie iba a pagar, y cada reintento del comprador dejaba otro.
		 *
		 * El `cart_id` se manda para que la API lo escriba como `external_reference` de la
		 * preferencia: con eso el webhook sabe a qué pedido atarle el pago aunque el comprador
		 * nunca vuelva a la tienda.
		 *
		 * Cuotas (15/10/2026): si la forma de pago ofrece cuotas, el cuerpo suma `contado: true` o
		 * `cuotas: N` (nunca los dos). Con una forma de pago sin cuotas, o contra una API que no manda
		 * `cuotas_disponibles`, no se agrega ninguna de las dos claves y el cuerpo es el de siempre.
		 * Solo viaja QUÉ eligió el comprador: el porcentaje lo resuelve la API en su base.
		 *
		 * @returns {Promise}
		 */
		pagar_con_mercado_pago() {
			let self = this
			const sesion = capturar_checkout(this.$store.state)
			const vigente = () => !self._isDestroyed && !self._isBeingDestroyed && checkout_vigente(self.$store.state, sesion)
			const subtotal_visto = this.total_web
			let subtotal_esperado = this.cart?.precio_web_ajustado?.subtotal

			// null (la forma de pago no ofrece cuotas), 'contado' o la cantidad. Se lee ANTES del
			// guardado y no adentro del .then: `cart/save` toma lo elegido en este mismo instante para
			// `carts.cuotas`, y lo que viaja en la preferencia tiene que ser lo mismo que quedó guardado
			// aunque el comprador toque el selector mientras espera.
			let cuotas_elegida = this.cuotas_mp_elegida
			// Se prende si la API rechazó la PREFERENCIA (no el guardado del carrito) con un 422 habiendo
			// mandado `contado` o `cuotas`. Ver revisar_cuotas_tras_rechazo().
			let preferencia_rechazada_con_cuotas = false

			// 🔴 El carrito se guarda ANTES de pedir la preferencia, y no alcanza con que
			// makeOrder() lo guarde después: la API escribe `carts.id` como `external_reference` de
			// la preferencia, y ese es el ÚNICO dato con el que el webhook sabe a qué pedido
			// atarle el pago. En el checkout de invitado el carrito todavía no existe a esta
			// altura (recién se identificó al comprador), así que sin este save la preferencia
			// viajaba con `cart_id: null` y el pago quedaba sin registrar en el pedido — en
			// silencio, porque la compra igual se completa. Medido el 7/9/2026 mirando el orden de
			// los requests: buyer, preference, carts, orders.
			//
			// Catálogo por lista (5/10/2026): si este guardado saca artículos que el comprador no
			// puede comprar con su lista, se frena ANTES de pedir la preferencia —si no, Mercado
			// Pago le cobraría un total distinto del que confirmó—. El aviso lo da
			// cortar_si_el_guardado_descarto, por eso el store no avisa (`avisar_no_disponibles`).
			return this.$store.dispatch('cart/save', { avisar_no_disponibles: false })
			.then(function(descartados) {
				if (!vigente()) return
				self.cortar_si_el_guardado_descarto(descartados)
				self.verificar_modo_del_pedido(false)
				if (subtotal_esperado == null && self.cart?.precio_web_ajustado) {
					subtotal_esperado = subtotal_visto
				}
				let cuerpo = {
					payment_method: self.cart_payment_method,
					// Hasta el 14/10/2026 viajaba tambien `cupon`: la tienda ya no tiene cupones. La
					// API lo lee con `$request->cupon` solo sin carrito resuelto, y sin la clave le
					// llega null, la vieja y la nueva (con carrito usa `$cart->cupon`, que tampoco
					// hay: ver `save()` en store/cart.js).
					// 🔴 La zona SOLO viaja si el pedido se envia. OnlinePaymentHelper::setPrices()
					// agrega el item "Envio" con que la zona no sea null, sin mirar `deliver`, asi
					// que un comprador que elegia envio, elegia zona y despues se pasaba a retiro
					// por el local pagaba un envio que la pantalla no le mostraba en ningun lado.
					//
					// Forma propia "a convenir" (19/10/2026): tampoco viaja. No se cobra nada online, y
					// mandada con su precio la API (sin carrito resuelto) agregaria el item "Envio". Sin
					// item, la preferencia no lleva un renglon de envio en $0 que Mercado Pago rechace.
					delivery_zone: self.cart.deliver && !self.zona_elegida_a_convenir ? self.cart_delivery_zone : null,
					articles: self.articles,
					cart_id: self.cart ? self.cart.id : null,
					...(subtotal_esperado != null ? { subtotal_ajustado_esperado: subtotal_esperado } : {}),
				}
				if (cuotas_elegida === 'contado') {
					cuerpo.contado = true
				} else if (cuotas_elegida !== null) {
					cuerpo.cuotas = cuotas_elegida
				}
				return self.$api.post('mercado-pago/preference', cuerpo)
				.catch(function(err) {
					if (cuotas_elegida !== null && err && err.response && err.response.status == 422) {
						preferencia_rechazada_con_cuotas = true
					}
					throw err
				})
			})
			.then(function(res) {
				if (!vigente()) return
				const init_point = res.data && res.data.init_point ? res.data.init_point : null
				const preference_id = res.data && res.data.preference_id ? res.data.preference_id : null

				if (!init_point && !preference_id) {
					self.procesando = false
					self.$toast.error('No pudimos abrir Mercado Pago. Probá de nuevo o elegí otra forma de pago.')
					return
				}

				// frenar_si_hay_descartes = true: el comprador todavía no pagó, frenar acá es seguro.
				const pedido = subtotal_esperado == null
					? self.makeOrder(true, false, true)
					: self.makeOrder(true, false, true, false, null, subtotal_esperado)
				return pedido
				.then(function(ok) {
					if (ok === false) {
						// 422 del envio por correo, o freno por articulos no disponibles: ya
						// avisado por makeOrder. No se va a Mercado Pago.
						self.procesando = false
						return
					}
					if (!ok) {
						self.procesando = false
						self.$toast.error('No pudimos guardar tu pedido. Probá de nuevo.')
						return
					}

					if (init_point) {
						// Un solo salto: el comprador se va del SPA derecho al checkout de
						// Mercado Pago. `procesando` queda en true a propósito — la página se está
						// yendo y no hay que devolverle el botón habilitado en el medio.
						window.location.href = init_point
						return
					}

					// API todavía sin `init_point` (los dos lados de la tienda no se despliegan el
					// mismo día): se abre el checkout con el SDK, como se hacía antes.
					self.abrir_checkout_con_el_sdk(preference_id)
				})
			})
			.catch(function(err) {
				if (!vigente()) return
				// 🔴 El mensaje de la API NO se le muestra al comprador, y no es por prolijidad. Los
				// dos que puede devolver `MercadoPagoController@preference` son "El comercio no tiene
				// una cuenta de Mercado Pago conectada" —un problema del NEGOCIO, que el comprador no
				// puede resolver ni entender— y el detalle crudo que devuelve Mercado Pago, que viene
				// en inglés. Al comprador se le dice qué puede hacer él; el detalle queda en la
				// consola y en el log de la API, que es donde lo busca quien lo puede arreglar.
				// El error HTTP puede contener datos sensibles; no se registra.
				const consulta_atendida = self.manejar_error_consulta_stock(err)
				if (consulta_atendida) {
					return consulta_atendida.finally(() => { self.procesando = false })
				}
				// La API rechazó la preferencia con `contado` o `cuotas`: puede ser que la lista de
				// cuotas que tiene la pantalla ya no sea la vigente. `procesando` queda en true hasta que
				// se refresque la lista, para que no se reintente con la elección vieja en el medio.
				if (preferencia_rechazada_con_cuotas) {
					return self.revisar_cuotas_tras_rechazo(cuotas_elegida)
				}
				self.procesando = false
				if (self.manejar_error_subtotal_personalizado(err)) {
					return
				}
				// El `cart/save` del principio descartó artículos no disponibles: el comprador ya
				// fue avisado (y no es un problema de Mercado Pago).
				if (self.es_corte_por_articulos_no_disponibles(err)) {
					return
				}
				// El `cart/save` del principio puede rechazar la direccion de entrega (422 `direccion`):
				// tampoco es un problema de Mercado Pago.
				if (self.manejar_error_de_direccion(err)) {
					return
				}
				// El `cart/save` del principio puede rechazar el envio por correo (422): ese aviso
				// es especifico y no es un problema de Mercado Pago.
				if (self.manejar_error_de_envio(err)) {
					return
				}
				self.$toast.error('No pudimos abrir Mercado Pago. Probá de nuevo o elegí otra forma de pago.')
			})
		},
		/**
		 * La API rechazó (422) la preferencia habiendo recibido `contado` o `cuotas`: vuelve a pedir
		 * la lista de formas de pago —el mismo camino que usa App.vue al arrancar— y decide qué
		 * decirle al comprador.
		 *
		 * 🔴 Por qué hace falta: la SPA pide la lista UNA sola vez, al cargar. Si el comercio cambia o
		 * saca una cantidad de cuotas con el checkout abierto, la API (que valida contra su base) la
		 * rechaza con 422, y sin esto el comprador veía el cartel genérico y reintentaba con la misma
		 * elección vieja, otra vez 422, hasta recargar la página.
		 *
		 * Con la lista nueva, `cuotas_mp_elegida` ya dice si lo que se mandó sigue siendo una opción:
		 *   - NO sigue (la cantidad ya no se ofrece, o el método perdió sus cuotas): la elección queda
		 *     en «Contado» (o sin selector, si ya no ofrece cuotas) y se avisa que las cuotas
		 *     cambiaron. Nunca se muestra el mensaje de la API (política de este botón).
		 *   - SIGUE: la lista no era el problema (por ejemplo, el comercio sin cuenta de Mercado Pago
		 *     conectada, que también responde 422), así que va el cartel genérico de siempre. Decir que
		 *     «las cuotas cambiaron» ahí mandaría al comprador a elegir de nuevo algo que no tiene
		 *     arreglo desde su lado.
		 *
		 * El selector busca las cuotas por id en la lista del store, que `getModels` reemplaza entera,
		 * así que sigue andando con la lista nueva. Si el pedido de la lista falla, `getModels` lo
		 * resuelve igual con la lista vieja y se cae en el cartel genérico.
		 *
		 * @param {string|number} enviada Lo que se mandó: 'contado' o la cantidad de cuotas.
		 * @returns {Promise}
		 */
		revisar_cuotas_tras_rechazo(enviada) {
			let self = this
			let terminar = function(cuotas_cambiaron) {
				self.procesando = false
				if (cuotas_cambiaron) {
					self.$toast.warning('Las cuotas de este comercio cambiaron. Revisá las opciones y elegí de nuevo.', { duration: 7000 })
					return
				}
				self.$toast.error('No pudimos abrir Mercado Pago. Probá de nuevo o elegí otra forma de pago.')
			}
			return this.$store.dispatch('payment_methods/getModels')
			.then(function() {
				let sigue_vigente = self.cuotas_mp_elegida === enviada
				if (!sigue_vigente) {
					self.$store.commit('cart/set_cuotas_elegidas', self.cuotas_mp_ofrecidas.length ? 'contado' : null)
				}
				terminar(!sigue_vigente)
			})
			.catch(function() {
				terminar(false)
			})
		},
		/**
		 * Respaldo para cuando la API todavía no devuelve `init_point`: el SDK abre el checkout de
		 * Mercado Pago sobre la tienda. El script del SDK se carga en `public/index.html`.
		 *
		 * @param {string|null} preference_id
		 */
		abrir_checkout_con_el_sdk(preference_id) {
			if (!preference_id || typeof MercadoPago === 'undefined') {
				this.procesando = false
				this.$toast.error('No pudimos abrir Mercado Pago. Probá de nuevo o elegí otra forma de pago.')
				return
			}

			const mp = new MercadoPago(this.cart_payment_method.public_key, {
				locale: 'es-AR',
			})

			mp.checkout({
				preference: {
					id: preference_id,
				},
				autoOpen: true,
			})

			// El comprador ya esta adentro del checkout de Mercado Pago, y este camino NO se va del
			// SPA. Si cierra el modal sin pagar, el boton tiene que estar vivo para que pueda
			// reintentar: sin esto quedaba deshabilitado con el spinner para siempre, y encima con
			// el pedido ya creado.
			this.procesando = false
		},
		/**
		 * Indica si un valor de formulario está vacío o solo contiene espacios.
		 *
		 * @param {string} value
		 * @returns {boolean}
		 */
		is_blank_field(value) {
			return !value || String(value).trim() === ''
		},
		/**
		 * Arma la lista de campos faltantes del checkout invitado.
		 *
		 * @returns {string[]}
		 */
		collect_guest_checkout_errors() {
			const errors = []
			const buyer = this.$store.state.cart.buyer

			if (this.is_blank_field(buyer.name)) {
				errors.push('Nombre y apellido')
			}
			if (this.is_blank_field(buyer.phone)) {
				errors.push('Teléfono')
			}
			if (this.is_blank_field(buyer.email)) {
				errors.push('Correo electrónico')
			}
			// Con las direcciones nuevas y envio a domicilio la ciudad no se pide (Buyer.vue,
			// `pide_ciudad`): es la localidad de la direccion elegida, que valida collect_envio_errors().
			let ciudad_de_la_direccion = this.direcciones_de_envio_activas && this.cart.deliver == 1
			if (!ciudad_de_la_direccion && this.is_blank_field(buyer.ciudad)) {
				errors.push('Ciudad')
			}
			if (
				this.flag_activo(this.commerce.online_configuration.pedir_barrio_al_registrarse)
				&& this.is_blank_field(buyer.barrio)
			) {
				errors.push('Barrio')
			}
			// La direccion solo es obligatoria si el comprador eligio envio a domicilio
			// (deliver == 1). Con retiro por local (deliver == 0) no hace falta, y con envio por
			// correo (Zipnova) la valida collect_envio_errors() campo por campo. Con las direcciones
			// nuevas tampoco se mira este input (no se muestra): la valida collect_envio_errors().
			if (this.cart.deliver == 1 && !this.envio_zipnova_elegido && !this.direcciones_de_envio_activas && this.is_blank_field(buyer.address)) {
				errors.push('Dirección')
			}
			if (this.cart.deliver == null) {
				errors.push('Cómo lo recibís')
			}
			this.collect_envio_errors().forEach(error => {
				errors.push(error)
			})
			if (!this.pedido_a_consultar && !this.cart_payment_method && this.payment_methods.length) {
				errors.push('Cómo pagás')
			}
			if (this.must_select_delivery_day() && !this.has_selected_delivery_day()) {
				errors.push('Qué día te lo llevamos')
			}

			return errors
		},
		/**
		 * Lo que falta de la forma de envio, para los dos flujos (invitado y autenticado):
		 *
		 *   - con envio a domicilio y alguna forma de envio disponible (zonas del negocio o
		 *     Zipnova), hay que elegir una: "¿Cómo te lo enviamos?";
		 *   - si la elegida es de Zipnova, el destino tiene que estar completo (mismas reglas que
		 *     el servidor, ver envio_destino_faltantes) y con sucursal si es retiro en sucursal.
		 *
		 * Los textos son los titulos de las secciones que el comprador ve, con los campos que
		 * faltan entre parentesis.
		 *
		 * @returns {string[]}
		 */
		collect_envio_errors() {
			const errors = []
			if (this.cart.deliver != 1) {
				return errors
			}
			/*
			 * Direcciones nuevas (19/10/2026): primero, que haya una direccion elegida y completa en
			 * "¿A dónde te lo enviamos?". Con Zipnova sin direccion ni siquiera hay correos para
			 * elegir (se cotiza con su codigo postal), asi que el resto se valida despues.
			 */
			if (this.direcciones_de_envio_activas) {
				let error_de_direccion = this.error_de_direccion_de_entrega()
				if (error_de_direccion) {
					errors.push(error_de_direccion)
					return errors
				}
			}
			let hay_formas = this.delivery_zones.length > 0 || !!this.commerce.envios_correo
			if (hay_formas && !this.cart_delivery_zone && !this.cart_envio_opcion) {
				errors.push('¿Cómo te lo enviamos?')
				return errors
			}
			/*
			 * 🔴 Direcciones nuevas + correo: la cotizacion tiene que ser para el codigo postal de la
			 * direccion elegida. Si quedo de otro (se cambio la direccion con una cotizacion en vuelo,
			 * o una respuesta vieja piso el codigo postal), el paquete se cobraria a otro destino: se
			 * suelta la opcion y el cotizador vuelve a cotizar al de la direccion (lo mira por el
			 * cambio de codigo postal). tienda-api tambien lo rechaza (422 `opcion_envio`).
			 */
			if (this.direcciones_de_envio_activas && this.envio_zipnova_elegido && this.cart_direccion_envio) {
				let cp_de_la_direccion = codigo_postal_para_cotizar(this.cart_direccion_envio.zip_code)
				// Misma comparación que tienda-api (`mismo_codigo_postal`): "X5000ABC" y "5000" son el mismo lugar.
				if (cp_de_la_direccion && !mismo_codigo_postal(cp_de_la_direccion, this.$store.state.cart.envio.zipcode)) {
					this.$store.commit('cart/set_envio_zipcode', '')
					errors.push('¿Cómo te lo enviamos? (el envío estaba calculado para otro código postal: elegilo de nuevo)')
					return errors
				}
			}
			if (this.envio_zipnova_elegido) {
				let faltantes = this.envio_destino_faltantes()
				if (faltantes.length) {
					let etiquetas = []
					faltantes.forEach(clave => {
						etiquetas.push(this.envio_destino_etiqueta(clave))
					})
					this.$store.commit('cart/set_envio_errores_destino', faltantes)
					let titulo = this.cart_envio_opcion.es_punto_de_retiro ? '¿Quién lo retira en la sucursal?' : '¿A dónde te lo enviamos?'
					// Con las direcciones nuevas, DireccionEnvio solo tiene los datos de contacto.
					if (this.direcciones_de_envio_activas && !this.cart_envio_opcion.es_punto_de_retiro) {
						titulo = '¿Quién recibe el paquete?'
					}
					errors.push(titulo + ' (' + etiquetas.join(', ') + ')')
				}
			}
			return errors
		},
		/**
		 * Direcciones nuevas, comprador con cuenta: si en el buscador hay una direccion NUEVA
		 * completa que todavia no guardo, el pedido no sale (iria a la direccion que sigue elegida,
		 * que no es la que esta mirando): se le dice exactamente que tocar y se lo lleva ahi.
		 *
		 * @returns {boolean} true si aviso; el que llama corta ahi.
		 */
		avisar_direccion_sin_confirmar() {
			if (!this.direcciones_de_envio_activas || this.cart.deliver != 1 || !this.$store.state.cart.direccion_sin_confirmar) {
				return false
			}
			this.$toast.error('Tocá «Guardar y usar esta dirección» para confirmar la dirección nueva.')
			this.scroll_a_seccion('direccion-de-entrega')
			return true
		},
		/**
		 * Lo que le falta a la direccion de entrega (direcciones nuevas): que este elegida, y que
		 * tenga calle, altura, localidad y provincia. El buscador ya no deja confirmar una
		 * incompleta; esto cubre una guardada vieja o una que vino del carrito del servidor.
		 *
		 * El codigo postal NO se le exige a la direccion: el que vale para el correo es el cotizado
		 * (`envio.zipcode`), y una direccion guardada de antes de que el comercio conectara Zipnova
		 * puede no tenerlo —ahi el cotizador muestra su input de siempre—. Si falta, lo marca
		 * `envio_destino_faltantes()` como "Código postal" del destino.
		 *
		 * @returns {string} El texto para el aviso, o '' si esta todo.
		 */
		error_de_direccion_de_entrega() {
			if (!this.cart_direccion_envio) {
				return '¿A dónde te lo enviamos?'
			}
			let faltantes = faltantes_de_direccion(this.cart_direccion_envio, false, false)
			if (!faltantes.length) {
				return ''
			}
			let etiquetas = []
			faltantes.forEach(clave => {
				etiquetas.push(etiqueta_de_campo(clave))
			})
			return '¿A dónde te lo enviamos? (' + etiquetas.join(', ') + ')'
		},
		/**
		 * Arma la lista de datos faltantes del checkout autenticado.
		 *
		 * @returns {string[]}
		 */
		collect_authenticated_checkout_errors() {
			const errors = []

			if (this.cart.deliver == null) {
				errors.push('Cómo lo recibís')
			}
			if (
				this.cart.deliver
				&& !this.envio_zipnova_elegido
				&& !this.direcciones_de_envio_activas
				&& this.user
				&& (
					(this.user.comercio_city_client && this.user.comercio_city_client.address == '')
					&& (this.user.address == '')
				)
			) {
				errors.push('Dónde te lo llevamos')
			}
			// Forma de envio (zona del negocio u opcion de Zipnova) y destino del correo. Hasta el
			// 14/9/2026 aca decia 'Costo del envío', que era el titulo de la seccion vieja.
			this.collect_envio_errors().forEach(error => {
				errors.push(error)
			})
			// Va despues del envio porque en la pantalla "¿Cómo pagás?" esta debajo de las
			// secciones de envio: el aviso lista lo que falta en el orden en que se ve.
			if (!this.pedido_a_consultar && !this.cart_payment_method && this.payment_methods.length) {
				errors.push('Cómo pagás')
			}
			if (this.user && this.user.seller_id && !this.buyer_id) {
				errors.push('Cliente de este pedido')
			}
			if (this.must_select_delivery_day() && !this.has_selected_delivery_day()) {
				errors.push('Qué día te lo llevamos')
			}

			return errors
		},
		/**
		 * Indica si la tienda exige elegir un día de entrega: hay días configurados Y el
		 * select tiene sentido para el método de entrega elegido (DeliveryDay.vue solo lo
		 * muestra con envío a domicilio, deliver === 1 — retiro por local no usa día de
		 * entrega). Antes solo miraba delivery_day.models.length, así que un comercio con
		 * días configurados y un comprador que elegía retiro por local quedaba exigiendo
		 * un campo que la interfaz nunca ofrecía completar.
		 *
		 * @returns {boolean}
		 */
		must_select_delivery_day() {
			return this.cart.deliver === 1 && this.$store.state.delivery_day.models.length > 0
		},
		/**
		 * Indica si el comprador ya seleccionó un día de entrega válido.
		 *
		 * @returns {boolean}
		 */
		has_selected_delivery_day() {
			const fecha_entrega = this.$store.state.cart.cart.fecha_entrega
			return fecha_entrega && Number(fecha_entrega) !== 0
		},
		/**
		 * Muestra al comprador todo lo que le falta completar, en una sola notificación.
		 *
		 * 🔴 Los nombres que se listan acá son los TÍTULOS DE LAS SECCIONES que el comprador está
		 * viendo, no los del modelo. Antes decían "Metodo de entrega" o "Precio de envio" mientras
		 * la pantalla mostraba "¿Cómo lo recibís?" y "Costo del envío": el comprador leía el aviso
		 * y no tenía a dónde ir. Si se renombra una sección, se renombra también acá.
		 *
		 * @param {string[]} errors
		 */
		show_checkout_validation_errors(errors) {
			if (!errors.length) {
				return
			}

			// Direcciones nuevas: sin direccion de entrega, ademas del aviso se lleva al comprador
			// al bloque, que es donde la elige o la carga.
			if (this.direcciones_de_envio_activas && this.cart.deliver == 1 && this.error_de_direccion_de_entrega()) {
				this.scroll_a_seccion('direccion-de-entrega')
			}

			if (errors.length === 1) {
				this.$toast.error('Te falta completar: ' + errors[0])
				return
			}

			this.$toast.error('Te falta completar: ' + errors.join(', '))
		},
		check() {
			// Política común para pedido y Payway: validar en Payment, donde todavía están
			// los datos del comprador, antes de identificar, tokenizar o crear un pedido.
			if (this.redirect_to_login_if_no_session()) {
				return false
			}
			if (this.avisar_direccion_sin_confirmar()) {
				return false
			}
			const checkout_errors = !this.authenticated && this.puede_comprar_sin_login
				? this.collect_guest_checkout_errors()
				: this.collect_authenticated_checkout_errors()
			if (checkout_errors.length) {
				this.show_checkout_validation_errors(checkout_errors)
				return false
			}
			return true
		}
	}
}
</script>
