<template>
	<section v-if="enabled" class="vehicle-compatibility" aria-label="Buscar por vehículo">
		<div v-if="vehicle" class="vehicle-compatibility__selection">
			<p class="mb-0" aria-live="polite">
				Compatible con tu <strong>{{ vehicle_text }}</strong>
			</p>
			<div class="vehicle-compatibility__actions">
				<button v-if="!editing" type="button" class="btn btn-sm btn-outline-secondary" @click="open_editor">
					Cambiar vehículo
				</button>
				<button v-else type="button" class="btn btn-sm btn-outline-secondary" @click="close_editor">
					Cancelar
				</button>
				<button type="button" class="btn btn-sm btn-link" @click="remove_vehicle">
					Quitar filtro
				</button>
			</div>
		</div>

		<!-- Con sesión y vehículos guardados: elegir con cuál de ellos se compra. -->
		<saved-vehicle-picker v-if="has_saved_vehicles" class="vehicle-compatibility__saved" :catalog="catalog"></saved-vehicle-picker>
		<!-- Oferta de guardar el vehículo del navegador después de iniciar sesión. -->
		<save-vehicle-offer v-if="saved_offer" class="vehicle-compatibility__saved"></save-vehicle-offer>

		<div v-if="!vehicle || editing" class="vehicle-compatibility__editor">
			<p class="vehicle-compatibility__title mb-0">Buscá repuestos para tu vehículo</p>
			<div v-if="plate_enabled" class="vehicle-compatibility__actions" role="group" aria-label="Cómo buscar el vehículo">
				<button type="button" class="btn btn-sm"
					:class="mode === 'manual' ? 'btn-primary' : 'btn-outline-secondary'"
					:aria-pressed="mode === 'manual'" @click="set_mode('manual')">
					Marca, modelo y año
				</button>
				<button type="button" class="btn btn-sm"
					:class="mode === 'plate' ? 'btn-primary' : 'btn-outline-secondary'"
					:aria-pressed="mode === 'plate'" @click="set_mode('plate')">
					Patente
				</button>
			</div>

			<form v-if="mode === 'manual'" class="vehicle-compatibility__fields"
				:class="{ 'vehicle-compatibility__fields--versions': show_versions }" @submit.prevent="apply_manual">
				<label class="mb-0">
					Marca
					<select v-model.number="brand_id" class="form-control" :disabled="!brands.length" @change="load_models">
						<option :value="null">Elegí una marca</option>
						<option v-for="brand in brands" :key="brand.id" :value="brand.id">{{ brand.name }}</option>
					</select>
				</label>
				<label class="mb-0">
					Modelo
					<select v-model.number="model_id" class="form-control" :disabled="!models.length" @change="load_years">
						<option :value="null">Elegí un modelo</option>
						<option v-for="model in models" :key="model.id" :value="model.id">{{ model.name }}</option>
					</select>
				</label>
				<label class="mb-0">
					Año
					<select v-model.number="year" class="form-control" :disabled="!years.length">
						<option :value="null">Elegí un año</option>
						<option v-for="available_year in years" :key="available_year" :value="available_year">{{ available_year }}</option>
					</select>
				</label>
				<label v-if="show_versions" class="mb-0">
					Versión (opcional)
					<select v-model.number="version_id" class="form-control">
						<option :value="null">Todas las versiones</option>
						<option v-for="version in versions" :key="version.id" :value="version.id">{{ version.name }}</option>
					</select>
				</label>
				<button type="submit" class="btn btn-primary" :disabled="!year || options_loading">
					Ver repuestos
				</button>
			</form>
			<p v-if="mode === 'manual' && options_loading" class="mb-0" role="status">Cargando opciones…</p>
			<div v-else-if="mode === 'manual' && options_error" class="vehicle-compatibility__actions" role="status">
				<span>{{ options_error }}</span>
				<button type="button" class="btn btn-sm btn-outline-secondary" @click="retry_options">Reintentar</button>
			</div>
			<p v-else-if="mode === 'manual' && options_empty" class="mb-0" role="status">
				{{ options_empty }}
			</p>

			<form v-if="mode === 'plate' && plate_enabled" class="vehicle-compatibility__fields vehicle-compatibility__fields--plate"
				@submit.prevent="lookup_plate">
				<label class="mb-0">
					Patente
					<input v-model.trim="plate" class="form-control" type="text" maxlength="12" autocomplete="off"
						autocapitalize="characters" spellcheck="false" placeholder="AB123CD" :disabled="plate_loading">
				</label>
				<button type="submit" class="btn btn-primary" :disabled="!plate || plate_loading">
					{{ plate_loading ? 'Consultando…' : 'Buscar vehículo' }}
				</button>
			</form>
			<form v-if="mode === 'plate' && plate_vehicle" class="vehicle-compatibility__fields vehicle-compatibility__fields--plate"
				@submit.prevent="apply_plate_vehicle">
				<p class="mb-0 vehicle-compatibility__wide">
					Encontramos <strong>{{ plate_vehicle.brand }} {{ plate_vehicle.model }} {{ plate_vehicle.year }}</strong>.
				</p>
				<label class="mb-0">
					Elegí la versión (opcional)
					<select v-model.number="plate_version_id" class="form-control">
						<option :value="null">Todas las versiones</option>
						<option v-for="version in plate_versions" :key="version.id" :value="version.id">{{ version.name }}</option>
					</select>
				</label>
				<button type="submit" class="btn btn-primary">Ver repuestos</button>
			</form>
			<div v-if="mode === 'plate' && plate_error" class="vehicle-compatibility__actions" role="status">
				<span>{{ plate_error }}</span>
				<button type="button" class="btn btn-sm btn-outline-secondary" @click="set_mode('manual')">
					Elegir a mano
				</button>
			</div>
		</div>
	</section>
</template>

<script>
import { vehicle_label, same_vehicle } from '@/helpers/buyer_vehicles'
import buyer_vehicles_loader from '@/mixins/buyer_vehicles_loader'

/**
 * Mensajes de consulta que conservan la selección manual como alternativa.
 * @param {number|undefined} status Estado HTTP de tienda-api.
 * @returns {string}
 */
function plate_error_message(status) {
	switch (status) {
		case 404:
			return 'No encontramos un vehículo con repuestos compatibles para esa patente. Elegí marca, modelo y año.'
		case 422:
			return 'Revisá la patente o elegí marca, modelo y año.'
		case 429:
			return 'Hubo muchas consultas de patente. Esperá unos minutos o elegí marca, modelo y año.'
		default:
			return 'No pudimos consultar la patente en este momento. Elegí marca, modelo y año.'
	}
}

export default {
	name: 'VehicleCompatibility',
	/* Trae «Mis vehículos» también con la sesión restaurada (sin aplicar el predeterminado). */
	mixins: [buyer_vehicles_loader],
	/* Subcomponentes de «Mis vehículos»: lazy, sólo se bajan con la capacidad de autopartes. */
	components: {
		SavedVehiclePicker: () => import('@/components/vehicle-compatibility/SavedVehiclePicker'),
		SaveVehicleOffer: () => import('@/components/vehicle-compatibility/SaveVehicleOffer'),
	},
	props: {
		catalog: { type: Boolean, default: false },
	},
	/* El borrador del formulario queda separado del filtro confirmado. */
	data() {
		return {
			editing: false,
			mode: 'manual',
			brand_id: null,
			model_id: null,
			year: null,
			brands: [],
			models: [],
			years: [],
			/* Versiones del modelo elegido (sólo con autoparts_enabled) y la elegida. */
			versions: [],
			version_id: null,
			versions_request: 0,
			/* Paso de versión después de una patente: el vehículo encontrado y sus versiones. */
			plate_vehicle: null,
			plate_versions: [],
			plate_version_id: null,
			options_loading: false,
			options_error: '',
			options_empty: '',
			options_request: 0,
			plate: '',
			plate_loading: false,
			plate_error: '',
			plate_request: 0,
		}
	},
	computed: {
		/* Tiendas anteriores no tienen las capacidades y omiten el selector. */
		enabled() {
			return this.$store.getters['vehicle_compatibility/enabled']
		},
		/* El servidor confirma si puede consultar una patente. */
		plate_enabled() {
			return this.$store.getters['vehicle_compatibility/plate_enabled']
		},
		/* Capacidad nueva: versiones del vehículo (E1b). Sin ella no hay pedidos nuevos. */
		autoparts_enabled() {
			return this.$store.getters['vehicle_compatibility/autoparts_enabled']
		},
		/* Vehículos guardados del comprador; vacío sin la capacidad nueva o sin sesión. */
		saved_vehicles() {
			if (!this.autoparts_enabled || !this.$store.state.buyer_vehicles || !this.$store.state.auth || !this.$store.state.auth.user) {
				return []
			}
			return this.$store.state.buyer_vehicles.models
		},
		/* El selector de «Mis vehículos» sólo aparece si hay alguno guardado. */
		has_saved_vehicles() {
			return this.saved_vehicles.length > 0
		},
		/* Oferta pendiente de guardar el vehículo del navegador. */
		saved_offer() {
			return this.autoparts_enabled && !!this.$store.state.buyer_vehicles && !!this.$store.state.buyer_vehicles.offer
		},
		/*
		 * Cómo se nombra el vehículo activo: el alias si coincide con uno guardado («Mi Gol»); si no,
		 * «Marca Modelo [Versión] Año».
		 */
		vehicle_text() {
			const vehicle = this.vehicle
			if (!vehicle) {
				return ''
			}
			const saved = this.saved_vehicles.find(item => same_vehicle(vehicle, item))
			if (saved) {
				return vehicle_label(saved)
			}
			return [vehicle.brand, vehicle.model, vehicle.version, vehicle.year].filter(Boolean).join(' ')
		},
		/* El cuarto select sólo aparece si el modelo elegido tiene versiones. */
		show_versions() {
			return this.autoparts_enabled && this.versions.length > 0
		},
		/* El filtro permanece visible al navegar entre categorías. */
		vehicle() {
			return this.$store.getters['vehicle_compatibility/active_vehicle']
		},
		/* Al apagar la extensión o cambiar de comercio se descarta el borrador. */
		commerce_id() {
			return this.enabled ? this.$store.state.vehicle_compatibility.commerce_id : null
		},
	},
	watch: {
		commerce_id: {
			immediate: true,
			/* Carga marcas al abrir el selector y descarta respuestas de otro comercio. */
			handler(commerce_id) {
				this.close_editor()
				this.brands = []
				if (commerce_id && !this.vehicle) {
					this.load_brands()
				}
			},
		},
		/* Conserva accesible el camino manual si se apaga la consulta externa. */
		plate_enabled(enabled) {
			if (!enabled) {
				this.set_mode('manual')
			}
		},
	},
	/* Las promesas en vuelo no deben escribir sobre una vista que ya cambió. */
	beforeDestroy() {
		this.options_request++
		this.plate_request++
		this.versions_request++
	},
	methods: {
		/** Abre el selector para cambiar la elección sin borrar el filtro vigente. */
		open_editor() {
			this.reset_editor()
			this.editing = true
			this.load_brands()
		},
		/** Cierra el selector y descarta su borrador. */
		close_editor() {
			this.reset_editor()
			this.editing = false
		},
		/** Quita el filtro y vuelve a cargar opciones para otra búsqueda. */
		remove_vehicle() {
			this.close_editor()
			this.select_vehicle(null)
			this.load_brands()
		},
		/** Invalida las promesas pendientes y limpia el formulario de cambio de vehículo. */
		reset_editor() {
			this.options_request++
			this.plate_request++
			this.versions_request++
			this.versions = []
			this.version_id = null
			this.plate_vehicle = null
			this.plate_versions = []
			this.plate_version_id = null
			this.mode = 'manual'
			this.brand_id = null
			this.model_id = null
			this.year = null
			this.models = []
			this.years = []
			this.options_loading = false
			this.options_error = ''
			this.options_empty = ''
			this.plate = ''
			this.plate_loading = false
			this.plate_error = ''
		},
		/**
		 * Cambia de modo y descarta una consulta de patente que ya no interesa.
		 * @param {string} mode Búsqueda manual o por patente.
		 */
		set_mode(mode) {
			this.plate_request++
			this.plate_loading = false
			this.plate_error = ''
			this.plate_vehicle = null
			this.mode = mode
			if (mode === 'manual' && this.enabled && !this.brands.length && !this.options_loading && (!this.vehicle || this.editing)) {
				this.load_brands()
			}
		},
		/**
		 * Pide las opciones para el nivel actual y conserva sólo la respuesta vigente.
		 * @param {string} level Clave de la colección devuelta por el servidor.
		 * @param {object} params Marca y modelo ya elegidos.
		 * @param {string} empty_message Aviso para una lista vacía.
		 * @returns {Promise}
		 */
		load_options(level, params, empty_message) {
			const request = ++this.options_request
			const commerce_id = this.commerce_id
			this.options_loading = true
			this.options_error = ''
			this.options_empty = ''
			return this.$api.get('vehicle-compatibility/' + commerce_id, { params })
				.then(response => {
					if (request !== this.options_request || commerce_id !== this.commerce_id || !this.enabled) {
						return
					}
					if (!Array.isArray(response.data[level])) {
						throw new Error('La respuesta no contiene opciones de vehículo.')
					}
					this[level] = response.data[level]
					this.options_empty = this[level].length ? '' : empty_message
					this.options_loading = false
				})
				.catch(() => {
					if (request === this.options_request && commerce_id === this.commerce_id) {
						this.options_loading = false
						this.options_error = 'No pudimos cargar las opciones de vehículo.'
					}
				})
		},
		/**
		 * Pide las marcas con repuestos disponibles.
		 * @returns {Promise}
		 */
		load_brands() {
			return this.load_options('brands', {}, 'Todavía no hay vehículos con repuestos disponibles.')
		},
		/**
		 * Reinicia modelo y año cuando cambia la marca.
		 * @returns {Promise}
		 */
		load_models() {
			this.model_id = null
			this.year = null
			this.versions_request++
			this.versions = []
			this.version_id = null
			this.models = []
			this.years = []
			if (!this.brand_id) {
				return this.load_brands()
			}
			return this.load_options('models', { brand_id: this.brand_id }, 'No hay modelos disponibles para esta marca.')
		},
		/**
		 * Reinicia el año cuando cambia el modelo.
		 * @returns {Promise}
		 */
		load_years() {
			this.year = null
			this.years = []
			this.versions_request++
			this.versions = []
			this.version_id = null
			if (!this.model_id) {
				return this.load_models()
			}
			/* Las versiones se piden aparte y en paralelo: son opcionales y no frenan el año. */
			if (this.autoparts_enabled) {
				this.load_versions(this.brand_id, this.model_id).then(versions => {
					this.versions = versions
				})
			}
			return this.load_options('years', { brand_id: this.brand_id, model_id: this.model_id }, 'No hay años disponibles para este modelo.')
		},
		/**
		 * Pide las versiones de un modelo al catálogo completo (E1b). Es opcional: ante cualquier
		 * error o respuesta vieja devuelve una lista vacía y el comprador sigue sin versión.
		 * @param {number} brand_id Marca del modelo.
		 * @param {number} model_id Modelo elegido.
		 * @returns {Promise<Array>} Versiones disponibles (vacío si no hay o falló).
		 */
		load_versions(brand_id, model_id) {
			const request = ++this.versions_request
			const commerce_id = this.commerce_id
			return this.$api.get('vehicle-compatibility/' + commerce_id + '/catalog', { params: { brand_id, model_id } })
				.then(response => {
					const versions = response.data && response.data.versions
					if (request !== this.versions_request || commerce_id !== this.commerce_id || !Array.isArray(versions)) {
						return []
					}
					return versions
				})
				.catch(() => [])
		},
		/** Repite el pedido que corresponde al nivel actual. */
		retry_options() {
			if (this.model_id) {
				return this.load_years()
			}
			if (this.brand_id) {
				return this.load_models()
			}
			return this.load_brands()
		},
		/** Aplica sólo una combinación ofrecida por el selector. */
		apply_manual() {
			const brand = this.brands.find(item => item.id === this.brand_id)
			const model = this.models.find(item => item.id === this.model_id)
			if (brand && model && this.years.includes(this.year)) {
				const vehicle = { brand_id: brand.id, brand: brand.name, model_id: model.id, model: model.name, year: this.year }
				const version = this.versions.find(item => item.id === this.version_id)
				if (version) {
					vehicle.version_id = version.id
					vehicle.version = version.name
				}
				this.select_vehicle(vehicle)
				this.close_editor()
			}
		},
		/**
		 * Busca una patente en el servidor y aplica el vehículo devuelto por el catálogo.
		 * @returns {Promise|undefined}
		 */
		lookup_plate() {
			if (!this.plate_enabled || this.plate_loading || !this.plate) {
				return
			}
			const request = ++this.plate_request
			const commerce_id = this.commerce_id
			this.plate_loading = true
			this.plate_error = ''
			return this.$api.post('vehicle-compatibility/' + commerce_id + '/plate', { plate: this.plate })
				.then(response => {
					if (request !== this.plate_request || commerce_id !== this.commerce_id || !this.plate_enabled) {
						return
					}
					const vehicle = response.data.vehicle
					if (!this.autoparts_enabled) {
						this.select_vehicle(vehicle)
						this.close_editor()
						return
					}
					/* Con la capacidad nueva se ofrece la versión (opcional) si el modelo tiene. */
					return this.load_versions(vehicle.brand_id, vehicle.model_id).then(versions => {
						if (request !== this.plate_request || commerce_id !== this.commerce_id) {
							return
						}
						if (!versions.length) {
							this.select_vehicle(vehicle)
							this.close_editor()
							return
						}
						this.plate_loading = false
						this.plate_vehicle = vehicle
						this.plate_versions = versions
						this.plate_version_id = null
					})
				})
				.catch(error => {
					if (request === this.plate_request && commerce_id === this.commerce_id) {
						this.plate_loading = false
						this.plate_error = plate_error_message(error.response && error.response.status)
					}
				})
		},
		/** Aplica el vehículo de la patente con la versión elegida (o sin ella). */
		apply_plate_vehicle() {
			if (!this.plate_vehicle) {
				return
			}
			const vehicle = { ...this.plate_vehicle }
			const version = this.plate_versions.find(item => item.id === this.plate_version_id)
			if (version) {
				vehicle.version_id = version.id
				vehicle.version = version.name
			}
			this.select_vehicle(vehicle)
			this.close_editor()
		},
		/**
		 * El listado de destino conserva categoría o término si el selector está en Inicio.
		 * @param {object|null} vehicle Identidad confirmada o null para quitar el filtro.
		 */
		select_vehicle(vehicle) {
			return this.$store.dispatch('vehicle_compatibility/select_vehicle', { vehicle, catalog: this.catalog })
		},
	},
}
</script>

<style lang="sass" scoped>
.vehicle-compatibility
	margin-bottom: 1rem
	padding: 1rem
	border: 1px solid rgba(0, 0, 0, .16)
	border-radius: .5rem
	background-color: #fff
	color: #212529

	&__selection, &__actions
		display: flex
		flex-wrap: wrap
		gap: .5rem .75rem
		align-items: center

	&__selection
		justify-content: space-between

	&__editor
		display: grid
		gap: .75rem

	&__selection + &__editor
		margin-top: 1rem

	/* Selector de vehículos guardados y oferta, debajo del vehículo activo. */
	&__saved
		margin-top: .75rem

	&__title
		font-size: 1.1rem
		font-weight: 600

	&__fields
		display: grid
		grid-template-columns: repeat(3, minmax(0, 1fr)) auto
		align-items: end
		gap: .75rem

		/* Con versión hay un cuarto select antes del botón. */
		&--versions
			grid-template-columns: repeat(4, minmax(0, 1fr)) auto

		&--plate
			grid-template-columns: minmax(0, 16rem) auto
			justify-content: start

	/* El texto del vehículo encontrado ocupa toda la fila del paso de versión. */
	&__wide
		grid-column: 1 / -1

	@media (max-width: 1023px)
		&__fields--versions
			grid-template-columns: repeat(2, minmax(0, 1fr))
			justify-content: stretch

	@media (max-width: 767px)
		&__fields, &__fields--plate
			grid-template-columns: repeat(2, minmax(0, 1fr))
			justify-content: stretch

	@media (max-width: 479px)
		&__fields, &__fields--plate, &__fields--versions
			grid-template-columns: minmax(0, 1fr)
</style>
