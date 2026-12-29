# Files: Never Unserialize Untrusted Data

**Prohibited**

- `unserialize()` or `maybe_unserialize()` on data an attacker can influence: request parameters, cookies, remote responses, imported files, or values written without the options or meta APIs. `maybe_unserialize()` is not a safer variant; it calls `unserialize()` with every class allowed.
- Using `allowed_classes => false` to accept untrusted input. The PHP manual says not to pass untrusted input to `unserialize()` whatever that option is set to.
- Side effects in magic methods. `__wakeup()`, `__unserialize()`, `__destruct()`, and `__toString()` must not delete or write files, include paths, or call callbacks stored in properties; otherwise any deserialization bug elsewhere on the site can use the class as a gadget.

**Required**

- Use JSON (`wp_json_encode()` and `json_decode( $json, true )`) for data that crosses a trust boundary. Reject a result that is not an array with the expected fields, and sanitize each field. Pass arrays to the options and meta functions, and let core serialize them.
- An uploaded JSON file that is only read, such as a settings import, does not need to be stored: after the nonce and capability checks, confirm that its `error` is `UPLOAD_ERR_OK`, then read and decode its `tmp_name`. Do not pass it to `wp_handle_upload()` (FILE-1), which refuses JSON even when `mimes` lists it, because WordPress does not allow that type by default.
- Classes that hold paths, callbacks, or credentials and are never meant to be serialized should refuse it with a `__wakeup()` that throws, or an `__unserialize()` that throws if the class defines one, because PHP then ignores `__wakeup()`. This is a second layer: a crafted string can create the object without calling `__wakeup()`, so the other magic methods must still be harmless. A private `__clone()` on a singleton only prevents a second instance; it is not a security control.
- Reject stream wrappers in request-supplied paths: stop when `wp_is_stream( strtolower( $path ) )` is true. Lowercase the value first, because `wp_is_stream()` is case-sensitive and PHP also opens `PHAR://`. Then call `realpath()`, which returns `false` for a wrapper, before any `file_exists()`, `is_file()`, or similar call on the path. On PHP 7.4, those calls deserialize the metadata of a `phar://` archive; from PHP 8.0, only `getMetadata()` does. FILE-3 has the full path check.

**Exceptions**

- Serialized strings that an earlier version of the plugin saved in its own option or meta rows, when dropping them would lose the user's data. Read them only from those rows, never from a request, file, or remote response. Restrict the call with `allowed_classes => false` and the smallest `max_depth` the data needs. Merge the result over the current defaults, so that a row from an older version keeps its values, then validate it and rewrite it as an array or JSON on first read. If it cannot be read, leave the row as it is and report the failure; do not continue as if the settings were empty. Document the justification in code, and in the readme when users are affected. Being stored through the options API is not proof of integrity: an SQL injection or a restored dump can change the row, and `get_option()` unserializes such a row with every class allowed. The limits reduce the risk; they do not make the value trusted.

## Code

Shows: settings pasted into an import form, then a legacy row under the exception. `myplugin_validate_settings()` is a hypothetical helper that returns the known fields, sanitized, or `null` when the data is not an array or a field is missing or has the wrong type. `myplugin_default_settings()`, also hypothetical, returns a valid default for every current field.

```php
// Unsafe: each string comes from outside the site, and each call builds any object the string names.
$prefs    = maybe_unserialize( wp_unslash( $_COOKIE['myplugin_prefs'] ?? '' ) );
$settings = unserialize( wp_unslash( $_POST['settings'] ?? '' ) );
$settings = unserialize( file_get_contents( $_FILES['settings_file']['tmp_name'] ) );

// Safe: json_decode() with true returns arrays and scalars, never objects, and only known fields are kept.
check_admin_referer( 'myplugin_import' );
if ( ! current_user_can( 'manage_options' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}
// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- JSON: myplugin_validate_settings() checks each field.
$json     = wp_unslash( $_POST['settings'] ?? '' );
$settings = myplugin_validate_settings( is_string( $json ) ? json_decode( $json, true ) : null );
if ( null === $settings ) {
	wp_die( esc_html__( 'Invalid settings.', 'myplugin' ), '', array( 'response' => 400 ) );
}
update_option( 'myplugin_settings', $settings ); // An array: core serializes it.

// Safe for the plugin's own legacy row only: no classes, limited depth, validated, rewritten as an array on first read.
function myplugin_get_settings() {
	$settings = get_option( 'myplugin_settings', myplugin_default_settings() );
	if ( is_string( $settings ) ) {
		$limits = array(
			'allowed_classes' => false,
			'max_depth'       => 4,
		);
		// phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.serialize_unserialize -- Legacy value from the plugin's own option.
		$legacy   = unserialize( $settings, $limits );
		$settings = is_array( $legacy ) ? myplugin_validate_settings( array_merge( myplugin_default_settings(), $legacy ) ) : null;
		if ( null === $settings ) {
			// The old row stays. Callers show this error instead of a settings form, because saving would overwrite the row.
			return new WP_Error( 'myplugin_settings_unreadable', __( 'The saved settings could not be read.', 'myplugin' ) );
		}
		update_option( 'myplugin_settings', $settings );
	}
	return $settings;
}
```

Shows: a class that owns a temporary file (constructors omitted; they set `$path` from `wp_tempnam()`).

```php
// Unsafe: an unserialized copy can carry any $path, private or not, and PHP deletes that file by itself.
class Myplugin_Temp_File {
	private $path;
	public function __destruct() {
		wp_delete_file( $this->path );
	}
}

// Safe: nothing runs by itself. Callers run delete() in a finally block, before any exit.
class Myplugin_Export_File {
	private $path;
	public function delete() {
		wp_delete_file( $this->path );
	}
	public function __wakeup() {
		throw new \LogicException( 'This class cannot be unserialized.' );
	}
}
```

## Attack methodology

PHP object injection

Security bulletins:
- CWE-502, Deserialization of Untrusted Data
- OWASP A08:2021, Software and Data Integrity Failures

- **Object injection → gadget chain → file write → code execution.** The attacker sends a serialized object in the `myplugin_prefs` cookie. It names a class that any plugin on the site has loaded and sets its properties, private ones included. `maybe_unserialize()` builds the object, and PHP calls its `__wakeup()` or `__destruct()`. If that method writes a file from those properties, the attacker writes a PHP file and requests it; if it deletes one, as `Myplugin_Temp_File` does, they delete `wp-config.php`, and the site opens its setup screen to the next visitor. Fix: decode JSON instead of unserializing, *and* keep magic methods free of side effects.
