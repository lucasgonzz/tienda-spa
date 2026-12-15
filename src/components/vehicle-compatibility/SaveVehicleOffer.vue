<template>
	<div
	class="save-vehicle-offer"
	role="status">
		<p class="save-vehicle-offer__text mb-0">
			Estabas buscando repuestos para <strong>{{ text }}</strong>. ¿Lo guardás en Mis vehículos?
		</p>
		<div class="save-vehicle-offer__actions">
			<b-button
			size="sm"
			variant="primary"
			:disabled="saving"
			@click="accept">
				<b-spinner
				v-if="saving"
				small></b-spinner>
				<span v-else>Guardar</span>
			</b-button>
			<b-button
			size="sm"
			variant="outline-secondary"
			:disabled="saving"
			@click="dismiss">
				No, gracias
			</b-button>
		</div>
	</div>
</template>
<script>
import { vehicle_error_message } from '@/store/buyer_vehicles'

/**
 * Oferta de guardar el vehículo que el navegador ya tenía activo cuando el comprador inicia
 * sesión y ese vehículo no está entre sus guardados (`buyer_vehicles.offer`). Va dentro del
 * bloque del vehículo y no en un modal: no interrumpe un login hecho desde el checkout.
 */
export default {
	name: 'SaveVehicleOffer',
	data() {
		return {
			/* Se está guardando. */
			saving: false,
		}
	},
	computed: {
		/* Vehículo ofrecido (filtro del navegador). */
		offer() {
			return this.$store.state.buyer_vehicles.offer
		},
		/* «Marca Modelo [Versión] Año» del vehículo ofrecido. */
		text() {
			const offer = this.offer
			return offer ? [offer.brand, offer.model, offer.version, offer.year].filter(Boolean).join(' ') : ''
		},
	},
	methods: {
		/**
		 * Guarda el vehículo ofrecido en la cuenta.
		 * @returns {Promise}
		 */
		accept() {
			const self = this
			this.saving = true
			return this.$store.dispatch('buyer_vehicles/accept_offer')
			.then(function() {
				self.saving = false
				self.$toast.success('Guardamos el vehículo en tu cuenta')
			})
			.catch(function(error) {
				console.log(error)
				self.saving = false
				self.$toast.error(vehicle_error_message(error))
			})
		},
		/** Descarta la oferta sin guardar nada. */
		dismiss() {
			this.$store.dispatch('buyer_vehicles/dismiss_offer')
		},
	},
}
</script>
<style lang="sass" scoped>
/* Oferta de guardar el vehículo: bloque tintado con el color primario, a tono con la tarjeta. */
.save-vehicle-offer
	display: flex
	flex-wrap: wrap
	align-items: center
	justify-content: space-between
	gap: .75rem 1rem
	padding: .875rem 1rem
	border-radius: 12px
	background-color: color-mix(in srgb, var(--primary-color, #d9363e) 7%, #fff)
	border: 1px solid color-mix(in srgb, var(--primary-color, #d9363e) 18%, #fff)
	font-size: .9375rem

	&__text
		flex: 1 1 16rem
		min-width: 0

	&__actions
		display: flex
		flex-wrap: wrap
		gap: .5rem

		.btn
			min-height: 40px
			border-radius: 999px
			font-weight: 600

	@media (max-width: 479px)
		&__actions
			width: 100%

			.btn
				flex: 1 1 0
</style>
