<template>
	<div class="checkout-option vehicle-card vehicle-card--fixed">
		<i
		class="bi bi-car-front checkout-option__icon"
		aria-hidden="true"></i>

		<div class="checkout-option__body">
			<!-- Edición del alias en línea. -->
			<form
			v-if="editing"
			class="vehicle-card__edit"
			@submit.prevent="save_alias">
				<label class="vehicle-card__edit-label mb-0">
					Nombre para este vehículo
					<input
					v-model.trim="alias"
					class="form-control"
					type="text"
					maxlength="60"
					autocomplete="off"
					placeholder="Ej.: Mi Gol">
				</label>
				<div class="vehicle-card__actions">
					<b-button
					type="submit"
					size="sm"
					variant="primary"
					:disabled="busy"
					class="vehicle-card__action">
						<b-spinner
						v-if="busy"
						small></b-spinner>
						<span v-else>Guardar</span>
					</b-button>
					<b-button
					size="sm"
					variant="outline-secondary"
					:disabled="busy"
					class="vehicle-card__action"
					@click="editing = false">
						Cancelar
					</b-button>
				</div>
			</form>

			<template v-else>
				<p class="checkout-option__name vehicle-card__name">
					{{ title }}
					<span
					v-if="vehicle.is_default"
					class="vehicle-card__default">Predeterminado</span>
				</p>
				<p
				v-if="detail"
				class="checkout-option__description">
					{{ detail }}
				</p>
				<p
				v-if="vehicle.plate"
				class="checkout-option__description">
					Patente {{ vehicle.plate }}
				</p>
				<p
				v-if="notice"
				class="checkout-option__description vehicle-card__notice">
					<i class="bi bi-info-circle" aria-hidden="true"></i>
					{{ notice }}
				</p>

				<div class="vehicle-card__actions">
					<b-button
					size="sm"
					variant="outline-secondary"
					:disabled="busy"
					class="vehicle-card__action"
					@click="start_editing">
						Editar nombre
					</b-button>
					<b-button
					v-if="!vehicle.is_default"
					size="sm"
					variant="outline-secondary"
					:disabled="busy"
					class="vehicle-card__action"
					@click="make_default">
						<b-spinner
						v-if="busy"
						small></b-spinner>
						<span v-else>Usar como predeterminado</span>
					</b-button>
					<b-button
					size="sm"
					variant="outline-danger"
					:disabled="busy"
					class="vehicle-card__action"
					@click="remove">
						Borrar
					</b-button>
				</div>
			</template>
		</div>
	</div>
</template>
<script>
import { vehicle_label, parts_notice } from '@/helpers/buyer_vehicles'
import { vehicle_error_message } from '@/store/buyer_vehicles'

/**
 * Un vehículo guardado: nombre (alias o «Marca Modelo [Versión] [Año]»), detalle, patente,
 * distintivo «Predeterminado» y el aviso de que todavía no hay repuestos. Acciones: editar el
 * alias en línea, usarlo como predeterminado y borrarlo (con confirmación, como en direcciones).
 * Las acciones van al store `buyer_vehicles` y avisan con `$toast`.
 */
export default {
	name: 'VehicleCard',
	props: {
		/** Vehículo guardado (forma de E3). */
		vehicle: {
			type: Object,
			required: true,
		},
	},
	data() {
		return {
			/* El alias se está editando. */
			editing: false,
			/* Texto del alias en edición. */
			alias: '',
			/* Hay un pedido en vuelo para este vehículo. */
			busy: false,
		}
	},
	computed: {
		/* Alias o etiqueta completa. */
		title() {
			return vehicle_label(this.vehicle)
		},
		/* Con alias, debajo va la identidad real del vehículo; sin alias el título ya es esa. */
		detail() {
			const has_alias = typeof this.vehicle.alias === 'string' && this.vehicle.alias.trim() !== ''
			return has_alias ? vehicle_label({ ...this.vehicle, alias: null }) : ''
		},
		notice() {
			return parts_notice(this.vehicle)
		},
	},
	methods: {
		/** Abre la edición del alias con el valor actual. */
		start_editing() {
			this.alias = this.vehicle.alias || ''
			this.editing = true
		},
		/**
		 * Guarda el alias (vacío lo borra).
		 * @returns {Promise}
		 */
		save_alias() {
			const self = this
			this.busy = true
			return this.$store.dispatch('buyer_vehicles/update', { id: this.vehicle.id, changes: { alias: this.alias } })
			.then(function() {
				self.busy = false
				self.editing = false
				self.$toast.success('Guardamos el nombre del vehículo')
			})
			.catch(function(error) {
				console.log(error)
				self.busy = false
				self.$toast.error(vehicle_error_message(error))
			})
		},
		/**
		 * Lo marca como el predeterminado (el que entra solo al iniciar sesión).
		 * @returns {Promise}
		 */
		make_default() {
			const self = this
			this.busy = true
			return this.$store.dispatch('buyer_vehicles/set_default', this.vehicle.id)
			.then(function() {
				self.busy = false
			})
			.catch(function(error) {
				console.log(error)
				self.busy = false
				self.$toast.error(vehicle_error_message(error))
			})
		},
		/**
		 * Pide confirmación y borra el vehículo.
		 * @returns {Promise}
		 */
		remove() {
			const self = this
			return this.$bvModal.msgBoxConfirm('¿Borrar ' + this.title + '?', {
				okTitle: 'Borrar',
				okVariant: 'danger',
				cancelTitle: 'Cancelar',
				centered: true,
			})
			.then(function(confirmed) {
				if (!confirmed) {
					return null
				}
				self.busy = true
				return self.$store.dispatch('buyer_vehicles/remove', self.vehicle.id)
				.then(function() {
					self.busy = false
				})
			})
			.catch(function(error) {
				console.log(error)
				self.busy = false
				self.$toast.error(vehicle_error_message(error))
			})
		},
	},
}
</script>
<style lang="sass">
.vehicle-card--fixed
	cursor: default

	&:hover
		border-color: rgba(0, 0, 0, .14)

.vehicle-card__name
	overflow-wrap: anywhere

.vehicle-card__default
	display: inline-block
	font-size: .72rem
	font-weight: 700
	text-transform: uppercase
	letter-spacing: .02em
	color: #1b7a3d
	background: rgba(27, 122, 61, .12)
	border-radius: 999px
	padding: .12rem .55rem

.vehicle-card__notice
	display: flex
	align-items: center
	gap: .35rem

.vehicle-card__edit
	display: grid
	gap: .6rem

.vehicle-card__edit-label
	font-size: .86rem

.vehicle-card__actions
	display: flex
	flex-wrap: wrap
	gap: .5rem
	margin-top: .6rem

.vehicle-card__action
	min-height: 36px
	border-radius: 8px
</style>
