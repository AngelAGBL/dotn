<script>
	import { onMount } from 'svelte';
	import Dashboard from '#lib/Dashboard.svelte';

	let username = $state('');
	let password = $state('');
	let user = $state(null);
	let oidc = $state(false);
	let error = $state('');
	let busy = $state(false);

	onMount(async () => {
		try {
			const [config, session] = await Promise.all([
				fetch('/api/auth/config').then((r) => r.json()),
				fetch('/api/auth/session').then((r) => r.json())
			]);
			oidc = config.oidc;
			user = session.user;
		} catch {
			error = 'No se puede conectar con el servidor.';
		}
	});

	/** @param {SubmitEvent} event */
	async function login(event) {
		event.preventDefault();
		error = '';
		busy = true;
		try {
			const response = await fetch('/api/auth/login', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ username, password })
			});
			if (!response.ok) throw new Error();
			user = (await response.json()).user;
			password = '';
		} catch {
			error = 'No se pudo iniciar sesión. Revisa tus datos e inténtalo de nuevo.';
		} finally {
			busy = false;
		}
	}

	async function logout() {
		try {
			const response = await fetch('/api/auth/logout', { method: 'POST' });
			if (!response.ok) throw new Error();
			user = null;
		} catch {
			error = 'No se pudo cerrar la sesión.';
		}
	}
</script>

<svelte:head><title>Iniciar sesión</title></svelte:head>

{#if user}
	<Dashboard {user} {logout} />
{:else}
<main>
	<section class="window" aria-labelledby="title">
		<div class="window-bar" aria-hidden="true"><i></i><i></i><i></i></div>
		<div class="content">
			<div class="mark" aria-hidden="true">✦</div>
			{#if user}
				<h1 id="title">Bienvenido</h1>
				<p>Has iniciado sesión como <strong>{user}</strong>.</p>
				<button onclick={logout}>Cerrar sesión</button>
			{:else}
				<h1 id="title">Bienvenido</h1>
				<p>Inicia sesión para continuar.</p>
				<form onsubmit={login}>
					<label for="username">Usuario</label>
					<input id="username" name="username" autocomplete="username" bind:value={username} required />
					<label for="password">Contraseña</label>
					<input id="password" name="password" type="password" autocomplete="current-password" bind:value={password} required />
					<button disabled={busy}>{busy ? 'Entrando…' : 'Iniciar sesión'}</button>
				</form>
				{#if oidc}<div class="separator">o</div><a class="oidc" href="/api/auth/oidc">Continuar con tu proveedor</a>{/if}
			{/if}
			{#if error}<p class="error" role="alert">{error}</p>{/if}
		</div>
	</section>
</main>
{/if}

<style>
	:global(*) { box-sizing: border-box; }
	:global(body) { margin: 0; font-family: system-ui, sans-serif; color: #192435; background: #e5ecf5; }
	main { min-height: 100vh; display: grid; place-items: center; padding: 24px; background: #e5ecf5 url('/background-light.svg') center / cover; }
	.window { width: min(100%, 420px); border: 1px solid #fff9; border-radius: 18px; background: #fffffff0; box-shadow: 0 25px 70px #26385830; overflow: hidden; }
	.window-bar { display: flex; gap: 7px; padding: 16px; border-bottom: 1px solid #dce3ec; }
	.window-bar i { width: 9px; height: 9px; border-radius: 50%; background: #b4c1d1; }
	.content { padding: 35px 38px 40px; }
	.mark { color: #655bd3; font-size: 28px; }
	h1 { margin: 12px 0 6px; font-size: 26px; }
	p { color: #5d6a7c; margin: 0 0 26px; }
	form { display: grid; gap: 9px; }
	label { font-size: 14px; font-weight: 600; margin-top: 8px; }
	input { width: 100%; padding: 12px; border: 1px solid #c6d1df; border-radius: 8px; background: transparent; color: inherit; font: inherit; }
	button, .oidc { width: 100%; margin-top: 18px; padding: 12px; border: 0; border-radius: 8px; background: #5e55ce; color: white; font: inherit; font-weight: 600; cursor: pointer; text-align: center; }
	button:disabled { opacity: .6; cursor: wait; }
	.oidc { display: block; margin-top: 0; background: transparent; border: 1px solid #a7b5c6; color: inherit; text-decoration: none; }
	.separator { text-align: center; margin: 18px 0; color: #738094; }
	.error { color: #b42335; margin: 18px 0 0; font-size: 14px; }
	:global(:focus-visible) { outline: 3px solid #8d86ef; outline-offset: 2px; }
	@media (prefers-color-scheme: dark) {
		:global(body) { color: #eff2fa; background: #111827; }
		main { background: #111827 url('/background-dark.svg') center / cover; }
		.window { background: #1e293bee; border-color: #ffffff18; }
		.window-bar { border-color: #ffffff18; }
		p, .separator { color: #b5c0d1; }
		input { border-color: #5a6980; }
		.error { color: #ff98a5; }
	}
</style>
