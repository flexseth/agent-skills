# Lifecycle: Scoped PHP Configuration

**Prohibited**

- Changing PHP configuration at file load or on a hook that runs on every request, such as `plugins_loaded` or `init`: `set_time_limit()`, `ini_set()`, `error_reporting()`, display and debug settings, and memory limits.
- Turning error display on for visitors, with `ini_set( 'display_errors', 1 )` or `$wpdb->show_errors()`.
- Lowering error reporting to hide problems, as `error_reporting( 0 )` does. Fix the cause, so that the site's log still receives every error.

**Required**

- Scope each change to the specific operation that requires it: make it inside that operation's handler, after any nonce and capability checks, and put the setting back when the operation ends, where it can be put back. A limit raised with `wp_raise_memory_limit()` stays until the request ends.
- Prefer a finite time limit that fits the operation to `set_time_limit( 0 )`. Split work that needs longer into batches, and follow FILE-2 for any file they write.
- Prefer `wp_raise_memory_limit()` to `ini_set( 'memory_limit', ... )`. It never lowers the limit, and it works from `WP_MAX_MEMORY_LIMIT`, which the site owner controls.
- Leave error reporting, display, and logging to the site's `WP_DEBUG`, `WP_DEBUG_DISPLAY`, and `WP_DEBUG_LOG`, unless the operation itself needs a change, such as display turned off while it sends a file. That change never lowers error reporting or turns logging off, because both hide problems from the site's log.

**Exceptions:** None.

## Code

Shows: an export that needs more time and memory, without changing any other request.

```php
/*
 * Unsafe: at file load, so every request is affected. Plugins load after WordPress has
 * applied the site's debug settings, so display_errors overrides WP_DEBUG_DISPLAY and
 * visitors see PHP errors. No request has a PHP time limit any more.
 */
ini_set( 'display_errors', 1 );
set_time_limit( 0 );

// Unsafe: turns off error reporting for the whole site, so PHP errors no longer reach the log either.
error_reporting( 0 );

// Safe: only the export gets more time and memory, and error settings are left alone.
add_action( 'admin_post_myplugin_export', 'myplugin_export' );
function myplugin_export() {
	check_admin_referer( 'myplugin_export' );
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
	}

	wp_raise_memory_limit( 'admin' ); // Stays raised until this request ends.
	$site_limit = (int) ini_get( 'max_execution_time' );
	// Some hosts disable the function. A limit of 0 means none, and a higher one is left alone.
	$can_change = function_exists( 'set_time_limit' ) && $site_limit > 0 && $site_limit < 5 * MINUTE_IN_SECONDS;
	if ( $can_change ) {
		set_time_limit( 5 * MINUTE_IN_SECONDS );
	}

	// myplugin_build_export() is a hypothetical function that returns the data or a WP_Error.
	try {
		$export = myplugin_build_export();
	} finally {
		if ( $can_change ) {
			set_time_limit( $site_limit ); // The rest of the request gets the site's own limit again.
		}
	}

	if ( is_wp_error( $export ) ) {
		wp_die( esc_html__( 'The export failed.', 'myplugin' ), '', array( 'response' => 500 ) );
	}
	wp_send_json( $export );
}
```

## Attack methodology

Information disclosure through displayed errors

Security bulletins:
- CWE-209, Generation of Error Message Containing Sensitive Information
- OWASP A04:2021, Insecure Design

- **Displayed errors → server paths and queries → targeted attack.** The attacker sends unexpected input, such as an array where the plugin expects a string, until PHP prints an error. The message gives the full path of the plugin file, and with `$wpdb->show_errors()` a failed query is printed with its table names. The attacker uses both to aim a path traversal or SQL injection at the site. Fix: never turn error display on for visitors, and show them a generic message.

Resource exhaustion through removed limits

Security bulletins:
- CWE-770, Allocation of Resources Without Limits or Throttling

- **No time limit on any request → slow requests pile up → site unavailable.** The attacker finds a page that does heavy work in PHP and requests it repeatedly. PHP would normally stop each request at the time limit; now each one holds a PHP worker until it finishes. When every worker is busy, nobody else is served. Fix: raise the limit only in the operation that needs it, after any nonce and capability checks, and preferably to a finite value.
