<template>
	<!--
		Contenedor del Card Payment Brick de Mercado Pago. Los campos de la tarjeta son iframes de Mercado Pago:
		ni el número ni el código de seguridad existen en nuestro DOM (regla PCI). Las cuotas las define nuestro
		selector, así que el Brick no muestra las suyas ni su botón de pagar.
	-->
	<div class="checkout-tarjeta">
		<p
		v-if="error"
		class="checkout-cuotas__hint"
		role="alert">
			No pudimos cargar el formulario de la tarjeta. Recargá la página o elegí otro medio de pago.
		</p>
		<p
		v-else-if="!listo"
		class="checkout-cuotas__hint"
		role="status">
			Cargando formulario seguro...
		</p>
		<div :id="id_del_contenedor"></div>
	</div>
</template>
<script>
import { registrar, desmontar } from '@/utils/brick_de_tarjeta'

// Tiempo máximo (ms) que se espera a que el Brick avise `onReady` desde que se pide crearlo. Con una public key
// inválida o con Mercado Pago caído el SDK carga pero ni `onReady`, ni `onError`, ni la promesa de `create` avisan:
// sin este plazo el checkout quedaría para siempre en «Cargando formulario seguro...».
const TIEMPO_DE_ESPERA_DEL_BRICK = 15000

/**
 * Monta el Card Payment Brick con la public key del comercio y registra su controlador en `brick_de_tarjeta`
 * (de ahí lo lee el botón de pagar). Lo desmonta al destruirse.
 */
export default {
	name: 'FormularioDeTarjeta',
	props: {
		// Public key de Mercado Pago del comercio (viene en la lista pública de métodos de pago).
		public_key: { type: String, default: '' },
		// Monto con el que se inicializa el Brick (sólo informativo: el cobro lo decide el servidor).
		amount: { type: Number, required: true },
		// Email del comprador, que el Brick usa como pagador.
		email: { type: String, default: '' },
		// Método «Tarjeta» unificado: título visual «Tarjeta» y aviso del BIN para detectar crédito o débito.
		unificada: { type: Boolean, default: false },
	},
	data() {
		return {
			// Id del contenedor donde Mercado Pago dibuja el formulario.
			id_del_contenedor: 'tarjeta-mercado-pago-brick',
			// El formulario terminó de cargar.
			listo: false,
			// No se pudo cargar (SDK bloqueado o error de Mercado Pago).
			error: false,
			// El componente ya se destruyó (el Brick puede llegar tarde y hay que desmontarlo).
			destruido: false,
			// Timer del plazo de espera de onReady (null si no hay uno corriendo).
			temporizador: null,
		}
	},
	mounted() {
		this.montar_brick()
	},
	beforeDestroy() {
		this.destruido = true
		this.cancelar_temporizador()
		desmontar()
	},
	methods: {
		/**
		 * Crea el Brick. El SDK (`sdk.mercadopago.com/js/v2`) lo carga public/index.html.
		 *
		 * @returns {void}
		 */
		montar_brick() {
			let self = this
			// Sin public key (el comercio no tiene la cuenta conectada) o sin SDK no hay formulario posible.
			if (!this.public_key || typeof window === 'undefined' || !window.MercadoPago) {
				this.error = true
				return
			}
			// Si pasa el plazo sin onReady, se muestra el aviso y el comprador puede elegir otro medio de pago.
			this.temporizador = setTimeout(function() {
				self.temporizador = null
				if (!self.listo && !self.destruido) {
					self.error = true
				}
			}, TIEMPO_DE_ESPERA_DEL_BRICK)
			let creacion
			try {
				creacion = this.crear_brick(new window.MercadoPago(this.public_key, { locale: 'es-AR' }))
			} catch (e) {
				// El SDK puede tirar al construirse (clave inválida) o al crear el Brick: se avisa, no se queda cargando.
				this.cancelar_temporizador()
				this.error = true
				return
			}
			creacion
			.then(function(controlador) {
				if (self.destruido) {
					controlador.unmount()
					return
				}
				registrar(controlador)
			})
			.catch(function() {
				self.cancelar_temporizador()
				self.error = true
			})
		},
		/**
		 * Frena el timer del plazo de espera, si hay uno.
		 *
		 * @returns {void}
		 */
		cancelar_temporizador() {
			if (this.temporizador !== null) {
				clearTimeout(this.temporizador)
				this.temporizador = null
			}
		},
		/**
		 * Pide a Mercado Pago el Card Payment Brick.
		 *
		 * @param {object} mp Instancia de `new MercadoPago(...)`.
		 * @returns {Promise<object>} Controlador del Brick.
		 */
		crear_brick(mp) {
			let self = this
			let visual = { hidePaymentButton: true }
			let callbacks_de_deteccion = {}
			if (this.unificada) {
				// Un solo formulario para crédito y débito: el título visual es «Tarjeta» y el BIN que avisa el Brick
				// (sólo vive en el evento, no se guarda) sirve para detectar el tipo.
				visual.texts = { formTitle: 'Tarjeta' }
				callbacks_de_deteccion.onBinChange = function(bin) {
					self.$emit('bin-change', bin, mp)
				}
			}
			return mp.bricks().create('cardPayment', this.id_del_contenedor, {
				initialization: {
					amount: this.amount,
					payer: { email: this.email },
				},
				customization: {
					// Las cuotas las elige el comprador en nuestro selector: el Brick no ofrece las suyas.
					paymentMethods: { maxInstallments: 1, minInstallments: 1 },
					// El botón de pagar es el del checkout.
					visual: visual,
				},
				callbacks: {
					...callbacks_de_deteccion,
					// También si llega pasado el plazo: el formulario funciona y el aviso de error se retira.
					onReady() {
						self.cancelar_temporizador()
						self.listo = true
						self.error = false
					},
					// El Brick lo lista como callback del formulario. Acá NO se cobra: el cobro lo hace el botón del
					// checkout (BtnSave) con getFormData(), así que sólo se devuelve una promesa resuelta.
					onSubmit() {
						return Promise.resolve()
					},
					onError() {
						self.cancelar_temporizador()
						self.error = true
					},
				},
			})
		},
	},
}
</script>
