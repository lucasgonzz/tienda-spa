<template>
	<div class="view">
		<name></name>
		<phone></phone>
		<email></email>
		<password></password>
		<mis-direcciones></mis-direcciones>
		<mis-vehiculos></mis-vehiculos>
		<b-row
		v-if="user">
			<b-col
			cols="12">
				<user-data></user-data>
			</b-col>
			<b-col
			cols="12"
			lg="6">
				<menu-items></menu-items>
			</b-col>
		</b-row>
	</div>
</template>
<script>
import UserData from '@/components/configuration/components/UserData'
import MenuItems from '@/components/configuration/components/Menu'
import Name from '@/components/configuration/modals/Name'
import Phone from '@/components/configuration/modals/Phone'
import Email from '@/components/configuration/modals/Email'
import Password from '@/components/configuration/modals/Password'
import MisDirecciones from '@/components/configuration/modals/Direcciones'
import MisVehiculos from '@/components/configuration/modals/MisVehiculos'
export default {
	components: {
		UserData,
		MenuItems,
		Name,
		Phone,
		Email,
		Password,
		MisDirecciones,
		MisVehiculos,
	},
	computed: {
		/**
		 * Se pidió abrir «Mis vehículos» desde el menú del nombre (`?abrir=mis-vehiculos`), y la
		 * capacidad y la sesión ya están para que el modal exista.
		 *
		 * @returns {boolean}
		 */
		abrir_mis_vehiculos() {
			return this.$route.query.abrir === 'mis-vehiculos'
				&& !!this.user
				&& this.$store.getters['vehicle_compatibility/autoparts_enabled']
		},
	},
	watch: {
		/* Al cambiar la query, o cuando llegan la sesión y la capacidad, se abre el modal. */
		abrir_mis_vehiculos() {
			this.abrir_modal_pedido()
		},
	},
	created() {
		this.setTitle('Mi cuenta')
	},
	mounted() {
		this.abrir_modal_pedido()
	},
	methods: {
		/**
		 * Abre «Mis vehículos» si se pidió por la query y limpia la query para que una recarga o
		 * volver atrás no lo reabran. Espera al próximo tick: el modal se dibuja recién cuando
		 * hay sesión y capacidad.
		 */
		abrir_modal_pedido() {
			if (!this.abrir_mis_vehiculos) {
				return
			}
			let self = this
			this.$nextTick(function() {
				self.$bvModal.show('mis-vehiculos')
				self.$router.replace({name: 'Configuration'}).catch(function() {})
			})
		},
	},
}
</script>