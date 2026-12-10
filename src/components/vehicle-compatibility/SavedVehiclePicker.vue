<template>
	<div class="saved-vehicle-picker">
		<label class="saved-vehicle-picker__label mb-0">
			Mis vehículos
			<select
			class="custom-select"
			:value="selected_id"
			@change="choose($event.target.value)">
				<option value="">Elegí uno de tus vehículos</option>
				<option
				v-for="vehicle in vehicles"
				:key="vehicle.id"
				:value="String(vehicle.id)"
				:disabled="!can_choose(vehicle)">
					{{ label_of(vehicle) }}{{ can_choose(vehicle) ? '' : ' (todavía sin repuestos)' }}
				</option>
			</select>
		</label>
		<button
		type="button"
		class="btn btn-sm btn-link saved-vehicle-picker__manage"
		@click="manage">
			Administrar mis vehículos
		</button>
	</div>
</template>
<script>
import { vehicle_label, to_filter_vehicle, same_vehicle } from '@/helpers/buyer_vehicles'

/**
 * Select «Mis vehículos» dentro del bloque del vehículo (Inicio y Catálogo): el comprador
 * elige con cuál de sus autos guardados compra y el catálogo se filtra con él. Los vehículos que
 * no se pueden usar de filtro (sin modelo del catálogo o sin año) aparecen deshabilitados.
 * Elegir uno llama a `vehicle_compatibility/select_vehicle`, igual que el selector manual.
 */
export default {
	name: 'SavedVehiclePicker',
	props: {
		/** El selector está en Catálogo: el destino conserva la vista (igual que `select_vehicle`). */
		catalog: {
			type: Boolean,
			default: false,
		},
	},
	computed: {
		/* Vehículos guardados del comprador. */
		vehicles() {
			return this.$store.state.buyer_vehicles.models
		},
		/* Vehículo activo del filtro. */
		active_vehicle() {
			return this.$store.getters['vehicle_compatibility/active_vehicle']
		},
		/* Id (como texto, para el select) del guardado que coincide con el activo, o ''. */
		selected_id() {
			const match = this.vehicles.find(vehicle => same_vehicle(this.active_vehicle, vehicle))
			return match ? String(match.id) : ''
		},
	},
	methods: {
		/**
		 * Si el vehículo guardado alcanza para filtrar el catálogo.
		 * @param {object} vehicle Vehículo guardado.
		 * @returns {boolean}
		 */
		can_choose(vehicle) {
			return to_filter_vehicle(vehicle) !== null
		},
		/**
		 * Texto de la opción.
		 * @param {object} vehicle Vehículo guardado.
		 * @returns {string}
		 */
		label_of(vehicle) {
			return vehicle_label(vehicle)
		},
		/**
		 * Aplica el vehículo elegido al filtro del catálogo.
		 * @param {string} id Id elegido ('' si vuelve a la opción vacía: no hace nada).
		 */
		choose(id) {
			const vehicle = this.vehicles.find(item => String(item.id) === id)
			const filter = to_filter_vehicle(vehicle)
			if (filter) {
				this.$store.dispatch('vehicle_compatibility/select_vehicle', { vehicle: filter, catalog: this.catalog })
			}
		},
		/** Lleva a Mi cuenta con «Mis vehículos» abierto. */
		manage() {
			this.$router.push({ name: 'Configuration', query: { abrir: 'mis-vehiculos' } }).catch(() => {})
		},
	},
}
</script>
<style lang="sass" scoped>
.saved-vehicle-picker
	display: flex
	flex-wrap: wrap
	align-items: flex-end
	gap: .25rem .75rem

	&__label
		flex: 1 1 16rem
		max-width: 28rem

	&__manage
		padding-left: 0
</style>
