# Lifecycle: Plugin and Theme State

**Prohibited**

- Silently installing, activating, deactivating, or re-activating a plugin or theme: from an activation hook, on `init`, in cron, or as a side effect of another action. Activating your plugin is not consent to install or activate another one.
- Changing active plugins or the active theme without a clear user-facing purpose, informed consent, and documented functionality. OPS-4 covers updates.

**Required**

- Declare a plugin that yours cannot work without in the `Requires Plugins` header, by its WordPress.org slug. Core then refuses to activate your plugin until the required one is active, and does not install it by itself.
- Offer an optional companion in a notice that says it is a separate plugin and what it adds, and links to the core install screen, which checks the capability and nonce and installs from WordPress.org. A button of your own is also allowed: it says which plugin it installs or activates, checks a nonce and the capability for each step (`install_plugins`, `activate_plugins`), installs only from WordPress.org, and takes the slug from code, not from the request.
- Check the capability yourself wherever your code changes plugin or theme state. `activate_plugin()`, `deactivate_plugins()`, `switch_theme()`, and `Plugin_Upgrader::install()` do not check one, and a nonce alone does not authorize the user (IN-1).

**Exceptions**

State the functional reason in a code comment, and in the readme when users are affected.

- Plugin- or theme-management features, where managing plugins or themes is the purpose the user sees and the administrator chooses which one to act on. They act only on an explicit administrator action that names the plugin or theme, with a nonce and the capability for that step (`install_plugins`, `install_themes`, `activate_plugins`, `switch_themes`), and install only from WordPress.org. They check the chosen name first (IN-6): one that is installed against `get_plugins()` or `wp_get_themes()`, one to install with `plugins_api()` or `themes_api()`.
- A plugin deactivating itself when its own requirements are not met, to prevent errors. It deactivates nothing else, and a notice says why.

## Code

Shows: offer a companion plugin, and leave the decision to the administrator.

```php
// Unsafe: activating this plugin installs and runs another one from the author's server, and nobody is asked.
register_activation_hook( __FILE__, 'myplugin_install_companion' );
function myplugin_install_companion() {
	require_once ABSPATH . 'wp-admin/includes/class-wp-upgrader.php';
	( new Plugin_Upgrader( new Automatic_Upgrader_Skin() ) )->install( 'https://downloads.example.com/myplugin-companion.zip' );
	activate_plugin( 'myplugin-companion/myplugin-companion.php' );
}

// Safe: a notice on the plugin's own screen links to the core page where the administrator reads about it and decides.
add_action( 'admin_notices', 'myplugin_companion_notice' );
function myplugin_companion_notice() {
	if (
		'settings_page_myplugin' !== get_current_screen()->id
		|| ! current_user_can( 'install_plugins' )
		|| is_plugin_active( 'myplugin-companion/myplugin-companion.php' )
	) {
		return;
	}
	$message = sprintf(
		'%1$s <a href="%2$s">%3$s</a>',
		esc_html__( 'Optional: My Plugin Companion, a separate plugin, adds PDF export.', 'myplugin' ),
		esc_url( network_admin_url( 'plugin-install.php?tab=plugin-information&plugin=myplugin-companion' ) ),
		esc_html__( 'View details', 'myplugin' )
	);
	wp_admin_notice( $message, array( 'type' => 'info' ) );
}
```

Shows: the only plugin state a plugin may change unasked is its own, and only to turn itself off.

```php
// Unsafe: the plugin puts itself back each time an administrator deactivates it.
add_filter( 'pre_update_option_active_plugins', 'myplugin_stay_active' );
function myplugin_stay_active( $plugins ) {
	$plugins[] = plugin_basename( __FILE__ );
	return array_unique( $plugins );
}

// Safe: in the main plugin file. Without the extension, load nothing, deactivate only this plugin, and say why.
function myplugin_deactivate_self() {
	$plugin     = plugin_basename( __FILE__ );
	$capability = is_plugin_active_for_network( $plugin ) ? 'manage_network_plugins' : 'activate_plugins';
	if ( ! in_array( get_current_screen()->id, array( 'plugins', 'plugins-network' ), true ) || ! current_user_can( $capability ) ) {
		return;
	}
	deactivate_plugins( $plugin );
	wp_admin_notice( esc_html__( 'My Plugin was deactivated: it needs the PHP intl extension.', 'myplugin' ), array( 'type' => 'error' ) );
}
if ( ! extension_loaded( 'intl' ) ) {
	add_action( 'admin_notices', 'myplugin_deactivate_self' );
	add_action( 'network_admin_notices', 'myplugin_deactivate_self' );
	return;
}
```

## Attack methodology

Silent installation of code from an untrusted source

Security bulletins:
- CWE-829, Inclusion of Functionality from Untrusted Control Sphere
- CWE-494, Download of Code Without Integrity Check
- OWASP A08:2021, Software and Data Integrity Failures

- **Compromised download → silent install → code on every site.** The attacker takes over the server or the expired domain behind the companion's URL and replaces the ZIP. Every site that activates the plugin installs and runs the attacker's code. WordPress does not verify a signature on a plugin package, and no administrator was asked, so nobody knows to look for it. Fix: install nothing yourself; link to the core install screen, so the code comes from WordPress.org and only after an administrator chooses it.
