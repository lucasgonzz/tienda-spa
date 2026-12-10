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
.save-vehicle-offer
	display: flex
	flex-wrap: wrap
	align-items: center
	justify-content: space-between
	gap: .5rem .75rem
	padding: .75rem
	border-radius: .5rem
	background-color: rgba(0, 0, 0, .04)

	&__actions
		display: flex
		flex-wrap: wrap
		gap: .5rem
</style>
