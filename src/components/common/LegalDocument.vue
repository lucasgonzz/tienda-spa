<template>
	<div class="legal-document view-p-t">
		<b-row class="justify-content-center">
			<b-col
			cols="12"
			lg="10"
			xl="8">
				<article
				v-if="current_document"
				class="legal-document__card">
					<p class="legal-document__eyebrow">
						Información legal
					</p>
					<h1 class="legal-document__title">
						{{ current_document.title }}
					</h1>
					<p
					v-if="current_document.updated_label"
					class="legal-document__updated">
						Última actualización: {{ current_document.updated_label }}
					</p>

					<section
					v-for="section in current_document.sections"
					:key="section.id || section.title"
					:id="section.id"
					class="legal-document__section">
						<h2 class="legal-document__heading">
							{{ section.title }}
						</h2>
						<p
						v-for="(paragraph, paragraph_index) in section.paragraphs"
						:key="'p' + paragraph_index"
						class="legal-document__paragraph">
							{{ paragraph }}
						</p>
						<ul
						v-if="section.items.length"
						class="legal-document__list">
							<li
							v-for="(item, item_index) in section.items"
							:key="'i' + item_index">
								{{ item }}
							</li>
						</ul>
					</section>

					<section
					v-if="contact_email || contact_phone"
					class="legal-document__contact">
						<h2 class="legal-document__heading">
							Cómo contactarnos
						</h2>
						<p
						v-if="contact_email"
						class="legal-document__paragraph">
							Mail:
							<a :href="'mailto:' + contact_email">{{ contact_email }}</a>
						</p>
						<p
						v-if="contact_phone"
						class="legal-document__paragraph">
							Teléfono: {{ contact_phone }}
						</p>
					</section>

					<nav
					class="legal-document__others"
					aria-label="Otros documentos legales">
						<router-link
						v-for="other in other_documents"
						:key="other.slug"
						:to="{ name: other.route_name }"
						class="legal-document__other">
							{{ other.title }}
						</router-link>
					</nav>
				</article>
			</b-col>
		</b-row>
	</div>
</template>

<script>
import axios from 'axios'
import { env } from '@/runtime_config'
import { fetch_legal_documents, fallback_document, LEGAL_SLUGS, LEGAL_TITLES } from '@/helpers/legal_documents'

/**
 * Nombre de ruta de cada documento legal (para los links cruzados).
 * @type {Object<string, string>}
 */
const ROUTE_NAMES = {
	'terminos-y-condiciones': 'TerminosCondiciones',
	'politica-de-privacidad': 'PoliticaDePrivacidad',
	'politica-de-devoluciones': 'PoliticaDeDevoluciones',
}

/**
 * Página de un documento legal (términos, privacidad o devoluciones). El texto lo arma tienda-api
 * con los datos reales del comercio; si la API es vieja o falla se muestra un documento mínimo.
 */
export default {
	props: {
		// Slug del documento a mostrar (uno de LEGAL_SLUGS).
		slug: {
			type: String,
			required: true,
		},
	},
	data() {
		return {
			// Respuesta validada de la API ({commerce, documents}), o null si no llegó.
			payload: null,
			// Se vuelve true cuando terminó el pedido (con o sin respuesta).
			loaded: false,
		}
	},
	created() {
		this.load_documents()
	},
	watch: {
		// Si cambia de documento o de ancla dentro de la misma vista, vuelve a posicionar la sección.
		slug() {
			this.scroll_to_hash()
		},
		'$route.hash'() {
			this.scroll_to_hash()
		},
	},
	metaInfo() {
		let title = this.current_document ? this.current_document.title : (LEGAL_TITLES[this.slug] || '')
		let info = { title: title }
		let summary = this.current_document && this.current_document.summary
		if (summary) {
			info.meta = [
				{ vmid: 'description', name: 'description', content: summary },
				{ vmid: 'og:description', property: 'og:description', content: summary },
			]
		}
		return info
	},
	computed: {
		/**
		 * Documento a dibujar: el de la API o, si no hay, el mínimo de respaldo.
		 * @returns {Object|null} null mientras carga la primera vez.
		 */
		current_document() {
			if (!this.loaded) return null
			let from_api = this.payload && this.payload.documents[this.slug]
			return from_api || fallback_document(this.slug, this.commerce)
		},
		/**
		 * Mail para la tarjeta de contacto (sólo si la API lo mandó).
		 * @returns {string}
		 */
		contact_email() {
			let value = this.payload && this.payload.commerce.email
			return typeof value == 'string' ? value.trim() : ''
		},
		/**
		 * Teléfono para la tarjeta de contacto (sólo si la API lo mandó).
		 * @returns {string}
		 */
		contact_phone() {
			let value = this.payload && this.payload.commerce.phone
			return typeof value == 'string' ? value.trim() : ''
		},
		/**
		 * Links a los otros dos documentos legales.
		 * @returns {Array<{slug: string, title: string, route_name: string}>}
		 */
		other_documents() {
			let self = this
			let others = []
			LEGAL_SLUGS.forEach(function (other_slug) {
				if (other_slug == self.slug) return
				others.push({ slug: other_slug, title: LEGAL_TITLES[other_slug], route_name: ROUTE_NAMES[other_slug] })
			})
			return others
		},
	},
	methods: {
		/**
		 * Pide los documentos a la API con el indicador global de carga. Nunca falla: sin respuesta usa el respaldo.
		 * @returns {Promise}
		 */
		load_documents() {
			let self = this
			this.$store.commit('auth/setMessage', 'Cargando información legal')
			this.$store.commit('auth/setLoading', true)
			return fetch_legal_documents(axios, env('VUE_APP_COMMERCE_ID')).then(function (payload) {
				self.payload = payload
				self.loaded = true
				self.$store.commit('auth/setLoading', false)
				self.$store.commit('auth/setMessage', '')
				self.scroll_to_hash()
			}).catch(function () {
				self.loaded = true
				self.$store.commit('auth/setLoading', false)
				self.$store.commit('auth/setMessage', '')
			})
		},
		/**
		 * Lleva a la vista la sección que indica el ancla de la URL (p. ej. #arrepentimiento).
		 * @returns {void}
		 */
		scroll_to_hash() {
			let hash = this.$route && this.$route.hash
			if (!hash || typeof document == 'undefined') return
			this.$nextTick(function () {
				let target = document.getElementById(hash.replace('#', ''))
				if (target && target.scrollIntoView) target.scrollIntoView()
			})
		},
	},
}
</script>

<style lang="scss" scoped>
/* Página legal: mismo lenguaje visual que Quiénes somos (tarjeta, acento secondary, tipografía del sitio). */
.legal-document {
	font-family: var(--font-family-sans, sans-serif);
	padding-bottom: 2.5rem;
	text-align: left;

	&__card {
		background: #fff;
		border-radius: 14px;
		padding: 1.5rem 1.35rem;
		box-shadow: 0 8px 28px rgba(0, 0, 0, 0.07);
		border: 1px solid rgba(0, 0, 0, 0.06);
		border-top: 3px solid var(--secondary-color);
		color: #333;
		overflow-wrap: anywhere;

		@media (min-width: 992px) {
			padding: 1.85rem 2rem;
		}
	}

	&__eyebrow {
		font-size: 0.8rem;
		text-transform: uppercase;
		letter-spacing: 0.12em;
		// El rótulo chico necesita contraste de lectura: el acento queda en el borde de la tarjeta.
		color: #595963;
		font-weight: 600;
		margin-bottom: 0.35rem;
	}

	&__title {
		font-size: 1.85rem;
		font-weight: 700;
		line-height: 1.25;
		margin: 12px 0;
		color: #1a1a1a;
	}

	&__updated {
		color: #666;
		font-size: 0.9rem;
		margin-bottom: 1.25rem;
	}

	&__section,
	&__contact {
		margin-top: 1.5rem;
		// El ancla (#arrepentimiento) no queda tapada por la barra superior fija.
		scroll-margin-top: 80px;
	}

	&__heading {
		font-size: 1.25rem;
		font-weight: 700;
		line-height: 1.3;
		margin-bottom: 0.65rem;
		color: #1a1a1a;
	}

	&__paragraph {
		line-height: 1.65;
		margin-bottom: 0.85rem;
	}

	&__list {
		line-height: 1.65;
		margin: 0 0 0.85rem;
		padding-left: 1.35rem;

		li {
			margin-bottom: 0.35rem;
		}
	}

	&__contact a,
	&__other {
		color: #26262b;
		font-weight: 600;
		text-decoration: underline;

		&:hover {
			color: var(--secondary-color);
		}

		&:focus-visible {
			outline: 3px solid #26262b;
			outline-offset: 3px;
		}
	}

	&__others {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1.25rem;
		margin-top: 1.75rem;
		padding-top: 1rem;
		border-top: 1px solid rgba(0, 0, 0, 0.08);
	}
}
</style>
