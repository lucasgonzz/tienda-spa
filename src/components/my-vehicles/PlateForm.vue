<template>
	<form
	class="plate-form"
	@submit.prevent="lookup">
		<label class="plate-form__label mb-0">
			Patente
			<input
			v-model.trim="plate"
			class="form-control"
			type="text"
			maxlength="12"
			autocomplete="off"
			autocapitalize="characters"
			spellcheck="false"
			placeholder="AB123CD"
			:disabled="loading">
		</label>
		<b-button
		type="submit"
		variant="primary"
		class="plate-form__submit"
		:disabled="!plate || loading">
			{{ loading ? 'Consultando…' : 'Buscar vehículo' }}
		</b-button>
		<p
		v-if="error"
		class="plate-form__error"
		role="status">
			{{ error }}
			<button
			type="button"
			class="btn btn-sm btn-outline-secondary"
			@click="$emit('manual')">
				Cargarlo a mano
			</button>
		</p>
	</form>
</template>
<script>
import { vehicle_error_message } from '@/store/buyer_vehicles'

/**
 * Vía «Patente» de Mis vehículos. Consulta E2 (`scope: 'catalog'`) y NO guarda nada: avisa
 * `found` con el vehículo para que el formulario de catálogo lo muestre precargado y el
 * comprador lo confirme o lo corrija. Ante cualquier error ofrece cargarlo a mano.
 */
export default {
	name: 'PlateForm',
	data() {
		return {
			/* Patente tal como la escribió el comprador. */
			plate: '',
			/* Hay una consulta en vuelo. */
			loading: false,
			/* Mensaje de la última consulta fallida. */
			error: '',
			/* Descarta la respuesta de una consulta vieja si el formulario ya se cerró. */
			request: 0,
		}
	},
	beforeDestroy() {
		this.request++
	},
	methods: {
		/**
		 * Consulta la patente y, si la conoce, avisa el vehículo encontrado.
		 * @returns {Promise|undefined}
		 */
		lookup() {
			if (!this.plate || this.loading) {
				return
			}
			const self = this
			const request = ++this.request
			this.loading = true
			this.error = ''
			return this.$store.dispatch('buyer_vehicles/lookup_plate', this.plate)
			.then(function(vehicle) {
				if (request !== self.request) {
					return
				}
				self.loading = false
				self.$emit('found', vehicle)
			})
			.catch(function(error) {
				if (request !== self.request) {
					return
				}
				self.loading = false
				self.error = error && error.response && error.response.status === 404 && error.response.data && error.response.data.message
					? String(error.response.data.message)
					: vehicle_error_message(error)
			})
		},
	},
}
</script>
<style lang="sass">
.plate-form
	display: grid
	grid-template-columns: minmax(0, 16rem) auto
	align-items: end
	justify-content: start
	gap: .75rem
	margin-bottom: .5rem

	@media (max-width: 479px)
		grid-template-columns: minmax(0, 1fr)

.plate-form__error
	grid-column: 1 / -1
	display: flex
	flex-wrap: wrap
	align-items: center
	gap: .5rem .75rem
	margin: 0
	font-size: .88rem
	color: #c0392b
</style>
