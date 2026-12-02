<template>
	<!--
		Control [−] N [+] de una línea del carrito (ticket 190 de Truvari).
		@click.stop en la RAÍZ: la tarjeta entera navega a la ficha en las plantillas clasico y comerciocity, y
		ningún clic de este control (botón, número, espacio entre botones) debe subir hasta ahí.
	-->
	<div
	class="cart-amount-stepper"
	:class="{ 'cart-amount-stepper--ocupado': guardando }"
	:aria-busy="guardando ? 'true' : 'false'"
	@click.stop>
		<div
		class="cart-amount-stepper__control">
			<button
			type="button"
			class="cart-amount-stepper__btn"
			:aria-label="'Restar una unidad de ' + nombre"
			:disabled="guardando || !estado.puede_restar"
			@click.stop="cambiar(-1)">
				<i class="bi bi-dash-lg" aria-hidden="true"></i>
			</button>

			<!-- La cantidad se anuncia a lectores de pantalla cada vez que cambia. -->
			<span
			class="cart-amount-stepper__cantidad"
			aria-live="polite">
				<span
				v-if="propio"
				class="spinner-border spinner-border-sm"
				role="status"
				aria-hidden="true"></span>
				<template v-else>{{ estado.cantidad }}</template>
			</span>

			<button
			type="button"
			class="cart-amount-stepper__btn"
			:aria-label="'Sumar una unidad de ' + nombre"
			:title="estado.en_tope ? 'Máximo disponible: ' + tope : null"
			:disabled="guardando || !estado.puede_sumar"
			@click.stop="cambiar(1)">
				<i class="bi bi-plus-lg" aria-hidden="true"></i>
			</button>
		</div>

		<!-- Sólo en el tope: avisa por qué el + está apagado. -->
		<p
		v-if="estado.en_tope"
		class="cart-amount-stepper__tope">
			Máximo disponible
		</p>
	</div>
</template>
<script>
/**
 * Control de cantidad (+ y −) de una línea del carrito: artículo, promoción de vinoteca o combo.
 *
 * La lógica pura (tope de stock, estado de los botones, siguiente cantidad) vive en
 * `@/helpers/cantidad_en_carrito`; el cambio en sí lo hace la acción `cart/cambiar_cantidad_linea`, que
 * decide entre el carrito local del invitado y el PUT al servidor. Este componente sólo traduce un clic en
 * una cantidad nueva, muestra el estado de espera de la propia línea y avisa si algo falla.
 *
 * Carga: no usa el indicador global (`auth/setLoading`): un overlay de pantalla completa en cada clic de +
 * rompe el uso. El estado de espera se ve en la misma línea (spinner y `aria-busy`).
 */
import { tope_de_linea, estado_del_control, siguiente_cantidad, tipo_de_linea } from '@/helpers/cantidad_en_carrito'
import { consultas_de_stock_activas } from '@/helpers/consultas_de_stock'
import { escapar_html } from '@/store/cart'
export default {
	name: 'CartAmountStepper',
	props: {
		/** Línea del carrito (artículo, promo o combo) tal como está en el store. */
		linea: Object,
	},
	data() {
		return {
			/* Esta línea es la que inició el guardado en vuelo (muestra el spinner en lugar del número). */
			propio: false,
		}
	},
	computed: {
		/** Nombre de la línea para las etiquetas de accesibilidad. */
		nombre() {
			return this.linea.name
		},
		/** Hay un guardado del carrito en vuelo (de esta o de otra línea): todos los botones esperan. */
		guardando() {
			return !!this.$store.state.cart.saving
		},
		/** Máximo de unidades de la línea o null si no hay tope. */
		tope() {
			let config = (this.commerce && this.commerce.online_configuration) || {}
			return tope_de_linea(this.linea, config, consultas_de_stock_activas(this.commerce))
		},
		/** Estado de los botones y de la cantidad mostrada. */
		estado() {
			return estado_del_control(this.linea, this.tope, this.flag_activo(this.linea.precio_pausado))
		},
	},
	methods: {
		/**
		 * Precio unitario nuevo de un artículo del invitado: la cantidad puede cambiar de tramo de precio por
		 * cantidad. Con logueado lo fija el servidor; promos y combos conservan el precio del pivote.
		 *
		 * @param {number} cantidad cantidad nueva
		 * @returns {number|undefined} undefined si no hay que pisar el precio
		 */
		precio_nuevo(cantidad) {
			if (tipo_de_linea(this.linea) !== 'articulo' || this.$store.state.cart.cart.id) {
				return undefined
			}
			let precio = this.precio_por_cantidad(this.linea, cantidad, false)
			if (precio === null || precio === undefined) {
				precio = this.articlePriceEfectivo(this.linea, false)
			}
			return typeof precio === 'number' && isFinite(precio) ? precio : undefined
		},
		/**
		 * Suma o resta una unidad. No hace nada si la cantidad no corresponde (baja de 1 o pasa el tope).
		 *
		 * @param {number} delta +1 o -1
		 */
		cambiar(delta) {
			let self = this
			let cantidad = siguiente_cantidad(this.estado.cantidad, delta, this.tope)
			if (cantidad === null || this.guardando) {
				return
			}
			this.propio = true
			this.$store.dispatch('cart/cambiar_cantidad_linea', {
				item: this.linea,
				amount: cantidad,
				price: this.precio_nuevo(cantidad),
			})
			.catch(err => {
				let datos = err && err.response && err.response.data
				// El mensaje del servidor puede traer nombres de artículos: se escapa antes del toast.
				self.$toast.error(datos && datos.codigo === 'consulta_stock'
					? escapar_html(datos.message)
					: 'No pudimos cambiar la cantidad. Probá de nuevo.')
			})
			.finally(() => {
				self.propio = false
			})
		},
	},
}
</script>
<style lang="sass" scoped>
// Sobrio: botones outline con el color de acento del sitio, sin sombras.
.cart-amount-stepper
	display: flex
	flex-direction: column
	align-items: center
	max-width: 100%
	margin: 8px 0

	.cart-amount-stepper__control
		display: flex
		align-items: center
		justify-content: center
		max-width: 100%

	.cart-amount-stepper__btn
		flex: 0 0 auto
		display: inline-flex
		align-items: center
		justify-content: center
		width: 36px
		height: 36px
		padding: 0
		border: 1px solid var(--primary-color, #6c757d)
		border-radius: 8px
		background: transparent
		color: var(--primary-color, #6c757d)
		cursor: pointer
		transition: opacity .15s

		&:disabled
			opacity: .35
			cursor: default

		&:focus-visible
			outline: 2px solid var(--primary-color, #6c757d)
			outline-offset: 2px

	.cart-amount-stepper__cantidad
		flex: 1 1 auto
		min-width: 2.5ch
		text-align: center
		font-weight: 600
		font-variant-numeric: tabular-nums

	.cart-amount-stepper__tope
		margin: 4px 0 0
		font-size: .75rem
		color: #6c757d

// En teléfono los botones miden al menos 44x44 (área táctil mínima).
@media (max-width: 576px)
	.cart-amount-stepper .cart-amount-stepper__btn
		width: 44px
		height: 44px

@media (prefers-reduced-motion: reduce)
	.cart-amount-stepper .cart-amount-stepper__btn
		transition: none
</style>
