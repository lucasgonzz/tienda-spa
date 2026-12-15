<template>
	<section v-if="enabled" class="vehicle-compatibility" :class="{ 'vehicle-compatibility--selected': vehicle }" aria-label="Buscar por vehículo">
		<!-- Con vehículo elegido: franja compacta con el nombre destacado y las acciones. -->
		<div v-if="vehicle" class="vehicle-compatibility__selection">
			<span class="vehicle-compatibility__icon" aria-hidden="true">
				<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
					<path d="M5 17H3.5a.5.5 0 0 1-.5-.5v-4.2a2 2 0 0 1 .5-1.3L5.6 8.4A2 2 0 0 1 7.1 7.7h9.8a2 2 0 0 1 1.5.7l2.1 2.6a2 2 0 0 1 .5 1.3v4.2a.5.5 0 0 1-.5.5H19"/>
					<circle cx="7.5" cy="17" r="2"/>
					<circle cx="16.5" cy="17" r="2"/>
					<path d="M3 12h18"/>
				</svg>
			</span>
			<p class="vehicle-compatibility__summary mb-0" aria-live="polite">
				<span class="vehicle-compatibility__summary-kicker">Compatible con tu</span>
				<strong class="vehicle-compatibility__summary-name">
					<span class="vehicle-compatibility__summary-text">{{ vehicle_text }}</span>
					<svg class="vehicle-compatibility__check" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<path d="M5 12.5l4.5 4.5L19 7.5"/>
					</svg>
				</strong>
			</p>
			<div class="vehicle-compatibility__actions vehicle-compatibility__actions--selection">
				<button v-if="!editing" type="button" class="vehicle-compatibility__btn vehicle-compatibility__btn--outline" @click="open_editor">
					Cambiar vehículo
				</button>
				<button v-else type="button" class="vehicle-compatibility__btn vehicle-compatibility__btn--outline" @click="close_editor">
					Cancelar
				</button>
				<button type="button" class="vehicle-compatibility__btn vehicle-compatibility__btn--ghost" @click="remove_vehicle">
					<span aria-hidden="true">×</span> Quitar filtro
				</button>
			</div>
		</div>

		<!-- Con sesión y vehículos guardados: elegir con cuál de ellos se compra. -->
		<saved-vehicle-picker v-if="has_saved_vehicles" class="vehicle-compatibility__saved" :catalog="catalog"></saved-vehicle-picker>
		<!-- Oferta de guardar el vehículo del navegador después de iniciar sesión. -->
		<save-vehicle-offer v-if="saved_offer" class="vehicle-compatibility__saved"></save-vehicle-offer>

		<div v-if="!vehicle || editing" class="vehicle-compatibility__editor">
			<div class="vehicle-compatibility__header">
				<span class="vehicle-compatibility__icon" aria-hidden="true">
					<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
						<path d="M5 17H3.5a.5.5 0 0 1-.5-.5v-4.2a2 2 0 0 1 .5-1.3L5.6 8.4A2 2 0 0 1 7.1 7.7h9.8a2 2 0 0 1 1.5.7l2.1 2.6a2 2 0 0 1 .5 1.3v4.2a.5.5 0 0 1-.5.5H19"/>
						<circle cx="7.5" cy="17" r="2"/>
						<circle cx="16.5" cy="17" r="2"/>
						<path d="M3 12h18"/>
					</svg>
				</span>
				<div class="vehicle-compatibility__heading">
					<p class="vehicle-compatibility__title mb-0">Buscá repuestos para tu vehículo</p>
					<p class="vehicle-compatibility__subtitle mb-0">Elegí tu auto y te mostramos sólo lo que le queda bien.</p>
				</div>
			</div>
			<div v-if="plate_enabled" class="vehicle-compatibility__segmented" role="group" aria-label="Cómo buscar el vehículo">
				<button type="button" class="vehicle-compatibility__segment"
					:class="{ 'vehicle-compatibility__segment--active': mode === 'manual' }"
					:aria-pressed="mode === 'manual'" @click="set_mode('manual')">
					Marca, modelo y año
				</button>
				<button type="button" class="vehicle-compatibility__segment"
					:class="{ 'vehicle-compatibility__segment--active': mode === 'plate' }"
					:aria-pressed="mode === 'plate'" @click="set_mode('plate')">
					Patente
				</button>
			</div>

			<form v-if="mode === 'manual'" class="vehicle-compatibility__fields"
				:class="{ 'vehicle-compatibility__fields--versions': show_versions }" @submit.prevent="apply_manual">
				<label class="vehicle-compatibility__field mb-0">
					<span class="vehicle-compatibility__label">Marca</span>
					<select v-model.number="brand_id" class="form-control vehicle-compatibility__control" :disabled="!brands.length" @change="load_models">
						<option :value="null">Elegí una marca</option>
						<option v-for="brand in brands" :key="brand.id" :value="brand.id">{{ brand.name }}</option>
					</select>
				</label>
				<label class="vehicle-compatibility__field mb-0">
					<span class="vehicle-compatibility__label">Modelo</span>
					<select v-model.number="model_id" class="form-control vehicle-compatibility__control" :disabled="!models.length" @change="load_years">
						<option :value="null">Elegí un modelo</option>
						<option v-for="model in models" :key="model.id" :value="model.id">{{ model.name }}</option>
					</select>
				</label>
				<label class="vehicle-compatibility__field mb-0">
					<span class="vehicle-compatibility__label">Año</span>
					<select v-model.number="year" class="form-control vehicle-compatibility__control" :disabled="!years.length">
						<option :value="null">Elegí un año</option>
						<option v-for="available_year in years" :key="available_year" :value="available_year">{{ available_year }}</option>
					</select>
				</label>
				<label v-if="show_versions" class="vehicle-compatibility__field mb-0">
					<span class="vehicle-compatibility__label">Versión (opcional)</span>
					<select v-model.number="version_id" class="form-control vehicle-compatibility__control">
						<option :value="null">Todas las versiones</option>
						<option v-for="version in versions" :key="version.id" :value="version.id">{{ version.name }}</option>
					</select>
				</label>
				<button type="submit" class="vehicle-compatibility__submit" :disabled="!year || options_loading">
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<circle cx="11" cy="11" r="6.5"/>
						<path d="M16 16l4.5 4.5"/>
					</svg>
					<span>Ver repuestos</span>
				</button>
			</form>
			<p v-if="mode === 'manual' && options_loading" class="vehicle-compatibility__note mb-0" role="status">Cargando opciones…</p>
			<div v-else-if="mode === 'manual' && options_error" class="vehicle-compatibility__actions vehicle-compatibility__note vehicle-compatibility__note--error" role="status">
				<span>{{ options_error }}</span>
				<button type="button" class="vehicle-compatibility__btn vehicle-compatibility__btn--outline vehicle-compatibility__btn--small" @click="retry_options">Reintentar</button>
			</div>
			<p v-else-if="mode === 'manual' && options_empty" class="vehicle-compatibility__note mb-0" role="status">
				{{ options_empty }}
			</p>

			<form v-if="mode === 'plate' && plate_enabled" class="vehicle-compatibility__fields vehicle-compatibility__fields--plate"
				@submit.prevent="lookup_plate">
				<label class="vehicle-compatibility__field mb-0">
					<span class="vehicle-compatibility__label">Patente</span>
					<input v-model.trim="plate" class="form-control vehicle-compatibility__control vehicle-compatibility__control--plate" type="text" maxlength="12" autocomplete="off"
						autocapitalize="characters" spellcheck="false" placeholder="AB123CD" :disabled="plate_loading">
				</label>
				<button type="submit" class="vehicle-compatibility__submit" :disabled="!plate || plate_loading">
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<circle cx="11" cy="11" r="6.5"/>
						<path d="M16 16l4.5 4.5"/>
					</svg>
					<span>{{ plate_loading ? 'Consultando…' : 'Buscar vehículo' }}</span>
				</button>
			</form>
			<form v-if="mode === 'plate' && plate_vehicle" class="vehicle-compatibility__fields vehicle-compatibility__fields--plate"
				@submit.prevent="apply_plate_vehicle">
				<p class="mb-0 vehicle-compatibility__wide vehicle-compatibility__found">
					Encontramos <strong>{{ plate_vehicle.brand }} {{ plate_vehicle.model }} {{ plate_vehicle.year }}</strong>.
				</p>
				<label class="vehicle-compatibility__field mb-0">
					<span class="vehicle-compatibility__label">Elegí la versión (opcional)</span>
					<select v-model.number="plate_version_id" class="form-control vehicle-compatibility__control">
						<option :value="null">Todas las versiones</option>
						<option v-for="version in plate_versions" :key="version.id" :value="version.id">{{ version.name }}</option>
					</select>
				</label>
				<button type="submit" class="vehicle-compatibility__submit">
					<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
						<circle cx="11" cy="11" r="6.5"/>
						<path d="M16 16l4.5 4.5"/>
					</svg>
					<span>Ver repuestos</span>
				</button>
			</form>
			<div v-if="mode === 'plate' && plate_error" class="vehicle-compatibility__actions vehicle-compatibility__note vehicle-compatibility__note--error" role="status">
				<span>{{ plate_error }}</span>
				<button type="button" class="vehicle-compatibility__btn vehicle-compatibility__btn--outline vehicle-compatibility__btn--small" @click="set_mode('manual')">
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
/* Tarjeta del selector de vehículo. El color de marca viene de --primary-color (tema en runtime) con fallback. */
.vehicle-compatibility
	position: relative
	overflow: hidden
	margin: 1.25rem 0 1.25rem
	padding: 1.5rem
	border: 1px solid rgba(0, 0, 0, .06)
	border-radius: 16px
	background-color: #fff
	background-image: linear-gradient(135deg, color-mix(in srgb, var(--primary-color, #d9363e) 7%, #fff) 0%, #fff 38%)
	box-shadow: 0 10px 30px -12px rgba(16, 24, 40, .18), 0 2px 6px rgba(16, 24, 40, .05)
	color: #212529

	/* Franja de acento a la izquierda con el color primario. */
	&::before
		content: ''
		position: absolute
		top: 0
		bottom: 0
		left: 0
		width: 4px
		background-color: var(--primary-color, #d9363e)

	&--selected
		padding: 1rem 1.5rem

	/* Franja con vehículo elegido: ícono, texto y acciones. */
	&__selection
		display: flex
		flex-wrap: wrap
		align-items: center
		gap: .75rem 1rem

	&__actions
		display: flex
		flex-wrap: wrap
		align-items: center
		gap: .5rem .75rem

		&--selection
			margin-left: auto

	/* Círculo tintado con el ícono del auto. */
	&__icon
		display: inline-flex
		flex: 0 0 auto
		align-items: center
		justify-content: center
		width: 44px
		height: 44px
		border-radius: 50%
		background-color: color-mix(in srgb, var(--primary-color, #d9363e) 12%, #fff)
		color: var(--primary-color, #d9363e)

	&__summary
		display: flex
		flex-direction: column
		flex: 1 1 14rem
		min-width: 0
		line-height: 1.25

	&__summary-kicker
		font-size: .8125rem
		color: #5f6b76

	&__summary-name
		display: flex
		align-items: center
		gap: .4rem
		min-width: 0
		font-size: 1.25rem
		font-weight: 700
		color: #1b1f23

	&__summary-text
		min-width: 0
		overflow: hidden
		text-overflow: ellipsis
		white-space: nowrap

	&__check
		flex: 0 0 auto
		padding: 3px
		box-sizing: content-box
		width: 14px
		height: 14px
		border-radius: 50%
		background-color: #1a8f4c
		color: #fff

	/* Botones propios (pisan .btn de Bootstrap por especificidad de clase + scoped). */
	&__btn
		display: inline-flex
		align-items: center
		justify-content: center
		gap: .3rem
		min-height: 40px
		padding: .4rem 1.1rem
		border: 1px solid transparent
		border-radius: 999px
		background: transparent
		font-size: .9375rem
		font-weight: 600
		line-height: 1.2
		cursor: pointer
		transition: background-color .15s ease, color .15s ease, border-color .15s ease

		&:focus-visible
			outline: 3px solid color-mix(in srgb, var(--primary-color, #d9363e) 40%, transparent)
			outline-offset: 2px

		&--outline
			border-color: color-mix(in srgb, var(--primary-color, #d9363e) 55%, #fff)
			color: var(--primary-color, #d9363e)

			&:hover
				background-color: color-mix(in srgb, var(--primary-color, #d9363e) 10%, #fff)

		&--ghost
			color: #5f6b76

			&:hover
				color: #1b1f23
				background-color: rgba(0, 0, 0, .05)

		&--small
			min-height: 36px
			padding: .25rem .9rem
			font-size: .875rem

	&__editor
		display: grid
		gap: 1rem

	/* Divisor suave cuando el editor se despliega bajo la franja del vehículo. */
	&__selection + &__editor
		margin-top: 1rem
		padding-top: 1rem
		border-top: 1px solid rgba(0, 0, 0, .08)

	/* Selector «Mis vehículos» y oferta, debajo del vehículo activo. */
	&__saved
		margin-top: .75rem

	&__header
		display: flex
		align-items: center
		gap: .875rem

	&__heading
		min-width: 0

	&__title
		font-size: 1.2rem
		font-weight: 700
		line-height: 1.25
		color: #1b1f23

	&__subtitle
		margin-top: .15rem
		font-size: .9rem
		line-height: 1.35
		color: #5f6b76

	/* Control segmentado: riel gris con pastillas; la activa en blanco con sombra. */
	&__segmented
		display: inline-flex
		justify-self: start
		max-width: 100%
		padding: 4px
		border-radius: 999px
		background-color: #eef0f3

	&__segment
		min-height: 40px
		padding: .35rem 1.1rem
		border: 0
		border-radius: 999px
		background: transparent
		font-size: .9375rem
		font-weight: 600
		line-height: 1.2
		color: #5f6b76
		cursor: pointer
		transition: background-color .15s ease, color .15s ease, box-shadow .15s ease

		&:hover
			color: #1b1f23

		&:focus-visible
			outline: 3px solid color-mix(in srgb, var(--primary-color, #d9363e) 40%, transparent)
			outline-offset: 1px

		&--active
			background-color: #fff
			color: var(--primary-color, #d9363e)
			box-shadow: 0 1px 4px rgba(16, 24, 40, .18)

			&:hover
				color: var(--primary-color, #d9363e)

	&__fields
		display: grid
		grid-template-columns: repeat(3, minmax(0, 1fr)) auto
		align-items: end
		gap: .875rem

		/* Con versión hay un cuarto select antes del botón. */
		&--versions
			grid-template-columns: repeat(4, minmax(0, 1fr)) auto

		&--plate
			grid-template-columns: minmax(0, 18rem) auto
			justify-content: start

	/* Etiqueta pequeña arriba del control. */
	&__field
		display: flex
		flex-direction: column
		gap: .3rem
		min-width: 0

	&__label
		font-size: .8125rem
		font-weight: 600
		letter-spacing: .01em
		color: #4a5560

	/* Select/input moderno: pisa .form-control de Bootstrap (clase doble + scoped). */
	&__control.form-control
		-webkit-appearance: none
		-moz-appearance: none
		appearance: none
		width: 100%
		height: 48px
		padding: .5rem 2.5rem .5rem .9rem
		border: 1px solid #d5dae0
		border-radius: 12px
		background-color: #fff
		background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 24 24' fill='none' stroke='%235f6b76' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")
		background-repeat: no-repeat
		background-position: right .8rem center
		background-size: 16px
		font-size: 1rem
		line-height: 1.3
		color: #1b1f23
		text-overflow: ellipsis
		transition: border-color .15s ease, box-shadow .15s ease

		&:hover:not(:disabled)
			border-color: #aeb6bf

		&:focus
			outline: 0
			border-color: var(--primary-color, #d9363e)
			box-shadow: 0 0 0 4px color-mix(in srgb, var(--primary-color, #d9363e) 22%, transparent)

		/* Pasos pendientes: más tenues hasta que se habilitan en cadena. */
		&:disabled
			border-style: dashed
			border-color: #dde1e6
			background-color: #f6f7f9
			color: #8b95a1
			cursor: not-allowed

	&__control--plate.form-control
		background-image: none
		padding-right: .9rem
		font-weight: 600
		letter-spacing: .08em
		text-transform: uppercase

		&::placeholder
			font-weight: 400
			letter-spacing: .04em
			color: #98a2ad

	/* Botón primario «Ver repuestos». */
	&__submit
		display: inline-flex
		align-items: center
		justify-content: center
		gap: .5rem
		min-height: 48px
		padding: .5rem 1.5rem
		border: 0
		border-radius: 12px
		background-color: var(--primary-color, #d9363e)
		font-size: 1rem
		font-weight: 700
		line-height: 1.2
		color: #fff
		white-space: nowrap
		cursor: pointer
		box-shadow: 0 4px 12px -4px color-mix(in srgb, var(--primary-color, #d9363e) 70%, transparent)
		transition: filter .15s ease, transform .15s ease, opacity .15s ease

		&:hover:not(:disabled)
			filter: brightness(.93)

		&:active:not(:disabled)
			transform: translateY(1px)

		&:focus-visible
			outline: 3px solid color-mix(in srgb, var(--primary-color, #d9363e) 40%, transparent)
			outline-offset: 2px

		/* Deshabilitado claramente: gris plano, sin sombra. */
		&:disabled
			background-color: #e3e6ea
			color: #7b8591
			box-shadow: none
			cursor: not-allowed

	/* Estados de carga, error y vacío. */
	&__note
		font-size: .875rem
		color: #5f6b76

		&--error
			color: #a12a2f

	&__found
		font-size: .9375rem

	/* El texto del vehículo encontrado ocupa toda la fila del paso de versión. */
	&__wide
		grid-column: 1 / -1

	@media (max-width: 1023px)
		&__fields, &__fields--versions
			grid-template-columns: repeat(2, minmax(0, 1fr))

		&__submit
			grid-column: 1 / -1

		&__fields--plate
			grid-template-columns: minmax(0, 1fr) auto

	@media (max-width: 767px)
		&
			padding: 1.25rem

		&--selected
			padding: 1rem 1.25rem

		&__fields--plate
			grid-template-columns: minmax(0, 1fr)

	/* Teléfono: una columna, botones a lo ancho y franja apilada. */
	@media (max-width: 479px)
		&__fields, &__fields--versions, &__fields--plate
			grid-template-columns: minmax(0, 1fr)

		&__segmented
			display: flex
			justify-self: stretch

		&__segment
			flex: 1 1 0
			padding-left: .5rem
			padding-right: .5rem
			font-size: .875rem

		&__actions--selection
			flex-direction: column
			align-items: stretch
			width: 100%
			margin-left: 0

		&__selection
			align-items: center

		&__summary
			flex-basis: calc(100% - 60px)

		&__submit
			width: 100%

	/* Sin animaciones para quien las reduce. */
	@media (prefers-reduced-motion: reduce)
		&__btn, &__segment, &__control.form-control, &__submit
			transition: none
</style>
