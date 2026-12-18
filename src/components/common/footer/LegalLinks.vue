<template>
	<nav
	class="legal-links"
	aria-label="Información legal">
		<ul class="legal-links__list">
			<li>
				<router-link
				:to="{ name: 'TerminosCondiciones' }"
				class="legal-links__link">
					Términos y condiciones
				</router-link>
			</li>
			<li>
				<router-link
				:to="{ name: 'PoliticaDePrivacidad' }"
				class="legal-links__link">
					Política de privacidad
				</router-link>
			</li>
			<li>
				<router-link
				:to="{ name: 'PoliticaDeDevoluciones' }"
				class="legal-links__link">
					Política de devoluciones
				</router-link>
			</li>
			<li>
				<router-link
				:to="{ name: 'PoliticaDeDevoluciones', hash: '#arrepentimiento' }"
				class="legal-links__link">
					Botón de arrepentimiento
				</router-link>
			</li>
			<li>
				<a
				class="legal-links__link"
				href="https://www.argentina.gob.ar/produccion/defensadelconsumidor/formulario"
				target="_blank"
				rel="noopener noreferrer">
					Defensa de las y los consumidores. Para reclamos ingrese aquí
				</a>
			</li>
		</ul>
	</nav>
</template>

<script>
/**
 * Franja de links legales del pie: términos, privacidad, devoluciones, botón de arrepentimiento
 * y el formulario de Defensa del Consumidor (obligatorios para una tienda online en Argentina).
 */
export default {}
</script>

<style lang="scss" scoped>
@import '@/sass/_custom.scss';

.legal-links {
	width: 100%;
	padding: 0.75rem 1.25rem;

	@if $theme == dark {
		background: #1a1a1a;
		border-top: 1px solid rgba(255, 255, 255, 0.06);
	} @else {
		background: #fff;
		border-top: 1px solid rgba(0, 0, 0, 0.06);
	}

	&__list {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.4rem 1.25rem;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	&__link {
		// Las reglas globales .tarjetas-*-N a le ponen ancho en porcentaje a TODO <a>.
		width: auto;
		max-width: 100%;
		overflow-wrap: anywhere;
		font-size: 0.85rem;
		font-weight: 500;
		text-decoration: underline;

		@if $theme == dark {
			color: rgba(255, 255, 255, 0.88);
		} @else {
			color: #333;
		}

		&:hover {
			color: var(--secondary-color);
		}

		&:focus-visible {
			outline: 3px solid currentColor;
			outline-offset: 3px;
		}
	}
}
</style>
