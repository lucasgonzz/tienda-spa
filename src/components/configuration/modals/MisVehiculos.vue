<template>
	<b-modal
	v-if="user && vehicles_enabled"
	id="mis-vehiculos"
	title="Mis vehículos"
	size="lg"
	hide-footer
	lazy
	@hidden="abierto = false"
	@show="abierto = true">
		<p class="mis-vehiculos__intro">
			Guardá los vehículos que tenés. Con uno elegido, mostramos primero los repuestos que le sirven.
		</p>
		<my-vehicles
		v-if="abierto"></my-vehicles>
	</b-modal>
</template>
<script>
import MyVehicles from '@/components/my-vehicles/Index'

/**
 * «Mi cuenta → Mis vehículos» (misión tienda-mis-vehiculos-y-equivalencias, 10/12/2026): la lista
 * de vehículos guardados del comprador, para agregar (por patente o por marca, modelo, versión y
 * año), ponerles nombre, elegir el predeterminado y borrar.
 *
 * Calcado de «Mis direcciones»: modal lazy que monta el contenido al abrir (la lista se pide
 * recién ahí). Sólo existe con la capacidad `vehicle_compatibility/autoparts_enabled` y si la API
 * no respondió `sin_cuenta` (la ficha del checkout de invitado no es una cuenta).
 */
export default {
	name: 'MisVehiculos',
	components: {
		MyVehicles,
	},
	data() {
		return {
			/* El contenido se monta recién al abrir el modal. */
			abierto: false,
		}
	},
	computed: {
		/* Mismo criterio que la opción del menú (Menu.vue): capacidad nueva y sesión de cuenta. */
		vehicles_enabled() {
			return this.$store.getters['vehicle_compatibility/autoparts_enabled']
				&& !(this.user && this.$store.state.buyer_vehicles.no_account_for === this.user.id)
		},
	},
}
</script>
<style lang="sass">
.mis-vehiculos__intro
	font-size: .9rem
	color: rgba(0, 0, 0, .6)
	text-align: left
	margin: 0 0 1rem
</style>
