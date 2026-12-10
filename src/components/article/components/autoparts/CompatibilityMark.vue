<template>
	<span
	v-if="text"
	class="compatibility-mark"
	:class="match ? 'compatibility-mark--yes' : 'compatibility-mark--no'">
		<i
		class="bi"
		:class="match ? 'bi-check-circle' : 'bi-info-circle'"
		aria-hidden="true"></i>
		{{ text }}
	</span>
</template>
<script>
import { vehicle_label, same_vehicle, compatibility_text } from '@/helpers/buyer_vehicles'

/**
 * Marca de compatibilidad de un artículo con el vehículo activo: chip verde «Compatible con tu X»
 * o gris «No figura como compatible con tu X». Sin selección válida (`match` null) no se dibuja.
 * «X» es el nombre del vehículo guardado si el activo coincide con uno (alias), y si no
 * «Marca Modelo [Versión] Año».
 */
export default {
	name: 'CompatibilityMark',
	props: {
		/** true compatible, false no figura, null/undefined sin dato. */
		match: {
			type: null,
			default: null,
		},
	},
	computed: {
		/* Nombre del vehículo activo para el texto. */
		label() {
			const vehicle = this.$store.getters['vehicle_compatibility/active_vehicle']
			if (!vehicle) {
				return ''
			}
			const saved = this.$store.state.buyer_vehicles.models.find(item => same_vehicle(vehicle, item))
			return saved
				? vehicle_label(saved)
				: [vehicle.brand, vehicle.model, vehicle.version, vehicle.year].filter(Boolean).join(' ')
		},
		/* Texto del chip, o '' para no dibujarlo. */
		text() {
			return this.label ? compatibility_text(this.match, this.label) : ''
		},
	},
}
</script>
<style lang="sass">
.compatibility-mark
	display: inline-flex
	align-items: center
	align-self: flex-start
	gap: .35rem
	max-width: 100%
	padding: .2rem .6rem
	border-radius: 999px
	font-size: .78rem
	font-weight: 600
	line-height: 1.3
	overflow-wrap: anywhere

	&--yes
		color: #1b7a3d
		background: rgba(27, 122, 61, .12)

	&--no
		color: rgba(0, 0, 0, .65)
		background: rgba(0, 0, 0, .07)
</style>
