/**
 * Normaliza una selección del catálogo o del navegador.
 * La versión (`version_id` + `version`) se conserva SÓLO si vienen las dos y son válidas: si no, el objeto
 * es el de 5 claves de 1.6.9 y lo que ya estaba guardado en el navegador se sigue leyendo igual.
 * @param {object|null} vehicle Identidad de marca, modelo y año (y versión opcional).
 * @returns {object|null}
 */
function normalize_vehicle(vehicle) {
	if (!vehicle || !Number.isInteger(vehicle.brand_id) || vehicle.brand_id < 1
		|| !Number.isInteger(vehicle.model_id) || vehicle.model_id < 1
		|| !Number.isInteger(vehicle.year) || vehicle.year < 1886 || vehicle.year > new Date().getFullYear() + 1
		|| typeof vehicle.brand !== 'string' || !vehicle.brand
		|| typeof vehicle.model !== 'string' || !vehicle.model) {
		return null
	}
	/* Objeto base de 5 claves, idéntico al de 1.6.9. */
	const normalized = {
		brand_id: vehicle.brand_id,
		brand: vehicle.brand,
		model_id: vehicle.model_id,
		model: vehicle.model,
		year: vehicle.year,
	}
	/* La versión viaja completa o no viaja: un id sin nombre (o al revés) se descarta. */
	if (Number.isInteger(vehicle.version_id) && vehicle.version_id >= 1
		&& typeof vehicle.version === 'string' && vehicle.version) {
		normalized.version_id = vehicle.version_id
		normalized.version = vehicle.version
	}
	return normalized
}

/**
 * Clave local por tienda, fuera del historial y de la identidad del comprador.
 * @param {string|number} commerce_id Identificador del comercio.
 * @returns {string}
 */
function vehicle_storage_key(commerce_id) {
	return 'comerciocity:vehicle:' + commerce_id
}

/**
 * Recupera una selección válida. Un navegador puede bloquear el almacenamiento.
 * @param {string|number} commerce_id Identificador del comercio.
 * @returns {object|null}
 */
function read_vehicle(commerce_id) {
	try {
		return normalize_vehicle(JSON.parse(window.localStorage.getItem(vehicle_storage_key(commerce_id))))
	} catch (error) {
		return null
	}
}

/**
 * Guarda la selección en una tienda. No persiste la patente que se ingresó.
 * @param {string|number} commerce_id Identificador del comercio.
 * @param {object|null} vehicle Vehículo normalizado o null cuando se quita.
 */
function write_vehicle(commerce_id, vehicle) {
	try {
		const key = vehicle_storage_key(commerce_id)
		if (vehicle) {
			window.localStorage.setItem(key, JSON.stringify(vehicle))
		} else {
			window.localStorage.removeItem(key)
		}
	} catch (error) {
		/* La selección en memoria sigue disponible. */
	}
}

/**
 * Añade el filtro a un pedido de artículos y conserva su paginación u otros parámetros.
 * @param {string} url Ruta de catálogo o búsqueda.
 * @param {object|null} vehicle Selección activa.
 * @returns {string}
 */
export function with_vehicle_filter(url, vehicle) {
	if (!vehicle) {
		return url
	}
	const separator = url.includes('?') ? '&' : '?'
	let filtered = url + separator + 'vehicle_model_id=' + vehicle.model_id + '&vehicle_year=' + vehicle.year
	/* La versión es opcional: sin ella el pedido es el de 1.6.9. */
	if (vehicle.version_id) {
		filtered += '&vehicle_version_id=' + vehicle.version_id
	}
	return filtered
}

/**
 * Restaura el vehículo antes del primer pedido de artículos de App.vue.
 * @param {object} store Instancia de Vuex que recibe el comercio de la API.
 */
export function observe_vehicle_commerce(store) {
	store.subscribe((mutation, state) => {
		if (mutation.type !== 'commerce/setCommerce') {
			return
		}
		const previous_vehicle = store.getters['vehicle_compatibility/active_vehicle']
		store.commit('vehicle_compatibility/set_commerce', state.commerce.commerce)
		const current_vehicle = store.getters['vehicle_compatibility/active_vehicle']
		if (previous_vehicle && previous_vehicle !== current_vehicle) {
			store.dispatch('categories/refresh_for_vehicle')
		}
	})
}

export default {
	namespaced: true,
	/* Estado por instancia para que el comercio anterior no comparta la selección. */
	state: () => ({
		commerce_id: null,
		enabled: false,
		plate_enabled: false,
		/* Capacidad nueva (versiones, Mis vehículos, equivalencias): depende de la de 1.6.9. */
		autoparts: false,
		vehicle: null,
	}),
	getters: {
		/* Las capacidades de tiendas con API anterior no incluyen estas claves. */
		enabled: state => state.enabled,
		plate_enabled: state => state.plate_enabled,
		autoparts_enabled: state => state.autoparts,
		active_vehicle: state => state.enabled ? state.vehicle : null,
	},
	mutations: {
		/**
		 * Actualiza capacidades y restaura sólo la selección del comercio actual.
		 * @param {object} state Estado de compatibilidad.
		 * @param {object|null} commerce Respuesta del comercio.
		 */
		set_commerce(state, commerce) {
			const commerce_id = commerce && commerce.id
			const enabled = !!commerce_id && commerce.vehicle_compatibility === true
			if (state.commerce_id !== commerce_id || state.enabled !== enabled) {
				state.vehicle = enabled ? read_vehicle(commerce_id) : null
			}
			state.commerce_id = commerce_id
			state.enabled = enabled
			state.plate_enabled = enabled && commerce.vehicle_plate_lookup === true
			/* Sólo el booleano true la enciende (la API anterior no manda la clave). */
			state.autoparts = enabled && commerce.vehicle_autoparts === true
		},
		/**
		 * Actualiza el vehículo en pantalla.
		 * @param {object} state Estado de compatibilidad.
		 * @param {object|null} vehicle Vehículo normalizado.
		 */
		set_vehicle(state, vehicle) {
			state.vehicle = vehicle
		},
	},
	actions: {
		/**
		 * Selecciona o quita el vehículo y vuelve a pedir la primera página.
		 * @param {object} context Contexto de Vuex.
		 * @param {object} selection Vehículo y si el selector está en Catálogo.
		 * @returns {Promise}
		 */
		select_vehicle({ state, commit, dispatch }, { vehicle, catalog = false }) {
			if (!state.enabled) {
				return Promise.resolve()
			}
			const selected = normalize_vehicle(vehicle)
			if (vehicle && !selected) {
				return Promise.resolve()
			}
			commit('set_vehicle', selected)
			write_vehicle(state.commerce_id, selected)
			return dispatch('categories/refresh_for_vehicle', { catalog }, { root: true })
		},
	},
}
