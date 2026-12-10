<template>
	<div class="my-vehicles">
		<p
		v-if="loading"
		class="my-vehicles__status">
			<b-spinner
			small
			class="m-r-10"></b-spinner>
			Cargando tus vehículos...
		</p>

		<p
		v-else-if="load_error"
		class="my-vehicles__status my-vehicles__status--error">
			{{ load_error }}
		</p>

		<template v-else>
			<!-- Alta de un vehículo: dos vías para llegar al modelo exacto. -->
			<div
			v-if="adding"
			class="my-vehicles__add">
				<div
				v-if="plate_enabled"
				class="my-vehicles__modes"
				role="group"
				aria-label="Cómo cargar el vehículo">
					<button
					type="button"
					class="btn btn-sm"
					:class="add_mode === 'plate' ? 'btn-primary' : 'btn-outline-secondary'"
					:aria-pressed="add_mode === 'plate'"
					@click="set_add_mode('plate')">
						Patente
					</button>
					<button
					type="button"
					class="btn btn-sm"
					:class="add_mode === 'catalog' ? 'btn-primary' : 'btn-outline-secondary'"
					:aria-pressed="add_mode === 'catalog'"
					@click="set_add_mode('catalog')">
						Marca, modelo, versión y año
					</button>
				</div>

				<plate-form
				v-if="add_mode === 'plate'"
				@found="plate_found"
				@manual="set_add_mode('catalog')"></plate-form>

				<catalog-form
				v-else
				:key="form_key"
				:prefill="prefill"
				@saved="close_add"
				@cancel="close_add"></catalog-form>

				<button
				v-if="add_mode === 'plate'"
				type="button"
				class="my-vehicles__link"
				@click="close_add">
					Cancelar
				</button>
			</div>

			<template v-else>
				<p
				v-if="!vehicles.length"
				class="my-vehicles__status">
					Todavía no guardaste ningún vehículo.
				</p>
				<div
				v-else
				class="my-vehicles__list">
					<vehicle-card
					v-for="vehicle in vehicles"
					:key="vehicle.id"
					:vehicle="vehicle"></vehicle-card>
				</div>

				<button
				v-if="can_add"
				type="button"
				class="my-vehicles__link"
				@click="open_add">
					<i class="bi bi-plus-circle"></i>
					{{ vehicles.length ? 'Agregar otro vehículo' : 'Agregar un vehículo' }}
				</button>
				<p
				v-else
				class="my-vehicles__status">
					Llegaste al máximo de {{ max_vehicles }} vehículos. Para sumar otro, borrá alguno.
				</p>
			</template>
		</template>
	</div>
</template>
<script>
import VehicleCard from '@/components/my-vehicles/VehicleCard'
import PlateForm from '@/components/my-vehicles/PlateForm'
import CatalogForm from '@/components/my-vehicles/CatalogForm'
import { vehicle_error_message } from '@/store/buyer_vehicles'

/* Tope de vehículos por comprador que impone tienda-api (E3). */
const MAX_VEHICLES = 10

/**
 * Orquestador de «Mis vehículos»: arma el layout y reparte el trabajo entre la lista de tarjetas,
 * el formulario de patente y el formulario de catálogo. La lista vive en el store
 * `buyer_vehicles`; acá sólo se decide qué se ve (lista o alta) y se pasa el vehículo encontrado
 * por patente al formulario para que el comprador lo confirme o lo corrija.
 */
export default {
	name: 'MyVehicles',
	components: {
		VehicleCard,
		PlateForm,
		CatalogForm,
	},
	data() {
		return {
			/* Se está agregando un vehículo (en vez de ver la lista). */
			adding: false,
			/* Vía elegida para agregar: 'plate' o 'catalog'. */
			add_mode: 'catalog',
			/* Vehículo encontrado por patente, para confirmar o corregir en el formulario. */
			prefill: null,
			/* Fuerza armar el formulario de cero cuando cambia el origen de los datos. */
			form_key: 0,
			/* Error al traer la lista (no hay a qué volver). */
			load_error: '',
			max_vehicles: MAX_VEHICLES,
		}
	},
	computed: {
		vehicles() {
			return this.$store.state.buyer_vehicles.models
		},
		/* La lista del store es la de ESTE comprador (se carga una vez por comprador). */
		loaded() {
			const user = this.$store.state.auth.user
			return !!(user && this.$store.state.buyer_vehicles.loaded_for === user.id)
		},
		loading() {
			return !this.loaded && !this.load_error
		},
		plate_enabled() {
			return this.$store.getters['vehicle_compatibility/plate_enabled']
		},
		can_add() {
			return this.vehicles.length < MAX_VEHICLES
		},
	},
	created() {
		this.load_if_needed()
	},
	methods: {
		/** Trae la lista del comprador si todavía no está cargada. */
		load_if_needed() {
			if (this.loaded) {
				return
			}
			const self = this
			this.load_error = ''
			this.$store.dispatch('buyer_vehicles/fetch')
			.catch(function(error) {
				console.log(error)
				self.load_error = vehicle_error_message(error)
			})
		},
		/** Abre el alta: por patente si la tienda la consulta, si no por catálogo. */
		open_add() {
			this.prefill = null
			this.form_key++
			this.add_mode = this.plate_enabled ? 'plate' : 'catalog'
			this.adding = true
		},
		/** Vuelve a la lista y descarta el borrador. */
		close_add() {
			this.adding = false
			this.prefill = null
		},
		/**
		 * Cambia de vía de alta. Pasar a catálogo a mano descarta lo que había encontrado la patente.
		 * @param {string} mode 'plate' o 'catalog'.
		 */
		set_add_mode(mode) {
			if (mode === 'catalog' && this.add_mode === 'plate') {
				this.prefill = null
				this.form_key++
			}
			this.add_mode = mode
		},
		/**
		 * La patente devolvió un vehículo: se precarga el formulario de catálogo para que el
		 * comprador lo confirme o lo corrija (la versión siempre se elige a mano).
		 * @param {object} vehicle Vehículo de E2 (`brand_id|null`, `model_id|null`, `year`, `plate`, `in_catalog`).
		 */
		plate_found(vehicle) {
			this.prefill = vehicle
			this.form_key++
			this.add_mode = 'catalog'
		},
	},
}
</script>
<style lang="sass">
.my-vehicles
	text-align: left

	.form-control,
	.custom-select
		min-height: 44px

.my-vehicles__status
	font-size: .88rem
	color: rgba(0, 0, 0, .6)
	margin: 0 0 .75rem

.my-vehicles__status--error
	color: #c0392b
	font-weight: 600

.my-vehicles__list
	margin-bottom: .25rem

.my-vehicles__modes
	display: flex
	flex-wrap: wrap
	gap: .5rem
	margin-bottom: 1rem

.my-vehicles__link
	display: inline-flex
	align-items: center
	gap: .4rem
	min-height: 44px
	padding: .5rem 0
	background: none
	border: none
	font-size: .92rem
	font-weight: 700
	color: var(--secondary-color, #0d6efd)
	cursor: pointer
</style>
