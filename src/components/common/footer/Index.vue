<template>
	<b-row
	v-if="show"
	:class="margin_bottom"
	class="site-footer">
		<b-col cols="12" class="p-0">
			<div class="site-footer__surface">
				<b-row class="site-footer__grid">
					<b-col
					v-if="categories.length"
					cols="12"
					md="4"
					class="site-footer__col">
						<p class="site-footer__eyebrow">
							Navegación
						</p>
						<h3 class="site-footer__title">
							Categorías
						</h3>
						<ul class="site-footer__list">
							<li
							v-for="category in categories"
							:key="category.id">
								<span
								class="site-footer__cat"
								role="button"
								tabindex="0"
								@click="setSelectedCategory(category)"
								@keyup.enter="setSelectedCategory(category)">
									{{ category.name }}
								</span>
							</li>
						</ul>
					</b-col>
					<b-col
					v-if="footer_whatsapp_contacts.length || footer_email || footer_texto"
					cols="12"
					md="4"
					class="site-footer__col">
						<p class="site-footer__eyebrow">
							Atención
						</p>
						<h3 class="site-footer__title">
							{{ footer_titulo }}
						</h3>
						<p v-if="footer_texto" class="site-footer__text">{{ footer_texto }}</p>
						<ul class="site-footer__list">
							<li v-if="footer_email">
								<a
								class="site-footer__link"
								:href="'mailto:' + footer_email">
									<i
									class="bi bi-envelope site-footer__icon"
									aria-hidden="true"></i>
									{{ footer_email }}
								</a>
							</li>
							<li v-for="contact in footer_whatsapp_contacts" :key="contact.key">
								<a
								class="site-footer__link"
								:href="contact.link"
								:aria-label="contact.name + ' (abre en una pestaña nueva)'"
								target="_blank"
								rel="noopener noreferrer">
									<i
									class="bi bi-whatsapp site-footer__icon"
									aria-hidden="true"></i>
									{{ contact.key == 'general' ? commerce.phone : contact.name }}
								</a>
							</li>
						</ul>
					</b-col>
					<b-col
					v-if="footer_configuration.instagram || footer_configuration.facebook"
					cols="12"
					md="4"
					class="site-footer__col">
						<p class="site-footer__eyebrow">
							Comunidad
						</p>
						<h3 class="site-footer__title">
							Sigamos en contacto
						</h3>
						<ul class="site-footer__list site-footer__social-list">
							<li v-if="footer_configuration.instagram">
								<a
								class="site-footer__social-link"
								aria-label="Instagram (abre en una pestaña nueva)"
								target="_blank"
								rel="noopener noreferrer"
								:href="footer_configuration.instagram">
									<i
									class="bi bi-instagram site-footer__social-icon"
									aria-hidden="true"></i>
									<span>Instagram</span>
									<i class="bi bi-arrow-up-right site-footer__social-arrow" aria-hidden="true"></i>
								</a>
							</li>
							<li v-if="footer_configuration.facebook">
								<a
								class="site-footer__social-link"
								aria-label="Facebook (abre en una pestaña nueva)"
								target="_blank"
								rel="noopener noreferrer"
								:href="footer_configuration.facebook">
									<i
									class="bi bi-facebook site-footer__social-icon"
									aria-hidden="true"></i>
									<span>Facebook</span>
									<i class="bi bi-arrow-up-right site-footer__social-arrow" aria-hidden="true"></i>
								</a>
							</li>
						</ul>
					</b-col>
				</b-row>
			</div>
		</b-col>
		<legal-links></legal-links>
		<copyright-component></copyright-component>
	</b-row>
</template>

<script>
import categories from '@/mixins/_categories'

/**
 * Pie de sitio: columnas de categorías, contacto y redes con estilo tipo “tarjeta” alineado al resto de la tienda.
 */
export default {
	mixins: [categories],
	components: {
		CopyrightComponent: () => import('@/components/common/footer/Copyright'),
		LegalLinks: () => import('@/components/common/footer/LegalLinks'),
	},
	computed: {
		footer_configuration() {
			return this.commerce.online_configuration || {}
		},
		footer_titulo() {
			let value = this.footer_configuration.footer_contacto_titulo
			return typeof value == 'string' && value.trim() ? value.trim() : 'Contactanos'
		},
		footer_texto() {
			let value = this.footer_configuration.footer_contacto_texto
			return typeof value == 'string' ? value.trim() : ''
		},
		footer_email() {
			let configured = this.footer_configuration.footer_contacto_email
			let fallback = this.commerce.email
			// Una dirección sin parámetros mailto ni controles recibidos de una API vieja.
			let valid = function(value) {
				return typeof value == 'string' && /^[a-z0-9.!$'*+_=-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(value.trim())
			}
			if (valid(configured)) return configured.trim()
			return valid(fallback) ? fallback.trim() : ''
		},
		footer_whatsapp_contacts() {
			let contacts = this.storefront_whatsapp_contacts.filter(contact => contact.key != 'general')
			if (!contacts.length && this.commerce.phone) {
				return [{ key: 'general', name: 'WhatsApp', link: 'https://api.whatsapp.com/send?phone=' + this.commerce.phone }]
			}
			return contacts
		},
		/**
		 * Oculta el footer en vistas de mensajes o mapas donde el layout es distinto.
		 * @returns {boolean}
		 */
		show() {
			return this.route_name != 'Messages' && this.route_name != 'Maps'
		},
		/**
		 * Categorías activas del store para el listado rápido.
		 * @returns {Array}
		 */
		categories() {
			return this.$store.state.categories.categories
		},
		/**
		 * Ajuste de margen inferior en móvil según ruta y carrito (comportamiento heredado).
		 * @returns {string}
		 */
		margin_bottom() {
			if (this.is_mobile) {
				if (this.route_name == 'Article') {
					return ''
				}
				if (this.route_name == 'Home' && this.cart_articles.length) {
					return ''
				}
			}
			return 'margin-bottom'
		},
	},
}
</script>

<style lang="scss" scoped>
@import '@/sass/_custom.scss';

/* Bloque principal: superficie elevada y borde de acento (misma línea visual que Contacto). */
.site-footer {
	font-family: var(--font-family-sans);
	margin-top: 1.5rem;

	&__surface {
		border-radius: 16px 16px 0 0;
		padding: 1.75rem 1.25rem 1.5rem;
		border-top: 3px solid var(--secondary-color);
		box-shadow: 0 -6px 28px rgba(0, 0, 0, 0.06);

		@if $theme == dark {
			background: #1a1a1a;
			border: 1px solid rgba(255, 255, 255, 0.06);
			border-top: 3px solid var(--secondary-color);
		} @else if $theme == ligth {
			background: #fff;
			border: 1px solid rgba(0, 0, 0, 0.06);
			border-top: 3px solid var(--secondary-color);
		}
	}

	&__grid {
		margin-left: -8px;
		margin-right: -8px;
	}

	&__col {
		padding-left: 12px;
		padding-right: 12px;
		margin-bottom: 1.25rem;

		@media (min-width: 768px) {
			margin-bottom: 0;
		}
	}

	&__eyebrow {
		font-size: 0.72rem;
		font-weight: 600;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		margin-bottom: 0.25rem;
		// El acento queda en el borde decorativo: los rótulos chicos necesitan contraste de lectura.
		color: #595963;
		text-align: left;
	}

	&__title {
		font-size: 1.15rem;
		font-weight: 700;
		margin: 0 0 0.85rem;
		text-align: left;
		line-height: 1.3;
		overflow-wrap: anywhere;

		@if $theme == dark {
			color: #f5f5f5;
		} @else {
			color: #1a1a1a;
		}
	}

	&__text {
		white-space: pre-line;
		overflow-wrap: anywhere;
		text-align: left;
	}

	&__link:focus-visible {
		outline: 3px solid currentColor;
		outline-offset: 3px;
	}

	&__list {
		list-style: none;
		margin: 0;
		padding: 0;
		text-align: left;
	}

	&__list li {
		margin-bottom: 0.45rem;
	}

	&__icon {
		margin-right: 0.45rem;
		font-size: 1.05rem;
		vertical-align: -0.1em;
	}

	&__link {
		// Las reglas globales .tarjetas-*-N a le ponen ancho en porcentaje a TODO <a>: sin esto el correo se parte en una caja angosta
		width: auto;
		max-width: 100%;
		overflow-wrap: anywhere;
		display: inline-flex;
		align-items: center;
		font-size: 0.95rem;
		font-weight: 500;
		text-decoration: none;
		transition: color 0.15s ease;

		@if $theme == dark {
			color: rgba(255, 255, 255, 0.88);
		} @else {
			color: #333;
		}

		&:hover {
			color: var(--secondary-color);
			text-decoration: none;
		}
	}

	&__cat {
		display: inline-block;
		font-size: 0.95rem;
		font-weight: 500;
		cursor: pointer;
		transition: color 0.15s ease;

		@if $theme == dark {
			color: rgba(255, 255, 255, 0.88);
		} @else {
			color: #333;
		}

		&:hover {
			color: var(--secondary-color);
		}
	}

	&__social-list {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 0.5rem;
		width: 100%;
		max-width: 320px;
	}

	&__social-list li {
		width: 100%;
		margin: 0;
	}

	&__social-link {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		width: 100%;
		min-height: 52px;
		padding: 0.65rem 0.8rem;
		border: 1px solid #dedee3;
		border-radius: 12px;
		background: #f8f8fa;
		color: #26262b;
		font-size: 0.95rem;
		font-weight: 600;
		text-decoration: none;
		transition: background-color 0.15s ease, border-color 0.15s ease;

		&:hover {
			background: #eeeef2;
			border-color: #a7a7b0;
			color: #26262b;
			text-decoration: none;
		}

		// El acento del comercio puede ser muy claro: el foco usa un tono de contraste estable.
		&:focus-visible {
			outline: 3px solid #26262b;
			outline-offset: 3px;
		}

		@media (prefers-reduced-motion: reduce) {
			transition: none;
		}
	}

	&__social-icon {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 30px;
		height: 30px;
		flex-shrink: 0;
		font-size: 1.3rem;
	}

	&__social-arrow {
		margin-left: auto;
		font-size: 0.85rem;
	}

	/* Compensa el alto del botón flotante / barra en móvil cuando aplica margin_bottom. */
	&.margin-bottom {
		margin-bottom: -65px !important;
	}
}
</style>
