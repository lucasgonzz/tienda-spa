<template>
	<!--
		Pago con tarjeta DENTRO de la tienda (método de tipo «Tarjeta Mercado Pago»). Orquestador: sólo arma el
		layout y registra los sub-componentes.

		Orden: primero se eligen las cuotas (los valores los calculó el servidor) y abajo está el formulario
		seguro de Mercado Pago. Si el servidor sólo devuelve 1 pago no hay nada que elegir: se muestra sólo el formulario. El botón de pagar es el de siempre (BtnSave.vue).

		Sin las opciones del servidor (API vieja o falla) no hay forma de pagar con tarjeta: se avisa y se
		deja elegir otro medio de pago.
	-->
	<div class="checkout-cuotas">

		<p
		v-if="no_disponible"
		class="checkout-cuotas__hint"
		role="alert">
			El pago con tarjeta no está disponible en este momento. Elegí otro medio de pago.
		</p>

		<p
		v-else-if="!opciones.length"
		class="checkout-cuotas__hint"
		role="status">
			Calculando las cuotas...
		</p>

		<template v-else>
			<selector-de-cuotas
			v-if="opciones.length > 1"
			:opciones="opciones"
			:elegida="cuotas_elegidas"
			:bloqueado="bloqueado"
			@elegir="elegir"></selector-de-cuotas>

			<formulario-de-tarjeta
			:public_key="payment_method.public_key"
			:amount="monto_inicial"
			:email="email_del_comprador"
			:unificada="unificada"
			@bin-change="al_cambiar_bin"></formulario-de-tarjeta>
		</template>
	</div>
</template>
<script>
import SelectorDeCuotas from './SelectorDeCuotas'
import FormularioDeTarjeta from './FormularioDeTarjeta'
import { es_bin_completo, tipo_de_tarjeta, cuotas_ofrecidas_por_el_proveedor, TIPO_CREDITO } from '@/utils/deteccion_de_tarjeta'
import { hay_intento_incierto, ambito_de_cobro } from '@/utils/brick_de_tarjeta'

/**
 * Orquestador del pago con tarjeta en la página.
 *
 * Al montarse (o sea, cuando el comprador elige este método) guarda el carrito y le pide al servidor los montos
 * por cantidad de cuotas. Todo el estado vive en `state.cart.tarjeta_mp`, que también leen el botón de pagar y
 * el resumen del total.
 */
export default {
	name: 'TarjetaMercadoPago',
	components: { SelectorDeCuotas, FormularioDeTarjeta },
	props: {
		// El método de pago elegido, tal como viene de la lista pública (con `public_key`).
		payment_method: { type: Object, required: true },
	},
	computed: {
		/**
		 * Si es el método «Tarjeta» unificado (marca `tarjeta_unificada` de la API): detecta crédito o débito por el BIN.
		 *
		 * @returns {boolean}
		 */
		unificada() {
			return this.payment_method.tarjeta_unificada === true
		},
		/**
		 * Opciones del servidor sin filtrar: cuando cambian (otro envío, total distinto) hay que volver a detectar.
		 *
		 * @returns {Array}
		 */
		opciones_del_servidor() {
			return this.$store.state.cart.tarjeta_mp.opciones_servidor
		},
		/**
		 * Opciones que calculó el servidor: [{cuotas, valor_cuota, total}].
		 *
		 * @returns {Array}
		 */
		opciones() {
			return this.$store.state.cart.tarjeta_mp.opciones
		},
		/**
		 * Cantidad de cuotas elegida (1 = un pago).
		 *
		 * @returns {number}
		 */
		cuotas_elegidas() {
			return this.$store.state.cart.tarjeta_mp.cuotas
		},
		/**
		 * Si la API no ofrece el pago con tarjeta (no tiene el endpoint o falló).
		 *
		 * @returns {boolean}
		 */
		no_disponible() {
			return this.$store.state.cart.tarjeta_mp.no_disponible
		},
		/**
		 * Mientras el botón de pagar trabaja, el selector queda congelado (la misma bandera que usa el de Checkout Pro).
		 *
		 * @returns {boolean}
		 */
		bloqueado() {
			return this.$store.state.cart.cuotas_bloqueadas || (this.unificada && this.$store.state.cart.tarjeta_mp.incierto)
		},
		/**
		 * Monto con el que se inicializa el formulario: el de 1 pago. Es sólo informativo para Mercado Pago; lo que se
		 * cobra lo decide el servidor con la opción elegida.
		 *
		 * @returns {number}
		 */
		monto_inicial() {
			let un_pago = this.opciones.filter(o => o.cuotas === 1)
			return Number((un_pago.length ? un_pago[0] : this.opciones[0]).total)
		},
		/**
		 * Email del comprador para el formulario: el de la sesión o, si es invitado, el que cargó en el checkout.
		 *
		 * @returns {string}
		 */
		email_del_comprador() {
			let usuario = this.$store.state.auth.user
			if (usuario && usuario.email) {
				return usuario.email
			}
			return this.$store.state.cart.buyer.email || ''
		},
	},
	watch: {
		// Montos nuevos del servidor: lo ofrecido por el proveedor era para los anteriores, se vuelve a consultar.
		opciones_del_servidor() {
			this.detectar()
		},
	},
	created() {
		// Datos de la última tarjeta avisada por el Brick. Se guardan fuera de `data` (sin reactividad) y no salen de
		// este componente: ni al store ni al servidor.
		this.deteccion = { bin: null, mp: null, secuencia: 0 }
		this.$store.commit('cart/set_tarjeta_unificada', this.unificada)
		this.$store.commit('cart/set_tarjeta_incierta', this.unificada && hay_intento_incierto(ambito_de_cobro(this.$store.state)))
		this.cargar_montos()
	},
	beforeDestroy() {
		// Una respuesta del proveedor que llegue después ya no se aplica.
		this.deteccion.secuencia++
		this.deteccion.bin = null
	},
	methods: {
		/**
		 * El Brick avisó que cambió el BIN de la tarjeta (null o incompleto si se borró o se está escribiendo).
		 * Corta de inmediato lo que se mostraba de la tarjeta anterior y consulta la nueva.
		 *
		 * @param {string|null} bin
		 * @param {object} mp Instancia del SDK de Mercado Pago que creó el Brick.
		 * @returns {void}
		 */
		al_cambiar_bin(bin, mp) {
			this.deteccion.bin = es_bin_completo(bin) ? String(bin) : null
			this.deteccion.mp = mp
			this.detectar()
		},
		/**
		 * Detecta el tipo de la tarjeta con su BIN: si es de crédito, ofrece las cuotas que el servidor y el proveedor
		 * ofrecen para el monto de cada opción; con débito, prepaga, sin detectar o ante un error, queda en 1 pago.
		 * Sólo aplica la respuesta de la última consulta.
		 *
		 * @returns {Promise<void>}
		 */
		detectar() {
			let self = this
			let estado = this.deteccion
			let secuencia = ++estado.secuencia
			// Un cobro de resultado incierto se reintenta tal cual: la elección queda congelada hasta resolverlo.
			if (!this.unificada || hay_intento_incierto(ambito_de_cobro(this.$store.state))) {
				return Promise.resolve()
			}
			this.$store.commit('cart/set_cuotas_permitidas_de_tarjeta', null)
			if (!estado.bin || !estado.mp || !this.opciones_del_servidor.length) {
				return Promise.resolve()
			}
			let bin = estado.bin
			let mp = estado.mp
			let opciones = this.opciones_del_servidor
			let vigente = () => secuencia === estado.secuencia && !self._isDestroyed && !hay_intento_incierto(ambito_de_cobro(self.$store.state))
			return tipo_de_tarjeta(mp, bin)
			.then(function(tipo) {
				if (!vigente() || tipo !== TIPO_CREDITO) {
					return null
				}
				return cuotas_ofrecidas_por_el_proveedor(mp, bin, opciones)
			})
			.then(function(permitidas) {
				if (permitidas && vigente()) {
					self.$store.commit('cart/set_cuotas_permitidas_de_tarjeta', permitidas)
				}
			})
		},
		/**
		 * Guarda el carrito (el servidor calcula sobre lo guardado) y pide los montos.
		 *
		 * @returns {Promise<void>}
		 */
		cargar_montos() {
			let self = this
			return this.$store.dispatch('cart/save', { avisar_no_disponibles: false })
			.then(function() {
				return self.$store.dispatch('cart/cargar_montos_de_tarjeta')
			})
			.catch(function() {
				self.$store.commit('cart/set_tarjeta_no_disponible', true)
			})
		},
		/**
		 * El comprador eligió una cantidad de cuotas.
		 *
		 * @param {number} cuotas
		 * @returns {void}
		 */
		elegir(cuotas) {
			this.$store.commit('cart/set_cuotas_de_tarjeta', cuotas)
		},
	},
}
</script>
