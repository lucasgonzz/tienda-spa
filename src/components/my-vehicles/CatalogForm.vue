<template>
	<form
	class="catalog-form"
	@submit.prevent="save">
		<p
		v-if="prefill && prefill.plate"
		class="catalog-form__found">
			<i class="bi bi-check-circle" aria-hidden="true"></i>
			Con la patente {{ prefill.plate }} encontramos <strong>{{ found_text }}</strong>.
			Confirmá los datos o corregilos antes de guardar.
		</p>

		<label class="catalog-form__check">
			<input
			v-model="manual"
			type="checkbox"
			@change="toggle_manual">
			No encuentro mi vehículo
		</label>

		<div class="catalog-form__fields">
			<!-- Con el catálogo: marca, modelo y versión salen de la lista de la tienda. -->
			<template v-if="!manual">
				<label class="mb-0">
					Marca
					<select
					v-model.number="brand_id"
					class="custom-select"
					:disabled="!brands.length"
					@change="load_models">
						<option :value="null">Elegí una marca</option>
						<option v-for="brand in brands" :key="brand.id" :value="brand.id">{{ brand.name }}</option>
					</select>
				</label>
				<label class="mb-0">
					Modelo
					<select
					v-model.number="model_id"
					class="custom-select"
					:disabled="!models.length"
					@change="load_versions">
						<option :value="null">Elegí un modelo</option>
						<option v-for="model in models" :key="model.id" :value="model.id">{{ model.name }}</option>
					</select>
				</label>
				<label
				v-if="versions.length"
				class="mb-0">
					Versión (opcional)
					<select
					v-model.number="version_id"
					class="custom-select">
						<option :value="null">No sé / otra</option>
						<option v-for="version in versions" :key="version.id" :value="version.id">{{ version.name }}</option>
					</select>
				</label>
			</template>

			<!-- Sin catálogo: el comprador escribe los nombres y la tienda los resuelve si puede. -->
			<template v-else>
				<label class="mb-0">
					Marca
					<input
					v-model.trim="brand_text"
					class="form-control"
					type="text"
					maxlength="80"
					autocomplete="off"
					placeholder="Ej.: Renault">
				</label>
				<label class="mb-0">
					Modelo
					<input
					v-model.trim="model_text"
					class="form-control"
					type="text"
					maxlength="80"
					autocomplete="off"
					placeholder="Ej.: Kangoo">
				</label>
				<label class="mb-0">
					Versión (opcional)
					<input
					v-model.trim="version_text"
					class="form-control"
					type="text"
					maxlength="80"
					autocomplete="off">
				</label>
			</template>

			<label class="mb-0">
				Año
				<select
				v-model.number="year"
				class="custom-select">
					<option :value="null">Elegí un año</option>
					<option v-for="available_year in years" :key="available_year" :value="available_year">{{ available_year }}</option>
				</select>
			</label>
			<label class="mb-0">
				Nombre (opcional)
				<input
				v-model.trim="alias"
				class="form-control"
				type="text"
				maxlength="60"
				autocomplete="off"
				placeholder="Ej.: Mi Gol">
			</label>
		</div>

		<p
		v-if="load_error"
		class="catalog-form__error"
		role="status">
			{{ load_error }}
		</p>
		<p
		v-if="error"
		class="catalog-form__error"
		role="alert">
			{{ error }}
		</p>

		<div class="catalog-form__actions">
			<b-button
			type="submit"
			variant="primary"
			class="catalog-form__action"
			:disabled="!can_save || saving">
				<b-spinner
				v-if="saving"
				small></b-spinner>
				<span v-else>Guardar vehículo</span>
			</b-button>
			<b-button
			variant="outline-secondary"
			class="catalog-form__action"
			:disabled="saving"
			@click="$emit('cancel')">
				Cancelar
			</b-button>
		</div>
	</form>
</template>
<script>
import { vehicle_error_message } from '@/store/buyer_vehicles'

/* Año más viejo que ofrece el select (el contrato acepta desde 1886). */
const OLDEST_YEAR = 1950

/**
 * Formulario de alta de «Mis vehículos» con el catálogo completo de la tienda (E1b): marca,
 * modelo y versión opcional en selects, año en un select propio, nombre opcional y la casilla
 * «No encuentro mi vehículo», que cambia a campos de texto. Sirve a las dos vías:
 *   - a mano: arranca vacío;
 *   - patente: `prefill` trae lo encontrado (con `plate`) para confirmarlo o corregirlo; si el
 *     modelo no está en el catálogo (`in_catalog` false) abre directo en «No encuentro».
 *
 * «Guardar» crea el vehículo con `buyer_vehicles/create` y avisa `saved`.
 */
export default {
	name: 'CatalogForm',
	props: {
		/** Vehículo de la patente (E2) a confirmar o corregir; null para empezar vacío. */
		prefill: {
			type: Object,
			default: null,
		},
	},
	data() {
		return {
			/* «No encuentro mi vehículo»: se escriben los nombres. */
			manual: false,
			brands: [],
			models: [],
			versions: [],
			brand_id: null,
			model_id: null,
			version_id: null,
			brand_text: '',
			model_text: '',
			version_text: '',
			year: null,
			alias: '',
			saving: false,
			/* Error al guardar y error al cargar las listas del catálogo. */
			error: '',
			load_error: '',
			/* Contador para descartar respuestas viejas del catálogo. */
			catalog_request: 0,
		}
	},
	computed: {
		/* Comercio actual: lo da el store del vehículo. */
		commerce_id() {
			return this.$store.state.vehicle_compatibility.commerce_id
		},
		/* Años ofrecidos: del año que viene hasta 1950, el más nuevo primero. */
		years() {
			const list = []
			for (let value = new Date().getFullYear() + 1; value >= OLDEST_YEAR; value--) {
				list.push(value)
			}
			return list
		},
		/* Texto de lo que encontró la patente. */
		found_text() {
			if (!this.prefill) {
				return ''
			}
			return [this.prefill.brand, this.prefill.model, this.prefill.year].filter(Boolean).join(' ')
		},
		/* Qué falta para poder guardar. */
		can_save() {
			if (!this.year) {
				return false
			}
			return this.manual ? !!(this.brand_text && this.model_text) : !!(this.brand_id && this.model_id)
		},
	},
	beforeDestroy() {
		this.catalog_request++
	},
	created() {
		this.apply_prefill()
	},
	methods: {
		/** Precarga el formulario con lo que devolvió la patente y pide las listas que haga falta. */
		apply_prefill() {
			const prefill = this.prefill
			if (!prefill) {
				this.load_brands()
				return
			}
			this.year = prefill.year || null
			if (!prefill.in_catalog) {
				/* El modelo no está en el catálogo de la tienda: se carga por texto. */
				this.manual = true
				this.brand_text = prefill.brand || ''
				this.model_text = prefill.model || ''
				return
			}
			this.brand_id = prefill.brand_id
			this.load_brands().then(() => this.load_models(true))
		},
		/**
		 * Pide una lista del catálogo completo (E1b) y descarta la respuesta si quedó vieja.
		 * @param {object} params Marca y modelo ya elegidos.
		 * @param {string} key Clave de la colección devuelta (`brands`, `models` o `versions`).
		 * @returns {Promise<Array>}
		 */
		request_catalog(params, key) {
			const request = ++this.catalog_request
			this.load_error = ''
			return this.$api.get('vehicle-compatibility/' + this.commerce_id + '/catalog', { params })
			.then(response => {
				if (request !== this.catalog_request || !response.data || !Array.isArray(response.data[key])) {
					return null
				}
				return response.data[key]
			})
			.catch(error => {
				console.log(error)
				if (request === this.catalog_request) {
					this.load_error = 'No pudimos cargar las opciones. Podés cargar el vehículo escribiendo los nombres.'
				}
				return null
			})
		},
		/**
		 * Carga las marcas.
		 * @returns {Promise}
		 */
		load_brands() {
			return this.request_catalog({}, 'brands').then(list => {
				if (list) {
					this.brands = list
				}
			})
		},
		/**
		 * Carga los modelos de la marca elegida y reinicia modelo y versión.
		 * @param {boolean} keep Conserva el modelo ya elegido (precarga de la patente).
		 * @returns {Promise}
		 */
		load_models(keep = false) {
			const model_id = keep === true ? this.prefill && this.prefill.model_id : null
			this.model_id = null
			this.version_id = null
			this.models = []
			this.versions = []
			if (!this.brand_id) {
				return Promise.resolve()
			}
			return this.request_catalog({ brand_id: this.brand_id }, 'models').then(list => {
				if (!list) {
					return
				}
				this.models = list
				/* La precarga sólo se conserva si el modelo sigue en la lista. */
				if (model_id && list.some(item => item.id === model_id)) {
					this.model_id = model_id
					return this.load_versions()
				}
			})
		},
		/**
		 * Carga las versiones del modelo elegido (si hay, aparece el select).
		 * @returns {Promise}
		 */
		load_versions() {
			this.version_id = null
			this.versions = []
			if (!this.brand_id || !this.model_id) {
				return Promise.resolve()
			}
			return this.request_catalog({ brand_id: this.brand_id, model_id: this.model_id }, 'versions').then(list => {
				if (list) {
					this.versions = list
				}
			})
		},
		/** Al pasar de catálogo a texto (o al revés) se descarta lo del otro modo. */
		toggle_manual() {
			this.error = ''
			if (this.manual) {
				/* Pasa a texto: se parte de los nombres del catálogo si ya había elegido algo. */
				const brand = this.brands.find(item => item.id === this.brand_id)
				const model = this.models.find(item => item.id === this.model_id)
				this.brand_text = brand ? brand.name : (this.prefill && this.prefill.brand) || ''
				this.model_text = model ? model.name : (this.prefill && this.prefill.model) || ''
				this.version_text = ''
			} else if (!this.brands.length) {
				this.load_brands()
			}
		},
		/**
		 * Arma el cuerpo de E3 según el modo: ids del catálogo o textos.
		 * @returns {object}
		 */
		build_payload() {
			const payload = { year: this.year }
			if (this.manual) {
				payload.brand_text = this.brand_text
				payload.model_text = this.model_text
				if (this.version_text) {
					payload.version_text = this.version_text
				}
			} else {
				payload.brand_id = this.brand_id
				payload.model_id = this.model_id
				if (this.version_id) {
					payload.version_id = this.version_id
				}
			}
			if (this.alias) {
				payload.alias = this.alias
			}
			/* La patente que se consultó queda asociada al vehículo guardado. */
			if (this.prefill && this.prefill.plate) {
				payload.plate = this.prefill.plate
			}
			return payload
		},
		/**
		 * Guarda el vehículo en la cuenta.
		 * @returns {Promise|undefined}
		 */
		save() {
			if (!this.can_save || this.saving) {
				return
			}
			const self = this
			this.saving = true
			this.error = ''
			return this.$store.dispatch('buyer_vehicles/create', this.build_payload())
			.then(function(model) {
				self.saving = false
				self.$toast.success('Guardamos el vehículo en tu cuenta')
				self.$emit('saved', model)
			})
			.catch(function(error) {
				console.log(error)
				self.saving = false
				self.error = vehicle_error_message(error)
			})
		},
	},
}
</script>
<style lang="sass">
.catalog-form
	display: grid
	gap: .9rem

.catalog-form__found
	margin: 0
	font-size: .9rem
	color: #1b7a3d

.catalog-form__check
	display: flex
	align-items: center
	gap: .5rem
	margin: 0
	font-size: .92rem
	cursor: pointer

.catalog-form__fields
	display: grid
	grid-template-columns: repeat(2, minmax(0, 1fr))
	gap: .75rem

	@media (max-width: 575px)
		grid-template-columns: minmax(0, 1fr)

.catalog-form__error
	margin: 0
	font-size: .88rem
	color: #c0392b

.catalog-form__actions
	display: flex
	flex-wrap: wrap
	gap: .5rem

.catalog-form__action
	min-height: 40px
	border-radius: 10px
</style>
