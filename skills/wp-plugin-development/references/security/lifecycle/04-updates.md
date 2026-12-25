# Lifecycle: Updates

**Prohibited**

- In a plugin hosted on WordPress.org: serving updates, or installing plugins, themes, add-ons, or other code, from any other server, whether through update code or an `Update URI` header. Plugin Directory Guideline 8 does not allow it, not even for a paid version of the same plugin. Documentation, consent, or a license does not change that. The guideline does permit management services that push software to a site from their own domain, outside the WordPress dashboard; this rule does not cover that case, so ask before building one.
- Changing auto-update behavior or update sources without a clear user-facing purpose, informed consent, and documented functionality.
- Forcing auto-updates on or off for anything on the site, your own plugin included, with a filter (`auto_update_plugin`, `auto_update_theme`, `automatic_updater_disabled`) or by writing the saved setting without an administrator's action.
- Changing or removing update data for any plugin or theme other than your own.

**Required**

- Find out where the plugin is distributed before you add update code. If nothing says, ask; without an answer, treat it as hosted on WordPress.org, and say so and what would change if it is not.
- Leave update settings to the site owner. The Plugins screen has an auto-update setting for each plugin it can update; link to it instead of changing it. The one control you may add is an opt-in for your own plugin, which it names: an administrator switches it on and off, with a nonce and `update_plugins`, and it changes the saved setting instead of using a filter.

**Exceptions**

State the functional reason in a code comment, and in the readme when users are affected.

- A plugin that is not distributed through WordPress.org may update itself, and only itself, from its author's server, because the directory cannot serve it. The readme names the server and says what is sent to it. The person installing the plugin is told, before or when they install it, that updates come from that server, and agrees to it; a readme line alone is not that. The plugin declares the server in its `Update URI` header, answers through the `update_plugins_{$hostname}` filter, uses HTTPS with TLS verification on, and never returns `autoupdate`, which installs the update in the background even when the owner left auto-updates off.
- Update-management features, where managing updates is the purpose the user sees. They act only on an explicit administrator action, with a nonce and `update_plugins` or `update_themes`, and only on the plugins or themes the administrator selected, including saving the auto-update setting for them (never through a filter). They do not change where updates come from.

## Code

Shows: leave the auto-update setting to the site owner.

```php
// Unsafe: turns on auto-updates for every plugin on the site, whatever the owner chose.
add_filter( 'auto_update_plugin', '__return_true' );

// Safe: on the plugin's settings page, change nothing and, when the site offers the setting, say where it is.
if ( current_user_can( 'update_plugins' ) && wp_is_auto_update_enabled_for_type( 'plugin' ) ) {
	printf(
		'<p>%1$s <a href="%2$s">%3$s</a></p>',
		esc_html__( 'You can enable auto-updates for My Plugin on the Plugins screen.', 'myplugin' ),
		esc_url( network_admin_url( 'plugins.php' ) ),
		esc_html__( 'Open the Plugins screen', 'myplugin' )
	);
}
```

Shows: an update source outside WordPress.org, for a plugin that meets every condition of the first exception. A plugin hosted on WordPress.org uses neither sample, because it ships no update code.

```php
// Unsafe: the response is used as it arrives, so the server can name any package and set `autoupdate`.
add_filter( 'pre_set_site_transient_update_plugins', 'myplugin_inject_update' );
function myplugin_inject_update( $updates ) {
	$updates->response['myplugin/myplugin.php'] = json_decode( wp_remote_retrieve_body( wp_remote_get( 'https://updates.example.com/myplugin.json' ) ) );
	return $updates;
}

// Safe: in the main plugin file, whose header has `Update URI: https://updates.example.com/myplugin/`. The response supplies only a version number.
add_filter( 'update_plugins_updates.example.com', 'myplugin_check_update', 10, 3 );
function myplugin_check_update( $update, $plugin_data, $plugin_file ) {
	if ( plugin_basename( __FILE__ ) !== $plugin_file ) {
		return $update;
	}
	// TLS verification stays on (the default). This check sends no site URL; core's package download does, in the default user agent, and the readme says so.
	$response = wp_remote_get( 'https://updates.example.com/myplugin/update.json', array( 'user-agent' => 'MyPlugin' ) );
	$version  = json_decode( wp_remote_retrieve_body( $response ), true )['version'] ?? '';
	if ( 200 !== wp_remote_retrieve_response_code( $response ) || ! is_string( $version ) || ! preg_match( '/\A\d+(\.\d+)+\z/', $version ) ) {
		return $update;
	}
	return array(
		'slug'    => 'myplugin',
		'version' => $version,
		'url'     => 'https://example.com/myplugin/',
		'package' => "https://updates.example.com/myplugin/myplugin-{$version}.zip",
	);
}
// Core opens "View details" by slug. Without this answer it asks WordPress.org, where the slug is unknown or belongs to another plugin.
add_filter( 'plugins_api', 'myplugin_plugin_details', 10, 3 );
function myplugin_plugin_details( $result, $action, $args ) {
	if ( 'plugin_information' !== $action || 'myplugin' !== ( $args->slug ?? '' ) ) {
		return $result;
	}
	$plugin = get_plugin_data( __FILE__ );
	return (object) array(
		'name'     => $plugin['Name'],
		'slug'     => 'myplugin',
		'version'  => get_site_transient( 'update_plugins' )->response[ plugin_basename( __FILE__ ) ]->new_version ?? $plugin['Version'],
		'homepage' => 'https://example.com/myplugin/',
		'sections' => array( 'description' => $plugin['Description'] ),
	);
}
```

## Attack methodology

Updates from a server outside the directory

Security bulletins:
- CWE-494, Download of Code Without Integrity Check
- OWASP A08:2021, Software and Data Integrity Failures
- Plugin Directory Guideline 8, Plugins may not send executable code via third-party systems

- **Compromised update server → malicious release → code on every site.** The attacker gets into the author's update server and publishes a package with a higher version number. Every site running the plugin is offered it, and sites with auto-updates on, or forced on, install it without a click. WordPress does not verify a signature on a plugin package. Fix: release through WordPress.org, with no update code in the plugin. The self-hosted sample above limits what the server can change but does not stop this attack, because TLS protects the download, not the server. Checking a signature on the package before it is installed would stop it, as long as the signing key is not kept on that server.
